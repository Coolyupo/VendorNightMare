//! Platform Controller entrypoint (`task-005` + `task-006`).
//!
//! Starts the `/healthz` and `/readyz` HTTP probe server (port 8081), acquires the
//! `platform-system/platform-controller` leader Lease, and runs bootstrap jobs together with
//! the Namespace, Tenant, Identity/Session, and Catalog reconcilers on the active leader.

mod bootstrap;
mod leader;
mod reconcilers;

#[cfg(test)]
mod testing;

use std::net::SocketAddr;
use std::time::Duration;

use anyhow::{anyhow, Context, Result};
use axum::routing::get;
use axum::Router;
use leader::{LeaderConfig, LeaderElector};
use platform_common::k8s::create_kube_client;
use platform_common::tracing_init::init_tracing;
use reconcilers::{catalog, identity, namespace, tenant, wait_for_shutdown};
use tokio::net::TcpListener;
use tokio::signal::unix::{signal, SignalKind};
use tokio::sync::{oneshot, watch};

const DEFAULT_HEALTH_PORT: u16 = 8081;
/// Graceful drain cap below the 30 s Deployment `terminationGracePeriodSeconds`.
const SHUTDOWN_DRAIN_CAP: Duration = Duration::from_secs(25);

fn health_router() -> Router {
    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route("/readyz", get(|| async { "ok" }))
}

fn health_port_from_env() -> u16 {
    std::env::var("HEALTH_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_HEALTH_PORT)
}

#[tokio::main]
async fn main() -> Result<()> {
    init_tracing("platform_controller=info,info");

    let client = create_kube_client().await?;
    let leader_cfg = LeaderConfig::from_env();
    let health_port = health_port_from_env();
    let health_addr = SocketAddr::from(([0, 0, 0, 0], health_port));

    let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
    let mut sigterm = signal(SignalKind::terminate())?;
    tokio::spawn(async move {
        tokio::select! {
            _ = sigterm.recv() => tracing::info!("received SIGTERM; initiating graceful shutdown"),
            _ = tokio::signal::ctrl_c() => tracing::info!("received SIGINT; initiating graceful shutdown"),
        }
        let _ = shutdown_tx.send(true);
    });

    // Health server stays ready on both standby and leader replicas so rolling updates never stall.
    let listener = TcpListener::bind(health_addr)
        .await
        .with_context(|| format!("failed to bind health listener on {health_addr}"))?;
    let health_shutdown = shutdown_rx.clone();
    let health_handle = tokio::spawn(async move {
        if let Err(error) = axum::serve(listener, health_router())
            .with_graceful_shutdown(wait_for_shutdown(health_shutdown))
            .await
        {
            tracing::error!(%error, "health probe server exited with error");
        }
    });

    tracing::info!(
        holder = %leader_cfg.holder_identity,
        %health_addr,
        "platform-controller starting leader election"
    );

    let elector = LeaderElector::new(client.clone(), leader_cfg);
    let Some((lease, acquired_at)) = elector.acquire(&mut shutdown_rx).await? else {
        tracing::info!("shutdown received while standby; exiting cleanly");
        let _ = health_handle.await;
        return Ok(());
    };

    // Keep renewing the Lease throughout reconciler draining; only release after drain finishes.
    let (lease_stop_tx, lease_stop_rx) = watch::channel(false);
    let (lost_tx, lost_rx) = oneshot::channel();
    let renew_handle = elector
        .clone()
        .spawn_renew_loop(lease, acquired_at, lease_stop_rx, lost_tx);

    let work_shutdown = shutdown_rx.clone();
    let work = async {
        let bootstrap_fut = bootstrap::run_all(client.clone(), work_shutdown.clone());
        let ns_fut = namespace::run(client.clone(), work_shutdown.clone());
        let tenant_fut = tenant::run(client.clone(), work_shutdown.clone());
        let id_fut = identity::run(client.clone(), work_shutdown.clone());
        let catalog_fut = async {
            if let Err(error) =
                catalog::run(client.clone(), catalog::CatalogConfig::from_env()).await
            {
                tracing::error!(%error, "catalog reconciler exited with error");
            }
        };
        tokio::join!(bootstrap_fut, ns_fut, tenant_fut, id_fut, catalog_fut);
    };

    let drain_deadline = async {
        wait_for_shutdown(shutdown_rx.clone()).await;
        tokio::time::sleep(SHUTDOWN_DRAIN_CAP).await;
    };

    let lost_leadership = tokio::select! {
        biased;
        _ = lost_rx => true,
        () = work => false,
        () = drain_deadline => {
            tracing::warn!("reconcilers did not drain before deadline; releasing lease");
            false
        }
    };

    if lost_leadership {
        return Err(anyhow!("lost leader election lease; exiting non-zero"));
    }

    let _ = lease_stop_tx.send(true);
    if let Ok(Some(latest_lease)) = renew_handle.await {
        elector.release(latest_lease).await;
    }
    let _ = health_handle.await;
    Ok(())
}
