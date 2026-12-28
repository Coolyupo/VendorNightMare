//! Leader startup and periodic bootstrap tasks (AC1, D7, M2, C3):
//! - Reconcile `pod-security.kubernetes.io/enforce: restricted` on `platform-system`.
//! - Bootstrap and hourly renew `platform-system/akuma-ca`, `platform-system/platform-apiserver-tls`,
//!   and the three `*.api.akuma.io` `APIService` `caBundle` fields.
//! - Bootstrap `admin` / `admin` (`akuma-credentials/user-admin` -> `Group/admins` -> `User/admin`)
//!   once on startup when zero `User` CRs exist.

use std::time::Duration;

use anyhow::Result;
use k8s_openapi::api::core::v1::{Namespace, Secret};
use k8s_openapi::apimachinery::pkg::apis::meta::v1::ObjectMeta;
use k8s_openapi::kube_aggregator::pkg::apis::apiregistration::v1::APIService;
use kube::api::{Api, ListParams, Patch, PatchParams, PostParams};
use kube::Client;
use platform_api_types::{
    Group, GroupSpec, User, UserSpec, CREDENTIALS_NAMESPACE, PLATFORM_SYSTEM_NAMESPACE,
};
use platform_common::identity::{PLATFORM_ADMIN_GROUP, POD_SECURITY_ENFORCE_LABEL};
use platform_common::password::{build_credential_secret, credential_secret_ref, hash_password};
use platform_common::tls::{
    ensure_default_ca, ensure_serving_cert_secret, inject_apiservice_ca_bundle, KubeSecretStore,
};
use serde_json::json;
use tokio::sync::watch;

pub const APISERVER_TLS_SECRET: &str = "platform-apiserver-tls";
pub const APISERVER_SVC_DNS: &str = "platform-apiserver.platform-system.svc";
pub const APISERVER_GROUPS: [&str; 3] = [
    "tenancy.api.akuma.io",
    "console.api.akuma.io",
    "iam.api.akuma.io",
];
pub const DEFAULT_ADMIN_USERNAME: &str = "admin";
const DEFAULT_ADMIN_PASSWORD: &str = "admin";
pub const CERT_RENEW_INTERVAL: Duration = Duration::from_secs(3600);
const INITIAL_RETRY_BACKOFF: Duration = Duration::from_secs(2);
const MAX_RETRY_BACKOFF: Duration = Duration::from_secs(60);

/// Ensures `platform-system` enforces the `restricted` Pod Security standard (M2).
pub async fn reconcile_platform_system_psa(client: &Client) -> Result<()> {
    let api: Api<Namespace> = Api::all(client.clone());
    let patch = json!({
        "metadata": {
            "labels": {
                POD_SECURITY_ENFORCE_LABEL: "restricted"
            }
        }
    });
    api.patch(
        PLATFORM_SYSTEM_NAMESPACE,
        &PatchParams::default(),
        &Patch::Merge(&patch),
    )
    .await?;
    Ok(())
}

/// Ensures CA (`akuma-ca`), serving certificate (`platform-apiserver-tls`), and `caBundle`
/// injection on all three `*.api.akuma.io` `APIService` objects (D7).
///
/// Missing `APIService` objects are logged and skipped so controller startup never blocks when
/// apiserver is disabled or installed later.
pub async fn reconcile_certs_once(client: &Client) -> Result<()> {
    let ca = ensure_default_ca(client).await?;
    let store = KubeSecretStore::new(client.clone());
    let dns_sans = vec![
        APISERVER_SVC_DNS.to_string(),
        format!("{APISERVER_SVC_DNS}.cluster.local"),
    ];
    ensure_serving_cert_secret(
        &store,
        &ca,
        PLATFORM_SYSTEM_NAMESPACE,
        APISERVER_TLS_SECRET,
        APISERVER_SVC_DNS,
        &dns_sans,
    )
    .await?;

    let apiservices: Api<APIService> = Api::all(client.clone());
    for group in APISERVER_GROUPS {
        let name = format!("v1alpha1.{group}");
        if apiservices.get_opt(&name).await?.is_none() {
            tracing::info!(
                apiservice = %name,
                "APIService not present; skipping caBundle injection"
            );
            continue;
        }
        inject_apiservice_ca_bundle(client, &name, &ca.cert_pem).await?;
    }
    Ok(())
}

/// Bootstraps the initial `admin` user when the cluster contains zero `User` CRs (AC1, C3).
///
/// Creation order is strictly `Secret -> Group -> User` so a partial failure before `User/admin`
/// is created can be retried cleanly, and any pre-existing `akuma-credentials/user-admin` Secret
/// is preserved without overwriting.
///
/// Returns `Ok(true)` if initial bootstrap created `User/admin`, or `Ok(false)` if skipped.
pub async fn bootstrap_initial_admin_once(client: &Client) -> Result<bool> {
    let users_api: Api<User> = Api::all(client.clone());
    let existing = users_api.list(&ListParams::default().limit(1)).await?;
    if !existing.items.is_empty() {
        tracing::info!("existing User CRs found; skipping initial admin bootstrap");
        return Ok(false);
    }

    // 1. Create `akuma-credentials/user-admin` Secret without overwriting an existing one.
    let phc = tokio::task::spawn_blocking(|| hash_password(DEFAULT_ADMIN_PASSWORD)).await??;
    let secret = build_credential_secret(DEFAULT_ADMIN_USERNAME, &phc)?;
    let secrets_api: Api<Secret> = Api::namespaced(client.clone(), CREDENTIALS_NAMESPACE);
    match secrets_api.create(&PostParams::default(), &secret).await {
        Ok(_) => {}
        Err(e) if is_already_exists(&e) => {
            tracing::info!(
                secret = "user-admin",
                namespace = CREDENTIALS_NAMESPACE,
                "existing credential Secret preserved during initial admin bootstrap"
            );
        }
        Err(e) => return Err(e.into()),
    }

    // 2. Create `Group/admins` containing `admin`, or add `admin` if the group already exists.
    let groups_api: Api<Group> = Api::all(client.clone());
    let admin_group = Group {
        metadata: ObjectMeta {
            name: Some(PLATFORM_ADMIN_GROUP.to_string()),
            ..Default::default()
        },
        spec: GroupSpec {
            display_name: Some("Platform Admins".to_string()),
            description: Some("Default platform administrator group".to_string()),
            members: vec![DEFAULT_ADMIN_USERNAME.to_string()],
        },
        status: None,
    };
    match groups_api
        .create(&PostParams::default(), &admin_group)
        .await
    {
        Ok(_) => {}
        Err(e) if is_already_exists(&e) => {
            let mut current = groups_api.get(PLATFORM_ADMIN_GROUP).await?;
            if !current
                .spec
                .members
                .iter()
                .any(|m| m == DEFAULT_ADMIN_USERNAME)
            {
                current
                    .spec
                    .members
                    .push(DEFAULT_ADMIN_USERNAME.to_string());
                let patch = json!({
                    "spec": {
                        "members": current.spec.members
                    }
                });
                groups_api
                    .patch(
                        PLATFORM_ADMIN_GROUP,
                        &PatchParams::default(),
                        &Patch::Merge(&patch),
                    )
                    .await?;
            }
        }
        Err(e) => return Err(e.into()),
    }

    // 3. Create `User/admin` LAST so partial failures above remain retryable.
    let admin_user = User {
        metadata: ObjectMeta {
            name: Some(DEFAULT_ADMIN_USERNAME.to_string()),
            ..Default::default()
        },
        spec: UserSpec {
            display_name: Some("Administrator".to_string()),
            email: None,
            disabled: false,
            credential_secret_ref: Some(credential_secret_ref(DEFAULT_ADMIN_USERNAME)?),
        },
        status: None,
    };
    match users_api.create(&PostParams::default(), &admin_user).await {
        Ok(_) => {
            tracing::warn!(
                username = DEFAULT_ADMIN_USERNAME,
                "bootstrapped initial platform admin with default password; rotate password immediately"
            );
            Ok(true)
        }
        Err(e) if is_already_exists(&e) => Ok(false),
        Err(e) => Err(e.into()),
    }
}

/// Runs all three leader startup jobs concurrently with independent retry loops so no single job
/// can block the others.
pub async fn run_all(client: Client, shutdown: watch::Receiver<bool>) {
    let psa_task = run_until_ok("platform-system-psa", shutdown.clone(), {
        let client = client.clone();
        move || {
            let client = client.clone();
            async move { reconcile_platform_system_psa(&client).await }
        }
    });

    let admin_task = run_until_ok("initial-admin-bootstrap", shutdown.clone(), {
        let client = client.clone();
        move || {
            let client = client.clone();
            async move { bootstrap_initial_admin_once(&client).await.map(|_| ()) }
        }
    });

    let cert_task = run_cert_loop(client, shutdown, CERT_RENEW_INTERVAL);

    tokio::join!(psa_task, admin_task, cert_task);
}

async fn run_until_ok<F, Fut>(name: &'static str, mut shutdown: watch::Receiver<bool>, mut op: F)
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<()>>,
{
    let mut backoff = INITIAL_RETRY_BACKOFF;
    loop {
        if *shutdown.borrow() {
            return;
        }
        match op().await {
            Ok(()) => {
                tracing::info!(task = name, "startup bootstrap task completed");
                return;
            }
            Err(error) => {
                tracing::warn!(task = name, %error, retry_secs = backoff.as_secs(), "startup bootstrap task failed; retrying");
                if sleep_or_shutdown(backoff, &mut shutdown).await {
                    return;
                }
                backoff = (backoff * 2).min(MAX_RETRY_BACKOFF);
            }
        }
    }
}

async fn run_cert_loop(
    client: Client,
    mut shutdown: watch::Receiver<bool>,
    renew_interval: Duration,
) {
    let mut backoff = INITIAL_RETRY_BACKOFF;
    loop {
        if *shutdown.borrow() {
            return;
        }
        match reconcile_certs_once(&client).await {
            Ok(()) => {
                tracing::info!("certificate bootstrap and APIService caBundle sync succeeded");
                backoff = INITIAL_RETRY_BACKOFF;
                if sleep_or_shutdown(renew_interval, &mut shutdown).await {
                    return;
                }
            }
            Err(error) => {
                tracing::warn!(%error, retry_secs = backoff.as_secs(), "certificate bootstrap failed; retrying");
                if sleep_or_shutdown(backoff, &mut shutdown).await {
                    return;
                }
                backoff = (backoff * 2).min(MAX_RETRY_BACKOFF);
            }
        }
    }
}

async fn sleep_or_shutdown(duration: Duration, shutdown: &mut watch::Receiver<bool>) -> bool {
    tokio::select! {
        _ = tokio::time::sleep(duration) => false,
        changed = shutdown.changed() => changed.is_err() || *shutdown.borrow(),
    }
}

fn is_already_exists(err: &kube::Error) -> bool {
    matches!(err, kube::Error::Api(resp) if resp.code == 409)
}
