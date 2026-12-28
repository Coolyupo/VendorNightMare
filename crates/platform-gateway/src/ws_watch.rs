use std::collections::HashMap;
use std::pin::pin;
use std::time::Duration as StdDuration;

use axum::body::Body;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::Json;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use http::header;
use http::{HeaderMap, Method, Request, StatusCode, Uri};
use http_body_util::BodyExt;
use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use time::OffsetDateTime;
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::security::{
    apply_no_store_headers, inject_impersonation_headers, validate_k8s_path_and_query,
    PathRejectReason,
};
use crate::state::{AppState, AuthError};
use crate::ws_registry::{RevokeReason, WsRegistrationGuard};

/// Maximum concurrent watch subscriptions multiplexed over a single `/ws/watch` connection.
const MAX_SUBSCRIPTIONS_PER_WS: usize = 64;
/// Maximum size of a single NDJSON watch event line (4 MiB).
const MAX_WATCH_LINE_BYTES: usize = 4 * 1024 * 1024;
/// Bounded timeout for sending the final WebSocket Close frame so stalled clients cannot block
/// session revocation cleanup.
const WS_CLOSE_TIMEOUT: StdDuration = StdDuration::from_millis(200);

#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum WatchClientMsg {
    Subscribe {
        id: String,
        path: String,
        #[serde(rename = "resourceVersion")]
        resource_version: Option<String>,
    },
    Unsubscribe {
        id: String,
    },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WatchServerMsg {
    pub id: String,
    pub event: Value,
}

enum WatchTaskMsg {
    Event {
        generation: u64,
        msg: WatchServerMsg,
    },
    Ended {
        id: String,
        generation: u64,
        notify: Option<WatchServerMsg>,
    },
}

struct ActiveSubscription {
    generation: u64,
    handle: JoinHandle<()>,
}

/// Collection of active upstream watch tasks that aborts every task automatically on drop.
#[derive(Default)]
struct SubscriptionTable {
    entries: HashMap<String, ActiveSubscription>,
}

impl SubscriptionTable {
    fn insert(&mut self, id: String, generation: u64, handle: JoinHandle<()>) {
        if let Some(prev) = self
            .entries
            .insert(id, ActiveSubscription { generation, handle })
        {
            prev.handle.abort();
        }
    }

    fn remove_and_abort(&mut self, id: &str) {
        if let Some(prev) = self.entries.remove(id) {
            prev.handle.abort();
        }
    }

    fn is_current(&self, id: &str, generation: u64) -> bool {
        self.entries
            .get(id)
            .map(|entry| entry.generation == generation)
            .unwrap_or(false)
    }

    fn remove_if_current(&mut self, id: &str, generation: u64) -> bool {
        if self.is_current(id, generation) {
            self.entries.remove(id);
            true
        } else {
            false
        }
    }

    fn len(&self) -> usize {
        self.entries.len()
    }

    fn contains_key(&self, id: &str) -> bool {
        self.entries.contains_key(id)
    }

    fn abort_all(&mut self) {
        for (_, sub) in self.entries.drain() {
            sub.handle.abort();
        }
    }
}

impl Drop for SubscriptionTable {
    fn drop(&mut self) {
        self.abort_all();
    }
}

#[derive(Serialize)]
struct ErrorBody {
    error: &'static str,
}

fn ws_error(status: StatusCode, error: &'static str) -> Response {
    apply_no_store_headers((status, Json(ErrorBody { error })).into_response())
}

/// `GET /ws/watch` — Origin-checked, session-revocation-aware multiplexed Kubernetes Watch
/// WebSocket (S3, S7).
pub async fn handle_watch_ws(
    State(state): State<AppState>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    // 1. Strict Origin allowlist validation BEFORE WebSocket upgrade (S3).
    let Some(origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) else {
        return ws_error(StatusCode::FORBIDDEN, "missing Origin header");
    };
    if !state.origins.is_allowed(origin) {
        return ws_error(StatusCode::FORBIDDEN, "Origin not allowed");
    }

    // 2. Authenticate session cookie and live identity.
    let auth = match state.authenticate_session(&headers).await {
        Ok(auth) => auth,
        Err(AuthError::Unauthorized(msg)) => return ws_error(StatusCode::UNAUTHORIZED, msg),
        Err(AuthError::Forbidden(msg)) => return ws_error(StatusCode::FORBIDDEN, msg),
        Err(AuthError::BackendUnavailable) => {
            return ws_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "session backend unavailable",
            );
        }
    };

    // 3. Register connection in WsRegistry BEFORE completing handshake, then re-validate to
    //    close any revocation race during upgrade (S7).
    let (reg_guard, revoke_rx) = state.ws_registry.register(auth.session_hash.clone());
    let (expires_at, _identity) = match state.revalidate_session_by_hash(&auth.session_hash).await {
        Ok(res) => res,
        Err(AuthError::Unauthorized(msg)) => {
            drop(reg_guard);
            return ws_error(StatusCode::UNAUTHORIZED, msg);
        }
        Err(AuthError::Forbidden(msg)) => {
            drop(reg_guard);
            return ws_error(StatusCode::FORBIDDEN, msg);
        }
        Err(AuthError::BackendUnavailable) => {
            drop(reg_guard);
            return ws_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "session backend unavailable",
            );
        }
    };

    let session_hash = auth.session_hash;
    ws.on_upgrade(move |socket| async move {
        run_watch_socket(
            state,
            socket,
            session_hash,
            expires_at,
            reg_guard,
            revoke_rx,
        )
        .await;
    })
}

async fn run_watch_socket(
    state: AppState,
    socket: WebSocket,
    session_hash: String,
    expires_at: OffsetDateTime,
    _reg_guard: WsRegistrationGuard,
    mut revoke_rx: oneshot::Receiver<RevokeReason>,
) {
    let (mut ws_tx, mut ws_rx) = socket.split();
    let mut subscriptions = SubscriptionTable::default();
    let mut expiry_timer = pin!(state.clock.sleep_until(expires_at));

    // Outer select wraps the ENTIRE forwarding pump so revocation or expiry cancels any
    // in-flight `ws_tx.send(...)` immediately even when the client stops reading (backpressure).
    let close_reason: Option<RevokeReason> = tokio::select! {
        biased;
        revoked = &mut revoke_rx => {
            Some(revoked.unwrap_or(RevokeReason::SessionDeleted))
        }
        () = &mut expiry_timer => {
            Some(RevokeReason::SessionExpired)
        }
        reason = run_watch_pump(&state, &mut ws_tx, &mut ws_rx, &session_hash, &mut subscriptions) => {
            reason
        }
    };

    // Abort all upstream watch streams FIRST before attempting any socket close I/O.
    subscriptions.abort_all();

    if let Some(reason) = close_reason {
        let _ = tokio::time::timeout(
            WS_CLOSE_TIMEOUT,
            ws_tx.send(Message::Close(Some(CloseFrame {
                code: 1008,
                reason: reason.as_close_reason().into(),
            }))),
        )
        .await;
    }
    let _ = tokio::time::timeout(WS_CLOSE_TIMEOUT, ws_tx.close()).await;
}

async fn run_watch_pump(
    state: &AppState,
    ws_tx: &mut SplitSink<WebSocket, Message>,
    ws_rx: &mut SplitStream<WebSocket>,
    session_hash: &str,
    subscriptions: &mut SubscriptionTable,
) -> Option<RevokeReason> {
    let (event_tx, mut event_rx) = mpsc::channel::<WatchTaskMsg>(256);
    let mut next_gen: u64 = 0;

    loop {
        tokio::select! {
            Some(task_msg) = event_rx.recv() => {
                match task_msg {
                    WatchTaskMsg::Event { generation, msg } => {
                        if !subscriptions.is_current(&msg.id, generation) {
                            continue;
                        }
                        if send_server_msg(ws_tx, &msg).await.is_err() {
                            return None;
                        }
                    }
                    WatchTaskMsg::Ended { id, generation, notify } => {
                        if !subscriptions.remove_if_current(&id, generation) {
                            continue;
                        }
                        if let Some(msg) = notify {
                            if send_server_msg(ws_tx, &msg).await.is_err() {
                                return None;
                            }
                        }
                    }
                }
            }
            incoming = ws_rx.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        match serde_json::from_str::<WatchClientMsg>(text.as_str()) {
                            Ok(WatchClientMsg::Subscribe { id, path, resource_version }) => {
                                if id.is_empty() {
                                    let err = build_watch_error_msg(id, 400, "BadRequest", "subscription id must not be empty");
                                    if send_server_msg(ws_tx, &err).await.is_err() {
                                        return None;
                                    }
                                    continue;
                                }
                                // Re-validate session & resolve live identity on EVERY subscribe.
                                let identity = match state.revalidate_session_by_hash(session_hash).await {
                                    Ok((_, id_res)) => id_res,
                                    Err(_) => {
                                        return Some(RevokeReason::SessionDeleted);
                                    }
                                };

                                if !subscriptions.contains_key(&id) && subscriptions.len() >= MAX_SUBSCRIPTIONS_PER_WS {
                                    let err = build_watch_error_msg(id, 429, "TooManyRequests", "too many active watch subscriptions");
                                    if send_server_msg(ws_tx, &err).await.is_err() {
                                        return None;
                                    }
                                    continue;
                                }

                                let (validated, existing_query) = match validate_k8s_path_and_query(&path) {
                                    Ok(v) => v,
                                    Err(PathRejectReason::ProxySubresourceBlocked) => {
                                        let err = build_watch_error_msg(id, 403, "Forbidden", "proxy subresource is forbidden");
                                        if send_server_msg(ws_tx, &err).await.is_err() {
                                            return None;
                                        }
                                        continue;
                                    }
                                    Err(PathRejectReason::InvalidPath(reason)) => {
                                        let err = build_watch_error_msg(id, 400, "BadRequest", reason);
                                        if send_server_msg(ws_tx, &err).await.is_err() {
                                            return None;
                                        }
                                        continue;
                                    }
                                };

                                let watch_uri = match build_watch_uri(
                                    &validated.path,
                                    existing_query,
                                    resource_version.as_deref(),
                                ) {
                                    Ok(u) => u,
                                    Err(_) => {
                                        let err = build_watch_error_msg(id, 400, "BadRequest", "invalid watch URI");
                                        if send_server_msg(ws_tx, &err).await.is_err() {
                                            return None;
                                        }
                                        continue;
                                    }
                                };

                                let mut headers = HeaderMap::new();
                                if inject_impersonation_headers(
                                    &mut headers,
                                    &identity.username,
                                    &identity.impersonate_groups,
                                )
                                .is_err()
                                {
                                    let err = build_watch_error_msg(id, 403, "Forbidden", "forbidden impersonation identity");
                                    if send_server_msg(ws_tx, &err).await.is_err() {
                                        return None;
                                    }
                                    continue;
                                }

                                next_gen += 1;
                                let generation = next_gen;
                                let state_clone = state.clone();
                                let tx_clone = event_tx.clone();
                                let sub_id = id.clone();
                                let handle = tokio::spawn(async move {
                                    run_upstream_watch(state_clone, sub_id, generation, watch_uri, headers, tx_clone).await;
                                });
                                subscriptions.insert(id, generation, handle);
                            }
                            Ok(WatchClientMsg::Unsubscribe { id }) => {
                                subscriptions.remove_and_abort(&id);
                            }
                            Err(_) => {
                                let err = build_watch_error_msg(String::new(), 400, "BadRequest", "invalid watch message");
                                if send_server_msg(ws_tx, &err).await.is_err() {
                                    return None;
                                }
                            }
                        }
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        if ws_tx.send(Message::Pong(payload)).await.is_err() {
                            return None;
                        }
                    }
                    Some(Ok(Message::Pong(_))) => {}
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => {
                        return None;
                    }
                    Some(Ok(Message::Binary(_))) => {}
                }
            }
        }
    }
}

async fn send_server_msg(
    ws_tx: &mut SplitSink<WebSocket, Message>,
    msg: &WatchServerMsg,
) -> Result<(), axum::Error> {
    if let Ok(text) = serde_json::to_string(msg) {
        ws_tx.send(Message::Text(text.into())).await?;
    }
    Ok(())
}

async fn run_upstream_watch(
    state: AppState,
    sub_id: String,
    generation: u64,
    uri: Uri,
    headers: HeaderMap,
    event_tx: mpsc::Sender<WatchTaskMsg>,
) {
    let mut req = match Request::builder()
        .method(Method::GET)
        .uri(uri)
        .body(Body::empty())
    {
        Ok(r) => r,
        Err(_) => {
            send_ended(
                &event_tx,
                sub_id,
                generation,
                400,
                "BadRequest",
                "failed to construct watch request",
            )
            .await;
            return;
        }
    };
    *req.headers_mut() = headers;

    let resp = match state.upstream.send_http(req, 0).await {
        Ok(r) => r,
        Err(e) => {
            send_ended(
                &event_tx,
                sub_id,
                generation,
                502,
                "BadGateway",
                &format!("upstream watch error: {e}"),
            )
            .await;
            return;
        }
    };

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        send_ended(
            &event_tx,
            sub_id,
            generation,
            code,
            "UpstreamError",
            &format!("upstream watch rejected with status {code}"),
        )
        .await;
        return;
    }

    let mut body = resp.into_body();
    let mut buffer = Vec::new();

    while let Some(frame_res) = body.frame().await {
        let Ok(frame) = frame_res else {
            send_ended(
                &event_tx,
                sub_id,
                generation,
                502,
                "BadGateway",
                "upstream watch stream interrupted",
            )
            .await;
            return;
        };
        let Ok(chunk) = frame.into_data() else {
            continue;
        };

        for &byte in chunk.as_ref() {
            if byte == b'\n' {
                if !buffer.is_empty() {
                    if let Ok(event) = serde_json::from_slice::<Value>(&buffer) {
                        if event_tx
                            .send(WatchTaskMsg::Event {
                                generation,
                                msg: WatchServerMsg {
                                    id: sub_id.clone(),
                                    event,
                                },
                            })
                            .await
                            .is_err()
                        {
                            return;
                        }
                    }
                    buffer.clear();
                }
            } else {
                if buffer.len() >= MAX_WATCH_LINE_BYTES {
                    send_ended(
                        &event_tx,
                        sub_id,
                        generation,
                        502,
                        "BadGateway",
                        "watch event exceeds max line size",
                    )
                    .await;
                    return;
                }
                buffer.push(byte);
            }
        }
    }

    if !buffer.is_empty() {
        if let Ok(event) = serde_json::from_slice::<Value>(&buffer) {
            if event_tx
                .send(WatchTaskMsg::Event {
                    generation,
                    msg: WatchServerMsg {
                        id: sub_id.clone(),
                        event,
                    },
                })
                .await
                .is_err()
            {
                return;
            }
        }
    }

    // Notify client explicitly when upstream kube-apiserver cleanly closes the watch stream
    // (e.g. periodic apiserver watch timeout) so the console re-lists and resubscribes, and
    // free the finished slot in `SubscriptionTable`.
    send_ended(
        &event_tx,
        sub_id,
        generation,
        410,
        "Expired",
        "upstream watch stream closed; please re-list and resubscribe",
    )
    .await;
}

async fn send_ended(
    tx: &mpsc::Sender<WatchTaskMsg>,
    id: String,
    generation: u64,
    code: u16,
    reason: &str,
    message: &str,
) {
    let notify = build_watch_error_msg(id.clone(), code, reason, message);
    let _ = tx
        .send(WatchTaskMsg::Ended {
            id,
            generation,
            notify: Some(notify),
        })
        .await;
}

fn build_watch_error_msg(id: String, code: u16, reason: &str, message: &str) -> WatchServerMsg {
    WatchServerMsg {
        id,
        event: json!({
            "type": "ERROR",
            "object": {
                "kind": "Status",
                "apiVersion": "v1",
                "status": "Failure",
                "reason": reason,
                "message": message,
                "code": code,
            }
        }),
    }
}

fn build_watch_uri(
    validated_path: &str,
    existing_query: Option<&str>,
    resource_version: Option<&str>,
) -> Result<Uri, http::uri::InvalidUri> {
    let mut params: Vec<String> = Vec::new();
    if let Some(q) = existing_query {
        for pair in q.split('&') {
            if pair.is_empty() {
                continue;
            }
            let key = pair.split('=').next().unwrap_or("");
            if key == "watch" || (key == "resourceVersion" && resource_version.is_some()) {
                continue;
            }
            params.push(pair.to_string());
        }
    }
    params.push("watch=true".to_string());
    if let Some(rv) = resource_version.filter(|s| !s.is_empty()) {
        let encoded = utf8_percent_encode(rv, NON_ALPHANUMERIC).to_string();
        params.push(format!("resourceVersion={encoded}"));
    }
    let pq = format!("{validated_path}?{}", params.join("&"));
    pq.parse()
}
