//! Platform Controller skeleton (D4). Full Tenant/IAM/Session reconcilers and `admin`/`admin`
//! bootstrap are implemented in `task-006`, and Helm Catalog reconciliation in `task-005`.

use anyhow::Result;
use platform_common::tracing_init::init_tracing;

#[tokio::main]
async fn main() -> Result<()> {
    init_tracing("platform_controller=info,info");
    tracing::info!(
        "platform-controller skeleton initialized (reconcilers added in task-006/task-005)"
    );
    Ok(())
}
