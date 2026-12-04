//! Identity, group-prefix, and impersonation safety guards (C1, C3, S1, S4, S6).

use sha2::{Digest, Sha256};
use thiserror::Error;

/// Prefix prepended to all platform `Group` names when impersonating (C1).
pub const GROUP_PREFIX: &str = "akuma:";

/// Reserved prefix for Phase 1 external OIDC users (C1).
pub const OIDC_USER_PREFIX: &str = "oidc:";

/// Forbidden Kubernetes internal identity prefix (C1).
pub const SYSTEM_PREFIX: &str = "system:";

/// Kubernetes built-in authenticated group appended during impersonation.
pub const SYSTEM_AUTHENTICATED_GROUP: &str = "system:authenticated";

/// Platform admin group CR name (`Group/admins`) and its impersonated form (`akuma:admins`).
pub const PLATFORM_ADMIN_GROUP: &str = "admins";
pub const PLATFORM_ADMIN_IMPERSONATED_GROUP: &str = "akuma:admins";

/// Namespace ServiceAccount used by the Catalog reconciler to avoid confused-deputy escalation (S4).
pub const CATALOG_DEPLOYER_SA: &str = "akuma-catalog-deployer";

/// Pod Security Admission enforce label managed by `Tenant` reconciler (S1).
pub const POD_SECURITY_ENFORCE_LABEL: &str = "pod-security.kubernetes.io/enforce";

#[derive(Debug, Error, PartialEq, Eq)]
pub enum IdentityError {
    #[error("identity name must not be empty")]
    Empty,
    #[error("identity '{0}' uses forbidden 'system:' prefix")]
    ForbiddenSystemPrefix(String),
    #[error("local identity '{0}' uses reserved 'oidc:' prefix")]
    ReservedOidcPrefix(String),
    #[error("local identity '{0}' must not contain ':'")]
    ContainsColon(String),
    #[error("identity '{0}' must be a valid lowercase DNS label (1-63 chars, [a-z0-9-])")]
    InvalidDnsLabel(String),
    #[error("impersonated group '{0}' must be 'system:authenticated' or start with 'akuma:'")]
    InvalidImpersonatedGroup(String),
}

fn is_valid_dns_label(name: &str) -> bool {
    if name.is_empty() || name.len() > 63 {
        return false;
    }
    let bytes = name.as_bytes();
    let is_alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    if !is_alnum(bytes[0]) || !is_alnum(bytes[bytes.len() - 1]) {
        return false;
    }
    bytes.iter().all(|&b| is_alnum(b) || b == b'-')
}

/// Validates a local `User.metadata.name` (C1).
pub fn validate_local_username(name: &str) -> Result<(), IdentityError> {
    if name.is_empty() {
        return Err(IdentityError::Empty);
    }
    if name.starts_with(SYSTEM_PREFIX) {
        return Err(IdentityError::ForbiddenSystemPrefix(name.to_string()));
    }
    if name.starts_with(OIDC_USER_PREFIX) {
        return Err(IdentityError::ReservedOidcPrefix(name.to_string()));
    }
    if name.contains(':') {
        return Err(IdentityError::ContainsColon(name.to_string()));
    }
    if !is_valid_dns_label(name) {
        return Err(IdentityError::InvalidDnsLabel(name.to_string()));
    }
    Ok(())
}

/// Validates a platform `Group.metadata.name` (C1).
pub fn validate_group_name(name: &str) -> Result<(), IdentityError> {
    if name.is_empty() {
        return Err(IdentityError::Empty);
    }
    if name.starts_with(SYSTEM_PREFIX) {
        return Err(IdentityError::ForbiddenSystemPrefix(name.to_string()));
    }
    if name.contains(':') {
        return Err(IdentityError::ContainsColon(name.to_string()));
    }
    if !is_valid_dns_label(name) {
        return Err(IdentityError::InvalidDnsLabel(name.to_string()));
    }
    Ok(())
}

/// Converts a platform `Group` CR name `<g>` into its Kubernetes impersonated group `akuma:<g>` (C1).
pub fn impersonated_group(group_name: &str) -> Result<String, IdentityError> {
    validate_group_name(group_name)?;
    Ok(format!("{GROUP_PREFIX}{group_name}"))
}

/// Final gateway-side defense-in-depth check before setting `Impersonate-User` / `Impersonate-Group` (C1).
///
/// Hard-denies any `system:` username or group (except `system:authenticated`), preventing
/// escalation to `system:masters` or `system:serviceaccount:*`.
pub fn assert_safe_impersonation_identity(
    username: &str,
    impersonated_groups: &[String],
) -> Result<(), IdentityError> {
    validate_local_username(username)?;
    for group in impersonated_groups {
        if group == SYSTEM_AUTHENTICATED_GROUP {
            continue;
        }
        if group.starts_with(SYSTEM_PREFIX) {
            return Err(IdentityError::ForbiddenSystemPrefix(group.clone()));
        }
        let Some(raw) = group.strip_prefix(GROUP_PREFIX) else {
            return Err(IdentityError::InvalidImpersonatedGroup(group.clone()));
        };
        validate_group_name(raw)?;
    }
    Ok(())
}

/// Returns the Kubernetes ServiceAccount username for namespace catalog deployment (S4).
pub fn catalog_deployer_sa_user(namespace: &str) -> String {
    format!("system:serviceaccount:{namespace}:{CATALOG_DEPLOYER_SA}")
}

/// Computes the 64-char lowercase hex SHA-256 hash stored as `Session.metadata.name` (C3).
pub fn hash_session_token(raw_cookie_token: &str) -> String {
    let digest = Sha256::digest(raw_cookie_token.as_bytes());
    hex::encode(digest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_valid_local_usernames_and_groups() {
        assert!(validate_local_username("admin").is_ok());
        assert!(validate_local_username("alice").is_ok());
        assert!(validate_local_username("team-a-01").is_ok());
        assert_eq!(impersonated_group("admins").unwrap(), "akuma:admins");
        assert_eq!(
            impersonated_group("team-a-dev").unwrap(),
            "akuma:team-a-dev"
        );
    }

    #[test]
    fn rejects_reserved_and_malformed_identities() {
        assert_eq!(
            validate_local_username("system:admin"),
            Err(IdentityError::ForbiddenSystemPrefix(
                "system:admin".to_string()
            ))
        );
        assert_eq!(
            validate_local_username("oidc:alice"),
            Err(IdentityError::ReservedOidcPrefix("oidc:alice".to_string()))
        );
        assert_eq!(
            validate_local_username("bad:user"),
            Err(IdentityError::ContainsColon("bad:user".to_string()))
        );
        assert_eq!(
            validate_group_name("system:masters"),
            Err(IdentityError::ForbiddenSystemPrefix(
                "system:masters".to_string()
            ))
        );
        assert!(validate_local_username("UpperCase").is_err());
        assert!(validate_local_username("-leading-dash").is_err());
    }

    #[test]
    fn gateway_impersonation_guard_blocks_system_masters_and_unprefixed_groups() {
        let ok_groups = vec![
            "akuma:team-a-dev".to_string(),
            SYSTEM_AUTHENTICATED_GROUP.to_string(),
        ];
        assert!(assert_safe_impersonation_identity("alice", &ok_groups).is_ok());

        let bad_masters = vec!["system:masters".to_string()];
        assert!(assert_safe_impersonation_identity("alice", &bad_masters).is_err());

        let bad_unprefixed = vec!["admins".to_string()];
        assert!(assert_safe_impersonation_identity("alice", &bad_unprefixed).is_err());

        assert!(assert_safe_impersonation_identity("system:admin", &ok_groups).is_err());
    }

    #[test]
    fn session_token_hash_is_64_lowercase_hex_chars() {
        let h = hash_session_token("opaque-random-session-token");
        assert_eq!(h.len(), 64);
        assert!(h
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
    }

    #[test]
    fn builds_catalog_deployer_sa_identity() {
        assert_eq!(
            catalog_deployer_sa_user("team-a"),
            "system:serviceaccount:team-a:akuma-catalog-deployer"
        );
    }
}
