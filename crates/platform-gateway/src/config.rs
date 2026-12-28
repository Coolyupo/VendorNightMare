use std::collections::HashSet;
use std::net::SocketAddr;
use std::path::PathBuf;

use anyhow::{anyhow, bail, Result};
use clap::Parser;
use http::Uri;

/// Default session lifetime (8 hours).
pub const DEFAULT_SESSION_TTL_SECONDS: u64 = 8 * 60 * 60;
/// Default session cookie name.
pub const DEFAULT_COOKIE_NAME: &str = "akuma_session";
/// Default max proxy request body size (10 MiB).
pub const DEFAULT_MAX_PROXY_BODY_BYTES: usize = 10 * 1024 * 1024;

/// CLI / environment configuration for `platform-gateway`.
#[derive(Clone, Debug, Parser)]
#[command(
    name = "platform-gateway",
    about = "Akuma Multi-Tenant Local-Auth & Impersonating Kubernetes Console Gateway"
)]
pub struct GatewayConfig {
    /// TCP address to bind the HTTP listener.
    #[arg(long, env = "AKUMA_LISTEN_ADDR", default_value = "0.0.0.0:8080")]
    pub listen_addr: SocketAddr,

    /// Comma-separated list of allowed browser Origins (exact scheme, host, port match).
    #[arg(
        long,
        env = "AKUMA_ALLOWED_ORIGINS",
        value_delimiter = ',',
        default_values_t = vec![
            "http://localhost:5173".to_string(),
            "http://localhost:8080".to_string(),
        ]
    )]
    pub allowed_origins: Vec<String>,

    /// Optional directory serving compiled React SPA assets.
    #[arg(long, env = "AKUMA_STATIC_DIR")]
    pub static_dir: Option<PathBuf>,

    /// Session TTL in seconds.
    #[arg(
        long,
        env = "AKUMA_SESSION_TTL_SECONDS",
        default_value_t = DEFAULT_SESSION_TTL_SECONDS
    )]
    pub session_ttl_seconds: u64,

    /// Name of the HttpOnly opaque session cookie.
    #[arg(
        long,
        env = "AKUMA_COOKIE_NAME",
        default_value = DEFAULT_COOKIE_NAME
    )]
    pub cookie_name: String,

    /// Whether to set the `Secure` attribute on session cookies (defaults to true).
    #[arg(
        long,
        env = "AKUMA_COOKIE_SECURE",
        default_value_t = true,
        action = clap::ArgAction::Set
    )]
    pub cookie_secure: bool,

    /// Whether to trust `X-Forwarded-For` from an upstream reverse proxy / Ingress.
    #[arg(
        long,
        env = "AKUMA_TRUST_PROXY_HEADERS",
        default_value_t = false,
        action = clap::ArgAction::Set
    )]
    pub trust_proxy_headers: bool,

    /// Maximum failed login attempts per account per window before returning 429.
    #[arg(long, env = "AKUMA_LOGIN_RATE_LIMIT_MAX", default_value_t = 5)]
    pub login_rate_limit_max: u32,

    /// Maximum failed login attempts per source IP per window before returning 429.
    #[arg(long, env = "AKUMA_LOGIN_SOURCE_RATE_LIMIT_MAX", default_value_t = 20)]
    pub login_source_rate_limit_max: u32,

    /// Rate-limit sliding window duration in seconds.
    #[arg(
        long,
        env = "AKUMA_LOGIN_RATE_LIMIT_WINDOW_SECONDS",
        default_value_t = 60
    )]
    pub login_rate_limit_window_seconds: u64,

    /// Maximum concurrent Argon2id login verifications allowed simultaneously.
    #[arg(long, env = "AKUMA_MAX_CONCURRENT_LOGINS", default_value_t = 16)]
    pub max_concurrent_logins: usize,

    /// Maximum HTTP request body size proxied to kube-apiserver in bytes.
    #[arg(
        long,
        env = "AKUMA_MAX_PROXY_BODY_BYTES",
        default_value_t = DEFAULT_MAX_PROXY_BODY_BYTES
    )]
    pub max_proxy_body_bytes: usize,
}

impl Default for GatewayConfig {
    fn default() -> Self {
        Self {
            listen_addr: "0.0.0.0:8080".parse().expect("valid default socket addr"),
            allowed_origins: vec![
                "http://localhost:5173".to_string(),
                "http://localhost:8080".to_string(),
            ],
            static_dir: None,
            session_ttl_seconds: DEFAULT_SESSION_TTL_SECONDS,
            cookie_name: DEFAULT_COOKIE_NAME.to_string(),
            cookie_secure: true,
            trust_proxy_headers: false,
            login_rate_limit_max: 5,
            login_source_rate_limit_max: 20,
            login_rate_limit_window_seconds: 60,
            max_concurrent_logins: 16,
            max_proxy_body_bytes: DEFAULT_MAX_PROXY_BODY_BYTES,
        }
    }
}

/// Canonical RFC 6454 origin tuple `(scheme, host, port)`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct CanonicalOrigin {
    scheme: String,
    host: String,
    port: u16,
}

impl CanonicalOrigin {
    /// Parses a strict browser `Origin` value (`scheme://host[:port]`).
    ///
    /// Rejects wildcards, userinfo, paths (even trailing `/`), query strings, fragments,
    /// non-http/https schemes, and whitespace.
    pub fn parse(raw: &str) -> Result<Self> {
        if raw.is_empty()
            || raw.bytes().any(|b| b.is_ascii_whitespace() || b < 0x20)
            || raw == "null"
        {
            bail!("invalid origin '{raw}'");
        }
        let Some((scheme_raw, rest)) = raw.split_once("://") else {
            bail!("origin '{raw}' must include scheme://");
        };
        let scheme = scheme_raw.to_ascii_lowercase();
        let default_port = match scheme.as_str() {
            "http" => 80u16,
            "https" => 443u16,
            _ => bail!("origin scheme must be http or https"),
        };

        // Reject paths, trailing slash, query, fragment, userinfo, or wildcard.
        if rest.is_empty()
            || rest.contains('/')
            || rest.contains('?')
            || rest.contains('#')
            || rest.contains('@')
            || rest.contains('*')
        {
            bail!("origin '{raw}' must contain only scheme, host, and optional port");
        }

        let uri: Uri = raw
            .parse()
            .map_err(|e| anyhow!("invalid origin URI '{raw}': {e}"))?;
        let authority = uri
            .authority()
            .ok_or_else(|| anyhow!("origin '{raw}' missing authority"))?;
        if authority.as_str() != rest {
            bail!("origin '{raw}' contains unexpected extra components");
        }

        let host = authority.host().to_ascii_lowercase();
        if host.is_empty() {
            bail!("origin '{raw}' has empty host");
        }
        let port = authority.port_u16().unwrap_or(default_port);

        Ok(Self { scheme, host, port })
    }
}

/// Strict allowlist of browser `Origin` values (scheme, host, and port exact match).
#[derive(Clone, Debug)]
pub struct OriginAllowlist {
    allowed: HashSet<CanonicalOrigin>,
}

impl OriginAllowlist {
    pub fn from_strings<I, S>(origins: I) -> Result<Self>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let mut allowed = HashSet::new();
        for item in origins {
            let trimmed = item.as_ref().trim();
            if trimmed.is_empty() {
                continue;
            }
            allowed.insert(CanonicalOrigin::parse(trimmed)?);
        }
        Ok(Self { allowed })
    }

    /// Returns `true` iff `origin_header` parses cleanly as a canonical `Origin` and matches
    /// an entry in the allowlist on scheme, host, and port.
    pub fn is_allowed(&self, origin_header: &str) -> bool {
        CanonicalOrigin::parse(origin_header)
            .map(|o| self.allowed.contains(&o))
            .unwrap_or(false)
    }

    pub fn is_empty(&self) -> bool {
        self.allowed.is_empty()
    }
}
