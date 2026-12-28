use crate::{authn::Headers, Backend};
use anyhow::{Context, Result};
use axum::{http::StatusCode, routing::get, Router};
use hyper_util::{
    rt::{TokioExecutor, TokioIo},
    server::conn::auto::Builder,
    service::TowerToHyperService,
};
use k8s_openapi::api::core::v1::ConfigMap;
use kube::{Api, Client};
use rustls::{server::WebPkiClientVerifier, RootCertStore, ServerConfig};
use std::{future::IntoFuture, path::PathBuf, sync::Arc, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpListener,
    sync::watch,
    time::timeout,
};
use tokio_rustls::TlsAcceptor;
use x509_parser::prelude::*;
pub fn health(ready: bool) -> Router {
    Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route(
            "/readyz",
            get(move || async move {
                if ready {
                    StatusCode::OK
                } else {
                    StatusCode::SERVICE_UNAVAILABLE
                }
            }),
        )
}
#[derive(Clone)]
pub struct Snapshot {
    tls: TlsAcceptor,
    headers: Option<Headers>,
}
impl Snapshot {
    pub fn new(cert: &[u8], key: &[u8], cm: Option<&ConfigMap>) -> Result<Self> {
        let builder = ServerConfig::builder();
        let (builder, headers) = if let Some(cm) = cm {
            let headers = Headers::parse(cm)?;
            let ca = cm
                .data
                .as_ref()
                .and_then(|d| d.get("requestheader-client-ca-file"))
                .context("missing front-proxy CA")?;
            let mut roots = RootCertStore::empty();
            for der in rustls_pemfile::certs(&mut ca.as_bytes()) {
                roots.add(der?)?
            }
            let verifier = WebPkiClientVerifier::builder(Arc::new(roots))
                .allow_unauthenticated()
                .build()?;
            (builder.with_client_cert_verifier(verifier), Some(headers))
        } else {
            (builder.with_no_client_auth(), None)
        };
        let mut config = builder.with_single_cert(
            rustls_pemfile::certs(&mut &*cert).collect::<std::io::Result<_>>()?,
            rustls_pemfile::private_key(&mut &*key)?.context("missing serving key")?,
        )?;
        config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
        Ok(Self {
            tls: Arc::new(config).into(),
            headers,
        })
    }
    pub async fn serve<I: AsyncRead + AsyncWrite + Unpin + Send + 'static>(
        &self,
        io: I,
        db: Backend,
    ) -> Result<()> {
        let stream = timeout(Duration::from_secs(10), self.tls.accept(io)).await??;
        let cn = stream
            .get_ref()
            .1
            .peer_certificates()
            .and_then(|c| c.first())
            .and_then(|c| X509Certificate::from_der(c).ok())
            .map(|(_, cert)| {
                cert.subject()
                    .iter_common_name()
                    .next()
                    .and_then(|cn| cn.as_str().ok())
                    .unwrap_or_default()
                    .to_owned()
            });
        let app = match &self.headers {
            Some(h) => crate::router(db, h.clone(), cn),
            None => {
                health(false).fallback(|| async { crate::error::Error(StatusCode::UNAUTHORIZED) })
            }
        };
        Builder::new(TokioExecutor::new())
            .serve_connection(TokioIo::new(stream), TowerToHyperService::new(app))
            .await
            .map_err(anyhow::Error::from_boxed)
    }
}
pub async fn run(client: Client, dir: PathBuf, port: u16, health_port: u16) -> Result<()> {
    let listener = TcpListener::bind(("0.0.0.0", port)).await?;
    let probes = TcpListener::bind(("0.0.0.0", health_port)).await?;
    let (tx, rx) = watch::channel::<Option<Snapshot>>(None);
    let (policy_tx, policy_rx) = watch::channel(());
    let ready = rx.clone();
    let app = Router::new()
        .route("/healthz", get(|| async { "ok" }))
        .route(
            "/readyz",
            get(move || {
                let valid = ready.borrow().as_ref().is_some_and(|s| s.headers.is_some());
                async move {
                    if valid {
                        StatusCode::OK
                    } else {
                        StatusCode::SERVICE_UNAVAILABLE
                    }
                }
            }),
        );
    let api = Api::<ConfigMap>::namespaced(client.clone(), "kube-system");
    tokio::spawn(async move {
        let mut saved = None;
        let mut refresh = true;
        loop {
            let candidate = if refresh || saved.is_none() {
                match api.get("extension-apiserver-authentication").await {
                    Ok(cm) => Some(cm),
                    Err(_) => {
                        tracing::warn!("requestheader configuration unavailable");
                        saved.clone()
                    }
                }
            } else {
                saved.clone()
            };
            refresh = !refresh;
            let load = async {
                let cert = tokio::fs::read(dir.join("tls.crt")).await?;
                let key = tokio::fs::read(dir.join("tls.key")).await?;
                match Snapshot::new(&cert, &key, candidate.as_ref()) {
                    Ok(s) => Ok((s, candidate)),
                    Err(e) if tx.borrow().as_ref().is_none_or(|s| s.headers.is_none()) => {
                        tracing::warn!("requestheader or serving configuration invalid");
                        Ok((Snapshot::new(&cert, &key, None).context(e)?, None))
                    }
                    Err(e) => Err(e),
                }
            }
            .await;
            match load {
                Ok((s, cm)) => {
                    let policy_changed = saved.as_ref().and_then(|c: &ConfigMap| c.data.as_ref())
                        != cm.as_ref().and_then(|c| c.data.as_ref());
                    saved = cm;
                    tx.send_replace(Some(s));
                    if policy_changed {
                        policy_tx.send_replace(());
                    }
                }
                Err(_) => tracing::warn!("TLS configuration reload failed"),
            }
            tokio::time::sleep(Duration::from_secs(30)).await;
        }
    });
    let db = Backend::new(client);
    tokio::select! {
        result = axum::serve(probes, app).into_future() => result?,
        result = accept_connections(listener, rx, policy_rx, db) => result?,
    }
    Ok(())
}

async fn accept_connections(
    listener: TcpListener,
    config: watch::Receiver<Option<Snapshot>>,
    policy: watch::Receiver<()>,
    db: Backend,
) -> std::io::Result<()> {
    loop {
        let (stream, _) = listener.accept().await?;
        // Subscribe before reading the snapshot so an old connection cannot miss a trust update.
        let mut policy = policy.clone();
        policy.borrow_and_update();
        if let Some(snapshot) = config.borrow().clone() {
            let db = db.clone();
            tokio::spawn(async move {
                tokio::select! {
                    result = snapshot.serve(stream, db) => {
                        if result.is_err() { tracing::debug!("TLS connection closed with error"); }
                    }
                    _ = policy.changed() => {}
                }
            });
        }
    }
}
