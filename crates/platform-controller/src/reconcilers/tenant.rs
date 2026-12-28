//! `Tenant` status reconciler (AC2, C2).
//!
//! Keeps `Tenant.status.managedNamespaces` (sorted list of namespaces carrying
//! `tenancy.akuma.io/tenant=<tenant>`) and the `Ready` condition up to date without re-triggering
//! on its own status writes.

use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use k8s_openapi::api::core::v1::Namespace;
use kube::api::{Api, ListParams, Patch, PatchParams};
use kube::runtime::controller::{Action, Config as ControllerConfig, Controller};
use kube::runtime::reflector::{self, ObjectRef};
use kube::runtime::{watcher, WatchStreamExt};
use kube::{Client, ResourceExt};
use platform_api_types::{Tenant, TenantStatus, TENANT_LABEL_KEY};
use serde_json::json;
use tokio::sync::watch;

use crate::reconcilers::namespace::{
    convert_subjects, is_protected_namespace, MANAGED_BY_TENANT_ANNOTATION,
};
use crate::reconcilers::{
    build_ready_condition, is_valid_quantity, spec_or_deletion, wait_for_shutdown, ReconcileError,
};

const ERROR_RETRY: Duration = Duration::from_secs(10);

/// Runs the `Tenant` status controller until `shutdown` signals termination.
pub async fn run(client: Client, shutdown: watch::Receiver<bool>) {
    let tenants_api: Api<Tenant> = Api::all(client.clone());
    let (reader, writer) = reflector::store();
    let changes = watcher(tenants_api, watcher::Config::default())
        .default_backoff()
        .reflect(writer)
        .applied_objects()
        .predicate_filter(spec_or_deletion::<Tenant>, Default::default());

    let ctx = Arc::new(client.clone());
    Controller::for_stream(changes, reader)
        .with_config(ControllerConfig::default().concurrency(4))
        .watches(
            Api::<Namespace>::all(client),
            watcher::Config::default(),
            |ns| {
                // Trigger BOTH the current tenant label AND any prior `managed-by-tenant`
                // annotation so re-assigning a namespace updates old and new tenants alike.
                let mut refs = Vec::new();
                if let Some(t) = ns.labels().get(TENANT_LABEL_KEY).filter(|s| !s.is_empty()) {
                    refs.push(ObjectRef::<Tenant>::new(t));
                }
                if let Some(prev) = ns
                    .annotations()
                    .get(MANAGED_BY_TENANT_ANNOTATION)
                    .filter(|s| !s.is_empty())
                {
                    if !refs.iter().any(|r| r.name == *prev) {
                        refs.push(ObjectRef::<Tenant>::new(prev));
                    }
                }
                refs
            },
        )
        .graceful_shutdown_on(wait_for_shutdown(shutdown))
        .run(
            |tenant, ctx| async move { reconcile_tenant(&ctx, &tenant.name_any()).await },
            |tenant, err, _| {
                tracing::warn!(tenant = %tenant.name_any(), %err, "tenant status reconcile failed; retrying");
                Action::requeue(ERROR_RETRY)
            },
            ctx,
        )
        .for_each(|res| async move {
            if let Err(err) = res {
                tracing::debug!(%err, "tenant controller stream event");
            }
        })
        .await;
}

/// Reconciles `Tenant.status.managedNamespaces` and `Ready` condition for a single `Tenant`.
pub async fn reconcile_tenant(
    client: &Client,
    tenant_name: &str,
) -> std::result::Result<Action, ReconcileError> {
    let tenants_api: Api<Tenant> = Api::all(client.clone());
    let Some(tenant) = tenants_api.get_opt(tenant_name).await? else {
        return Ok(Action::await_change());
    };
    if tenant.metadata.deletion_timestamp.is_some() {
        return Ok(Action::await_change());
    }

    let ns_api: Api<Namespace> = Api::all(client.clone());
    let label_selector = format!("{TENANT_LABEL_KEY}={tenant_name}");
    let ns_list = ns_api
        .list(&ListParams::default().labels(&label_selector))
        .await?;

    let mut managed_namespaces: Vec<String> = ns_list
        .items
        .into_iter()
        .filter(|ns| ns.metadata.deletion_timestamp.is_none())
        .map(|ns| ns.name_any())
        .filter(|name| !is_protected_namespace(name))
        .collect();
    managed_namespaces.sort();
    managed_namespaces.dedup();

    // Validate subjects and quota/limitRange entries for status condition reporting.
    let mut warnings = Vec::new();
    for (role, subjects) in [
        ("admins", &tenant.spec.admins),
        ("members", &tenant.spec.members),
        ("viewers", &tenant.spec.viewers),
    ] {
        let (_, skipped) = convert_subjects(subjects);
        if !skipped.is_empty() {
            warnings.push(format!(
                "invalid {role} subjects skipped: {}",
                skipped.join(", ")
            ));
        }
    }
    if let Some(quota) = &tenant.spec.default_quota {
        for (k, v) in quota {
            if k.trim().is_empty() || !is_valid_quantity(v) {
                warnings.push(format!("invalid defaultQuota '{k}': '{v}'"));
            }
        }
    }
    if let Some(lr) = &tenant.spec.default_limit_range {
        for (field, val) in [
            ("defaultCpu", lr.default_cpu.as_deref()),
            ("defaultMemory", lr.default_memory.as_deref()),
            ("defaultRequestCpu", lr.default_request_cpu.as_deref()),
            ("defaultRequestMemory", lr.default_request_memory.as_deref()),
        ] {
            if let Some(raw) = val.filter(|s| !s.trim().is_empty()) {
                if !is_valid_quantity(raw) {
                    warnings.push(format!("invalid defaultLimitRange.{field}: '{raw}'"));
                }
            }
        }
    }

    let existing_status = tenant.status.clone().unwrap_or_default();
    let ready_cond = if warnings.is_empty() {
        build_ready_condition(
            &existing_status.conditions,
            true,
            "Reconciled",
            format!("Managing {} namespace(s)", managed_namespaces.len()),
            tenant.metadata.generation,
        )
    } else {
        build_ready_condition(
            &existing_status.conditions,
            false,
            "InvalidSpec",
            warnings.join("; "),
            tenant.metadata.generation,
        )
    };

    let desired_status = TenantStatus {
        managed_namespaces,
        conditions: vec![ready_cond],
    };

    if desired_status != existing_status {
        let patch = json!({ "status": desired_status });
        tenants_api
            .patch_status(tenant_name, &PatchParams::default(), &Patch::Merge(&patch))
            .await?;
    }

    Ok(Action::await_change())
}
