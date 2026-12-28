//! Managed Namespace reconciler (AC2, S1, S4, S9).
//!
//! Drives all tenant-scoped resources inside namespaces labeled `tenancy.akuma.io/tenant=<t>`:
//! - Pod Security Admission enforce label (`baseline` or `restricted`)
//! - Baseline ingress `NetworkPolicy` (`akuma-tenant-isolation`)
//! - Optional `ResourceQuota` and `LimitRange` (`akuma-tenant-default`)
//! - Catalog deployer `ServiceAccount` + `edit` `RoleBinding` (`akuma-catalog-deployer`)
//! - Member `RoleBinding`s (`akuma-tenant-{admins,members,viewers}` -> `admin`/`edit`/`view`)
//!
//! Protected system namespaces (`platform-system`, `akuma-credentials`, `default`, `kube-*`)
//! are never managed by any tenant.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, Result};
use futures_util::StreamExt;
use k8s_openapi::api::core::v1::{
    LimitRange, LimitRangeItem, LimitRangeSpec, Namespace, ResourceQuota, ResourceQuotaSpec,
    ServiceAccount,
};
use k8s_openapi::api::networking::v1::{
    NetworkPolicy, NetworkPolicyIngressRule, NetworkPolicyPeer, NetworkPolicySpec,
};
use k8s_openapi::api::rbac::v1::{RoleBinding, RoleRef, Subject as RbacSubject};
use k8s_openapi::apimachinery::pkg::api::resource::Quantity;
use k8s_openapi::apimachinery::pkg::apis::meta::v1::{LabelSelector, ObjectMeta};
use kube::api::{Api, DeleteParams, ListParams, Patch, PatchParams};
use kube::runtime::controller::{Action, Config as ControllerConfig, Controller};
use kube::runtime::reflector::{self, ObjectRef};
use kube::runtime::{watcher, WatchStreamExt};
use kube::{Client, ResourceExt};
use platform_api_types::tenancy::DefaultLimitRange;
use platform_api_types::{
    CatalogRelease, Subject, SubjectKind, Tenant, CREDENTIALS_NAMESPACE, PLATFORM_SYSTEM_NAMESPACE,
    TENANT_LABEL_KEY,
};
use platform_common::identity::{
    impersonated_group, validate_local_username, CATALOG_DEPLOYER_SA, POD_SECURITY_ENFORCE_LABEL,
};
use serde_json::json;
use tokio::sync::watch;

use crate::reconcilers::{is_not_found, is_valid_quantity, wait_for_shutdown, ReconcileError};

pub const MANAGED_BY_LABEL_KEY: &str = "app.kubernetes.io/managed-by";
pub const MANAGED_BY_LABEL_VALUE: &str = "akuma-platform-controller";
pub const MANAGED_BY_TENANT_ANNOTATION: &str = "tenancy.akuma.io/managed-by-tenant";
pub const FIELD_MANAGER: &str = "akuma-platform-controller";

pub const RB_ADMINS: &str = "akuma-tenant-admins";
pub const RB_MEMBERS: &str = "akuma-tenant-members";
pub const RB_VIEWERS: &str = "akuma-tenant-viewers";
pub const NETPOL_ISOLATION: &str = "akuma-tenant-isolation";
pub const QUOTA_DEFAULT: &str = "akuma-tenant-default";
pub const LIMIT_RANGE_DEFAULT: &str = "akuma-tenant-default";

const RESYNC_INTERVAL: Duration = Duration::from_secs(300);
const CLEANUP_REQUEUE: Duration = Duration::from_secs(10);
const ERROR_RETRY: Duration = Duration::from_secs(10);

/// Returns `true` for Kubernetes/platform system namespaces that must never be tenant-managed.
pub fn is_protected_namespace(name: &str) -> bool {
    name == PLATFORM_SYSTEM_NAMESPACE
        || name == CREDENTIALS_NAMESPACE
        || name == "default"
        || name.starts_with("kube-")
}

/// Runs the Namespace controller until `shutdown` signals termination.
pub async fn run(client: Client, shutdown: watch::Receiver<bool>) {
    let ns_api: Api<Namespace> = Api::all(client.clone());
    let (ns_reader, ns_writer) = reflector::store();
    let ns_stream = watcher(ns_api, watcher::Config::default())
        .default_backoff()
        .reflect(ns_writer)
        .applied_objects();

    let tenant_mapper_store = ns_reader.clone();
    let rb_watcher_cfg = watcher::Config::default()
        .labels(&format!("{MANAGED_BY_LABEL_KEY}={MANAGED_BY_LABEL_VALUE}"));

    let ctx = Arc::new(client.clone());
    Controller::for_stream(ns_stream, ns_reader)
        .with_config(ControllerConfig::default().concurrency(4))
        .watches(
            Api::<Tenant>::all(client.clone()),
            watcher::Config::default(),
            move |tenant| {
                let tenant_name = tenant.name_any();
                tenant_mapper_store
                    .state()
                    .into_iter()
                    .filter(|ns| {
                        ns.labels()
                            .get(TENANT_LABEL_KEY)
                            .is_some_and(|v| v == &tenant_name)
                            || ns
                                .annotations()
                                .get(MANAGED_BY_TENANT_ANNOTATION)
                                .is_some_and(|v| v == &tenant_name)
                    })
                    .map(|ns| ObjectRef::<Namespace>::new(&ns.name_any()))
                    .collect::<Vec<_>>()
            },
        )
        .watches(
            Api::<RoleBinding>::all(client),
            rb_watcher_cfg,
            |rb| rb.namespace().map(|ns| ObjectRef::<Namespace>::new(&ns)),
        )
        .graceful_shutdown_on(wait_for_shutdown(shutdown))
        .run(
            |ns, ctx| async move { reconcile_namespace(&ctx, &ns.name_any()).await },
            |ns, err, _| {
                tracing::warn!(namespace = %ns.name_any(), %err, "namespace reconcile failed; retrying");
                Action::requeue(ERROR_RETRY)
            },
            ctx,
        )
        .for_each(|res| async move {
            if let Err(err) = res {
                tracing::debug!(%err, "namespace controller stream event");
            }
        })
        .await;
}

/// Reconciles a single `Namespace` against its `tenancy.akuma.io/tenant` label and
/// `tenancy.akuma.io/managed-by-tenant` annotation.
pub async fn reconcile_namespace(
    client: &Client,
    ns_name: &str,
) -> std::result::Result<Action, ReconcileError> {
    if is_protected_namespace(ns_name) {
        return Ok(Action::await_change());
    }

    let ns_api: Api<Namespace> = Api::all(client.clone());
    let Some(ns) = ns_api.get_opt(ns_name).await? else {
        return Ok(Action::await_change());
    };

    // Never touch terminating namespaces.
    if ns.metadata.deletion_timestamp.is_some() {
        return Ok(Action::await_change());
    }

    let label_tenant = ns
        .labels()
        .get(TENANT_LABEL_KEY)
        .filter(|s| !s.is_empty())
        .cloned();
    let ann_tenant = ns
        .annotations()
        .get(MANAGED_BY_TENANT_ANNOTATION)
        .filter(|s| !s.is_empty())
        .cloned();

    match (label_tenant, ann_tenant) {
        (None, None) => Ok(Action::await_change()),
        (None, Some(_)) => cleanup_unlabeled_namespace(client, ns_name).await,
        (Some(tenant_name), existing_ann) => {
            reconcile_labeled_namespace(client, &ns, &tenant_name, existing_ann.as_deref()).await
        }
    }
}

/// Label removed on a previously managed namespace: delete all managed objects and clear
/// `managed-by-tenant` annotation while keeping PSA label intact. If any `CatalogRelease`
/// still exists in the namespace, keep `akuma-catalog-deployer` SA + RoleBinding so Catalog
/// cleanup can finish.
async fn cleanup_unlabeled_namespace(
    client: &Client,
    ns_name: &str,
) -> std::result::Result<Action, ReconcileError> {
    delete_member_role_bindings(client, ns_name).await?;
    delete_if_exists(
        &Api::<NetworkPolicy>::namespaced(client.clone(), ns_name),
        NETPOL_ISOLATION,
    )
    .await?;
    delete_if_exists(
        &Api::<ResourceQuota>::namespaced(client.clone(), ns_name),
        QUOTA_DEFAULT,
    )
    .await?;
    delete_if_exists(
        &Api::<LimitRange>::namespaced(client.clone(), ns_name),
        LIMIT_RANGE_DEFAULT,
    )
    .await?;

    let releases: Api<CatalogRelease> = Api::namespaced(client.clone(), ns_name);
    let remaining = releases.list(&ListParams::default().limit(1)).await?;
    if !remaining.items.is_empty() {
        tracing::info!(
            namespace = ns_name,
            "preserving akuma-catalog-deployer until remaining CatalogReleases are deleted"
        );
        return Ok(Action::requeue(CLEANUP_REQUEUE));
    }

    delete_if_exists(
        &Api::<RoleBinding>::namespaced(client.clone(), ns_name),
        CATALOG_DEPLOYER_SA,
    )
    .await?;
    delete_if_exists(
        &Api::<ServiceAccount>::namespaced(client.clone(), ns_name),
        CATALOG_DEPLOYER_SA,
    )
    .await?;

    // Clear `tenancy.akuma.io/managed-by-tenant` annotation; preserve PSA label.
    let ns_api: Api<Namespace> = Api::all(client.clone());
    let patch = json!({
        "metadata": {
            "annotations": {
                MANAGED_BY_TENANT_ANNOTATION: null
            }
        }
    });
    ns_api
        .patch(ns_name, &PatchParams::default(), &Patch::Merge(&patch))
        .await?;

    Ok(Action::await_change())
}

async fn reconcile_labeled_namespace(
    client: &Client,
    ns: &Namespace,
    tenant_name: &str,
    existing_ann: Option<&str>,
) -> std::result::Result<Action, ReconcileError> {
    let ns_name = ns.name_any();
    let tenants: Api<Tenant> = Api::all(client.clone());
    let Some(tenant) = tenants.get_opt(tenant_name).await? else {
        // Tenant was deleted: revoke all three member RoleBindings while preserving isolation
        // policies and the catalog deployer.
        delete_member_role_bindings(client, &ns_name).await?;
        return Ok(Action::requeue(RESYNC_INTERVAL));
    };

    // 0. If this namespace was reassigned from a different Tenant, revoke the previous tenant's
    //    member RoleBindings FIRST (before updating `managed-by-tenant` or applying policies) so
    //    a subsequent PSA/NetworkPolicy failure can never leave the old tenant with lingering RBAC.
    if let Some(prev_tenant) = existing_ann {
        if prev_tenant != tenant_name {
            delete_member_role_bindings(client, &ns_name).await?;
        }
    }

    // Record managed-by-tenant annotation BEFORE creating new objects so future cleanup always
    // knows this namespace is managed by the current tenant.
    if existing_ann != Some(tenant_name) {
        let ns_api: Api<Namespace> = Api::all(client.clone());
        let patch = json!({
            "metadata": {
                "annotations": {
                    MANAGED_BY_TENANT_ANNOTATION: tenant_name
                }
            }
        });
        ns_api
            .patch(&ns_name, &PatchParams::default(), &Patch::Merge(&patch))
            .await?;
    }

    // 1. PSA enforce label (MUST succeed before granting any new permissions).
    let desired_psa = tenant.spec.pod_security_level.as_str();
    let current_psa = ns
        .labels()
        .get(POD_SECURITY_ENFORCE_LABEL)
        .map(String::as_str);
    if current_psa != Some(desired_psa) {
        let ns_api: Api<Namespace> = Api::all(client.clone());
        let patch = json!({
            "metadata": {
                "labels": {
                    POD_SECURITY_ENFORCE_LABEL: desired_psa
                }
            }
        });
        ns_api
            .patch(&ns_name, &PatchParams::default(), &Patch::Merge(&patch))
            .await?;
    }

    // 2. NetworkPolicy (MUST succeed before granting any new permissions).
    let np_api: Api<NetworkPolicy> = Api::namespaced(client.clone(), &ns_name);
    if tenant.spec.network_isolation {
        let np = build_tenant_network_policy(&ns_name, tenant_name);
        np_api
            .patch(
                NETPOL_ISOLATION,
                &PatchParams::apply(FIELD_MANAGER).force(),
                &Patch::Apply(&np),
            )
            .await?;
    } else {
        delete_if_exists(&np_api, NETPOL_ISOLATION).await?;
    }

    // 3. ResourceQuota & LimitRange: invalid spec values are recorded and reported without
    //    blocking deployer SA or RoleBindings.
    let mut non_fatal_errors: Vec<String> = Vec::new();
    if let Err(err) = reconcile_quota(client, &ns_name, tenant.spec.default_quota.as_ref()).await {
        tracing::warn!(namespace = %ns_name, tenant = tenant_name, %err, "failed to reconcile ResourceQuota; continuing");
        non_fatal_errors.push(format!("ResourceQuota: {err}"));
    }
    if let Err(err) =
        reconcile_limit_range(client, &ns_name, tenant.spec.default_limit_range.as_ref()).await
    {
        tracing::warn!(namespace = %ns_name, tenant = tenant_name, %err, "failed to reconcile LimitRange; continuing");
        non_fatal_errors.push(format!("LimitRange: {err}"));
    }

    // 4. Catalog deployer ServiceAccount and `edit` RoleBinding (S4).
    let sa_api: Api<ServiceAccount> = Api::namespaced(client.clone(), &ns_name);
    let deployer_sa = ServiceAccount {
        metadata: managed_meta(CATALOG_DEPLOYER_SA, &ns_name),
        ..Default::default()
    };
    sa_api
        .patch(
            CATALOG_DEPLOYER_SA,
            &PatchParams::apply(FIELD_MANAGER).force(),
            &Patch::Apply(&deployer_sa),
        )
        .await?;

    let rb_api: Api<RoleBinding> = Api::namespaced(client.clone(), &ns_name);
    let deployer_rb = RoleBinding {
        metadata: managed_meta(CATALOG_DEPLOYER_SA, &ns_name),
        role_ref: cluster_role_ref("edit"),
        subjects: Some(vec![RbacSubject {
            kind: "ServiceAccount".to_string(),
            name: CATALOG_DEPLOYER_SA.to_string(),
            namespace: Some(ns_name.clone()),
            api_group: Some(String::new()),
        }]),
    };
    reconcile_role_binding(&rb_api, &deployer_rb).await?;

    // 5. Tenant member RoleBindings (`admins -> admin`, `members -> edit`, `viewers -> view`).
    for (rb_name, cluster_role, raw_subjects) in [
        (RB_ADMINS, "admin", &tenant.spec.admins),
        (RB_MEMBERS, "edit", &tenant.spec.members),
        (RB_VIEWERS, "view", &tenant.spec.viewers),
    ] {
        let (valid_subjects, skipped) = convert_subjects(raw_subjects);
        if !skipped.is_empty() {
            tracing::warn!(
                namespace = %ns_name,
                tenant = tenant_name,
                role_binding = rb_name,
                skipped = ?skipped,
                "skipped invalid tenant subjects"
            );
        }
        if valid_subjects.is_empty() {
            delete_if_exists(&rb_api, rb_name).await?;
        } else {
            let desired = RoleBinding {
                metadata: managed_meta(rb_name, &ns_name),
                role_ref: cluster_role_ref(cluster_role),
                subjects: Some(valid_subjects),
            };
            reconcile_role_binding(&rb_api, &desired).await?;
        }
    }

    if !non_fatal_errors.is_empty() {
        return Err(ReconcileError(anyhow!(
            "namespace '{}' reconciled with non-fatal policy errors: {}",
            ns_name,
            non_fatal_errors.join("; ")
        )));
    }

    Ok(Action::requeue(RESYNC_INTERVAL))
}

async fn delete_member_role_bindings(client: &Client, ns_name: &str) -> Result<()> {
    let rb_api: Api<RoleBinding> = Api::namespaced(client.clone(), ns_name);
    for name in [RB_ADMINS, RB_MEMBERS, RB_VIEWERS] {
        delete_if_exists(&rb_api, name).await?;
    }
    Ok(())
}

/// Applies a `RoleBinding` via force SSA, first deleting any existing binding whose immutable
/// `roleRef` points to a different role.
async fn reconcile_role_binding(api: &Api<RoleBinding>, desired: &RoleBinding) -> Result<()> {
    let name = desired
        .metadata
        .name
        .as_deref()
        .ok_or_else(|| anyhow!("RoleBinding missing name"))?;
    if let Some(existing) = api.get_opt(name).await? {
        if existing.role_ref != desired.role_ref {
            delete_if_exists(api, name).await?;
        }
    }
    api.patch(
        name,
        &PatchParams::apply(FIELD_MANAGER).force(),
        &Patch::Apply(desired),
    )
    .await?;
    Ok(())
}

async fn reconcile_quota(
    client: &Client,
    ns_name: &str,
    default_quota: Option<&BTreeMap<String, String>>,
) -> Result<()> {
    let api: Api<ResourceQuota> = Api::namespaced(client.clone(), ns_name);
    let Some(map) = default_quota.filter(|m| !m.is_empty()) else {
        delete_if_exists(&api, QUOTA_DEFAULT).await?;
        return Ok(());
    };

    let mut hard = BTreeMap::new();
    for (k, v) in map {
        if k.trim().is_empty() || !is_valid_quantity(v) {
            return Err(anyhow!("invalid quota entry '{k}': '{v}'"));
        }
        hard.insert(k.clone(), Quantity(v.trim().to_string()));
    }

    let quota = ResourceQuota {
        metadata: managed_meta(QUOTA_DEFAULT, ns_name),
        spec: Some(ResourceQuotaSpec {
            hard: Some(hard),
            ..Default::default()
        }),
        status: None,
    };
    api.patch(
        QUOTA_DEFAULT,
        &PatchParams::apply(FIELD_MANAGER).force(),
        &Patch::Apply(&quota),
    )
    .await?;
    Ok(())
}

async fn reconcile_limit_range(
    client: &Client,
    ns_name: &str,
    default_lr: Option<&DefaultLimitRange>,
) -> Result<()> {
    let api: Api<LimitRange> = Api::namespaced(client.clone(), ns_name);
    let Some(lr) = default_lr else {
        delete_if_exists(&api, LIMIT_RANGE_DEFAULT).await?;
        return Ok(());
    };

    let mut default_limits = BTreeMap::new();
    for (key, maybe_val) in [
        ("cpu", lr.default_cpu.as_deref()),
        ("memory", lr.default_memory.as_deref()),
    ] {
        if let Some(raw) = maybe_val.filter(|s| !s.trim().is_empty()) {
            if !is_valid_quantity(raw) {
                return Err(anyhow!("invalid LimitRange quantity for '{key}': '{raw}'"));
            }
            default_limits.insert(key.to_string(), Quantity(raw.trim().to_string()));
        }
    }

    let mut default_requests = BTreeMap::new();
    for (key, maybe_val) in [
        ("cpu", lr.default_request_cpu.as_deref()),
        ("memory", lr.default_request_memory.as_deref()),
    ] {
        if let Some(raw) = maybe_val.filter(|s| !s.trim().is_empty()) {
            if !is_valid_quantity(raw) {
                return Err(anyhow!("invalid LimitRange quantity for '{key}': '{raw}'"));
            }
            default_requests.insert(key.to_string(), Quantity(raw.trim().to_string()));
        }
    }

    if default_limits.is_empty() && default_requests.is_empty() {
        delete_if_exists(&api, LIMIT_RANGE_DEFAULT).await?;
        return Ok(());
    }

    let item = LimitRangeItem {
        type_: "Container".to_string(),
        default: (!default_limits.is_empty()).then_some(default_limits),
        default_request: (!default_requests.is_empty()).then_some(default_requests),
        ..Default::default()
    };
    let limit_range = LimitRange {
        metadata: managed_meta(LIMIT_RANGE_DEFAULT, ns_name),
        spec: Some(LimitRangeSpec { limits: vec![item] }),
    };
    api.patch(
        LIMIT_RANGE_DEFAULT,
        &PatchParams::apply(FIELD_MANAGER).force(),
        &Patch::Apply(&limit_range),
    )
    .await?;
    Ok(())
}

fn build_tenant_network_policy(ns_name: &str, tenant_name: &str) -> NetworkPolicy {
    let mut match_labels = BTreeMap::new();
    match_labels.insert(TENANT_LABEL_KEY.to_string(), tenant_name.to_string());
    NetworkPolicy {
        metadata: managed_meta(NETPOL_ISOLATION, ns_name),
        spec: Some(NetworkPolicySpec {
            pod_selector: Some(LabelSelector::default()),
            policy_types: Some(vec!["Ingress".to_string()]),
            ingress: Some(vec![NetworkPolicyIngressRule {
                from: Some(vec![NetworkPolicyPeer {
                    namespace_selector: Some(LabelSelector {
                        match_labels: Some(match_labels),
                        ..Default::default()
                    }),
                    ..Default::default()
                }]),
                ports: None,
            }]),
            egress: None,
        }),
    }
}

fn managed_meta(name: &str, namespace: &str) -> ObjectMeta {
    let mut labels = BTreeMap::new();
    labels.insert(
        MANAGED_BY_LABEL_KEY.to_string(),
        MANAGED_BY_LABEL_VALUE.to_string(),
    );
    ObjectMeta {
        name: Some(name.to_string()),
        namespace: Some(namespace.to_string()),
        labels: Some(labels),
        ..Default::default()
    }
}

fn cluster_role_ref(name: &str) -> RoleRef {
    RoleRef {
        api_group: Some("rbac.authorization.k8s.io".to_string()),
        kind: "ClusterRole".to_string(),
        name: name.to_string(),
    }
}

/// Validates and converts `Tenant` subjects into deduplicated, deterministically sorted RBAC
/// `Subject`s (prefixing Groups with `akuma:`), returning `(valid, skipped_descriptions)`.
pub fn convert_subjects(subjects: &[Subject]) -> (Vec<RbacSubject>, Vec<String>) {
    let mut dedup: BTreeSet<(String, String)> = BTreeSet::new();
    let mut skipped = Vec::new();

    for subj in subjects {
        match subj.kind {
            SubjectKind::User => {
                if validate_local_username(&subj.name).is_ok() {
                    dedup.insert(("User".to_string(), subj.name.clone()));
                } else {
                    skipped.push(format!("User:{}", subj.name));
                }
            }
            SubjectKind::Group => match impersonated_group(&subj.name) {
                Ok(prefixed) => {
                    dedup.insert(("Group".to_string(), prefixed));
                }
                Err(_) => {
                    skipped.push(format!("Group:{}", subj.name));
                }
            },
        }
    }

    let rbac = dedup
        .into_iter()
        .map(|(kind, name)| RbacSubject {
            kind,
            name,
            namespace: None,
            api_group: Some("rbac.authorization.k8s.io".to_string()),
        })
        .collect();

    (rbac, skipped)
}

async fn delete_if_exists<K>(api: &Api<K>, name: &str) -> Result<()>
where
    K: kube::Resource + Clone + std::fmt::Debug + serde::de::DeserializeOwned,
{
    match api.delete(name, &DeleteParams::default()).await {
        Ok(_) => Ok(()),
        Err(e) if is_not_found(&e) => Ok(()),
        Err(e) => Err(e.into()),
    }
}
