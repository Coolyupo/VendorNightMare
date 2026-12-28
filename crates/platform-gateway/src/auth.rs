use std::net::SocketAddr;

use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::Json;
use http::header::{self, HeaderValue};
use http::{Extensions, HeaderMap, StatusCode};
use k8s_openapi::apimachinery::pkg::apis::meta::v1::ObjectMeta;
use platform_api_types::{Session, SessionSpec, CREDENTIALS_NAMESPACE, PLATFORM_SYSTEM_NAMESPACE};
use platform_common::identity::{hash_session_token, validate_local_username};
use platform_common::password::{credential_secret_name, extract_password_hash, verify_password};
use serde::{Deserialize, Serialize};
use time::format_description::well_known::Rfc3339;
use time::Duration;

use crate::audit::{AuditEvent, AuditOutcome};
use crate::cache::is_user_disabled;
use crate::security::{
    apply_no_store_headers, build_clear_session_cookie, build_set_session_cookie,
    derive_csrf_token, generate_session_token, verify_csrf_token, CSRF_HEADER_NAME,
};
use crate::state::{AppState, AuthError};
use crate::ws_registry::RevokeReason;

/// Maximum JSON payload accepted by `POST /auth/login` (8 KiB, M3).
pub const MAX_LOGIN_BODY_BYTES: usize = 8 * 1024;

#[derive(Serialize)]
pub struct ProvidersResponse {
    pub local: bool,
    pub oidc: Vec<String>,
}

#[derive(Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionUser {
    pub username: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    pub groups: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionResponse {
    pub user: SessionUser,
    pub csrf_token: String,
}

#[derive(Serialize)]
struct ErrorBody {
    error: &'static str,
}

fn json_error(status: StatusCode, message: &'static str) -> Response {
    apply_no_store_headers((status, Json(ErrorBody { error: message })).into_response())
}

fn uniform_login_unauthorized() -> Response {
    json_error(StatusCode::UNAUTHORIZED, "invalid credentials")
}

/// `GET /auth/providers` — Phase 0 supports local authentication only (`oidc: []`).
pub async fn providers() -> Response {
    apply_no_store_headers(
        Json(ProvidersResponse {
            local: true,
            oidc: Vec::new(),
        })
        .into_response(),
    )
}

/// `POST /auth/login` — Local username/password authentication backed by `User` CRs and
/// `akuma-credentials` Argon2id Secrets, creating a `platform-system/Session` CR (C3, S5).
pub async fn login(
    State(state): State<AppState>,
    extensions: Extensions,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    // 1. Enforce JSON Content-Type.
    if !is_json_content_type(&headers) {
        return json_error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "content-type must be application/json",
        );
    }

    // 2. Reject disallowed browser Origin header if present.
    if let Some(origin_val) = headers.get(header::ORIGIN) {
        let allowed = origin_val
            .to_str()
            .map(|s| state.origins.is_allowed(s))
            .unwrap_or(false);
        if !allowed {
            return json_error(StatusCode::FORBIDDEN, "origin not allowed");
        }
    }

    // 3. Enforce strict login body size limit before JSON parsing (defense in depth alongside
    //    route-level DefaultBodyLimit, M3).
    if body.len() > MAX_LOGIN_BODY_BYTES {
        return json_error(StatusCode::PAYLOAD_TOO_LARGE, "login payload too large");
    }

    // 4. Parse JSON payload.
    let req: LoginRequest = match serde_json::from_slice(&body) {
        Ok(parsed) => parsed,
        Err(_) => return json_error(StatusCode::BAD_REQUEST, "invalid JSON login payload"),
    };

    let now = state.clock.now();
    let connect_info = extensions.get::<axum::extract::ConnectInfo<SocketAddr>>();
    let source = state.client_source(&headers, connect_info);
    // Only allocate per-account rate-limit buckets for syntactically valid local usernames
    // (<= 63 char DNS labels); invalid usernames count strictly against the source bucket (M3).
    let valid_username = validate_local_username(&req.username).is_ok();
    let account_key = valid_username.then_some(req.username.as_str());

    // 5. Rate-limit check BEFORE credential lookup / Argon2id verification (S5).
    if let Some(retry_after) = state.rate_limiter.check_limited(account_key, &source, now) {
        state.audit.record(AuditEvent::new(
            now,
            "auth.login",
            AuditOutcome::RateLimited,
            &req.username,
            &source,
            "rate_limited",
        ));
        let mut resp = json_error(StatusCode::TOO_MANY_REQUESTS, "too many login attempts");
        if let Ok(val) = HeaderValue::from_str(&retry_after.to_string()) {
            resp.headers_mut().insert(header::RETRY_AFTER, val);
        }
        return resp;
    }

    // 6. Bound concurrent Argon2id verifications.
    let Some(_permit) = state.rate_limiter.try_acquire_verify_permit() else {
        state.audit.record(AuditEvent::new(
            now,
            "auth.login",
            AuditOutcome::RateLimited,
            &req.username,
            &source,
            "concurrency_limited",
        ));
        return json_error(
            StatusCode::TOO_MANY_REQUESTS,
            "login verification capacity exceeded",
        );
    };

    // 7. Validate username format & non-empty password.
    if req.password.is_empty() || !valid_username {
        state.rate_limiter.record_failure(account_key, &source, now);
        state.audit.record(AuditEvent::new(
            now,
            "auth.login",
            AuditOutcome::Failure,
            &req.username,
            &source,
            "invalid_credentials",
        ));
        return uniform_login_unauthorized();
    }

    // 7. Look up User CR (cache first, direct GET fallback on miss) and enforce enabled status.
    let user = match state.cache.get_user(&req.username) {
        Some(u) => Some(u),
        None => match state.store.get_user(&req.username).await {
            Ok(Some(u)) => {
                state.cache.apply_user(u.clone());
                Some(u)
            }
            Ok(None) => None,
            Err(_) => {
                return json_error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "authentication backend unavailable",
                );
            }
        },
    };

    let Some(user) = user else {
        state.rate_limiter.record_failure(account_key, &source, now);
        state.audit.record(AuditEvent::new(
            now,
            "auth.login",
            AuditOutcome::Failure,
            &req.username,
            &source,
            "unknown_user",
        ));
        return uniform_login_unauthorized();
    };

    if is_user_disabled(&user) {
        state.rate_limiter.record_failure(account_key, &source, now);
        state.audit.record(AuditEvent::new(
            now,
            "auth.login",
            AuditOutcome::Failure,
            &req.username,
            &source,
            "user_disabled",
        ));
        return uniform_login_unauthorized();
    }

    // 8. Resolve credential Secret name (strictly locked to `akuma-credentials`, S6).
    let secret_name = match &user.spec.credential_secret_ref {
        Some(secret_ref) => {
            if secret_ref.namespace != CREDENTIALS_NAMESPACE || secret_ref.name.is_empty() {
                state.rate_limiter.record_failure(account_key, &source, now);
                state.audit.record(AuditEvent::new(
                    now,
                    "auth.login",
                    AuditOutcome::Failure,
                    &req.username,
                    &source,
                    "invalid_credential_ref",
                ));
                return uniform_login_unauthorized();
            }
            secret_ref.name.clone()
        }
        None => match credential_secret_name(&req.username) {
            Ok(name) => name,
            Err(_) => {
                state.rate_limiter.record_failure(account_key, &source, now);
                state.audit.record(AuditEvent::new(
                    now,
                    "auth.login",
                    AuditOutcome::Failure,
                    &req.username,
                    &source,
                    "invalid_credentials",
                ));
                return uniform_login_unauthorized();
            }
        },
    };

    let secret = match state.store.get_credential_secret(&secret_name).await {
        Ok(Some(s)) => s,
        Ok(None) => {
            state.rate_limiter.record_failure(account_key, &source, now);
            state.audit.record(AuditEvent::new(
                now,
                "auth.login",
                AuditOutcome::Failure,
                &req.username,
                &source,
                "missing_credential",
            ));
            return uniform_login_unauthorized();
        }
        Err(_) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "credential backend unavailable",
            );
        }
    };

    let phc_hash = match extract_password_hash(&secret) {
        Ok(phc) => phc,
        Err(_) => {
            state.rate_limiter.record_failure(account_key, &source, now);
            state.audit.record(AuditEvent::new(
                now,
                "auth.login",
                AuditOutcome::Failure,
                &req.username,
                &source,
                "invalid_credential",
            ));
            return uniform_login_unauthorized();
        }
    };

    // 9. Verify Argon2id password hash on blocking pool so async runtime is never stalled.
    let password_owned = req.password;
    let verified = tokio::task::spawn_blocking(move || verify_password(&password_owned, &phc_hash))
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(false);

    if !verified {
        state.rate_limiter.record_failure(account_key, &source, now);
        state.audit.record(AuditEvent::new(
            now,
            "auth.login",
            AuditOutcome::Failure,
            &req.username,
            &source,
            "invalid_credentials",
        ));
        return uniform_login_unauthorized();
    }

    // 10. Resolve live identity and enforce impersonation safety before issuing Session.
    let identity = match state.cache.resolve_identity(&req.username) {
        Ok(id) => id,
        Err(_) => {
            state.rate_limiter.record_failure(account_key, &source, now);
            state.audit.record(AuditEvent::new(
                now,
                "auth.login",
                AuditOutcome::Failure,
                &req.username,
                &source,
                "identity_rejected",
            ));
            return uniform_login_unauthorized();
        }
    };

    // 11. Generate opaque random session token, persist Session CR (SHA-256 name only),
    //     and set HttpOnly/Secure/SameSite=Lax cookie only AFTER persistence succeeds.
    let raw_token = generate_session_token();
    let session_hash = hash_session_token(&raw_token);
    let expires_at_dt = now + Duration::seconds(state.config.session_ttl_seconds as i64);
    let expires_at = expires_at_dt
        .format(&Rfc3339)
        .expect("RFC 3339 formatting for UTC OffsetDateTime must succeed");

    let session_cr = Session {
        metadata: ObjectMeta {
            name: Some(session_hash),
            namespace: Some(PLATFORM_SYSTEM_NAMESPACE.to_string()),
            ..Default::default()
        },
        spec: SessionSpec {
            username: identity.username.clone(),
            expires_at,
        },
    };

    if let Err(e) = state.store.create_session(&session_cr).await {
        tracing::error!(error = %e, username = %identity.username, "failed to persist Session CR");
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "failed to create session",
        );
    }

    state.cache.apply_session(session_cr);
    state.rate_limiter.record_success(&identity.username);

    let csrf_token = derive_csrf_token(&raw_token);
    state.audit.record(AuditEvent::new(
        now,
        "auth.login",
        AuditOutcome::Success,
        &identity.username,
        &source,
        "ok",
    ));

    let payload = SessionResponse {
        user: SessionUser {
            username: identity.username,
            display_name: identity.display_name,
            groups: identity.session_groups,
        },
        csrf_token,
    };

    let mut resp = (StatusCode::OK, Json(payload)).into_response();
    resp.headers_mut().insert(
        header::SET_COOKIE,
        build_set_session_cookie(
            &state.config.cookie_name,
            &raw_token,
            state.config.session_ttl_seconds,
            state.config.cookie_secure,
        ),
    );
    apply_no_store_headers(resp)
}

/// `GET /auth/session` — Returns the current live `SessionUser` and CSRF token, or 401.
pub async fn session(State(state): State<AppState>, headers: HeaderMap) -> Response {
    match state.authenticate_session(&headers).await {
        Ok(auth) => {
            let csrf_token = derive_csrf_token(&auth.raw_token);
            let payload = SessionResponse {
                user: SessionUser {
                    username: auth.identity.username,
                    display_name: auth.identity.display_name,
                    groups: auth.identity.session_groups,
                },
                csrf_token,
            };
            apply_no_store_headers((StatusCode::OK, Json(payload)).into_response())
        }
        Err(AuthError::Unauthorized(msg)) => json_error(StatusCode::UNAUTHORIZED, msg),
        Err(AuthError::Forbidden(msg)) => json_error(StatusCode::FORBIDDEN, msg),
        Err(AuthError::BackendUnavailable) => json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "session backend unavailable",
        ),
    }
}

/// `POST /auth/logout` — Verifies CSRF token, deletes `Session` CR, tears down local WebSockets
/// for that session (S7), and clears the session cookie.
pub async fn logout(
    State(state): State<AppState>,
    extensions: Extensions,
    headers: HeaderMap,
) -> Response {
    let auth = match state.authenticate_session(&headers).await {
        Ok(auth) => auth,
        Err(AuthError::Unauthorized(msg)) => return json_error(StatusCode::UNAUTHORIZED, msg),
        Err(AuthError::Forbidden(msg)) => return json_error(StatusCode::FORBIDDEN, msg),
        Err(AuthError::BackendUnavailable) => {
            return json_error(
                StatusCode::SERVICE_UNAVAILABLE,
                "session backend unavailable",
            );
        }
    };

    // Enforce X-CSRF-Token on logout.
    let csrf_valid = headers
        .get(CSRF_HEADER_NAME)
        .and_then(|v| v.to_str().ok())
        .map(|provided| verify_csrf_token(&auth.raw_token, provided))
        .unwrap_or(false);
    if !csrf_valid {
        return json_error(StatusCode::FORBIDDEN, "invalid or missing CSRF token");
    }

    if let Err(e) = state.store.delete_session(&auth.session_hash).await {
        tracing::error!(error = %e, username = %auth.identity.username, "failed to delete Session CR on logout");
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "failed to delete session",
        );
    }

    state.cache.delete_session(&auth.session_hash);
    state
        .ws_registry
        .revoke_session(&auth.session_hash, RevokeReason::LoggedOut);

    let connect_info = extensions.get::<axum::extract::ConnectInfo<SocketAddr>>();
    let source = state.client_source(&headers, connect_info);
    state.audit.record(AuditEvent::new(
        state.clock.now(),
        "auth.logout",
        AuditOutcome::Success,
        &auth.identity.username,
        &source,
        "ok",
    ));

    let mut resp = StatusCode::NO_CONTENT.into_response();
    resp.headers_mut().insert(
        header::SET_COOKIE,
        build_clear_session_cookie(&state.config.cookie_name, state.config.cookie_secure),
    );
    apply_no_store_headers(resp)
}

fn is_json_content_type(headers: &HeaderMap) -> bool {
    let Some(val) = headers.get(header::CONTENT_TYPE) else {
        return false;
    };
    let Ok(raw) = val.to_str() else {
        return false;
    };
    let media_type = raw.split(';').next().unwrap_or("").trim();
    media_type.eq_ignore_ascii_case("application/json")
}
