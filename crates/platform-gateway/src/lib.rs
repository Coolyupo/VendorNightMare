//! Multi-Tenant Local-Auth & Impersonating Kubernetes Console Gateway (`task-003`).

pub mod audit;
pub mod auth;
pub mod backend;
pub mod cache;
pub mod clock;
pub mod config;
pub mod proxy;
pub mod rate_limit;
pub mod security;
pub mod state;
pub mod ws_exec;
pub mod ws_registry;
pub mod ws_watch;

use axum::extract::{DefaultBodyLimit, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get, post};
use axum::Router;
use http::StatusCode;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

use crate::state::AppState;

async fn healthz() -> &'static str {
    "ok"
}

async fn readyz(State(state): State<AppState>) -> Response {
    if state.cache.is_ready() {
        (StatusCode::OK, "ok").into_response()
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, "not ready").into_response()
    }
}

/// Builds the production Axum router wired to `state`.
pub fn build_router(state: AppState) -> Router {
    let static_dir = state.config.static_dir.clone();

    let mut router = Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/auth/providers", get(auth::providers))
        .route(
            "/auth/login",
            post(auth::login).layer(DefaultBodyLimit::max(auth::MAX_LOGIN_BODY_BYTES)),
        )
        .route("/auth/session", get(auth::session))
        .route("/auth/logout", post(auth::logout))
        .route("/ws/watch", get(ws_watch::handle_watch_ws))
        .route("/k8s/clusters/local", any(proxy::handle_k8s_proxy))
        .route("/k8s/clusters/local/{*path}", any(proxy::handle_k8s_proxy))
        .with_state(state);

    if let Some(dir) = static_dir.filter(|p| p.is_dir()) {
        let index = dir.join("index.html");
        if index.is_file() {
            router = router.fallback_service(ServeDir::new(dir).fallback(ServeFile::new(index)));
        } else {
            router = router.fallback_service(ServeDir::new(dir));
        }
    }

    router.layer(TraceLayer::new_for_http())
}

#[cfg(test)]
mod tests;
