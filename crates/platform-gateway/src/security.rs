use std::collections::HashSet;

use axum::response::Response;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use http::header::{self, HeaderName, HeaderValue};
use http::HeaderMap;
use percent_encoding::percent_decode_str;
use platform_common::identity::assert_safe_impersonation_identity;
use rand_core::{OsRng, RngCore};
use ring::hmac;

/// Domain separation label for stateless HMAC-SHA256 CSRF token derivation.
const CSRF_CONTEXT_MESSAGE: &[u8] = b"akuma-gateway-csrf-v1";

/// HTTP header carrying the anti-CSRF token for state-changing requests.
pub const CSRF_HEADER_NAME: &str = "x-csrf-token";

/// Kubernetes impersonation HTTP headers.
pub const IMPERSONATE_USER_HEADER: &str = "impersonate-user";
pub const IMPERSONATE_GROUP_HEADER: &str = "impersonate-group";

/// Supported Kubernetes remotecommand / exec WebSocket subprotocols (preferred order).
pub const SUPPORTED_EXEC_PROTOCOLS: &[&str] = &[
    "v5.channel.k8s.io",
    "v4.channel.k8s.io",
    "base64.channel.k8s.io",
    "channel.k8s.io",
];

/// Generates a cryptographically random opaque session token (32 OS-random bytes, base64url).
pub fn generate_session_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Derives a cross-replica deterministic CSRF token via HMAC-SHA256(key = raw_session_token,
/// message = fixed context label).
pub fn derive_csrf_token(raw_session_token: &str) -> String {
    let key = hmac::Key::new(hmac::HMAC_SHA256, raw_session_token.as_bytes());
    let tag = hmac::sign(&key, CSRF_CONTEXT_MESSAGE);
    hex::encode(tag.as_ref())
}

/// Verifies a client-supplied `X-CSRF-Token` against `raw_session_token` in constant time.
pub fn verify_csrf_token(raw_session_token: &str, provided: &str) -> bool {
    let Ok(provided_bytes) = hex::decode(provided.trim()) else {
        return false;
    };
    let key = hmac::Key::new(hmac::HMAC_SHA256, raw_session_token.as_bytes());
    hmac::verify(&key, CSRF_CONTEXT_MESSAGE, &provided_bytes).is_ok()
}

/// Extracts the named cookie value from incoming HTTP `Cookie` headers.
pub fn extract_cookie(headers: &HeaderMap, cookie_name: &str) -> Option<String> {
    for value in headers.get_all(header::COOKIE) {
        let Ok(raw) = value.to_str() else {
            continue;
        };
        for pair in raw.split(';') {
            let trimmed = pair.trim();
            if let Some((name, val)) = trimmed.split_once('=') {
                if name.trim() == cookie_name {
                    let val = val.trim();
                    if !val.is_empty() {
                        return Some(val.to_string());
                    }
                }
            }
        }
    }
    None
}

/// Builds the `Set-Cookie` header for an established session.
pub fn build_set_session_cookie(
    cookie_name: &str,
    raw_token: &str,
    max_age_secs: u64,
    secure: bool,
) -> HeaderValue {
    let secure_attr = if secure { "; Secure" } else { "" };
    let value = format!(
        "{cookie_name}={raw_token}; HttpOnly{secure_attr}; SameSite=Lax; Path=/; Max-Age={max_age_secs}"
    );
    HeaderValue::from_str(&value).expect("session cookie value must be valid ASCII")
}

/// Builds the `Set-Cookie` header that expires/clears the session cookie.
pub fn build_clear_session_cookie(cookie_name: &str, secure: bool) -> HeaderValue {
    let secure_attr = if secure { "; Secure" } else { "" };
    let value = format!("{cookie_name}=; HttpOnly{secure_attr}; SameSite=Lax; Path=/; Max-Age=0");
    HeaderValue::from_str(&value).expect("clear cookie value must be valid ASCII")
}

/// Applies strict security headers to every proxied Kubernetes response (both success and error)
/// to defeat stored XSS / content sniffing (S2).
pub fn apply_proxy_security_headers(mut resp: Response) -> Response {
    resp.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    resp.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("sandbox"),
    );
    resp
}

/// Applies `Cache-Control: no-store` and `Pragma: no-cache` to authentication responses.
pub fn apply_no_store_headers(mut resp: Response) -> Response {
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    resp.headers_mut()
        .insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    resp
}

/// Classification of proxy path validation errors.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PathRejectReason {
    /// Blocked Kubernetes `*/proxy` subresource (must return 403 Forbidden, S2).
    ProxySubresourceBlocked,
    /// Malformed, ambiguous percent-encoding, path traversal, or outside allowed K8s API prefixes.
    InvalidPath(&'static str),
}

/// Result of structurally validating a relative Kubernetes API path.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ValidatedK8sPath {
    /// Normalized leading-slash relative path without query string (e.g. `/api/v1/pods`).
    pub path: String,
    /// Whether the path points to a `pods/exec` subresource (`/api/v1/namespaces/<ns>/pods/<name>/exec`).
    pub is_pods_exec: bool,
}

/// Structurally validates a relative Kubernetes API path shared by HTTP proxy, `pods/exec`,
/// and `/ws/watch` subscriptions.
///
/// Guarantees:
/// - Rejects absolute URLs, authority prefixes, backslashes, NUL/control characters, empty
///   interior segments (`//`), `.` / `..` traversal, and ambiguous percent-encodings (`%2f`,
///   `%5c`, `%2e`, `%25`, `%00`, control bytes, malformed `%`).
/// - Allows only Kubernetes API roots (`/api`, `/apis`, `/version`, `/openapi`).
/// - Structurally blocks all `*/proxy` subresources and any trailing path segments after `/proxy`
///   (including percent-encoded spellings like `%70roxy`) with `ProxySubresourceBlocked` (403).
/// - Permits legitimate Kubernetes objects whose `metadata.name` happens to be `proxy`
///   (e.g. `/api/v1/namespaces/default/pods/proxy` or `/api/v1/namespaces/proxy`).
pub fn validate_k8s_path(raw: &str) -> Result<ValidatedK8sPath, PathRejectReason> {
    if raw.is_empty() {
        return Err(PathRejectReason::InvalidPath("empty path"));
    }
    if raw.contains('?') || raw.contains('#') {
        return Err(PathRejectReason::InvalidPath(
            "path must not include query or fragment",
        ));
    }

    // Reject control characters, backslashes, whitespace, and absolute/scheme forms.
    if raw
        .bytes()
        .any(|b| b < 0x20 || b == 0x7f || b == b'\\' || b.is_ascii_whitespace())
    {
        return Err(PathRejectReason::InvalidPath(
            "disallowed character in path",
        ));
    }

    let trimmed = raw.strip_prefix('/').unwrap_or(raw);
    if trimmed.is_empty()
        || trimmed.starts_with('/')
        || trimmed.contains("://")
        || trimmed.starts_with("//")
    {
        return Err(PathRejectReason::InvalidPath(
            "path must be a relative Kubernetes API path",
        ));
    }

    // Validate every percent-encoding sequence strictly before decoding segments.
    validate_percent_encoding(trimmed)?;

    // Reject interior empty segments (`//`), while permitting a single trailing slash for
    // structural analysis (e.g. `/api/v1/.../proxy/` must still be caught as 403!).
    let had_trailing_slash = trimmed.ends_with('/');
    let without_trailing = if had_trailing_slash {
        &trimmed[..trimmed.len() - 1]
    } else {
        trimmed
    };
    if without_trailing.is_empty() || without_trailing.contains("//") {
        return Err(PathRejectReason::InvalidPath("empty path segment"));
    }

    let raw_segments: Vec<&str> = without_trailing.split('/').collect();
    let mut decoded_segments = Vec::with_capacity(raw_segments.len());
    for seg in &raw_segments {
        if seg.is_empty() {
            return Err(PathRejectReason::InvalidPath("empty path segment"));
        }
        let decoded = percent_decode_str(seg)
            .decode_utf8()
            .map_err(|_| PathRejectReason::InvalidPath("non-UTF-8 percent encoding"))?;
        if decoded == "." || decoded == ".." || decoded.contains('/') || decoded.contains('\\') {
            return Err(PathRejectReason::InvalidPath("path traversal segment"));
        }
        decoded_segments.push(decoded.into_owned());
    }

    let segs: Vec<&str> = decoded_segments.iter().map(String::as_str).collect();
    let is_pods_exec = match segs[0] {
        "api" => check_core_api_path(&segs)?,
        "apis" => check_named_apis_path(&segs)?,
        "version" => {
            if segs.len() > 1 {
                return Err(PathRejectReason::InvalidPath(
                    "unexpected segment under /version",
                ));
            }
            false
        }
        "openapi" => false,
        _ => {
            return Err(PathRejectReason::InvalidPath(
                "path must start with /api, /apis, /version, or /openapi",
            ));
        }
    };

    let normalized = format!("/{trimmed}");
    Ok(ValidatedK8sPath {
        path: normalized,
        is_pods_exec,
    })
}

fn validate_percent_encoding(s: &str) -> Result<(), PathRejectReason> {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err(PathRejectReason::InvalidPath("truncated percent-encoding"));
            }
            let hi = hex_nibble(bytes[i + 1])
                .ok_or(PathRejectReason::InvalidPath("invalid percent-encoding"))?;
            let lo = hex_nibble(bytes[i + 2])
                .ok_or(PathRejectReason::InvalidPath("invalid percent-encoding"))?;
            let decoded = (hi << 4) | lo;
            if matches!(decoded, b'/' | b'\\' | b'.' | b'%' | 0x00..=0x1f | 0x7f) {
                return Err(PathRejectReason::InvalidPath(
                    "ambiguous percent-encoded delimiter or control byte",
                ));
            }
            i += 3;
        } else {
            i += 1;
        }
    }
    Ok(())
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Validates `/api/...` paths and returns `true` iff the path is a `pods/exec` subresource.
fn check_core_api_path(segs: &[&str]) -> Result<bool, PathRejectReason> {
    // `/api` or `/api/v1` (discovery)
    if segs.len() <= 2 {
        return Ok(false);
    }

    // Handle optional legacy `/api/<ver>/watch/...` prefix.
    let rest = if segs[2] == "watch" {
        &segs[3..]
    } else {
        &segs[2..]
    };

    if rest.is_empty() {
        return Ok(false);
    }

    if rest[0] == "namespaces" {
        // rest[0] = "namespaces"
        // rest[1] = <ns>
        // rest[2] = <resource> OR namespace subresource (e.g. `finalize`, `status`, or forbidden `proxy`)
        // rest[3] = <name> (may legally be "proxy")
        // rest[4] = <subresource> (MUST NOT be "proxy")
        match rest.len() {
            1 | 2 => Ok(false),
            3 => {
                if rest[2].eq_ignore_ascii_case("proxy") {
                    return Err(PathRejectReason::ProxySubresourceBlocked);
                }
                Ok(false)
            }
            4 => Ok(false),
            _ => {
                if rest[4].eq_ignore_ascii_case("proxy") {
                    return Err(PathRejectReason::ProxySubresourceBlocked);
                }
                let is_exec = segs[1] == "v1"
                    && segs[2] != "watch"
                    && rest.len() == 5
                    && rest[2] == "pods"
                    && rest[4] == "exec";
                Ok(is_exec)
            }
        }
    } else {
        // Cluster-scoped core resource:
        // rest[0] = <resource> (e.g. `nodes`, `pods`, `services`)
        // rest[1] = <name> (may legally be "proxy")
        // rest[2] = <subresource> (MUST NOT be "proxy")
        if rest.len() >= 3 && rest[2].eq_ignore_ascii_case("proxy") {
            return Err(PathRejectReason::ProxySubresourceBlocked);
        }
        Ok(false)
    }
}

/// Validates `/apis/...` paths and returns `false` (`pods/exec` is core `/api/v1`).
fn check_named_apis_path(segs: &[&str]) -> Result<bool, PathRejectReason> {
    // `/apis`, `/apis/<group>`, `/apis/<group>/<version>` (discovery)
    if segs.len() <= 3 {
        return Ok(false);
    }

    // Handle optional legacy `/apis/<group>/<ver>/watch/...` prefix.
    let rest = if segs[3] == "watch" {
        &segs[4..]
    } else {
        &segs[3..]
    };

    if rest.is_empty() {
        return Ok(false);
    }

    if rest[0] == "namespaces" {
        // rest[0] = "namespaces", rest[1] = <ns>, rest[2] = <resource>,
        // rest[3] = <name> (may legally be "proxy"), rest[4] = <subresource>
        if rest.len() >= 5 && rest[4].eq_ignore_ascii_case("proxy") {
            return Err(PathRejectReason::ProxySubresourceBlocked);
        }
        Ok(false)
    } else {
        // Cluster-scoped resource in named group:
        // rest[0] = <resource>, rest[1] = <name> (may legally be "proxy"), rest[2] = <subresource>
        if rest.len() >= 3 && rest[2].eq_ignore_ascii_case("proxy") {
            return Err(PathRejectReason::ProxySubresourceBlocked);
        }
        Ok(false)
    }
}

/// Splits a client-supplied path+optional-query (used by `/ws/watch` subscribe messages),
/// validates the path structurally, and returns `(ValidatedK8sPath, Option<raw_query>)`.
pub fn validate_k8s_path_and_query(
    raw_path_and_query: &str,
) -> Result<(ValidatedK8sPath, Option<&str>), PathRejectReason> {
    if raw_path_and_query.contains('#') {
        return Err(PathRejectReason::InvalidPath("fragment not allowed"));
    }
    let (path_part, query_part) = match raw_path_and_query.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (raw_path_and_query, None),
    };
    let validated = validate_k8s_path(path_part)?;
    Ok((validated, query_part))
}

/// Strips client authentication, impersonation, cookie, CSRF, forwarding, and hop-by-hop headers,
/// returning a clean `HeaderMap` ready for upstream injection.
pub fn sanitize_upstream_request_headers(incoming: &HeaderMap) -> HeaderMap {
    let connection_tokens = collect_connection_header_tokens(incoming);
    let mut sanitized = HeaderMap::new();

    for (name, value) in incoming {
        let lower = name.as_str().to_ascii_lowercase();
        if should_strip_request_header(&lower, &connection_tokens) {
            continue;
        }
        sanitized.append(name.clone(), value.clone());
    }
    sanitized
}

/// Strips hop-by-hop headers from upstream responses before forwarding to the client.
pub fn sanitize_downstream_response_headers(incoming: &HeaderMap) -> HeaderMap {
    let connection_tokens = collect_connection_header_tokens(incoming);
    let mut sanitized = HeaderMap::new();

    for (name, value) in incoming {
        let lower = name.as_str().to_ascii_lowercase();
        if is_hop_by_hop_header(&lower) || connection_tokens.contains(&lower) {
            continue;
        }
        sanitized.append(name.clone(), value.clone());
    }
    sanitized
}

fn collect_connection_header_tokens(headers: &HeaderMap) -> HashSet<String> {
    let mut tokens = HashSet::new();
    for val in headers.get_all(header::CONNECTION) {
        if let Ok(s) = val.to_str() {
            for token in s.split(',') {
                let t = token.trim().to_ascii_lowercase();
                if !t.is_empty() {
                    tokens.insert(t);
                }
            }
        }
    }
    tokens
}

fn should_strip_request_header(lower_name: &str, connection_tokens: &HashSet<String>) -> bool {
    lower_name.starts_with("impersonate-")
        || lower_name == "authorization"
        || lower_name == "cookie"
        || lower_name == CSRF_HEADER_NAME
        || lower_name == "host"
        || lower_name == "forwarded"
        || lower_name.starts_with("x-forwarded-")
        || lower_name == "origin"
        || lower_name.starts_with("sec-websocket-")
        || is_hop_by_hop_header(lower_name)
        || connection_tokens.contains(lower_name)
}

fn is_hop_by_hop_header(lower_name: &str) -> bool {
    matches!(
        lower_name,
        "connection"
            | "keep-alive"
            | "proxy-authenticate"
            | "proxy-authorization"
            | "proxy-connection"
            | "te"
            | "trailer"
            | "trailers"
            | "transfer-encoding"
            | "upgrade"
    )
}

/// Injects trusted `Impersonate-User` and `Impersonate-Group` headers after passing the shared
/// defense-in-depth `assert_safe_impersonation_identity` check (C1).
pub fn inject_impersonation_headers(
    headers: &mut HeaderMap,
    username: &str,
    impersonated_groups: &[String],
) -> Result<(), platform_common::identity::IdentityError> {
    assert_safe_impersonation_identity(username, impersonated_groups)?;

    let user_header = HeaderName::from_static(IMPERSONATE_USER_HEADER);
    let group_header = HeaderName::from_static(IMPERSONATE_GROUP_HEADER);
    headers.remove(&user_header);
    headers.remove(&group_header);

    headers.insert(
        user_header,
        HeaderValue::from_str(username).expect("validated DNS label username is valid HeaderValue"),
    );
    for group in impersonated_groups {
        headers.append(
            group_header.clone(),
            HeaderValue::from_str(group).expect("validated group name is valid HeaderValue"),
        );
    }
    Ok(())
}

/// Returns `true` if the incoming request is requesting a WebSocket upgrade.
pub fn is_websocket_upgrade(headers: &HeaderMap) -> bool {
    let upgrade_ws = headers
        .get(header::UPGRADE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false);
    let conn_upgrade = headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .any(|s| {
            s.split(',')
                .any(|part| part.trim().eq_ignore_ascii_case("upgrade"))
        });
    upgrade_ws && conn_upgrade
}

/// Parses client-requested `Sec-WebSocket-Protocol` values and returns the ordered subset
/// supported for Kubernetes `pods/exec`, or `None` if the client requested only unsupported
/// subprotocols.
///
/// - If client sent no protocol header, defaults to `["v5.channel.k8s.io", "v4.channel.k8s.io"]`.
/// - If client sent protocol(s) and none is supported, returns `None`.
pub fn negotiate_exec_subprotocols(headers: &HeaderMap) -> Option<Vec<String>> {
    let mut requested = Vec::new();
    for val in headers.get_all(header::SEC_WEBSOCKET_PROTOCOL) {
        if let Ok(s) = val.to_str() {
            for proto in s.split(',') {
                let p = proto.trim();
                if !p.is_empty() {
                    requested.push(p.to_string());
                }
            }
        }
    }

    if requested.is_empty() {
        return Some(vec![
            "v5.channel.k8s.io".to_string(),
            "v4.channel.k8s.io".to_string(),
        ]);
    }

    let mut matched = Vec::new();
    for supported in SUPPORTED_EXEC_PROTOCOLS {
        if requested.iter().any(|r| r == supported) {
            matched.push((*supported).to_string());
        }
    }
    if matched.is_empty() {
        None
    } else {
        Some(matched)
    }
}
