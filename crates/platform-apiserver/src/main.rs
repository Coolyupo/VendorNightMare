//! Rust Aggregated API Server skeleton (D4). Full Aggregation Layer implementation (`projects`,
//! `me`, `passwordchanges`, optional-mTLS probes) is implemented in `task-002`.

use anyhow::Result;
use axum::routing::get;
use axum::Router;
use platform_common::tracing_init::init_tracing;

fn skeleton_router() -> Router {
    Router::new().route("/healthz", get(|| async { "ok" }))
}

#[tokio::main]
async fn main() -> Result<()> {
    init_tracing("platform_apiserver=info,info");
    let _router = skeleton_router();
    tracing::info!("platform-apiserver skeleton initialized (handlers added in task-002)");
    Ok(())
}
