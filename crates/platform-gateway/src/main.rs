//! Multi-Tenant Auth & Impersonating Console Gateway skeleton (D4). Full local auth, Session
//! management, proxy security guards, and WebSocket multiplexing are implemented in `task-003`.

use anyhow::Result;
use axum::routing::get;
use axum::Router;
use platform_common::tracing_init::init_tracing;
use tower_http::trace::TraceLayer;

fn skeleton_router() -> Router {
    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .layer(TraceLayer::new_for_http())
}

#[tokio::main]
async fn main() -> Result<()> {
    init_tracing("platform_gateway=info,info");
    let _router = skeleton_router();
    tracing::info!("platform-gateway skeleton initialized (auth & proxy added in task-003)");
    Ok(())
}
