use std::pin::pin;
use std::time::Duration as StdDuration;

use axum::body::Body;
use axum::extract::ws::{
    CloseFrame as AxumCloseFrame, Message as AxumMsg, WebSocket, WebSocketUpgrade,
};
use axum::extract::FromRequestParts;
use axum::response::Response;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use http::header;
use http::request::Parts;
use http::{Method, Request, StatusCode, Uri};
use time::OffsetDateTime;
use tokio::sync::oneshot;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::CloseFrame as TungCloseFrame;
use tokio_tungstenite::tungstenite::Message as TungMsg;

use crate::backend::{UpstreamError, UpstreamWsStream};
use crate::proxy::proxy_json_error;
use crate::security::{
    apply_proxy_security_headers, inject_impersonation_headers, negotiate_exec_subprotocols,
    sanitize_downstream_response_headers, sanitize_upstream_request_headers, validate_k8s_path,
    PathRejectReason,
};
use crate::state::{AppState, AuthError};
use crate::ws_registry::{RevokeReason, WsRegistrationGuard};

/// Bounded timeout for sending final WebSocket Close frames so stalled peers never block teardown.
const WS_CLOSE_TIMEOUT: StdDuration = StdDuration::from_millis(200);

/// Handles `pods/exec` WebSocket upgrade requests arriving at `/k8s/clusters/local/...`
/// with strict Origin allowlist enforcement, Kubernetes subprotocol negotiation, live
/// impersonation, and immediate revocation teardown (C1, S2, S3, S7).
pub async fn handle_pods_exec_upgrade(
    state: AppState,
    mut parts: Parts,
    raw_k8s_path: &str,
    raw_query: Option<&str>,
) -> Response {
    // 1. Strict Origin allowlist validation BEFORE upgrade (S3).
    let Some(origin) = parts
        .headers
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
    else {
        return proxy_json_error(StatusCode::FORBIDDEN, "missing Origin header");
    };
    if !state.origins.is_allowed(origin) {
        return proxy_json_error(StatusCode::FORBIDDEN, "Origin not allowed");
    }

    // 2. Authenticate session cookie and live identity.
    let auth = match state.authenticate_session(&parts.headers).await {
        Ok(auth) => auth,
        Err(AuthError::Unauthorized(msg)) => {
            return proxy_json_error(StatusCode::UNAUTHORIZED, msg);
        }
        Err(AuthError::Forbidden(msg)) => return proxy_json_error(StatusCode::FORBIDDEN, msg),
        Err(AuthError::BackendUnavailable) => {
            return proxy_json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "session backend unavailable",
            );
        }
    };

    // 3. Validate Kubernetes path, block `*/proxy`, and allow WS upgrades strictly on `pods/exec`.
    let validated = match validate_k8s_path(raw_k8s_path) {
        Ok(v) => v,
        Err(PathRejectReason::ProxySubresourceBlocked) => {
            return proxy_json_error(StatusCode::FORBIDDEN, "proxy subresource is forbidden");
        }
        Err(PathRejectReason::InvalidPath(reason)) => {
            return proxy_json_error(StatusCode::BAD_REQUEST, reason);
        }
    };
    if !validated.is_pods_exec {
        return proxy_json_error(
            StatusCode::FORBIDDEN,
            "websocket upgrade is only permitted for pods/exec",
        );
    }

    // 4. Negotiate supported Kubernetes remotecommand subprotocols.
    let Some(offered_protocols) = negotiate_exec_subprotocols(&parts.headers) else {
        return proxy_json_error(
            StatusCode::BAD_REQUEST,
            "unsupported Kubernetes exec WebSocket subprotocol",
        );
    };

    // 5. Extract Axum WebSocketUpgrade before completing handshake.
    let ws = match WebSocketUpgrade::from_request_parts(&mut parts, &state).await {
        Ok(ws) => ws,
        Err(_) => {
            return proxy_json_error(StatusCode::BAD_REQUEST, "invalid WebSocket upgrade request");
        }
    };

    // 6. Register in WsRegistry and re-validate session to close handshake revocation race (S7).
    let (reg_guard, mut revoke_rx) = state.ws_registry.register(auth.session_hash.clone());
    let (expires_at, identity) = match state.revalidate_session_by_hash(&auth.session_hash).await {
        Ok(res) => res,
        Err(AuthError::Unauthorized(msg)) => {
            drop(reg_guard);
            return proxy_json_error(StatusCode::UNAUTHORIZED, msg);
        }
        Err(AuthError::Forbidden(msg)) => {
            drop(reg_guard);
            return proxy_json_error(StatusCode::FORBIDDEN, msg);
        }
        Err(AuthError::BackendUnavailable) => {
            drop(reg_guard);
            return proxy_json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "session backend unavailable",
            );
        }
    };

    // 7. Build sanitized upstream WS request targeting local kube-apiserver with fresh impersonation.
    let target_pq = match raw_query {
        Some(q) if !q.is_empty() => format!("{}?{q}", validated.path),
        _ => validated.path,
    };
    let upstream_uri: Uri = match target_pq.parse() {
        Ok(u) => u,
        Err(_) => {
            drop(reg_guard);
            return proxy_json_error(StatusCode::BAD_REQUEST, "invalid upstream exec URI");
        }
    };

    let mut upstream_headers = sanitize_upstream_request_headers(&parts.headers);
    if inject_impersonation_headers(
        &mut upstream_headers,
        &identity.username,
        &identity.impersonate_groups,
    )
    .is_err()
    {
        drop(reg_guard);
        return proxy_json_error(StatusCode::FORBIDDEN, "forbidden impersonation identity");
    }

    let mut upstream_req = match Request::builder()
        .method(Method::GET)
        .uri(upstream_uri)
        .body(())
    {
        Ok(r) => r,
        Err(_) => {
            drop(reg_guard);
            return proxy_json_error(
                StatusCode::BAD_REQUEST,
                "failed to build upstream exec request",
            );
        }
    };
    *upstream_req.headers_mut() = upstream_headers;

    // 8. Establish upstream kube-apiserver WebSocket BEFORE returning 101 to the browser so we
    //    echo the exact negotiated subprotocol and surface RBAC/404 denials cleanly.
    let mut upstream_conn = match state
        .upstream
        .connect_ws(upstream_req, &offered_protocols)
        .await
    {
        Ok(conn) => conn,
        Err(UpstreamError::WsRejected {
            status,
            headers,
            body,
        }) => {
            drop(reg_guard);
            let mut resp = Response::new(Body::from(body));
            *resp.status_mut() = status;
            *resp.headers_mut() = sanitize_downstream_response_headers(&headers);
            return apply_proxy_security_headers(resp);
        }
        Err(e) => {
            drop(reg_guard);
            tracing::warn!(error = %e, "upstream pods/exec WebSocket connection failed");
            return proxy_json_error(StatusCode::BAD_GATEWAY, "upstream exec websocket error");
        }
    };

    // Re-check for revocation that might have occurred while upstream handshake was in flight.
    if revoke_rx.try_recv().is_ok()
        || state
            .revalidate_session_by_hash(&auth.session_hash)
            .await
            .is_err()
    {
        let _ = tokio::time::timeout(WS_CLOSE_TIMEOUT, upstream_conn.stream.close(None)).await;
        drop(reg_guard);
        return proxy_json_error(StatusCode::UNAUTHORIZED, "session revoked");
    }

    let selected_protocol = upstream_conn.protocol;
    let upstream_stream = upstream_conn.stream;
    ws.protocols([selected_protocol])
        .on_upgrade(move |client_socket| async move {
            bridge_exec_sockets(
                state,
                client_socket,
                upstream_stream,
                expires_at,
                reg_guard,
                revoke_rx,
            )
            .await;
        })
}

async fn bridge_exec_sockets(
    state: AppState,
    client_socket: WebSocket,
    upstream_stream: UpstreamWsStream,
    expires_at: OffsetDateTime,
    _reg_guard: WsRegistrationGuard,
    mut revoke_rx: oneshot::Receiver<RevokeReason>,
) {
    let (mut client_tx, mut client_rx) = client_socket.split();
    let (mut upstream_tx, mut upstream_rx) = upstream_stream.split();
    let mut expiry_timer = pin!(state.clock.sleep_until(expires_at));

    // Run both directions concurrently under the outer revocation/expiry select so:
    // - Bidirectional heavy traffic never deadlocks.
    // - Backpressure on either peer never blocks revocation or expiry teardown (M1).
    let revoke_reason: Option<RevokeReason> = tokio::select! {
        biased;
        revoked = &mut revoke_rx => {
            Some(revoked.unwrap_or(RevokeReason::SessionDeleted))
        }
        () = &mut expiry_timer => {
            Some(RevokeReason::SessionExpired)
        }
        () = forward_client_to_upstream(&mut client_rx, &mut upstream_tx) => {
            None
        }
        () = forward_upstream_to_client(&mut upstream_rx, &mut client_tx) => {
            None
        }
    };

    // Close and drop UPSTREAM FIRST (with bounded timeout) so kube-apiserver exec terminates
    // promptly even if the browser client has stopped reading.
    if let Some(reason) = revoke_reason {
        let reason_str = reason.as_close_reason();
        let _ = tokio::time::timeout(
            WS_CLOSE_TIMEOUT,
            upstream_tx.send(TungMsg::Close(Some(TungCloseFrame {
                code: CloseCode::Policy,
                reason: reason_str.into(),
            }))),
        )
        .await;
    }
    let _ = tokio::time::timeout(WS_CLOSE_TIMEOUT, upstream_tx.close()).await;
    drop(upstream_tx);
    drop(upstream_rx);

    if let Some(reason) = revoke_reason {
        let reason_str = reason.as_close_reason();
        let _ = tokio::time::timeout(
            WS_CLOSE_TIMEOUT,
            client_tx.send(AxumMsg::Close(Some(AxumCloseFrame {
                code: 1008,
                reason: reason_str.into(),
            }))),
        )
        .await;
    }
    let _ = tokio::time::timeout(WS_CLOSE_TIMEOUT, client_tx.close()).await;
}

async fn forward_client_to_upstream(
    client_rx: &mut SplitStream<WebSocket>,
    upstream_tx: &mut SplitSink<UpstreamWsStream, TungMsg>,
) {
    while let Some(client_msg) = client_rx.next().await {
        match client_msg {
            Ok(AxumMsg::Binary(data)) => {
                if upstream_tx.send(TungMsg::Binary(data)).await.is_err() {
                    break;
                }
            }
            Ok(AxumMsg::Text(text)) => {
                if upstream_tx
                    .send(TungMsg::Text(text.as_str().into()))
                    .await
                    .is_err()
                {
                    break;
                }
            }
            Ok(AxumMsg::Ping(data)) => {
                if upstream_tx.send(TungMsg::Ping(data)).await.is_err() {
                    break;
                }
            }
            Ok(AxumMsg::Pong(data)) => {
                if upstream_tx.send(TungMsg::Pong(data)).await.is_err() {
                    break;
                }
            }
            Ok(AxumMsg::Close(frame)) => {
                let tung_frame = frame.map(|f| TungCloseFrame {
                    code: CloseCode::from(f.code),
                    reason: f.reason.as_str().into(),
                });
                let _ = tokio::time::timeout(
                    WS_CLOSE_TIMEOUT,
                    upstream_tx.send(TungMsg::Close(tung_frame)),
                )
                .await;
                break;
            }
            Err(_) => break,
        }
    }
}

async fn forward_upstream_to_client(
    upstream_rx: &mut SplitStream<UpstreamWsStream>,
    client_tx: &mut SplitSink<WebSocket, AxumMsg>,
) {
    while let Some(upstream_msg) = upstream_rx.next().await {
        match upstream_msg {
            Ok(TungMsg::Binary(data)) => {
                if client_tx.send(AxumMsg::Binary(data)).await.is_err() {
                    break;
                }
            }
            Ok(TungMsg::Text(text)) => {
                if client_tx
                    .send(AxumMsg::Text(text.as_str().into()))
                    .await
                    .is_err()
                {
                    break;
                }
            }
            Ok(TungMsg::Ping(data)) => {
                if client_tx.send(AxumMsg::Ping(data)).await.is_err() {
                    break;
                }
            }
            Ok(TungMsg::Pong(data)) => {
                if client_tx.send(AxumMsg::Pong(data)).await.is_err() {
                    break;
                }
            }
            Ok(TungMsg::Close(frame)) => {
                let axum_frame = frame.map(|f| AxumCloseFrame {
                    code: u16::from(f.code),
                    reason: f.reason.as_str().into(),
                });
                let _ = tokio::time::timeout(
                    WS_CLOSE_TIMEOUT,
                    client_tx.send(AxumMsg::Close(axum_frame)),
                )
                .await;
                break;
            }
            Ok(TungMsg::Frame(_)) => {}
            Err(_) => break,
        }
    }
}
