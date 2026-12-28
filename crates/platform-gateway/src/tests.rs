use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration as StdDuration;

use axum::body::Body as AxumBody;
use axum::Router;
use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use http::header::{self, HeaderValue};
use http::{HeaderMap, Method, Request, Response, StatusCode};
use http_body_util::BodyExt;
use hyper_util::rt::TokioIo;
use k8s_openapi::api::core::v1::Secret;
use k8s_openapi::apimachinery::pkg::apis::meta::v1::ObjectMeta;
use kube::runtime::watcher::Event as WatcherEvent;
use platform_api_types::{Group, GroupSpec, Session, User, UserPhase, UserSpec, UserStatus};
use platform_common::identity::hash_session_token;
use platform_common::password::{build_credential_secret, hash_password};
use serde_json::{json, Value};
use time::{Duration, OffsetDateTime};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::protocol::Role;
use tokio_tungstenite::tungstenite::Message as TungMsg;
use tokio_tungstenite::WebSocketStream;
use tower::ServiceExt;

use crate::audit::{AuditOutcome, CapturingAuditSink};
use crate::auth::SessionResponse;
use crate::backend::{
    collect_body_bounded, handle_session_watcher_event, BoxFuture, BoxedIo, KubeStore, StoreError,
    UpstreamError, UpstreamProxy, UpstreamWsConnection,
};
use crate::build_router;
use crate::cache::GatewayCache;
use crate::clock::{Clock, ManualClock};
use crate::config::{GatewayConfig, OriginAllowlist};
use crate::rate_limit::LoginRateLimiter;
use crate::security::{derive_csrf_token, CSRF_HEADER_NAME};
use crate::state::AppState;
use crate::ws_registry::WsRegistry;
use crate::ws_watch::WatchServerMsg;

// ---------------------------------------------------------------------------
// Offline Test Harness (Mock KubeStore, Mock UpstreamProxy, Duplex WS Client)
// ---------------------------------------------------------------------------

#[derive(Default)]
struct MockStoreInner {
    users: HashMap<String, User>,
    secrets: HashMap<String, Secret>,
    sessions: HashMap<String, Session>,
    get_session_calls: usize,
}

#[derive(Clone, Default)]
struct MockKubeStore {
    inner: Arc<Mutex<MockStoreInner>>,
}

impl MockKubeStore {
    fn put_user(&self, user: User) {
        let name = user.metadata.name.clone().expect("user name");
        self.inner.lock().unwrap().users.insert(name, user);
    }

    fn put_secret(&self, secret: Secret) {
        let name = secret.metadata.name.clone().expect("secret name");
        self.inner.lock().unwrap().secrets.insert(name, secret);
    }

    fn get_stored_session(&self, hash: &str) -> Option<Session> {
        self.inner.lock().unwrap().sessions.get(hash).cloned()
    }

    fn stored_session_count(&self) -> usize {
        self.inner.lock().unwrap().sessions.len()
    }

    fn get_session_call_count(&self) -> usize {
        self.inner.lock().unwrap().get_session_calls
    }
}

impl KubeStore for MockKubeStore {
    fn get_user(&self, username: &str) -> BoxFuture<'_, Result<Option<User>, StoreError>> {
        let username = username.to_string();
        Box::pin(async move { Ok(self.inner.lock().unwrap().users.get(&username).cloned()) })
    }

    fn get_credential_secret(
        &self,
        secret_name: &str,
    ) -> BoxFuture<'_, Result<Option<Secret>, StoreError>> {
        let secret_name = secret_name.to_string();
        Box::pin(async move {
            Ok(self
                .inner
                .lock()
                .unwrap()
                .secrets
                .get(&secret_name)
                .cloned())
        })
    }

    fn get_session(
        &self,
        session_hash: &str,
    ) -> BoxFuture<'_, Result<Option<Session>, StoreError>> {
        let session_hash = session_hash.to_string();
        Box::pin(async move {
            let mut guard = self.inner.lock().unwrap();
            guard.get_session_calls += 1;
            Ok(guard.sessions.get(&session_hash).cloned())
        })
    }

    fn create_session(&self, session: &Session) -> BoxFuture<'_, Result<(), StoreError>> {
        let session = session.clone();
        Box::pin(async move {
            let name = session.metadata.name.clone().expect("session name");
            self.inner.lock().unwrap().sessions.insert(name, session);
            Ok(())
        })
    }

    fn delete_session(&self, session_hash: &str) -> BoxFuture<'_, Result<(), StoreError>> {
        let session_hash = session_hash.to_string();
        Box::pin(async move {
            self.inner.lock().unwrap().sessions.remove(&session_hash);
            Ok(())
        })
    }
}

#[derive(Clone, Debug)]
struct CapturedUpstreamRequest {
    method: Method,
    uri: String,
    headers: HeaderMap,
    body: Bytes,
}

struct WatchStreamControl {
    tx: Option<mpsc::Sender<Result<Bytes, std::io::Error>>>,
    dropped: Arc<AtomicBool>,
}

struct ExecSessionControl {
    closed: Arc<AtomicBool>,
    received_frames: Arc<Mutex<Vec<Vec<u8>>>>,
}

struct MockUpstreamState {
    captured_http: Vec<CapturedUpstreamRequest>,
    captured_ws: Vec<(String, HeaderMap, Vec<String>)>,
    next_http_status: StatusCode,
    next_http_headers: HeaderMap,
    next_http_body: Bytes,
    watch_streams: Vec<WatchStreamControl>,
    exec_controls: Vec<ExecSessionControl>,
    active_watch_streams: Arc<AtomicUsize>,
    active_exec_tasks: Arc<AtomicUsize>,
}

impl Default for MockUpstreamState {
    fn default() -> Self {
        Self {
            captured_http: Vec::new(),
            captured_ws: Vec::new(),
            next_http_status: StatusCode::OK,
            next_http_headers: HeaderMap::new(),
            next_http_body: Bytes::from_static(b"{\"kind\":\"PodList\",\"items\":[]}"),
            watch_streams: Vec::new(),
            exec_controls: Vec::new(),
            active_watch_streams: Arc::new(AtomicUsize::new(0)),
            active_exec_tasks: Arc::new(AtomicUsize::new(0)),
        }
    }
}

#[derive(Clone, Default)]
struct MockUpstreamProxy {
    inner: Arc<Mutex<MockUpstreamState>>,
}

impl MockUpstreamProxy {
    fn http_calls(&self) -> Vec<CapturedUpstreamRequest> {
        self.inner.lock().unwrap().captured_http.clone()
    }

    fn ws_calls(&self) -> Vec<(String, HeaderMap, Vec<String>)> {
        self.inner.lock().unwrap().captured_ws.clone()
    }

    fn clear_calls(&self) {
        let mut guard = self.inner.lock().unwrap();
        guard.captured_http.clear();
        guard.captured_ws.clear();
    }

    fn set_http_response(&self, status: StatusCode, headers: HeaderMap, body: impl Into<Bytes>) {
        let mut guard = self.inner.lock().unwrap();
        guard.next_http_status = status;
        guard.next_http_headers = headers;
        guard.next_http_body = body.into();
    }

    fn watch_sender(&self, idx: usize) -> Option<mpsc::Sender<Result<Bytes, std::io::Error>>> {
        self.inner
            .lock()
            .unwrap()
            .watch_streams
            .get(idx)
            .and_then(|c| c.tx.clone())
    }

    fn watch_dropped(&self, idx: usize) -> bool {
        self.inner.lock().unwrap().watch_streams[idx]
            .dropped
            .load(Ordering::SeqCst)
    }

    fn watch_count(&self) -> usize {
        self.inner.lock().unwrap().watch_streams.len()
    }

    fn close_watch_stream(&self, idx: usize) {
        if let Some(ctrl) = self.inner.lock().unwrap().watch_streams.get_mut(idx) {
            ctrl.tx.take();
        }
    }

    fn active_watch_count(&self) -> usize {
        self.inner
            .lock()
            .unwrap()
            .active_watch_streams
            .load(Ordering::SeqCst)
    }

    fn active_exec_count(&self) -> usize {
        self.inner
            .lock()
            .unwrap()
            .active_exec_tasks
            .load(Ordering::SeqCst)
    }

    fn exec_closed_flags(&self) -> Vec<Arc<AtomicBool>> {
        self.inner
            .lock()
            .unwrap()
            .exec_controls
            .iter()
            .map(|c| Arc::clone(&c.closed))
            .collect()
    }

    fn exec_received_frames(&self, idx: usize) -> Vec<Vec<u8>> {
        self.inner.lock().unwrap().exec_controls[idx]
            .received_frames
            .lock()
            .unwrap()
            .clone()
    }
}

/// Drop-tracked stream wrapper for mock Kubernetes watch HTTP responses.
struct TrackedWatchStream {
    rx: mpsc::Receiver<Result<Bytes, std::io::Error>>,
    dropped: Arc<AtomicBool>,
    active_counter: Arc<AtomicUsize>,
}

impl futures_util::Stream for TrackedWatchStream {
    type Item = Result<Bytes, std::io::Error>;

    fn poll_next(
        mut self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<Self::Item>> {
        self.rx.poll_recv(cx)
    }
}

impl Drop for TrackedWatchStream {
    fn drop(&mut self) {
        self.dropped.store(true, Ordering::SeqCst);
        self.active_counter.fetch_sub(1, Ordering::SeqCst);
    }
}

impl UpstreamProxy for MockUpstreamProxy {
    fn send_http(
        &self,
        req: Request<AxumBody>,
        max_request_body_bytes: usize,
    ) -> BoxFuture<'_, Result<Response<AxumBody>, UpstreamError>> {
        Box::pin(async move {
            let (parts, body) = req.into_parts();
            let bytes = collect_body_bounded(body, max_request_body_bytes).await?;
            let uri_str = parts.uri.to_string();

            let is_watch = parts
                .uri
                .query()
                .map(|q| q.split('&').any(|p| p == "watch=true"))
                .unwrap_or(false);

            let (status, headers, resp_body) = {
                let mut guard = self.inner.lock().unwrap();
                guard.captured_http.push(CapturedUpstreamRequest {
                    method: parts.method,
                    uri: uri_str.clone(),
                    headers: parts.headers,
                    body: bytes,
                });

                if is_watch {
                    let (tx, rx) = mpsc::channel(32);
                    let dropped = Arc::new(AtomicBool::new(false));
                    let active_counter = Arc::clone(&guard.active_watch_streams);
                    active_counter.fetch_add(1, Ordering::SeqCst);
                    guard.watch_streams.push(WatchStreamControl {
                        tx: Some(tx),
                        dropped: Arc::clone(&dropped),
                    });
                    let stream = TrackedWatchStream {
                        rx,
                        dropped,
                        active_counter,
                    };
                    (
                        StatusCode::OK,
                        HeaderMap::new(),
                        AxumBody::from_stream(stream),
                    )
                } else {
                    (
                        guard.next_http_status,
                        guard.next_http_headers.clone(),
                        AxumBody::from(guard.next_http_body.clone()),
                    )
                }
            };

            let mut resp = Response::new(resp_body);
            *resp.status_mut() = status;
            *resp.headers_mut() = headers;
            Ok(resp)
        })
    }

    fn connect_ws(
        &self,
        req: Request<()>,
        subprotocols: &[String],
    ) -> BoxFuture<'_, Result<UpstreamWsConnection, UpstreamError>> {
        let subprotocols = subprotocols.to_vec();
        Box::pin(async move {
            let selected = subprotocols
                .first()
                .cloned()
                .unwrap_or_else(|| "v5.channel.k8s.io".to_string());

            let (client_io, server_io) = tokio::io::duplex(64 * 1024);
            let closed = Arc::new(AtomicBool::new(false));
            let received_frames = Arc::new(Mutex::new(Vec::new()));
            let active_counter = {
                let mut guard = self.inner.lock().unwrap();
                guard.captured_ws.push((
                    req.uri().to_string(),
                    req.headers().clone(),
                    subprotocols,
                ));
                guard.exec_controls.push(ExecSessionControl {
                    closed: Arc::clone(&closed),
                    received_frames: Arc::clone(&received_frames),
                });
                let counter = Arc::clone(&guard.active_exec_tasks);
                counter.fetch_add(1, Ordering::SeqCst);
                counter
            };

            // Spawn mock upstream kube-apiserver pods/exec echo server:
            // receives channel-0 stdin binary frames and replies on channel-1 stdout.
            tokio::spawn(async move {
                let mut ws = WebSocketStream::from_raw_socket(server_io, Role::Server, None).await;
                while let Some(msg) = ws.next().await {
                    match msg {
                        Ok(TungMsg::Binary(data)) => {
                            received_frames.lock().unwrap().push(data.to_vec());
                            // Echo stdin payload (channel 0) back on stdout (channel 1).
                            let mut reply = Vec::with_capacity(data.len());
                            if let Some((&ch, payload)) = data.split_first() {
                                reply.push(if ch == 0 { 1 } else { ch });
                                reply.extend_from_slice(payload);
                            }
                            if ws.send(TungMsg::Binary(reply.into())).await.is_err() {
                                break;
                            }
                        }
                        Ok(TungMsg::Close(_)) | Err(_) => break,
                        _ => {}
                    }
                }
                closed.store(true, Ordering::SeqCst);
                active_counter.fetch_sub(1, Ordering::SeqCst);
            });

            let boxed: BoxedIo = Box::new(client_io);
            let stream = WebSocketStream::from_raw_socket(boxed, Role::Client, None).await;
            Ok(UpstreamWsConnection {
                protocol: selected,
                stream,
            })
        })
    }
}

struct TestFixture {
    router: Router,
    clock: Arc<ManualClock>,
    cache: GatewayCache,
    store: Arc<MockKubeStore>,
    upstream: Arc<MockUpstreamProxy>,
    rate_limiter: LoginRateLimiter,
    audit: Arc<CapturingAuditSink>,
    ws_registry: WsRegistry,
    alice_phc: String,
    bob_phc: String,
}

fn make_user(name: &str, display_name: &str, disabled: bool) -> User {
    User {
        metadata: ObjectMeta {
            name: Some(name.to_string()),
            ..Default::default()
        },
        spec: UserSpec {
            display_name: Some(display_name.to_string()),
            email: Some(format!("{name}@example.com")),
            disabled,
            credential_secret_ref: None,
        },
        status: Some(UserStatus {
            phase: if disabled {
                UserPhase::Disabled
            } else {
                UserPhase::Active
            },
            ..Default::default()
        }),
    }
}

fn make_group(name: &str, members: &[&str]) -> Group {
    Group {
        metadata: ObjectMeta {
            name: Some(name.to_string()),
            ..Default::default()
        },
        spec: GroupSpec {
            display_name: Some(name.to_string()),
            description: None,
            members: members.iter().map(|m| (*m).to_string()).collect(),
        },
        status: None,
    }
}

fn setup_fixture(mut config: GatewayConfig) -> TestFixture {
    if config.allowed_origins.is_empty() {
        config.allowed_origins = vec!["http://localhost:5173".to_string()];
    }
    let origins = OriginAllowlist::from_strings(&config.allowed_origins).expect("valid origins");
    let start = OffsetDateTime::from_unix_timestamp(1_760_000_000).unwrap();
    let clock = Arc::new(ManualClock::new(start));
    let cache = GatewayCache::new();
    let store = Arc::new(MockKubeStore::default());
    let upstream = Arc::new(MockUpstreamProxy::default());
    let audit = Arc::new(CapturingAuditSink::new());
    let ws_registry = WsRegistry::new();

    let alice_phc = hash_password("alice-secret-pass").unwrap();
    let bob_phc = hash_password("bob-secret-pass").unwrap();

    let alice = make_user("alice", "Alice Dev", false);
    let bob = make_user("bob", "Bob Ops", false);
    let disabled = make_user("charlie", "Charlie Disabled", true);

    for u in [&alice, &bob, &disabled] {
        cache.apply_user(u.clone());
        store.put_user(u.clone());
    }
    store.put_secret(build_credential_secret("alice", &alice_phc).unwrap());
    store.put_secret(build_credential_secret("bob", &bob_phc).unwrap());
    store.put_secret(build_credential_secret("charlie", &alice_phc).unwrap());

    cache.apply_group(make_group("team-a-dev", &["alice"]));
    cache.apply_group(make_group("admins", &["bob"]));
    cache.mark_all_synced();

    let state = AppState::new(
        config,
        origins,
        clock.clone(),
        cache.clone(),
        store.clone(),
        upstream.clone(),
        audit.clone(),
        ws_registry.clone(),
    );
    let rate_limiter = state.rate_limiter.clone();
    let router = build_router(state);

    TestFixture {
        router,
        clock,
        cache,
        store,
        upstream,
        rate_limiter,
        audit,
        ws_registry,
        alice_phc,
        bob_phc,
    }
}

async fn send_http(router: &Router, req: Request<AxumBody>) -> Response<AxumBody> {
    router
        .clone()
        .oneshot(req)
        .await
        .expect("infallible router")
}

async fn read_body_bytes(resp: Response<AxumBody>) -> Bytes {
    resp.into_body().collect().await.unwrap().to_bytes()
}

fn extract_cookie_pair(resp: &Response<AxumBody>) -> (String, String) {
    let set_cookie = resp
        .headers()
        .get(header::SET_COOKIE)
        .expect("Set-Cookie header present")
        .to_str()
        .unwrap()
        .to_string();
    let first = set_cookie.split(';').next().unwrap();
    let token = first
        .strip_prefix("akuma_session=")
        .expect("akuma_session cookie")
        .to_string();
    (token, set_cookie)
}

async fn login_user(
    router: &Router,
    username: &str,
    password: &str,
) -> (String, String, SessionResponse, String) {
    let req = Request::builder()
        .method(Method::POST)
        .uri("/auth/login")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::ORIGIN, "http://localhost:5173")
        .body(AxumBody::from(
            json!({ "username": username, "password": password }).to_string(),
        ))
        .unwrap();
    let resp = send_http(router, req).await;
    assert_eq!(resp.status(), StatusCode::OK);
    let (raw_token, set_cookie) = extract_cookie_pair(&resp);
    let body = read_body_bytes(resp).await;
    let parsed: SessionResponse = serde_json::from_slice(&body).unwrap();
    let csrf = parsed.csrf_token.clone();
    (raw_token, csrf, parsed, set_cookie)
}

async fn connect_ws_over_duplex(
    router: Router,
    req: Request<()>,
) -> Result<
    (
        WebSocketStream<tokio::io::DuplexStream>,
        tokio_tungstenite::tungstenite::handshake::client::Response,
    ),
    tokio_tungstenite::tungstenite::Error,
> {
    let (client_io, server_io) = tokio::io::duplex(64 * 1024);
    let svc = hyper_util::service::TowerToHyperService::new(router);
    tokio::spawn(async move {
        let _ = hyper::server::conn::http1::Builder::new()
            .serve_connection(TokioIo::new(server_io), svc)
            .with_upgrades()
            .await;
    });
    tokio_tungstenite::client_async(req, client_io).await
}

fn ws_request(
    uri: &str,
    origin: Option<&str>,
    cookie: Option<&str>,
    protocol: Option<&str>,
) -> Request<()> {
    let mut builder = Request::builder()
        .method(Method::GET)
        .uri(uri)
        .header(header::HOST, "localhost:8080")
        .header(header::CONNECTION, "Upgrade")
        .header(header::UPGRADE, "websocket")
        .header(header::SEC_WEBSOCKET_VERSION, "13")
        .header(
            header::SEC_WEBSOCKET_KEY,
            tokio_tungstenite::tungstenite::handshake::client::generate_key(),
        );
    if let Some(o) = origin {
        builder = builder.header(header::ORIGIN, o);
    }
    if let Some(c) = cookie {
        builder = builder.header(header::COOKIE, format!("akuma_session={c}"));
    }
    if let Some(p) = protocol {
        builder = builder.header(header::SEC_WEBSOCKET_PROTOCOL, p);
    }
    builder.body(()).unwrap()
}

async fn wait_until<F>(timeout: StdDuration, mut cond: F) -> bool
where
    F: FnMut() -> bool,
{
    let deadline = tokio::time::Instant::now() + timeout;
    while tokio::time::Instant::now() < deadline {
        if cond() {
            return true;
        }
        tokio::time::sleep(StdDuration::from_millis(10)).await;
    }
    cond()
}

// ---------------------------------------------------------------------------
// 1. AC1: auth_contract
// ---------------------------------------------------------------------------

#[tokio::test]
async fn auth_contract_providers_login_session_cache_miss_expiry_and_logout() {
    let cfg = GatewayConfig {
        session_ttl_seconds: 300,
        ..Default::default()
    };
    let fx = setup_fixture(cfg);

    // Health and readiness probes: readyz returns 503 before initial cache sync, 200 after.
    let unready_cache = GatewayCache::new();
    let unready_state = AppState::new(
        GatewayConfig::default(),
        OriginAllowlist::from_strings(["http://localhost:5173"]).unwrap(),
        fx.clock.clone(),
        unready_cache.clone(),
        fx.store.clone(),
        fx.upstream.clone(),
        fx.audit.clone(),
        WsRegistry::new(),
    );
    let unready_router = build_router(unready_state);
    let hz_unready = send_http(
        &unready_router,
        Request::get("/healthz").body(AxumBody::empty()).unwrap(),
    )
    .await;
    assert_eq!(hz_unready.status(), StatusCode::OK);
    let rz_unready = send_http(
        &unready_router,
        Request::get("/readyz").body(AxumBody::empty()).unwrap(),
    )
    .await;
    assert_eq!(rz_unready.status(), StatusCode::SERVICE_UNAVAILABLE);
    unready_cache.mark_all_synced();
    let rz_ready = send_http(
        &unready_router,
        Request::get("/readyz").body(AxumBody::empty()).unwrap(),
    )
    .await;
    assert_eq!(rz_ready.status(), StatusCode::OK);

    let hz = send_http(
        &fx.router,
        Request::get("/healthz").body(AxumBody::empty()).unwrap(),
    )
    .await;
    assert_eq!(hz.status(), StatusCode::OK);
    let rz = send_http(
        &fx.router,
        Request::get("/readyz").body(AxumBody::empty()).unwrap(),
    )
    .await;
    assert_eq!(rz.status(), StatusCode::OK);

    // GET /auth/providers -> local: true, oidc: [].
    let prov = send_http(
        &fx.router,
        Request::get("/auth/providers")
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(prov.status(), StatusCode::OK);
    assert_eq!(
        prov.headers().get(header::CACHE_CONTROL).unwrap(),
        "no-store"
    );
    let prov_json: Value = serde_json::from_slice(&read_body_bytes(prov).await).unwrap();
    assert_eq!(prov_json, json!({ "local": true, "oidc": [] }));

    // Valid login issues opaque HttpOnly/Secure/SameSite=Lax/Path=/ cookie and stores ONLY SHA-256 hash.
    let (raw_token, csrf, session_body, set_cookie) =
        login_user(&fx.router, "alice", "alice-secret-pass").await;
    assert!(raw_token.len() >= 43, "32+ random bytes base64url");
    assert!(set_cookie.contains("HttpOnly"));
    assert!(set_cookie.contains("Secure"));
    assert!(set_cookie.contains("SameSite=Lax"));
    assert!(set_cookie.contains("Path=/"));
    assert_eq!(session_body.user.username, "alice");
    assert_eq!(session_body.user.display_name.as_deref(), Some("Alice Dev"));
    assert_eq!(session_body.user.groups, vec!["akuma:team-a-dev"]);
    assert_eq!(csrf, derive_csrf_token(&raw_token));

    let expected_hash = hash_session_token(&raw_token);
    assert_eq!(fx.store.stored_session_count(), 1);
    assert!(fx.store.get_stored_session(&raw_token).is_none());
    let stored = fx
        .store
        .get_stored_session(&expected_hash)
        .expect("Session CR stored under SHA-256 hash");
    assert_eq!(stored.spec.username, "alice");

    // Simulate cache miss on GET /auth/session -> direct GET restores SessionUser + deterministic CSRF.
    assert!(fx.cache.delete_session(&expected_hash));
    assert_eq!(fx.store.get_session_call_count(), 0);
    let sess_resp = send_http(
        &fx.router,
        Request::get("/auth/session")
            .header(header::COOKIE, format!("akuma_session={raw_token}"))
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(sess_resp.status(), StatusCode::OK);
    assert_eq!(
        sess_resp.headers().get(header::CACHE_CONTROL).unwrap(),
        "no-store"
    );
    assert_eq!(fx.store.get_session_call_count(), 1);
    let restored: SessionResponse =
        serde_json::from_slice(&read_body_bytes(sess_resp).await).unwrap();
    assert_eq!(restored.user.username, "alice");
    assert_eq!(restored.csrf_token, csrf);

    // Advance clock past session TTL -> GET /auth/session returns 401.
    fx.clock.advance(Duration::seconds(301));
    let expired = send_http(
        &fx.router,
        Request::get("/auth/session")
            .header(header::COOKIE, format!("akuma_session={raw_token}"))
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(expired.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn auth_contract_rate_limit_concurrency_uniform_401_and_redacted_audit() {
    let cfg = GatewayConfig {
        login_rate_limit_max: 3,
        login_source_rate_limit_max: 10,
        login_rate_limit_window_seconds: 60,
        ..Default::default()
    };
    let fx = setup_fixture(cfg);

    // Unknown user, disabled user, and wrong password return IDENTICAL 401 body.
    let mut bodies = Vec::new();
    for (u, p) in [
        ("unknown-user", "wrong-pass"),
        ("charlie", "alice-secret-pass"),
        ("alice", "bad-pass-1"),
    ] {
        let resp = send_http(
            &fx.router,
            Request::post("/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(AxumBody::from(
                    json!({ "username": u, "password": p }).to_string(),
                ))
                .unwrap(),
        )
        .await;
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
        bodies.push(read_body_bytes(resp).await);
    }
    assert_eq!(bodies[0], bodies[1]);
    assert_eq!(bodies[1], bodies[2]);

    // Trigger per-account rate limit for alice (2 more wrong passwords -> 3 total failures).
    for bad in ["bad-pass-2", "bad-pass-3"] {
        let resp = send_http(
            &fx.router,
            Request::post("/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(AxumBody::from(
                    json!({ "username": "alice", "password": bad }).to_string(),
                ))
                .unwrap(),
        )
        .await;
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }

    // 4th attempt (even with correct password) must return 429 Too Many Requests with Retry-After.
    let limited = send_http(
        &fx.router,
        Request::post("/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .body(AxumBody::from(
                json!({ "username": "alice", "password": "alice-secret-pass" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(limited.status(), StatusCode::TOO_MANY_REQUESTS);
    assert!(limited.headers().contains_key(header::RETRY_AFTER));

    // Advance clock past window -> login recovers and succeeds.
    fx.clock.advance(Duration::seconds(61));
    let (raw_token, csrf, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;

    // Verify captured structured audit events contain failure, rate_limited, and success,
    // and NEVER leak passwords, PHC hashes, raw cookies, or CSRF tokens.
    let events = fx.audit.snapshot();
    assert!(events.iter().any(|e| e.outcome == AuditOutcome::Failure));
    assert!(events
        .iter()
        .any(|e| e.outcome == AuditOutcome::RateLimited));
    assert!(events.iter().any(|e| e.outcome == AuditOutcome::Success));

    let serialized_audit = serde_json::to_string(&events).unwrap();
    for secret_material in [
        "alice-secret-pass",
        "bad-pass-1",
        "bad-pass-2",
        "bad-pass-3",
        fx.alice_phc.as_str(),
        fx.bob_phc.as_str(),
        raw_token.as_str(),
        csrf.as_str(),
    ] {
        assert!(
            !serialized_audit.contains(secret_material),
            "audit output leaked sensitive value"
        );
    }
}

#[tokio::test]
async fn auth_contract_csrf_origin_and_content_type_guards() {
    let fx = setup_fixture(GatewayConfig::default());

    // Login rejects non-JSON Content-Type (415) and disallowed Origin (403).
    let bad_ct = send_http(
        &fx.router,
        Request::post("/auth/login")
            .header(header::CONTENT_TYPE, "text/plain")
            .body(AxumBody::from(
                json!({ "username": "alice", "password": "alice-secret-pass" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(bad_ct.status(), StatusCode::UNSUPPORTED_MEDIA_TYPE);

    let bad_origin = send_http(
        &fx.router,
        Request::post("/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::ORIGIN, "https://evil.example.com")
            .body(AxumBody::from(
                json!({ "username": "alice", "password": "alice-secret-pass" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(bad_origin.status(), StatusCode::FORBIDDEN);

    let (alice_tok, alice_csrf, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;
    let (_bob_tok, bob_csrf, _, _) = login_user(&fx.router, "bob", "bob-secret-pass").await;
    assert_ne!(alice_csrf, bob_csrf);

    // Missing CSRF or Bob's CSRF on Alice's write proxy request -> 403, ZERO upstream calls.
    for maybe_csrf in [None, Some(bob_csrf.as_str())] {
        let mut req = Request::post("/k8s/clusters/local/api/v1/namespaces/team-a/configmaps")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(c) = maybe_csrf {
            req = req.header(CSRF_HEADER_NAME, c);
        }
        let resp = send_http(&fx.router, req.body(AxumBody::from("{}")).unwrap()).await;
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        assert_eq!(
            resp.headers().get(header::X_CONTENT_TYPE_OPTIONS).unwrap(),
            "nosniff"
        );
        assert_eq!(
            resp.headers().get(header::CONTENT_SECURITY_POLICY).unwrap(),
            "sandbox"
        );
    }
    assert!(fx.upstream.http_calls().is_empty());

    // Valid CSRF on write proxy -> 200.
    let ok_write = send_http(
        &fx.router,
        Request::post("/k8s/clusters/local/api/v1/namespaces/team-a/configmaps")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .header(CSRF_HEADER_NAME, &alice_csrf)
            .header(header::CONTENT_TYPE, "application/json")
            .body(AxumBody::from("{\"metadata\":{\"name\":\"cm1\"}}"))
            .unwrap(),
    )
    .await;
    assert_eq!(ok_write.status(), StatusCode::OK);
    let write_calls = fx.upstream.http_calls();
    assert_eq!(write_calls.len(), 1);
    assert_eq!(write_calls[0].method, Method::POST);
    assert_eq!(
        write_calls[0].body,
        Bytes::from_static(b"{\"metadata\":{\"name\":\"cm1\"}}")
    );

    // Missing CSRF or Bob's CSRF on Alice's logout -> 403.
    for maybe_csrf in [None, Some(bob_csrf.as_str())] {
        let mut req = Request::post("/auth/logout")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"));
        if let Some(c) = maybe_csrf {
            req = req.header(CSRF_HEADER_NAME, c);
        }
        let resp = send_http(&fx.router, req.body(AxumBody::empty()).unwrap()).await;
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
    }
    assert!(fx
        .store
        .get_stored_session(&hash_session_token(&alice_tok))
        .is_some());

    // Valid CSRF on logout -> 204, deletes Session CR, clears cookie.
    let ok_logout = send_http(
        &fx.router,
        Request::post("/auth/logout")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .header(CSRF_HEADER_NAME, &alice_csrf)
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(ok_logout.status(), StatusCode::NO_CONTENT);
    let clear_cookie = ok_logout
        .headers()
        .get(header::SET_COOKIE)
        .unwrap()
        .to_str()
        .unwrap();
    assert!(clear_cookie.contains("Max-Age=0"));
    assert!(fx
        .store
        .get_stored_session(&hash_session_token(&alice_tok))
        .is_none());

    // Subsequent /auth/session fails with 401.
    let after = send_http(
        &fx.router,
        Request::get("/auth/session")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(after.status(), StatusCode::UNAUTHORIZED);
}

// ---------------------------------------------------------------------------
// 2. AC2 & AC3: proxy_contract
// ---------------------------------------------------------------------------

#[tokio::test]
async fn proxy_contract_impersonation_live_group_refresh_and_header_stripping() {
    let fx = setup_fixture(GatewayConfig::default());
    let (alice_tok, alice_csrf, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;

    // Request carrying spoofed impersonation, auth, cookie, CSRF, and custom hop-by-hop headers.
    let resp = send_http(
        &fx.router,
        Request::get("/k8s/clusters/local/api/v1/namespaces/team-a/pods?labelSelector=app%3Dweb")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .header(header::AUTHORIZATION, "Bearer attacker-token")
            .header("Impersonate-User", "system:admin")
            .header("Impersonate-Group", "system:masters")
            .header("Impersonate-Extra-Role", "root")
            .header(CSRF_HEADER_NAME, &alice_csrf)
            .header(header::CONNECTION, "keep-alive, x-custom-hop")
            .header("x-custom-hop", "should-be-stripped")
            .header("accept", "application/json")
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(resp.status(), StatusCode::OK);

    let calls = fx.upstream.http_calls();
    assert_eq!(calls.len(), 1);
    let req = &calls[0];
    assert_eq!(
        req.uri,
        "/api/v1/namespaces/team-a/pods?labelSelector=app%3Dweb"
    );
    assert_eq!(req.headers.get("impersonate-user").unwrap(), "alice");
    let groups: Vec<&str> = req
        .headers
        .get_all("impersonate-group")
        .iter()
        .map(|v| v.to_str().unwrap())
        .collect();
    assert_eq!(groups, vec!["akuma:team-a-dev", "system:authenticated"]);

    // Verify ALL client auth / spoofed impersonation / hop-by-hop headers were stripped.
    assert!(!req.headers.contains_key(header::AUTHORIZATION));
    assert!(!req.headers.contains_key(header::COOKIE));
    assert!(!req.headers.contains_key(CSRF_HEADER_NAME));
    assert!(!req.headers.contains_key("impersonate-extra-role"));
    assert!(!req.headers.contains_key("x-custom-hop"));
    assert!(!req.headers.contains_key(header::CONNECTION));
    assert_eq!(req.headers.get("accept").unwrap(), "application/json");

    // Mutate Group cache live -> VERY NEXT request immediately reflects updated groups.
    fx.cache
        .apply_group(make_group("platform-viewers", &["alice"]));
    fx.cache.delete_group("team-a-dev");
    fx.upstream.clear_calls();

    let resp2 = send_http(
        &fx.router,
        Request::get("/k8s/clusters/local/api/v1/namespaces/team-a/pods")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(resp2.status(), StatusCode::OK);
    let calls2 = fx.upstream.http_calls();
    let groups2: Vec<&str> = calls2[0]
        .headers
        .get_all("impersonate-group")
        .iter()
        .map(|v| v.to_str().unwrap())
        .collect();
    assert_eq!(
        groups2,
        vec!["akuma:platform-viewers", "system:authenticated"]
    );
}

#[tokio::test]
async fn proxy_contract_blocks_proxy_subresources_and_allows_objects_named_proxy() {
    let fx = setup_fixture(GatewayConfig::default());
    let (alice_tok, _, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;

    // ALL */proxy subresource forms (including trailing segments & percent-encoded spelling) -> 403, ZERO upstream calls.
    let blocked_proxy_paths = [
        "/k8s/clusters/local/api/v1/namespaces/default/pods/nginx/proxy",
        "/k8s/clusters/local/api/v1/namespaces/default/pods/nginx/proxy/",
        "/k8s/clusters/local/api/v1/namespaces/default/pods/nginx/proxy/secret/path",
        "/k8s/clusters/local/api/v1/namespaces/default/pods/nginx/%70roxy/secret",
        "/k8s/clusters/local/api/v1/namespaces/default/pods/proxy/proxy",
        "/k8s/clusters/local/api/v1/namespaces/default/services/http:web:80/proxy/index.html",
        "/k8s/clusters/local/api/v1/nodes/node-1/proxy",
        "/k8s/clusters/local/api/v1/nodes/node-1/proxy/metrics",
        "/k8s/clusters/local/api/v1/namespaces/default/proxy",
        "/k8s/clusters/local/apis/custom.io/v1/namespaces/team-a/widgets/w1/proxy/admin",
        "/k8s/clusters/local/apis/custom.io/v1/widgets/w1/proxy",
    ];

    for path in blocked_proxy_paths {
        let resp = send_http(
            &fx.router,
            Request::get(path)
                .header(header::COOKIE, format!("akuma_session={alice_tok}"))
                .body(AxumBody::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(
            resp.status(),
            StatusCode::FORBIDDEN,
            "expected 403 for blocked proxy path {path}"
        );
        assert_eq!(
            resp.headers().get(header::X_CONTENT_TYPE_OPTIONS).unwrap(),
            "nosniff"
        );
        assert_eq!(
            resp.headers().get(header::CONTENT_SECURITY_POLICY).unwrap(),
            "sandbox"
        );
    }

    // Ambiguous encodings / traversal / non-API paths -> 400, ZERO upstream calls.
    let invalid_paths = [
        "/k8s/clusters/local/api/v1/namespaces/default/pods/nginx%2fproxy",
        "/k8s/clusters/local/api/v1/namespaces/default/pods/%2e%2e/secrets",
        "/k8s/clusters/local/api/v1/namespaces/default/pods/nginx%5cproxy",
        "/k8s/clusters/local/api/v1/namespaces/default/pods/nginx%252fproxy",
        "/k8s/clusters/local/etc/passwd",
    ];
    for path in invalid_paths {
        let resp = send_http(
            &fx.router,
            Request::get(path)
                .header(header::COOKIE, format!("akuma_session={alice_tok}"))
                .body(AxumBody::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(
            resp.status(),
            StatusCode::BAD_REQUEST,
            "expected 400 for invalid path {path}"
        );
    }
    assert!(
        fx.upstream.http_calls().is_empty(),
        "no blocked or invalid path may ever reach upstream"
    );

    // Legitimate resources whose object name is `proxy` MUST be allowed through!
    let allowed_named_proxy_paths = [
        "/k8s/clusters/local/api/v1/namespaces/default/pods/proxy",
        "/k8s/clusters/local/api/v1/namespaces/default/services/proxy",
        "/k8s/clusters/local/api/v1/namespaces/proxy",
        "/k8s/clusters/local/api/v1/nodes/proxy",
        "/k8s/clusters/local/apis/apps/v1/namespaces/default/deployments/proxy",
        "/k8s/clusters/local/apis/rbac.authorization.k8s.io/v1/clusterroles/proxy",
    ];
    for path in allowed_named_proxy_paths {
        let resp = send_http(
            &fx.router,
            Request::get(path)
                .header(header::COOKIE, format!("akuma_session={alice_tok}"))
                .body(AxumBody::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(
            resp.status(),
            StatusCode::OK,
            "legitimate object named proxy must be allowed: {path}"
        );
    }
    assert_eq!(
        fx.upstream.http_calls().len(),
        allowed_named_proxy_paths.len()
    );
}

#[tokio::test]
async fn proxy_contract_rejects_disabled_and_forbidden_identities_without_upstream_call() {
    let fx = setup_fixture(GatewayConfig::default());
    let (alice_tok, _, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;

    // Case 1: User is disabled in cache -> proxy rejects with 401 and zero upstream calls.
    fx.cache.apply_user(make_user("alice", "Alice Dev", true));
    let resp_disabled = send_http(
        &fx.router,
        Request::get("/k8s/clusters/local/api/v1/pods")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(resp_disabled.status(), StatusCode::UNAUTHORIZED);
    assert!(fx.upstream.http_calls().is_empty());

    // Case 2: Re-enable alice, inject a corrupted forbidden `system:masters` Group CR into cache
    // -> defense-in-depth identity guard hard-denies with 403 and zero upstream calls.
    fx.cache.apply_user(make_user("alice", "Alice Dev", false));
    fx.cache
        .apply_group(make_group("system:masters", &["alice"]));
    let resp_forbidden_group = send_http(
        &fx.router,
        Request::get("/k8s/clusters/local/api/v1/pods")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(resp_forbidden_group.status(), StatusCode::FORBIDDEN);
    assert!(fx.upstream.http_calls().is_empty());

    // Case 3: Corrupted Session CR pointing to `system:admin` -> hard-denied with 403, zero upstream calls.
    let fake_raw = "corrupted-system-admin-session-token-1234567890";
    let fake_hash = hash_session_token(fake_raw);
    let expires_at = (fx.clock.now() + Duration::seconds(600))
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap();
    fx.cache.apply_session(Session {
        metadata: ObjectMeta {
            name: Some(fake_hash),
            namespace: Some("platform-system".to_string()),
            ..Default::default()
        },
        spec: platform_api_types::SessionSpec {
            username: "system:admin".to_string(),
            expires_at,
        },
    });
    let resp_system_user = send_http(
        &fx.router,
        Request::get("/k8s/clusters/local/api/v1/pods")
            .header(header::COOKIE, format!("akuma_session={fake_raw}"))
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(resp_system_user.status(), StatusCode::FORBIDDEN);
    assert!(fx.upstream.http_calls().is_empty());
}

#[tokio::test]
async fn proxy_contract_preserves_streaming_and_enforces_security_headers_on_success_and_error() {
    let fx = setup_fixture(GatewayConfig::default());
    let (alice_tok, _, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;

    // Upstream sends permissive CSP and wrong nosniff -> gateway MUST overwrite both on 200 AND 404.
    let mut bad_headers = HeaderMap::new();
    bad_headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src * 'unsafe-inline'"),
    );
    bad_headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("allow-sniff"),
    );
    bad_headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html"));

    // 200 OK
    fx.upstream.set_http_response(
        StatusCode::OK,
        bad_headers.clone(),
        "<html><script>alert(1)</script></html>",
    );
    let ok_resp = send_http(
        &fx.router,
        Request::get("/k8s/clusters/local/api/v1/namespaces/team-a/pods/web/log")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(ok_resp.status(), StatusCode::OK);
    assert_eq!(
        ok_resp
            .headers()
            .get(header::X_CONTENT_TYPE_OPTIONS)
            .unwrap(),
        "nosniff"
    );
    assert_eq!(
        ok_resp
            .headers()
            .get(header::CONTENT_SECURITY_POLICY)
            .unwrap(),
        "sandbox"
    );
    assert_eq!(
        read_body_bytes(ok_resp).await,
        Bytes::from_static(b"<html><script>alert(1)</script></html>")
    );

    // 404 Not Found error response from upstream
    fx.upstream.set_http_response(
        StatusCode::NOT_FOUND,
        bad_headers,
        "{\"kind\":\"Status\",\"code\":404}",
    );
    let err_resp = send_http(
        &fx.router,
        Request::get("/k8s/clusters/local/api/v1/namespaces/team-a/pods/missing")
            .header(header::COOKIE, format!("akuma_session={alice_tok}"))
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(err_resp.status(), StatusCode::NOT_FOUND);
    assert_eq!(
        err_resp
            .headers()
            .get(header::X_CONTENT_TYPE_OPTIONS)
            .unwrap(),
        "nosniff"
    );
    assert_eq!(
        err_resp
            .headers()
            .get(header::CONTENT_SECURITY_POLICY)
            .unwrap(),
        "sandbox"
    );
}

// ---------------------------------------------------------------------------
// 3. AC3 & AC4: websocket_contract
// ---------------------------------------------------------------------------

#[tokio::test]
async fn websocket_contract_origin_enforcement_for_watch_and_exec() {
    let fx = setup_fixture(GatewayConfig::default());
    let (alice_tok, _, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;

    let bad_origins: [Option<&str>; 6] = [
        None,
        Some("https://localhost:5173"),         // scheme mismatch
        Some("http://localhost:9999"),          // port mismatch
        Some("http://localhost.evil.com:5173"), // host mismatch
        Some("http://localhost:5173/"),         // trailing slash
        Some("null"),
    ];

    for origin in bad_origins {
        let watch_err = connect_ws_over_duplex(
            fx.router.clone(),
            ws_request(
                "ws://localhost:8080/ws/watch",
                origin,
                Some(&alice_tok),
                None,
            ),
        )
        .await
        .expect_err("watch upgrade with missing/bad Origin must fail");
        match watch_err {
            tokio_tungstenite::tungstenite::Error::Http(resp) => {
                assert_eq!(resp.status(), StatusCode::FORBIDDEN);
            }
            other => panic!("expected HTTP 403 for watch origin {origin:?}, got {other:?}"),
        }

        let exec_err = connect_ws_over_duplex(
            fx.router.clone(),
            ws_request(
                "ws://localhost:8080/k8s/clusters/local/api/v1/namespaces/team-a/pods/app/exec?command=sh&stdin=true&stdout=true",
                origin,
                Some(&alice_tok),
                Some("v5.channel.k8s.io"),
            ),
        )
        .await
        .expect_err("exec upgrade with missing/bad Origin must fail");
        match exec_err {
            tokio_tungstenite::tungstenite::Error::Http(resp) => {
                assert_eq!(resp.status(), StatusCode::FORBIDDEN);
            }
            other => panic!("expected HTTP 403 for exec origin {origin:?}, got {other:?}"),
        }
    }

    assert!(fx.upstream.http_calls().is_empty());
    assert!(fx.upstream.ws_calls().is_empty());
}

#[tokio::test]
async fn websocket_contract_multiplexed_watch_and_exec_bidirectional_frames() {
    let fx = setup_fixture(GatewayConfig::default());
    let (alice_tok, _, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;

    // 1. Connect /ws/watch with valid Origin and subscribe to two independent watch streams.
    let (mut watch_ws, watch_resp) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/ws/watch",
            Some("http://localhost:5173"),
            Some(&alice_tok),
            None,
        ),
    )
    .await
    .expect("valid Origin watch WS upgrade must succeed");
    assert_eq!(watch_resp.status(), StatusCode::SWITCHING_PROTOCOLS);

    watch_ws
        .send(TungMsg::Text(
            json!({
                "action": "subscribe",
                "id": "sub-pods",
                "path": "/api/v1/namespaces/team-a/pods",
                "resourceVersion": "42"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    watch_ws
        .send(TungMsg::Text(
            json!({
                "action": "subscribe",
                "id": "sub-svcs",
                "path": "/api/v1/namespaces/team-a/services",
                "resourceVersion": "99"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    // Also attempt subscribing to a forbidden */proxy path -> must receive ERROR without upstream call.
    watch_ws
        .send(TungMsg::Text(
            json!({
                "action": "subscribe",
                "id": "sub-proxy-blocked",
                "path": "/api/v1/namespaces/team-a/pods/app/proxy/secret"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    assert!(
        wait_until(StdDuration::from_secs(2), || fx.upstream.watch_count() == 2).await,
        "two upstream watch streams must be started"
    );

    fx.upstream
        .watch_sender(0)
        .unwrap()
        .send(Ok(Bytes::from_static(
            b"{\"type\":\"ADDED\",\"object\":{\"kind\":\"Pod\",\"metadata\":{\"name\":\"p1\"}}}\n",
        )))
        .await
        .unwrap();
    fx.upstream
        .watch_sender(1)
        .unwrap()
        .send(Ok(Bytes::from_static(
            b"{\"type\":\"MODIFIED\",\"object\":{\"kind\":\"Service\",\"metadata\":{\"name\":\"s1\"}}}\n",
        )))
        .await
        .unwrap();

    let mut received: HashMap<String, WatchServerMsg> = HashMap::new();
    for _ in 0..3 {
        let msg = tokio::time::timeout(StdDuration::from_secs(2), watch_ws.next())
            .await
            .expect("watch event timeout")
            .unwrap()
            .unwrap();
        if let TungMsg::Text(txt) = msg {
            let parsed: WatchServerMsg = serde_json::from_str(&txt).unwrap();
            received.insert(parsed.id.clone(), parsed);
        }
    }
    assert_eq!(received["sub-pods"].event["type"], "ADDED");
    assert_eq!(received["sub-svcs"].event["type"], "MODIFIED");
    assert_eq!(received["sub-proxy-blocked"].event["type"], "ERROR");
    assert_eq!(received["sub-proxy-blocked"].event["object"]["code"], 403);

    // Verify upstream watch calls received resourceVersion & impersonation headers.
    let http_calls = fx.upstream.http_calls();
    assert_eq!(http_calls.len(), 2);
    assert!(http_calls
        .iter()
        .any(|c| c.uri.contains("watch=true") && c.uri.contains("resourceVersion=42")));
    assert!(http_calls
        .iter()
        .any(|c| c.uri.contains("watch=true") && c.uri.contains("resourceVersion=99")));
    for call in &http_calls {
        assert_eq!(call.headers.get("impersonate-user").unwrap(), "alice");
    }

    // Unsubscribe sub-pods -> upstream watch stream 0 drops immediately.
    watch_ws
        .send(TungMsg::Text(
            json!({ "action": "unsubscribe", "id": "sub-pods" })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    assert!(
        wait_until(StdDuration::from_secs(2), || fx.upstream.watch_dropped(0)).await,
        "unsubscribed upstream watch must be cancelled"
    );

    // 2. Connect pods/exec with valid Origin and Kubernetes subprotocol.
    let (mut exec_ws, exec_resp) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/k8s/clusters/local/api/v1/namespaces/team-a/pods/app/exec?command=sh&stdin=true&stdout=true",
            Some("http://localhost:5173"),
            Some(&alice_tok),
            Some("v5.channel.k8s.io, v4.channel.k8s.io"),
        ),
    )
    .await
    .expect("valid Origin pods/exec WS upgrade must succeed");
    assert_eq!(exec_resp.status(), StatusCode::SWITCHING_PROTOCOLS);
    assert_eq!(
        exec_resp
            .headers()
            .get(header::SEC_WEBSOCKET_PROTOCOL)
            .unwrap(),
        "v5.channel.k8s.io"
    );

    // Send stdin frame (channel 0 + "ls\n") and receive echoed stdout frame (channel 1 + "ls\n").
    let stdin_frame = vec![0u8, b'l', b's', b'\n'];
    exec_ws
        .send(TungMsg::Binary(stdin_frame.clone().into()))
        .await
        .unwrap();
    let reply = tokio::time::timeout(StdDuration::from_secs(2), exec_ws.next())
        .await
        .expect("exec reply timeout")
        .unwrap()
        .unwrap();
    assert_eq!(reply, TungMsg::Binary(vec![1u8, b'l', b's', b'\n'].into()));
    assert_eq!(fx.upstream.exec_received_frames(0), vec![stdin_frame]);

    let ws_calls = fx.upstream.ws_calls();
    assert_eq!(ws_calls.len(), 1);
    assert_eq!(ws_calls[0].1.get("impersonate-user").unwrap(), "alice");
    assert!(!ws_calls[0].1.contains_key(header::COOKIE));
}

#[tokio::test]
async fn websocket_contract_revocation_on_logout_watcher_delete_relist_and_expiry() {
    let cfg = GatewayConfig {
        session_ttl_seconds: 300,
        ..Default::default()
    };
    let fx = setup_fixture(cfg);

    // Create three independent valid sessions: Alice #1 (logout), Alice #2 (watcher delete), Bob (control -> relist / expiry).
    let (tok_logout, csrf_logout, _, _) =
        login_user(&fx.router, "alice", "alice-secret-pass").await;
    let (tok_delete, _, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;
    let (tok_keep, _, _, _) = login_user(&fx.router, "bob", "bob-secret-pass").await;

    let hash_logout = hash_session_token(&tok_logout);
    let hash_delete = hash_session_token(&tok_delete);
    let hash_keep = hash_session_token(&tok_keep);

    // Open BOTH /ws/watch (with active subscription) and pods/exec for all three sessions.
    let (mut watch_logout, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/ws/watch",
            Some("http://localhost:5173"),
            Some(&tok_logout),
            None,
        ),
    )
    .await
    .unwrap();
    let (mut exec_logout, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/k8s/clusters/local/api/v1/namespaces/team-a/pods/app/exec?stdin=true&stdout=true",
            Some("http://localhost:5173"),
            Some(&tok_logout),
            Some("v5.channel.k8s.io"),
        ),
    )
    .await
    .unwrap();

    let (mut watch_delete, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/ws/watch",
            Some("http://localhost:5173"),
            Some(&tok_delete),
            None,
        ),
    )
    .await
    .unwrap();
    let (mut exec_delete, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/k8s/clusters/local/api/v1/namespaces/team-a/pods/app/exec?stdin=true&stdout=true",
            Some("http://localhost:5173"),
            Some(&tok_delete),
            Some("v5.channel.k8s.io"),
        ),
    )
    .await
    .unwrap();

    let (mut watch_keep, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/ws/watch",
            Some("http://localhost:5173"),
            Some(&tok_keep),
            None,
        ),
    )
    .await
    .unwrap();
    let (mut exec_keep, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/k8s/clusters/local/api/v1/namespaces/team-a/pods/app/exec?stdin=true&stdout=true",
            Some("http://localhost:5173"),
            Some(&tok_keep),
            Some("v5.channel.k8s.io"),
        ),
    )
    .await
    .unwrap();

    for ws in [&mut watch_logout, &mut watch_delete, &mut watch_keep] {
        ws.send(TungMsg::Text(
            json!({
                "action": "subscribe",
                "id": "pods",
                "path": "/api/v1/namespaces/team-a/pods"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    }
    assert!(
        wait_until(StdDuration::from_secs(2), || fx
            .upstream
            .active_watch_count()
            == 3)
        .await
    );
    assert_eq!(fx.upstream.active_exec_count(), 3);
    assert_eq!(fx.ws_registry.active_count(&hash_logout), 2);
    assert_eq!(fx.ws_registry.active_count(&hash_delete), 2);
    assert_eq!(fx.ws_registry.active_count(&hash_keep), 2);

    // A) Trigger POST /auth/logout for Session 1 -> both watch & exec + upstream tasks end promptly.
    let logout_resp = send_http(
        &fx.router,
        Request::post("/auth/logout")
            .header(header::COOKIE, format!("akuma_session={tok_logout}"))
            .header(CSRF_HEADER_NAME, &csrf_logout)
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(logout_resp.status(), StatusCode::NO_CONTENT);

    let close_w1 = tokio::time::timeout(StdDuration::from_secs(2), watch_logout.next())
        .await
        .expect("watch_logout must close on logout");
    assert!(matches!(close_w1, Some(Ok(TungMsg::Close(_))) | None));
    let close_e1 = tokio::time::timeout(StdDuration::from_secs(2), exec_logout.next())
        .await
        .expect("exec_logout must close on logout");
    assert!(matches!(close_e1, Some(Ok(TungMsg::Close(_))) | None));

    assert!(
        wait_until(StdDuration::from_secs(2), || {
            fx.ws_registry.active_count(&hash_logout) == 0
                && fx.upstream.active_watch_count() == 2
                && fx.upstream.active_exec_count() == 2
                && fx.upstream.exec_closed_flags()[0].load(Ordering::SeqCst)
        })
        .await,
        "logout must terminate both upstream watch and exec tasks and clean registry"
    );

    // Control session (Bob) MUST still work!
    exec_keep
        .send(TungMsg::Binary(vec![0u8, b'o', b'k'].into()))
        .await
        .unwrap();
    let keep_reply = tokio::time::timeout(StdDuration::from_secs(2), exec_keep.next())
        .await
        .expect("control exec session must remain alive")
        .unwrap()
        .unwrap();
    assert_eq!(keep_reply, TungMsg::Binary(vec![1u8, b'o', b'k'].into()));

    // B) Simulate admin disabling user -> controller deletes Session CR -> watcher Delete event!
    let deleted_cr = fx.cache.get_session(&hash_delete).unwrap();
    let mut staging = HashMap::new();
    handle_session_watcher_event(
        WatcherEvent::Delete(deleted_cr),
        &mut staging,
        &fx.cache,
        &fx.ws_registry,
    );

    let close_w2 = tokio::time::timeout(StdDuration::from_secs(2), watch_delete.next())
        .await
        .expect("watch_delete must close on Session CR delete");
    assert!(matches!(close_w2, Some(Ok(TungMsg::Close(_))) | None));
    let close_e2 = tokio::time::timeout(StdDuration::from_secs(2), exec_delete.next())
        .await
        .expect("exec_delete must close on Session CR delete");
    assert!(matches!(close_e2, Some(Ok(TungMsg::Close(_))) | None));

    assert!(
        wait_until(StdDuration::from_secs(2), || {
            fx.ws_registry.active_count(&hash_delete) == 0
                && fx.upstream.active_watch_count() == 1
                && fx.upstream.active_exec_count() == 1
                && fx.upstream.exec_closed_flags()[1].load(Ordering::SeqCst)
        })
        .await,
        "Session watcher Delete must terminate both upstream watch and exec tasks and clean registry"
    );

    // Control session (Bob) still alive! Test watcher relist keeping Bob intact, then advancing clock to expire Bob!
    let bob_session = fx.cache.get_session(&hash_keep).unwrap();
    handle_session_watcher_event(WatcherEvent::Init, &mut staging, &fx.cache, &fx.ws_registry);
    handle_session_watcher_event(
        WatcherEvent::InitApply(bob_session),
        &mut staging,
        &fx.cache,
        &fx.ws_registry,
    );
    handle_session_watcher_event(
        WatcherEvent::InitDone,
        &mut staging,
        &fx.cache,
        &fx.ws_registry,
    );
    assert_eq!(fx.ws_registry.active_count(&hash_keep), 2);

    // Advance clock past Bob's session expiry -> Bob's watch and exec sockets terminate immediately.
    fx.clock.advance(Duration::seconds(301));
    let close_w3 = tokio::time::timeout(StdDuration::from_secs(2), watch_keep.next())
        .await
        .expect("watch_keep must close on session expiry");
    assert!(matches!(close_w3, Some(Ok(TungMsg::Close(_))) | None));
    let close_e3 = tokio::time::timeout(StdDuration::from_secs(2), exec_keep.next())
        .await
        .expect("exec_keep must close on session expiry");
    assert!(matches!(close_e3, Some(Ok(TungMsg::Close(_))) | None));
    assert!(
        wait_until(StdDuration::from_secs(2), || {
            fx.ws_registry.active_count(&hash_keep) == 0
                && fx.upstream.active_watch_count() == 0
                && fx.upstream.active_exec_count() == 0
        })
        .await
    );

    // C) Also verify watcher relist dropping a disappeared session tears down its WS immediately.
    let (tok_relist, _, _, _) = login_user(&fx.router, "bob", "bob-secret-pass").await;
    let hash_relist = hash_session_token(&tok_relist);
    let (mut watch_relist, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/ws/watch",
            Some("http://localhost:5173"),
            Some(&tok_relist),
            None,
        ),
    )
    .await
    .unwrap();
    assert_eq!(fx.ws_registry.active_count(&hash_relist), 1);

    handle_session_watcher_event(WatcherEvent::Init, &mut staging, &fx.cache, &fx.ws_registry);
    handle_session_watcher_event(
        WatcherEvent::InitDone,
        &mut staging,
        &fx.cache,
        &fx.ws_registry,
    );
    let close_relist = tokio::time::timeout(StdDuration::from_secs(2), watch_relist.next())
        .await
        .expect("watch_relist must close when session disappears on relist");
    assert!(matches!(close_relist, Some(Ok(TungMsg::Close(_))) | None));
    assert!(
        wait_until(StdDuration::from_secs(2), || fx
            .ws_registry
            .active_count(&hash_relist)
            == 0)
        .await
    );
}

// ---------------------------------------------------------------------------
// 4. Round-2 Regression Tests (M1, M2, M3 & Sec-WebSocket-Extensions stripping)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn auth_contract_rate_limiter_bounds_memory_body_size_and_sweeps_expired() {
    let cfg = GatewayConfig {
        login_rate_limit_max: 5,
        login_source_rate_limit_max: 4,
        login_rate_limit_window_seconds: 60,
        ..Default::default()
    };
    let fx = setup_fixture(cfg);

    // 1. Oversized login payload (> 8 KiB) is rejected with 413 before allocating rate-limit state.
    let huge_username = "a".repeat(16 * 1024);
    let oversized = send_http(
        &fx.router,
        Request::post("/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .body(AxumBody::from(
                json!({ "username": huge_username, "password": "x" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(oversized.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(fx.rate_limiter.tracked_bucket_counts(), (0, 0));

    // 2. Syntactically invalid usernames (even within 8 KiB) NEVER allocate per-account buckets,
    //    yet still count against the per-source rate limit and trigger 429.
    for i in 0..4 {
        let invalid_user = format!("INVALID_USER:{i}:{}", "x".repeat(200));
        let resp = send_http(
            &fx.router,
            Request::post("/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(AxumBody::from(
                    json!({ "username": invalid_user, "password": "x" }).to_string(),
                ))
                .unwrap(),
        )
        .await;
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }
    assert_eq!(
        fx.rate_limiter.tracked_bucket_counts(),
        (0, 1),
        "invalid usernames must not populate per_account map"
    );

    // 5th attempt from the same source hits 429 via per-source limit.
    let blocked = send_http(
        &fx.router,
        Request::post("/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .body(AxumBody::from(
                json!({ "username": "alice", "password": "alice-secret-pass" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(blocked.status(), StatusCode::TOO_MANY_REQUESTS);

    // 3. Rotating valid unknown usernames across windows are periodically swept after expiry.
    fx.clock.advance(Duration::seconds(61));
    for i in 0..3 {
        let resp = send_http(
            &fx.router,
            Request::post("/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(AxumBody::from(
                    json!({ "username": format!("unknown-{i}"), "password": "bad" }).to_string(),
                ))
                .unwrap(),
        )
        .await;
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    }
    assert_eq!(fx.rate_limiter.tracked_bucket_counts(), (3, 1));

    // Advance past window and send one new probe -> sweep evicts all 3 expired account buckets.
    fx.clock.advance(Duration::seconds(61));
    let after_window = send_http(
        &fx.router,
        Request::post("/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .body(AxumBody::from(
                json!({ "username": "fresh-probe", "password": "bad" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(after_window.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(
        fx.rate_limiter.tracked_bucket_counts(),
        (1, 1),
        "expired per-account buckets must be swept after window elapses"
    );
}

#[tokio::test]
async fn websocket_contract_revocation_and_expiry_under_client_backpressure() {
    let cfg = GatewayConfig {
        session_ttl_seconds: 300,
        ..Default::default()
    };
    let fx = setup_fixture(cfg);

    let (tok_revoke, csrf_revoke, _, _) =
        login_user(&fx.router, "alice", "alice-secret-pass").await;
    let (tok_expire, _, _, _) = login_user(&fx.router, "bob", "bob-secret-pass").await;
    let hash_revoke = hash_session_token(&tok_revoke);
    let hash_expire = hash_session_token(&tok_expire);

    // A) /ws/watch under client backpressure: client subscribes then STOPS reading completely.
    let (mut stalled_watch, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/ws/watch",
            Some("http://localhost:5173"),
            Some(&tok_revoke),
            None,
        ),
    )
    .await
    .unwrap();
    stalled_watch
        .send(TungMsg::Text(
            json!({
                "action": "subscribe",
                "id": "flood",
                "path": "/api/v1/namespaces/team-a/pods"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    assert!(wait_until(StdDuration::from_secs(2), || fx.upstream.watch_count() == 1).await);

    // Flood 25 * 24 KiB = 600 KiB >> 64 KiB duplex buffer while client never reads -> backpressure!
    let watch_tx = fx.upstream.watch_sender(0).unwrap();
    let big_payload = format!(
        "{{\"type\":\"MODIFIED\",\"object\":{{\"data\":\"{}\"}}}}\n",
        "z".repeat(24 * 1024)
    );
    let big_bytes = Bytes::from(big_payload);
    let flood_task = tokio::spawn(async move {
        for _ in 0..25 {
            if watch_tx.send(Ok(big_bytes.clone())).await.is_err() {
                break;
            }
        }
    });

    // B) pods/exec under client backpressure (also pass Sec-WebSocket-Extensions to verify stripping).
    let mut exec_req_revoke = ws_request(
        "ws://localhost:8080/k8s/clusters/local/api/v1/namespaces/team-a/pods/app/exec?stdin=true&stdout=true",
        Some("http://localhost:5173"),
        Some(&tok_revoke),
        Some("v5.channel.k8s.io"),
    );
    exec_req_revoke.headers_mut().insert(
        header::SEC_WEBSOCKET_EXTENSIONS,
        HeaderValue::from_static("permessage-deflate"),
    );
    let (mut stalled_exec_revoke, _) = connect_ws_over_duplex(fx.router.clone(), exec_req_revoke)
        .await
        .unwrap();

    // Verify Sec-WebSocket-Extensions was stripped before reaching upstream kube-apiserver.
    assert!(
        !fx.upstream.ws_calls()[0]
            .1
            .contains_key(header::SEC_WEBSOCKET_EXTENSIONS),
        "Sec-WebSocket-Extensions must be stripped from upstream exec handshake"
    );

    // Send 16 * 8 KiB frames without ever reading stdout responses -> stalls client_tx!
    let mut chunk = vec![0u8; 8 * 1024 + 1];
    chunk[0] = 0;
    for _ in 0..16 {
        stalled_exec_revoke
            .send(TungMsg::Binary(chunk.clone().into()))
            .await
            .unwrap();
    }

    // Give gateway tasks a moment to saturate duplex buffers and hit write backpressure.
    tokio::time::sleep(StdDuration::from_millis(50)).await;
    assert_eq!(fx.upstream.active_watch_count(), 1);
    assert_eq!(fx.upstream.active_exec_count(), 1);

    // Logout Session 1 -> BOTH stalled watch AND stalled exec must tear down upstream within 2s!
    let logout_resp = send_http(
        &fx.router,
        Request::post("/auth/logout")
            .header(header::COOKIE, format!("akuma_session={tok_revoke}"))
            .header(CSRF_HEADER_NAME, &csrf_revoke)
            .body(AxumBody::empty())
            .unwrap(),
    )
    .await;
    assert_eq!(logout_resp.status(), StatusCode::NO_CONTENT);

    assert!(
        wait_until(StdDuration::from_secs(2), || {
            fx.upstream.active_watch_count() == 0
                && fx.upstream.watch_dropped(0)
                && fx.upstream.active_exec_count() == 0
                && fx.upstream.exec_closed_flags()[0].load(Ordering::SeqCst)
                && fx.ws_registry.active_count(&hash_revoke) == 0
        })
        .await,
        "revocation must terminate upstream watch & exec even under full client backpressure"
    );
    let _ = flood_task.await;
    drop(stalled_watch);
    drop(stalled_exec_revoke);

    // C) Expiry under client backpressure on pods/exec for Bob's session.
    let (mut stalled_exec_expire, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/k8s/clusters/local/api/v1/namespaces/team-a/pods/app/exec?stdin=true&stdout=true",
            Some("http://localhost:5173"),
            Some(&tok_expire),
            Some("v5.channel.k8s.io"),
        ),
    )
    .await
    .unwrap();
    for _ in 0..16 {
        stalled_exec_expire
            .send(TungMsg::Binary(chunk.clone().into()))
            .await
            .unwrap();
    }
    tokio::time::sleep(StdDuration::from_millis(50)).await;
    assert_eq!(fx.upstream.active_exec_count(), 1);

    fx.clock.advance(Duration::seconds(301));
    assert!(
        wait_until(StdDuration::from_secs(2), || {
            fx.upstream.active_exec_count() == 0
                && fx.upstream.exec_closed_flags()[1].load(Ordering::SeqCst)
                && fx.ws_registry.active_count(&hash_expire) == 0
        })
        .await,
        "session expiry must terminate upstream exec even under full client backpressure"
    );
    drop(stalled_exec_expire);
}

#[tokio::test]
async fn websocket_contract_upstream_watch_normal_eof_notifies_client_and_frees_slot() {
    let fx = setup_fixture(GatewayConfig::default());
    let (alice_tok, _, _, _) = login_user(&fx.router, "alice", "alice-secret-pass").await;

    let (mut watch_ws, _) = connect_ws_over_duplex(
        fx.router.clone(),
        ws_request(
            "ws://localhost:8080/ws/watch",
            Some("http://localhost:5173"),
            Some(&alice_tok),
            None,
        ),
    )
    .await
    .unwrap();

    // Subscribe, receive one ADDED event, then cleanly close upstream watch stream (EOF).
    watch_ws
        .send(TungMsg::Text(
            json!({
                "action": "subscribe",
                "id": "sub-eof",
                "path": "/api/v1/namespaces/team-a/pods"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
    assert!(wait_until(StdDuration::from_secs(2), || fx.upstream.watch_count() == 1).await);

    fx.upstream
        .watch_sender(0)
        .unwrap()
        .send(Ok(Bytes::from_static(
            b"{\"type\":\"ADDED\",\"object\":{\"kind\":\"Pod\",\"metadata\":{\"name\":\"p1\"}}}\n",
        )))
        .await
        .unwrap();

    let ev1 = tokio::time::timeout(StdDuration::from_secs(2), watch_ws.next())
        .await
        .expect("initial event timeout")
        .unwrap()
        .unwrap();
    let parsed1: WatchServerMsg = match ev1 {
        TungMsg::Text(t) => serde_json::from_str(&t).unwrap(),
        other => panic!("expected text frame, got {other:?}"),
    };
    assert_eq!(parsed1.id, "sub-eof");
    assert_eq!(parsed1.event["type"], "ADDED");

    // Cleanly close upstream watch stream (simulating kube-apiserver watch timeout EOF).
    fx.upstream.close_watch_stream(0);

    let eof_frame = tokio::time::timeout(StdDuration::from_secs(2), watch_ws.next())
        .await
        .expect("client must receive EOF notification when upstream watch ends cleanly")
        .unwrap()
        .unwrap();
    let parsed_eof: WatchServerMsg = match eof_frame {
        TungMsg::Text(t) => serde_json::from_str(&t).unwrap(),
        other => panic!("expected text frame, got {other:?}"),
    };
    assert_eq!(parsed_eof.id, "sub-eof");
    assert_eq!(parsed_eof.event["type"], "ERROR");
    assert_eq!(parsed_eof.event["object"]["code"], 410);

    // Verify finished subscriptions are removed and do not leak the 64-subscription quota:
    // run 66 distinct sequential watch subscriptions to EOF on the SAME connection.
    for i in 1..=66 {
        let id = format!("seq-{i}");
        watch_ws
            .send(TungMsg::Text(
                json!({
                    "action": "subscribe",
                    "id": id,
                    "path": "/api/v1/namespaces/team-a/pods"
                })
                .to_string()
                .into(),
            ))
            .await
            .unwrap();
        assert!(
            wait_until(StdDuration::from_secs(2), || fx.upstream.watch_count()
                == i + 1)
            .await,
            "sequential subscription #{i} must not hit 64-slot limit"
        );
        fx.upstream.close_watch_stream(i);
        let msg = tokio::time::timeout(StdDuration::from_secs(2), watch_ws.next())
            .await
            .expect("EOF notice timeout")
            .unwrap()
            .unwrap();
        let parsed: WatchServerMsg = match msg {
            TungMsg::Text(t) => serde_json::from_str(&t).unwrap(),
            other => panic!("expected text frame, got {other:?}"),
        };
        assert_eq!(parsed.id, format!("seq-{i}"));
        assert_eq!(parsed.event["type"], "ERROR");
        assert_eq!(parsed.event["object"]["code"], 410);
    }
}
