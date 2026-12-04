//! Kubernetes client construction helpers.

use anyhow::{Context, Result};
use kube::{Client, Config};

/// Creates a `kube::Client` using in-cluster configuration when running inside Kubernetes
/// or local kubeconfig (`KUBECONFIG` / `~/.kube/config`) during development.
pub async fn create_kube_client() -> Result<Client> {
    let config = Config::infer()
        .await
        .context("failed to infer Kubernetes client configuration")?;
    Client::try_from(config).context("failed to build Kubernetes client")
}
