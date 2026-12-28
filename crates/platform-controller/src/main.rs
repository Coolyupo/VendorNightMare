//! Platform Controller entrypoint. Runs the Helm Catalog reconcilers (`task-005`); the
//! Tenant/IAM/Session reconcilers and `admin`/`admin` bootstrap are added in `task-006`.

mod reconcilers;

use anyhow::Result;
use platform_common::k8s::create_kube_client;
use platform_common::tracing_init::init_tracing;
use reconcilers::catalog;

#[tokio::main]
async fn main() -> Result<()> {
    init_tracing("platform_controller=info,info");
    let client = create_kube_client().await?;
    tracing::info!("platform-controller starting");
    catalog::run(client, catalog::CatalogConfig::from_env()).await
}
