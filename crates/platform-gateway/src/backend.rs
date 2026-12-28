use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use axum::body::Body as AxumBody;
use futures_util::TryStreamExt;
use http::header::{self, HeaderValue};
use http::{HeaderMap, Request, Response, StatusCode};
use http_body_util::BodyExt;
use hyper_util::rt::TokioIo;
use k8s_openapi::api::core::v1::Secret;
use kube::api::{DeleteParams, PostParams};
use kube::client::Body as KubeBody;
use kube::runtime::watcher::{self, Event as WatcherEvent};
use kube::{Api, Client};
use platform_api_types::{Group, Session, User, CREDENTIALS_NAMESPACE, PLATFORM_SYSTEM_NAMESPACE};
use thiserror::Error;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::handshake::client::generate_key;
use tokio_tungstenite::tungstenite::handshake::derive_accept_key;
use tokio_tungstenite::tungstenite::protocol::Role;
use tokio_tungstenite::WebSocketStream;

use crate::cache::{is_user_disabled, GatewayCache};
use crate::ws_registry::{RevokeReason, WsRegistry};

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Marker trait for type-erased async streams used by upstream WebSocket connections.
pub trait AsyncReadWrite: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> AsyncReadWrite for T {}

pub type BoxedIo = Box<dyn AsyncReadWrite>;
pub type UpstreamWsStream = WebSocketStream<BoxedIo>;

/// Established upstream WebSocket connection along with the negotiated subprotocol.
pub struct UpstreamWsConnection {
    pub protocol: String,
    pub stream: UpstreamWsStream,
}

#[derive(Debug, Error)]
pub enum StoreError {
    #[error("kubernetes API error: {0}")]
    Api(String),
}

#[derive(Debug, Error)]
pub enum UpstreamError {
    #[error("upstream request failed: {0}")]
    Transport(String),
    #[error("request body exceeds limit")]
    BodyTooLarge,
    #[error("upstream rejected WebSocket upgrade with status {status}")]
    WsRejected {
        status: StatusCode,
        headers: HeaderMap,
        body: Vec<u8>,
    },
    #[error("upstream WebSocket upgrade protocol error: {0}")]
    WsProtocol(String),
}

/// Abstract Kubernetes data access for IAM credentials and Session CRs.
pub trait KubeStore: Send + Sync + 'static {
    fn get_user(&self, username: &str) -> BoxFuture<'_, Result<Option<User>, StoreError>>;

    /// Reads a credential Secret strictly from `akuma-credentials`.
    fn get_credential_secret(
        &self,
        secret_name: &str,
    ) -> BoxFuture<'_, Result<Option<Secret>, StoreError>>;

    /// Direct GET of a `Session` CR in `platform-system` (used on cache miss).
    fn get_session(&self, session_hash: &str)
        -> BoxFuture<'_, Result<Option<Session>, StoreError>>;

    /// Creates a `Session` CR in `platform-system`.
    fn create_session(&self, session: &Session) -> BoxFuture<'_, Result<(), StoreError>>;

    /// Deletes a `Session` CR in `platform-system` (NotFound treated as Ok).
    fn delete_session(&self, session_hash: &str) -> BoxFuture<'_, Result<(), StoreError>>;
}

/// Abstract upstream proxy to the fixed local `kube-apiserver`.
pub trait UpstreamProxy: Send + Sync + 'static {
    fn send_http(
        &self,
        req: Request<AxumBody>,
        max_request_body_bytes: usize,
    ) -> BoxFuture<'_, Result<Response<AxumBody>, UpstreamError>>;

    fn connect_ws(
        &self,
        req: Request<()>,
        subprotocols: &[String],
    ) -> BoxFuture<'_, Result<UpstreamWsConnection, UpstreamError>>;
}

/// Production Kubernetes backend backed by `kube::Client` (trusted in-cluster / kubeconfig
/// API server address, CA, and ServiceAccount credentials).
#[derive(Clone)]
pub struct KubeBackend {
    client: Client,
}

impl KubeBackend {
    pub fn new(client: Client) -> Self {
        Self { client }
    }

    pub fn client(&self) -> &Client {
        &self.client
    }
}

fn is_not_found(err: &kube::Error) -> bool {
    matches!(err, kube::Error::Api(resp) if resp.is_not_found())
}

impl KubeStore for KubeBackend {
    fn get_user(&self, username: &str) -> BoxFuture<'_, Result<Option<User>, StoreError>> {
        let username = username.to_string();
        Box::pin(async move {
            let api: Api<User> = Api::all(self.client.clone());
            match api.get(&username).await {
                Ok(u) => Ok(Some(u)),
                Err(e) if is_not_found(&e) => Ok(None),
                Err(e) => Err(StoreError::Api(e.to_string())),
            }
        })
    }

    fn get_credential_secret(
        &self,
        secret_name: &str,
    ) -> BoxFuture<'_, Result<Option<Secret>, StoreError>> {
        let secret_name = secret_name.to_string();
        Box::pin(async move {
            let api: Api<Secret> = Api::namespaced(self.client.clone(), CREDENTIALS_NAMESPACE);
            match api.get(&secret_name).await {
                Ok(s) => Ok(Some(s)),
                Err(e) if is_not_found(&e) => Ok(None),
                Err(e) => Err(StoreError::Api(e.to_string())),
            }
        })
    }

    fn get_session(
        &self,
        session_hash: &str,
    ) -> BoxFuture<'_, Result<Option<Session>, StoreError>> {
        let session_hash = session_hash.to_string();
        Box::pin(async move {
            let api: Api<Session> = Api::namespaced(self.client.clone(), PLATFORM_SYSTEM_NAMESPACE);
            match api.get(&session_hash).await {
                Ok(s) => Ok(Some(s)),
                Err(e) if is_not_found(&e) => Ok(None),
                Err(e) => Err(StoreError::Api(e.to_string())),
            }
        })
    }

    fn create_session(&self, session: &Session) -> BoxFuture<'_, Result<(), StoreError>> {
        let session = session.clone();
        Box::pin(async move {
            let api: Api<Session> = Api::namespaced(self.client.clone(), PLATFORM_SYSTEM_NAMESPACE);
            api.create(&PostParams::default(), &session)
                .await
                .map(|_| ())
                .map_err(|e| StoreError::Api(e.to_string()))
        })
    }

    fn delete_session(&self, session_hash: &str) -> BoxFuture<'_, Result<(), StoreError>> {
        let session_hash = session_hash.to_string();
        Box::pin(async move {
            let api: Api<Session> = Api::namespaced(self.client.clone(), PLATFORM_SYSTEM_NAMESPACE);
            match api.delete(&session_hash, &DeleteParams::default()).await {
                Ok(_) => Ok(()),
                Err(e) if is_not_found(&e) => Ok(()),
                Err(e) => Err(StoreError::Api(e.to_string())),
            }
        })
    }
}

impl UpstreamProxy for KubeBackend {
    fn send_http(
        &self,
        req: Request<AxumBody>,
        max_request_body_bytes: usize,
    ) -> BoxFuture<'_, Result<Response<AxumBody>, UpstreamError>> {
        Box::pin(async move {
            let (parts, body) = req.into_parts();
            let bytes = collect_body_bounded(body, max_request_body_bytes).await?;

            let mut upstream_req = Request::builder()
                .method(parts.method)
                .uri(parts.uri)
                .body(KubeBody::from(bytes))
                .map_err(|e| UpstreamError::Transport(e.to_string()))?;
            *upstream_req.headers_mut() = parts.headers;

            let resp = self
                .client
                .send(upstream_req)
                .await
                .map_err(|e| UpstreamError::Transport(e.to_string()))?;

            let (resp_parts, resp_body) = resp.into_parts();
            let mut out = Response::new(AxumBody::new(resp_body));
            *out.status_mut() = resp_parts.status;
            *out.headers_mut() = resp_parts.headers;
            Ok(out)
        })
    }

    fn connect_ws(
        &self,
        req: Request<()>,
        subprotocols: &[String],
    ) -> BoxFuture<'_, Result<UpstreamWsConnection, UpstreamError>> {
        let subprotocols = subprotocols.to_vec();
        Box::pin(async move {
            let (mut parts, ()) = req.into_parts();
            let key = generate_key();

            parts
                .headers
                .insert(header::CONNECTION, HeaderValue::from_static("Upgrade"));
            parts
                .headers
                .insert(header::UPGRADE, HeaderValue::from_static("websocket"));
            parts.headers.insert(
                header::SEC_WEBSOCKET_VERSION,
                HeaderValue::from_static("13"),
            );
            parts.headers.insert(
                header::SEC_WEBSOCKET_KEY,
                HeaderValue::from_str(&key)
                    .map_err(|e| UpstreamError::WsProtocol(e.to_string()))?,
            );
            if !subprotocols.is_empty() {
                let csv = subprotocols.join(", ");
                parts.headers.insert(
                    header::SEC_WEBSOCKET_PROTOCOL,
                    HeaderValue::from_str(&csv)
                        .map_err(|e| UpstreamError::WsProtocol(e.to_string()))?,
                );
            }

            let upstream_req = Request::from_parts(parts, KubeBody::empty());
            let resp = self
                .client
                .send(upstream_req)
                .await
                .map_err(|e| UpstreamError::Transport(e.to_string()))?;

            if resp.status() != StatusCode::SWITCHING_PROTOCOLS {
                let status = resp.status();
                let headers = resp.headers().clone();
                let body = resp
                    .into_body()
                    .collect_bytes()
                    .await
                    .map(|b| b.to_vec())
                    .unwrap_or_default();
                return Err(UpstreamError::WsRejected {
                    status,
                    headers,
                    body,
                });
            }

            let selected_protocol = verify_ws_upgrade_headers(resp.headers(), &key, &subprotocols)?;
            let upgraded = hyper::upgrade::on(resp)
                .await
                .map_err(|e| UpstreamError::WsProtocol(format!("upgrade failed: {e}")))?;

            let io: BoxedIo = Box::new(TokioIo::new(upgraded));
            let stream = WebSocketStream::from_raw_socket(io, Role::Client, None).await;
            Ok(UpstreamWsConnection {
                protocol: selected_protocol,
                stream,
            })
        })
    }
}

/// Verifies RFC 6455 HTTP 101 response headers and selected Kubernetes subprotocol.
pub fn verify_ws_upgrade_headers(
    headers: &HeaderMap,
    key: &str,
    offered_subprotocols: &[String],
) -> Result<String, UpstreamError> {
    let upgrade_ok = headers
        .get(header::UPGRADE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false);
    if !upgrade_ok {
        return Err(UpstreamError::WsProtocol(
            "missing or invalid Upgrade header".to_string(),
        ));
    }

    let conn_ok = headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .any(|s| {
            s.split(',')
                .any(|part| part.trim().eq_ignore_ascii_case("upgrade"))
        });
    if !conn_ok {
        return Err(UpstreamError::WsProtocol(
            "missing or invalid Connection header".to_string(),
        ));
    }

    let expected_accept = derive_accept_key(key.as_bytes());
    let accept_ok = headers
        .get(header::SEC_WEBSOCKET_ACCEPT)
        .and_then(|v| v.to_str().ok())
        .map(|s| s == expected_accept)
        .unwrap_or(false);
    if !accept_ok {
        return Err(UpstreamError::WsProtocol(
            "Sec-WebSocket-Accept mismatch".to_string(),
        ));
    }

    let selected = headers
        .get(header::SEC_WEBSOCKET_PROTOCOL)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .unwrap_or("");
    if selected.is_empty() || !offered_subprotocols.iter().any(|p| p == selected) {
        return Err(UpstreamError::WsProtocol(format!(
            "unsupported or missing Sec-WebSocket-Protocol '{selected}'"
        )));
    }

    Ok(selected.to_string())
}

/// Collects an HTTP request body up to `max_bytes`, failing with `UpstreamError::BodyTooLarge`
/// if exceeded.
pub async fn collect_body_bounded(
    body: AxumBody,
    max_bytes: usize,
) -> Result<bytes::Bytes, UpstreamError> {
    let limited = http_body_util::Limited::new(body, max_bytes);
    let collected = limited.collect().await.map_err(|e| {
        if e.downcast_ref::<http_body_util::LengthLimitError>()
            .is_some()
        {
            UpstreamError::BodyTooLarge
        } else {
            UpstreamError::Transport(e.to_string())
        }
    })?;
    Ok(collected.to_bytes())
}

/// Applies a single `Session` watcher event to `cache` and immediately revokes any active
/// WebSocket connections whose Session was deleted or disappeared across a relist (S7).
pub fn handle_session_watcher_event(
    event: WatcherEvent<Session>,
    staging: &mut HashMap<String, Session>,
    cache: &GatewayCache,
    ws_registry: &WsRegistry,
) {
    match event {
        WatcherEvent::Init => {
            staging.clear();
        }
        WatcherEvent::InitApply(session) => {
            if let Some(name) = session.metadata.name.clone() {
                staging.insert(name, session);
            }
        }
        WatcherEvent::InitDone => {
            let new_snapshot = std::mem::take(staging);
            let active_ws_sessions = ws_registry.active_session_hashes();
            let removed_cached = cache.replace_sessions(new_snapshot.clone());
            for hash in removed_cached {
                ws_registry.revoke_session(&hash, RevokeReason::SessionDeleted);
            }
            for hash in active_ws_sessions {
                if !new_snapshot.contains_key(&hash) {
                    ws_registry.revoke_session(&hash, RevokeReason::SessionDeleted);
                }
            }
        }
        WatcherEvent::Apply(session) => {
            cache.apply_session(session);
        }
        WatcherEvent::Delete(session) => {
            if let Some(hash) = session.metadata.name.as_deref() {
                cache.delete_session(hash);
                ws_registry.revoke_session(hash, RevokeReason::SessionDeleted);
            }
        }
    }
}

/// Applies a single `User` watcher event to `cache` and revokes active WS sessions if a user
/// becomes disabled or is deleted.
pub fn handle_user_watcher_event(
    event: WatcherEvent<User>,
    staging: &mut HashMap<String, User>,
    cache: &GatewayCache,
    ws_registry: &WsRegistry,
) {
    match event {
        WatcherEvent::Init => {
            staging.clear();
        }
        WatcherEvent::InitApply(user) => {
            if let Some(name) = user.metadata.name.clone() {
                staging.insert(name, user);
            }
        }
        WatcherEvent::InitDone => {
            let new_snapshot = std::mem::take(staging);
            for (name, user) in &new_snapshot {
                if is_user_disabled(user) {
                    for hash in cache.session_hashes_for_user(name) {
                        ws_registry.revoke_session(&hash, RevokeReason::UserDisabled);
                    }
                }
            }
            cache.replace_users(new_snapshot);
        }
        WatcherEvent::Apply(user) => {
            if is_user_disabled(&user) {
                if let Some(name) = user.metadata.name.as_deref() {
                    for hash in cache.session_hashes_for_user(name) {
                        ws_registry.revoke_session(&hash, RevokeReason::UserDisabled);
                    }
                }
            }
            cache.apply_user(user);
        }
        WatcherEvent::Delete(user) => {
            if let Some(name) = user.metadata.name.as_deref() {
                for hash in cache.session_hashes_for_user(name) {
                    ws_registry.revoke_session(&hash, RevokeReason::UserDisabled);
                }
                cache.delete_user(name);
            }
        }
    }
}

/// Applies a single `Group` watcher event to `cache`.
pub fn handle_group_watcher_event(
    event: WatcherEvent<Group>,
    staging: &mut HashMap<String, Group>,
    cache: &GatewayCache,
) {
    match event {
        WatcherEvent::Init => {
            staging.clear();
        }
        WatcherEvent::InitApply(group) => {
            if let Some(name) = group.metadata.name.clone() {
                staging.insert(name, group);
            }
        }
        WatcherEvent::InitDone => {
            cache.replace_groups(std::mem::take(staging));
        }
        WatcherEvent::Apply(group) => {
            cache.apply_group(group);
        }
        WatcherEvent::Delete(group) => {
            if let Some(name) = group.metadata.name.as_deref() {
                cache.delete_group(name);
            }
        }
    }
}

/// Spawns cluster watchers for `User` and `Group` and a `platform-system` watcher for `Session`.
pub fn spawn_watchers(
    client: Client,
    cache: GatewayCache,
    ws_registry: WsRegistry,
) -> Vec<JoinHandle<()>> {
    let user_handle = {
        let client = client.clone();
        let cache = cache.clone();
        let ws_registry = ws_registry.clone();
        tokio::spawn(async move {
            let api: Api<User> = Api::all(client);
            let mut stream = Box::pin(watcher::watcher(api, watcher::Config::default()));
            let mut staging = HashMap::new();
            loop {
                match stream.try_next().await {
                    Ok(Some(ev)) => {
                        handle_user_watcher_event(ev, &mut staging, &cache, &ws_registry);
                    }
                    Ok(None) => break,
                    Err(e) => {
                        tracing::warn!(error = %e, "User watcher error; retrying");
                    }
                }
            }
        })
    };

    let group_handle = {
        let client = client.clone();
        let cache = cache.clone();
        tokio::spawn(async move {
            let api: Api<Group> = Api::all(client);
            let mut stream = Box::pin(watcher::watcher(api, watcher::Config::default()));
            let mut staging = HashMap::new();
            loop {
                match stream.try_next().await {
                    Ok(Some(ev)) => {
                        handle_group_watcher_event(ev, &mut staging, &cache);
                    }
                    Ok(None) => break,
                    Err(e) => {
                        tracing::warn!(error = %e, "Group watcher error; retrying");
                    }
                }
            }
        })
    };

    let session_handle = {
        let client = client.clone();
        let cache = cache.clone();
        let ws_registry = ws_registry.clone();
        tokio::spawn(async move {
            let api: Api<Session> = Api::namespaced(client, PLATFORM_SYSTEM_NAMESPACE);
            let mut stream = Box::pin(watcher::watcher(api, watcher::Config::default()));
            let mut staging = HashMap::new();
            loop {
                match stream.try_next().await {
                    Ok(Some(ev)) => {
                        handle_session_watcher_event(ev, &mut staging, &cache, &ws_registry);
                    }
                    Ok(None) => break,
                    Err(e) => {
                        tracing::warn!(error = %e, "Session watcher error; retrying");
                    }
                }
            }
        })
    };

    vec![user_handle, group_handle, session_handle]
}

/// Convenience helper for wrapping a production `KubeBackend` as shared trait objects.
pub fn kube_backend_arc(client: Client) -> Arc<KubeBackend> {
    Arc::new(KubeBackend::new(client))
}
