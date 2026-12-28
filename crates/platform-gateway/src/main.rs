//! Multi-Tenant Local-Auth & Impersonating Kubernetes Console Gateway entrypoint.

use std::net::SocketAddr;
use std::sync::Arc;

use anyhow::{Context, Result};
use clap::Parser;
use platform_common::k8s::create_kube_client;
use platform_common::tracing_init::init_tracing;
use platform_gateway::audit::TracingAuditSink;
use platform_gateway::backend::{kube_backend_arc, spawn_watchers};
use platform_gateway::build_router;
use platform_gateway::cache::GatewayCache;
use platform_gateway::clock::SystemClock;
use platform_gateway::config::{GatewayConfig, OriginAllowlist};
use platform_gateway::state::AppState;
use platform_gateway::ws_registry::WsRegistry;
use tokio::net::TcpListener;

#[tokio::main]
async fn main() -> Result<()> {
    init_tracing("platform_gateway=info,info");
    let config = GatewayConfig::parse();
    let origins = OriginAllowlist::from_strings(&config.allowed_origins)
        .context("failed to parse allowed origins")?;

    let client = create_kube_client().await?;
    let cache = GatewayCache::new();
    let ws_registry = WsRegistry::new();
    let _watcher_handles = spawn_watchers(client.clone(), cache.clone(), ws_registry.clone());

    let backend = kube_backend_arc(client);
    let listen_addr = config.listen_addr;
    let state = AppState::new(
        config,
        origins,
        Arc::new(SystemClock),
        cache,
        backend.clone(),
        backend,
        Arc::new(TracingAuditSink),
        ws_registry,
    );

    let router = build_router(state);
    let listener = TcpListener::bind(listen_addr)
        .await
        .with_context(|| format!("failed to bind gateway listener on {listen_addr}"))?;
    tracing::info!(%listen_addr, "platform-gateway listening");

    axum::serve(
        listener,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    .context("gateway HTTP server exited with error")?;

    Ok(())
}
