//! IAM identity and Session GC reconcilers (AC4, C3):
//! - `User`: manages `iam.akuma.io/cleanup` finalizer, keeps `status.phase` aligned with
//!   `spec.disabled` (never overwriting `lastLoginTime`), revokes all Sessions on disable/delete,
//!   and deletes `akuma-credentials/user-<name>` strictly by deterministic name on delete.
//! - `Group`: maintains deduplicated `status.memberCount` and `Ready` condition.
//! - `Session`: deletes expired sessions, sessions for disabled users, and sessions whose `User`
//!   is confirmed absent (404), while never deleting sessions on transient API errors.

use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::Duration;

use anyhow::Result;
use futures_util::StreamExt;
use k8s_openapi::api::core::v1::Secret;
use kube::api::{Api, DeleteParams, ListParams, Patch, PatchParams};
use kube::runtime::controller::{Action, Config as ControllerConfig, Controller};
use kube::runtime::reflector::{self, ObjectRef};
use kube::runtime::{watcher, WatchStreamExt};
use kube::{Client, ResourceExt};
use platform_api_types::{
    Group, GroupStatus, Session, User, UserPhase, CREDENTIALS_NAMESPACE, PLATFORM_SYSTEM_NAMESPACE,
};
use platform_common::identity::validate_local_username;
use platform_common::password::credential_secret_name;
use serde_json::json;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;
use tokio::sync::watch;

use crate::reconcilers::{
    build_ready_condition, is_not_found, spec_or_deletion, wait_for_shutdown, ReconcileError,
};

pub const USER_CLEANUP_FINALIZER: &str = "iam.akuma.io/cleanup";
const ERROR_RETRY: Duration = Duration::from_secs(10);

/// Runs the `User`, `Group`, and `Session` controllers concurrently until `shutdown`.
pub async fn run(client: Client, shutdown: watch::Receiver<bool>) {
    let users = run_user_controller(client.clone(), shutdown.clone());
    let groups = run_group_controller(client.clone(), shutdown.clone());
    let sessions = run_session_controller(client, shutdown);
    tokio::join!(users, groups, sessions);
}

async fn run_user_controller(client: Client, shutdown: watch::Receiver<bool>) {
    let api: Api<User> = Api::all(client.clone());
    let (reader, writer) = reflector::store();
    let changes = watcher(api, watcher::Config::default())
        .default_backoff()
        .reflect(writer)
        .applied_objects()
        .predicate_filter(spec_or_deletion::<User>, Default::default());

    let ctx = Arc::new(client);
    Controller::for_stream(changes, reader)
        .with_config(ControllerConfig::default().concurrency(4))
        .graceful_shutdown_on(wait_for_shutdown(shutdown))
        .run(
            |user, ctx| async move { reconcile_user(&ctx, &user.name_any()).await },
            |user, err, _| {
                tracing::warn!(user = %user.name_any(), %err, "user reconcile failed; retrying");
                Action::requeue(ERROR_RETRY)
            },
            ctx,
        )
        .for_each(|res| async move {
            if let Err(err) = res {
                tracing::debug!(%err, "user controller stream event");
            }
        })
        .await;
}

async fn run_group_controller(client: Client, shutdown: watch::Receiver<bool>) {
    let api: Api<Group> = Api::all(client.clone());
    let (reader, writer) = reflector::store();
    let changes = watcher(api, watcher::Config::default())
        .default_backoff()
        .reflect(writer)
        .applied_objects()
        .predicate_filter(spec_or_deletion::<Group>, Default::default());

    let ctx = Arc::new(client);
    Controller::for_stream(changes, reader)
        .with_config(ControllerConfig::default().concurrency(4))
        .graceful_shutdown_on(wait_for_shutdown(shutdown))
        .run(
            |group, ctx| async move { reconcile_group(&ctx, &group.name_any()).await },
            |group, err, _| {
                tracing::warn!(group = %group.name_any(), %err, "group reconcile failed; retrying");
                Action::requeue(ERROR_RETRY)
            },
            ctx,
        )
        .for_each(|res| async move {
            if let Err(err) = res {
                tracing::debug!(%err, "group controller stream event");
            }
        })
        .await;
}

async fn run_session_controller(client: Client, shutdown: watch::Receiver<bool>) {
    let sessions_api: Api<Session> = Api::namespaced(client.clone(), PLATFORM_SYSTEM_NAMESPACE);
    let (session_reader, session_writer) = reflector::store();
    let session_stream = watcher(sessions_api, watcher::Config::default())
        .default_backoff()
        .reflect(session_writer)
        .applied_objects();

    let mapper_store = session_reader.clone();
    let ctx = Arc::new(client.clone());
    Controller::for_stream(session_stream, session_reader)
        .with_config(ControllerConfig::default().concurrency(4))
        .watches(
            Api::<User>::all(client),
            watcher::Config::default(),
            move |user| {
                let username = user.name_any();
                mapper_store
                    .state()
                    .into_iter()
                    .filter(|s| s.spec.username == username)
                    .map(|s| {
                        ObjectRef::<Session>::new(&s.name_any()).within(PLATFORM_SYSTEM_NAMESPACE)
                    })
                    .collect::<Vec<_>>()
            },
        )
        .graceful_shutdown_on(wait_for_shutdown(shutdown))
        .run(
            |session, ctx| async move {
                reconcile_session(&ctx, &session.name_any(), OffsetDateTime::now_utc()).await
            },
            |session, err, _| {
                tracing::warn!(session = %session.name_any(), %err, "session reconcile failed; retrying");
                Action::requeue(ERROR_RETRY)
            },
            ctx,
        )
        .for_each(|res| async move {
            if let Err(err) = res {
                tracing::debug!(%err, "session controller stream event");
            }
        })
        .await;
}

/// Reconciles a single `User` CR: finalizer lifecycle, disabled/deleted Session cleanup,
/// credential Secret cleanup on delete, and `status.phase` synchronization.
pub async fn reconcile_user(
    client: &Client,
    username: &str,
) -> std::result::Result<Action, ReconcileError> {
    let users_api: Api<User> = Api::all(client.clone());
    let Some(user) = users_api.get_opt(username).await? else {
        return Ok(Action::await_change());
    };

    let finalizers = user.metadata.finalizers.clone().unwrap_or_default();
    let has_finalizer = finalizers.iter().any(|f| f == USER_CLEANUP_FINALIZER);

    if user.metadata.deletion_timestamp.is_some() {
        if !has_finalizer {
            return Ok(Action::await_change());
        }
        // 1. Delete every Session belonging to this user.
        delete_sessions_for_user(client, username).await?;

        // 2. Delete ONLY the deterministic `akuma-credentials/user-<username>` Secret (never
        //    blindly follow `spec.credentialSecretRef`, which could point at another Secret).
        if let Ok(secret_name) = credential_secret_name(username) {
            let secrets: Api<Secret> = Api::namespaced(client.clone(), CREDENTIALS_NAMESPACE);
            match secrets.delete(&secret_name, &DeleteParams::default()).await {
                Ok(_) => {}
                Err(e) if is_not_found(&e) => {}
                Err(e) => return Err(e.into()),
            }
        }

        // 3. Release the finalizer only after all Sessions and credential Secret are gone.
        let remaining: Vec<String> = finalizers
            .into_iter()
            .filter(|f| f != USER_CLEANUP_FINALIZER)
            .collect();
        let patch = json!({
            "metadata": {
                "resourceVersion": user.metadata.resource_version,
                "finalizers": remaining
            }
        });
        users_api
            .patch(username, &PatchParams::default(), &Patch::Merge(&patch))
            .await?;
        return Ok(Action::await_change());
    }

    // Ensure cleanup finalizer is attached on active/disabled users.
    if !has_finalizer {
        let mut next_finalizers = finalizers;
        next_finalizers.push(USER_CLEANUP_FINALIZER.to_string());
        let patch = json!({
            "metadata": {
                "resourceVersion": user.metadata.resource_version,
                "finalizers": next_finalizers
            }
        });
        users_api
            .patch(username, &PatchParams::default(), &Patch::Merge(&patch))
            .await?;
    }

    // Disabling a user immediately revokes all their Sessions while preserving the password Secret.
    if user.spec.disabled {
        delete_sessions_for_user(client, username).await?;
    }

    let existing_status = user.status.clone().unwrap_or_default();
    let desired_phase = if user.spec.disabled {
        UserPhase::Disabled
    } else {
        UserPhase::Active
    };
    let ready_cond = build_ready_condition(
        &existing_status.conditions,
        true,
        if user.spec.disabled {
            "Disabled"
        } else {
            "Active"
        },
        if user.spec.disabled {
            "User is disabled; active sessions revoked".to_string()
        } else {
            "User is active".to_string()
        },
        user.metadata.generation,
    );
    let desired_conditions = vec![ready_cond];

    if existing_status.phase != desired_phase || existing_status.conditions != desired_conditions {
        // Patch ONLY `phase` and `conditions` so `lastLoginTime` is never overwritten.
        let patch = json!({
            "status": {
                "phase": desired_phase,
                "conditions": desired_conditions
            }
        });
        users_api
            .patch_status(username, &PatchParams::default(), &Patch::Merge(&patch))
            .await?;
    }

    Ok(Action::await_change())
}

/// Reconciles a single `Group` CR, updating deduplicated `status.memberCount` and `Ready`.
pub async fn reconcile_group(
    client: &Client,
    group_name: &str,
) -> std::result::Result<Action, ReconcileError> {
    let groups_api: Api<Group> = Api::all(client.clone());
    let Some(group) = groups_api.get_opt(group_name).await? else {
        return Ok(Action::await_change());
    };
    if group.metadata.deletion_timestamp.is_some() {
        return Ok(Action::await_change());
    }

    let unique: BTreeSet<&str> = group.spec.members.iter().map(String::as_str).collect();
    let invalid: Vec<&str> = unique
        .iter()
        .copied()
        .filter(|m| validate_local_username(m).is_err())
        .collect();

    let existing_status = group.status.clone().unwrap_or_default();
    let ready_cond = if invalid.is_empty() {
        build_ready_condition(
            &existing_status.conditions,
            true,
            "Reconciled",
            format!("{} unique member(s)", unique.len()),
            group.metadata.generation,
        )
    } else {
        build_ready_condition(
            &existing_status.conditions,
            false,
            "InvalidMembers",
            format!("invalid member usernames: {}", invalid.join(", ")),
            group.metadata.generation,
        )
    };

    let desired_status = GroupStatus {
        member_count: unique.len() as i32,
        conditions: vec![ready_cond],
    };

    if desired_status != existing_status {
        let patch = json!({ "status": desired_status });
        groups_api
            .patch_status(group_name, &PatchParams::default(), &Patch::Merge(&patch))
            .await?;
    }

    Ok(Action::await_change())
}

/// Reconciles a single `Session` CR in `platform-system`:
/// - Deletes if expired (or malformed `expiresAt`), if owning `User` is disabled/deleting, or if
///   owning `User` is confirmed NotFound (404).
/// - Never deletes on transient API errors; returns `Err` for retry instead.
/// - Otherwise schedules requeue at `expiresAt`.
pub async fn reconcile_session(
    client: &Client,
    session_name: &str,
    now: OffsetDateTime,
) -> std::result::Result<Action, ReconcileError> {
    let sessions_api: Api<Session> = Api::namespaced(client.clone(), PLATFORM_SYSTEM_NAMESPACE);
    let Some(session) = sessions_api.get_opt(session_name).await? else {
        return Ok(Action::await_change());
    };

    let expires_at = match OffsetDateTime::parse(&session.spec.expires_at, &Rfc3339) {
        Ok(ts) => ts,
        Err(_) => {
            delete_session_if_exists(&sessions_api, session_name).await?;
            return Ok(Action::await_change());
        }
    };

    if now >= expires_at {
        delete_session_if_exists(&sessions_api, session_name).await?;
        return Ok(Action::await_change());
    }

    let users_api: Api<User> = Api::all(client.clone());
    match users_api.get(&session.spec.username).await {
        Ok(user) => {
            let user_disabled = user.spec.disabled
                || user.metadata.deletion_timestamp.is_some()
                || matches!(
                    user.status.as_ref().map(|s| &s.phase),
                    Some(UserPhase::Disabled)
                );
            if user_disabled {
                delete_session_if_exists(&sessions_api, session_name).await?;
                return Ok(Action::await_change());
            }
            let remaining = (expires_at - now)
                .try_into()
                .unwrap_or_else(|_| Duration::from_secs(1))
                .max(Duration::from_secs(1));
            Ok(Action::requeue(remaining))
        }
        Err(e) if is_not_found(&e) => {
            delete_session_if_exists(&sessions_api, session_name).await?;
            Ok(Action::await_change())
        }
        Err(e) => {
            // Transient API error: NEVER delete the session!
            Err(e.into())
        }
    }
}

async fn delete_sessions_for_user(client: &Client, username: &str) -> Result<()> {
    let sessions_api: Api<Session> = Api::namespaced(client.clone(), PLATFORM_SYSTEM_NAMESPACE);
    let list = sessions_api.list(&ListParams::default()).await?;
    for session in list.items {
        if session.spec.username == username {
            delete_session_if_exists(&sessions_api, &session.name_any()).await?;
        }
    }
    Ok(())
}

async fn delete_session_if_exists(api: &Api<Session>, name: &str) -> Result<()> {
    match api.delete(name, &DeleteParams::default()).await {
        Ok(_) => Ok(()),
        Err(e) if is_not_found(&e) => Ok(()),
        Err(e) => Err(e.into()),
    }
}
