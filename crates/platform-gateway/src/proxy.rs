use axum::body::Body;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::Json;
use http::{Method, Request, StatusCode, Uri};
use serde::Serialize;

use crate::backend::UpstreamError;
use crate::security::{
    apply_proxy_security_headers, inject_impersonation_headers, is_websocket_upgrade,
    sanitize_downstream_response_headers, sanitize_upstream_request_headers, validate_k8s_path,
    verify_csrf_token, PathRejectReason, CSRF_HEADER_NAME,
};
use crate::state::{AppState, AuthError};
use crate::ws_exec::handle_pods_exec_upgrade;

const K8S_PROXY_PREFIX: &str = "/k8s/clusters/local";

#[derive(Serialize)]
struct ProxyErrorBody {
    error: &'static str,
}

pub(crate) fn proxy_json_error(status: StatusCode, error: &'static str) -> Response {
    apply_proxy_security_headers((status, Json(ProxyErrorBody { error })).into_response())
}

/// `ANY /k8s/clusters/local/{*path}` — Impersonating Kubernetes API proxy and `pods/exec`
/// WebSocket upgrade dispatcher (C1, S2, S3, S6, S7).
pub async fn handle_k8s_proxy(State(state): State<AppState>, req: Request<Body>) -> Response {
    let raw_uri_path = req.uri().path().to_string();
    let raw_query = req.uri().query().map(str::to_string);

    let Some(raw_k8s_path) = raw_uri_path.strip_prefix(K8S_PROXY_PREFIX) else {
        return proxy_json_error(StatusCode::NOT_FOUND, "unknown proxy prefix");
    };

    // WebSocket upgrade path (only permitted for `pods/exec` with strict Origin validation).
    if is_websocket_upgrade(req.headers()) {
        let (parts, _body) = req.into_parts();
        return handle_pods_exec_upgrade(state, parts, raw_k8s_path, raw_query.as_deref()).await;
    }

    // 1. Validate HTTP method.
    let method = req.method().clone();
    let is_read_only = matches!(method, Method::GET | Method::HEAD | Method::OPTIONS);
    let is_write = matches!(
        method,
        Method::POST | Method::PUT | Method::PATCH | Method::DELETE
    );
    if !is_read_only && !is_write {
        return proxy_json_error(StatusCode::METHOD_NOT_ALLOWED, "method not allowed");
    }

    // 2. Authenticate session from HttpOnly cookie and resolve live identity.
    let auth = match state.authenticate_session(req.headers()).await {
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

    // 3. Enforce X-CSRF-Token on all non-read-only HTTP methods.
    if is_write {
        let csrf_ok = req
            .headers()
            .get(CSRF_HEADER_NAME)
            .and_then(|v| v.to_str().ok())
            .map(|provided| verify_csrf_token(&auth.raw_token, provided))
            .unwrap_or(false);
        if !csrf_ok {
            return proxy_json_error(StatusCode::FORBIDDEN, "invalid or missing CSRF token");
        }
    }

    // 4. Structurally validate Kubernetes target path and block all `*/proxy` subresources (S2).
    let validated = match validate_k8s_path(raw_k8s_path) {
        Ok(v) => v,
        Err(PathRejectReason::ProxySubresourceBlocked) => {
            return proxy_json_error(StatusCode::FORBIDDEN, "proxy subresource is forbidden");
        }
        Err(PathRejectReason::InvalidPath(reason)) => {
            return proxy_json_error(StatusCode::BAD_REQUEST, reason);
        }
    };

    // 5. Build relative upstream URI targeting the fixed local kube-apiserver.
    let target_pq = match raw_query.as_deref() {
        Some(q) if !q.is_empty() => format!("{}?{q}", validated.path),
        _ => validated.path,
    };
    let upstream_uri: Uri = match target_pq.parse() {
        Ok(u) => u,
        Err(_) => return proxy_json_error(StatusCode::BAD_REQUEST, "invalid upstream URI"),
    };

    // 6. Strip all client auth/impersonation/cookie/CSRF/hop-by-hop headers and inject trusted
    //    impersonation headers validated by `platform_common::identity`.
    let (parts, body) = req.into_parts();
    let mut upstream_headers = sanitize_upstream_request_headers(&parts.headers);
    if inject_impersonation_headers(
        &mut upstream_headers,
        &auth.identity.username,
        &auth.identity.impersonate_groups,
    )
    .is_err()
    {
        return proxy_json_error(StatusCode::FORBIDDEN, "forbidden impersonation identity");
    }

    let mut upstream_req = match Request::builder()
        .method(method)
        .uri(upstream_uri)
        .body(body)
    {
        Ok(r) => r,
        Err(_) => {
            return proxy_json_error(StatusCode::BAD_REQUEST, "failed to build upstream request")
        }
    };
    *upstream_req.headers_mut() = upstream_headers;

    // 7. Forward request to kube-apiserver and enforce nosniff + CSP sandbox on all responses (S2).
    match state
        .upstream
        .send_http(upstream_req, state.config.max_proxy_body_bytes)
        .await
    {
        Ok(upstream_resp) => {
            let (resp_parts, resp_body) = upstream_resp.into_parts();
            let mut resp = Response::new(resp_body);
            *resp.status_mut() = resp_parts.status;
            *resp.headers_mut() = sanitize_downstream_response_headers(&resp_parts.headers);
            apply_proxy_security_headers(resp)
        }
        Err(UpstreamError::BodyTooLarge) => {
            proxy_json_error(StatusCode::PAYLOAD_TOO_LARGE, "request body too large")
        }
        Err(e) => {
            tracing::warn!(error = %e, "upstream kube-apiserver HTTP proxy error");
            proxy_json_error(StatusCode::BAD_GATEWAY, "upstream kubernetes API error")
        }
    }
}
