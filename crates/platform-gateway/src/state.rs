use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::ConnectInfo;
use http::HeaderMap;
use platform_api_types::Session;
use platform_common::identity::hash_session_token;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;

use crate::audit::AuditSink;
use crate::backend::{KubeStore, UpstreamProxy};
use crate::cache::{GatewayCache, IdentityResolutionError, ResolvedIdentity};
use crate::clock::Clock;
use crate::config::{GatewayConfig, OriginAllowlist};
use crate::rate_limit::LoginRateLimiter;
use crate::security::extract_cookie;
use crate::ws_registry::WsRegistry;

/// Authenticated session context for an HTTP or WebSocket request.
#[derive(Clone, Debug)]
pub struct AuthenticatedSession {
    pub raw_token: String,
    pub session_hash: String,
    pub expires_at: OffsetDateTime,
    pub identity: ResolvedIdentity,
}

/// Authentication failure modes mapped cleanly to HTTP statuses.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AuthError {
    /// Missing cookie, unknown/revoked/expired session, or disabled/unknown user.
    Unauthorized(&'static str),
    /// Forbidden identity (e.g. `system:*` username or group).
    Forbidden(&'static str),
    /// Upstream Kubernetes API unavailable during cache-miss Session lookup.
    BackendUnavailable,
}

/// Shared application state injected into Axum handlers.
#[derive(Clone)]
pub struct AppState {
    pub config: Arc<GatewayConfig>,
    pub origins: Arc<OriginAllowlist>,
    pub clock: Arc<dyn Clock>,
    pub cache: GatewayCache,
    pub store: Arc<dyn KubeStore>,
    pub upstream: Arc<dyn UpstreamProxy>,
    pub rate_limiter: LoginRateLimiter,
    pub audit: Arc<dyn AuditSink>,
    pub ws_registry: WsRegistry,
}

impl AppState {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        config: GatewayConfig,
        origins: OriginAllowlist,
        clock: Arc<dyn Clock>,
        cache: GatewayCache,
        store: Arc<dyn KubeStore>,
        upstream: Arc<dyn UpstreamProxy>,
        audit: Arc<dyn AuditSink>,
        ws_registry: WsRegistry,
    ) -> Self {
        let rate_limiter = LoginRateLimiter::new(
            config.login_rate_limit_max,
            config.login_source_rate_limit_max,
            config.login_rate_limit_window_seconds,
            config.max_concurrent_logins,
        );
        Self {
            config: Arc::new(config),
            origins: Arc::new(origins),
            clock,
            cache,
            store,
            upstream,
            rate_limiter,
            audit,
            ws_registry,
        }
    }

    /// Extracts client IP for rate limiting and audit logging.
    ///
    /// Only inspects `X-Forwarded-For` when `config.trust_proxy_headers` is enabled, taking the
    /// rightmost entry added by the trusted edge proxy so client-prepended values cannot spoof
    /// the rate-limit source.
    pub fn client_source(
        &self,
        headers: &HeaderMap,
        connect_info: Option<&ConnectInfo<SocketAddr>>,
    ) -> String {
        if self.config.trust_proxy_headers {
            if let Some(xff) = headers
                .get("x-forwarded-for")
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.rsplit(',').map(str::trim).find(|part| !part.is_empty()))
            {
                return xff.chars().take(128).collect();
            }
        }
        connect_info
            .map(|ci| ci.0.ip().to_string())
            .unwrap_or_else(|| "unknown".to_string())
    }

    /// Validates the session cookie against the informer cache (falling back to a direct
    /// Kubernetes `GET` on cache miss), checks `expiresAt`, and resolves live user/group identity.
    pub async fn authenticate_session(
        &self,
        headers: &HeaderMap,
    ) -> Result<AuthenticatedSession, AuthError> {
        let raw_token = extract_cookie(headers, &self.config.cookie_name)
            .ok_or(AuthError::Unauthorized("missing session cookie"))?;
        self.validate_raw_session_token(raw_token).await
    }

    /// Validates a raw session token (shared by HTTP handlers, WS upgrade pre-check, and
    /// post-registration WS handshake re-validation).
    pub async fn validate_raw_session_token(
        &self,
        raw_token: String,
    ) -> Result<AuthenticatedSession, AuthError> {
        let session_hash = hash_session_token(&raw_token);
        let session = self.load_session(&session_hash).await?;

        let expires_at = parse_session_expiry(&session)?;
        if self.clock.now() >= expires_at {
            self.cache.delete_session(&session_hash);
            return Err(AuthError::Unauthorized("session expired"));
        }

        let identity = match self.cache.resolve_identity(&session.spec.username) {
            Ok(id) => id,
            Err(IdentityResolutionError::ForbiddenIdentity(_)) => {
                return Err(AuthError::Forbidden("forbidden impersonation identity"));
            }
            Err(IdentityResolutionError::UserDisabled) => {
                return Err(AuthError::Unauthorized("user disabled"));
            }
            Err(IdentityResolutionError::UserNotFound) => {
                return Err(AuthError::Unauthorized("user not found"));
            }
        };

        Ok(AuthenticatedSession {
            raw_token,
            session_hash,
            expires_at,
            identity,
        })
    }

    /// Re-verifies that an already-authenticated session is still present in cache/store,
    /// unexpired, and belongs to an active, safe identity.
    pub async fn revalidate_session_by_hash(
        &self,
        session_hash: &str,
    ) -> Result<(OffsetDateTime, ResolvedIdentity), AuthError> {
        let session = self.load_session(session_hash).await?;
        let expires_at = parse_session_expiry(&session)?;
        if self.clock.now() >= expires_at {
            self.cache.delete_session(session_hash);
            return Err(AuthError::Unauthorized("session expired"));
        }
        let identity = match self.cache.resolve_identity(&session.spec.username) {
            Ok(id) => id,
            Err(IdentityResolutionError::ForbiddenIdentity(_)) => {
                return Err(AuthError::Forbidden("forbidden impersonation identity"));
            }
            Err(IdentityResolutionError::UserDisabled) => {
                return Err(AuthError::Unauthorized("user disabled"));
            }
            Err(IdentityResolutionError::UserNotFound) => {
                return Err(AuthError::Unauthorized("user not found"));
            }
        };
        Ok((expires_at, identity))
    }

    async fn load_session(&self, session_hash: &str) -> Result<Session, AuthError> {
        if let Some(cached) = self.cache.get_session(session_hash) {
            return Ok(cached);
        }
        // Cache miss -> direct GET against kube-apiserver (C3).
        let fetched = self
            .store
            .get_session(session_hash)
            .await
            .map_err(|_| AuthError::BackendUnavailable)?;
        let Some(session) = fetched else {
            return Err(AuthError::Unauthorized("session not found"));
        };
        let expires_at = parse_session_expiry(&session)?;
        if self.clock.now() < expires_at {
            self.cache.apply_session(session.clone());
        }
        Ok(session)
    }
}

fn parse_session_expiry(session: &Session) -> Result<OffsetDateTime, AuthError> {
    OffsetDateTime::parse(&session.spec.expires_at, &Rfc3339)
        .map_err(|_| AuthError::Unauthorized("invalid session expiry"))
}
