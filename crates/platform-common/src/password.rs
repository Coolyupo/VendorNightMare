//! Shared password hashing (Argon2id PHC) and `akuma-credentials` Secret contract (C3, S6).
//!
//! Used by `platform-controller` (`admin`/`admin` bootstrap), `platform-apiserver`
//! (`passwordchanges`), and `platform-gateway` (local login verification) so all three
//! components read and write the exact same format.

use std::collections::BTreeMap;

use argon2::password_hash::SaltString;
use argon2::{Algorithm, Argon2, Params, PasswordHash, PasswordHasher, PasswordVerifier, Version};
use k8s_openapi::api::core::v1::Secret;
use k8s_openapi::apimachinery::pkg::apis::meta::v1::ObjectMeta;
use k8s_openapi::ByteString;
use platform_api_types::{SecretReference, CREDENTIALS_NAMESPACE};
use rand_core::OsRng;
use thiserror::Error;

use crate::identity::{validate_local_username, IdentityError};

/// Kubernetes Secret `type` for user credential Secrets.
pub const CREDENTIAL_SECRET_TYPE: &str = "akuma.io/credentials";

/// Data key storing the UTF-8 Argon2id PHC string inside the credential Secret.
pub const PASSWORD_HASH_KEY: &str = "password-hash";

/// Pinned Argon2id parameters (OWASP baseline: 19 MiB memory, 2 iterations, 1 lane).
const ARGON2_M_COST_KIB: u32 = 19_456;
const ARGON2_T_COST: u32 = 2;
const ARGON2_P_COST: u32 = 1;

#[derive(Debug, Error)]
pub enum PasswordError {
    #[error("invalid username: {0}")]
    InvalidUsername(#[from] IdentityError),
    #[error("password must not be empty")]
    EmptyPassword,
    #[error("argon2 hashing error: {0}")]
    HashError(String),
    #[error("invalid password hash format: {0}")]
    InvalidHashFormat(String),
    #[error("credential secret must reside in namespace '{CREDENTIALS_NAMESPACE}', got '{0}'")]
    WrongNamespace(String),
    #[error("credential secret missing key '{PASSWORD_HASH_KEY}'")]
    MissingHashKey,
    #[error("credential secret '{PASSWORD_HASH_KEY}' is not valid UTF-8")]
    InvalidUtf8,
}

fn argon2_instance() -> Argon2<'static> {
    let params = Params::new(ARGON2_M_COST_KIB, ARGON2_T_COST, ARGON2_P_COST, None)
        .expect("static Argon2id parameters must be valid");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

/// Deterministic credential Secret name (`user-<username>`) inside `akuma-credentials`.
pub fn credential_secret_name(username: &str) -> Result<String, PasswordError> {
    validate_local_username(username)?;
    Ok(format!("user-{username}"))
}

/// Builds the `SecretReference` pointing to `akuma-credentials/user-<username>`.
pub fn credential_secret_ref(username: &str) -> Result<SecretReference, PasswordError> {
    Ok(SecretReference {
        namespace: CREDENTIALS_NAMESPACE.to_string(),
        name: credential_secret_name(username)?,
    })
}

/// Hashes a plaintext password using Argon2id and returns a self-describing PHC string.
pub fn hash_password(plaintext: &str) -> Result<String, PasswordError> {
    if plaintext.is_empty() {
        return Err(PasswordError::EmptyPassword);
    }
    let salt = SaltString::generate(&mut OsRng);
    argon2_instance()
        .hash_password(plaintext.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| PasswordError::HashError(e.to_string()))
}

/// Verifies a plaintext password against a stored Argon2id PHC string in constant time.
pub fn verify_password(plaintext: &str, phc_hash: &str) -> Result<bool, PasswordError> {
    let parsed =
        PasswordHash::new(phc_hash).map_err(|e| PasswordError::InvalidHashFormat(e.to_string()))?;
    match Argon2::default().verify_password(plaintext.as_bytes(), &parsed) {
        Ok(()) => Ok(true),
        Err(argon2::password_hash::Error::Password) => Ok(false),
        Err(e) => Err(PasswordError::InvalidHashFormat(e.to_string())),
    }
}

/// Builds a Kubernetes `Secret` in `akuma-credentials` holding the Argon2id PHC hash.
pub fn build_credential_secret(username: &str, phc_hash: &str) -> Result<Secret, PasswordError> {
    let secret_name = credential_secret_name(username)?;
    // Validate PHC format before persisting.
    PasswordHash::new(phc_hash).map_err(|e| PasswordError::InvalidHashFormat(e.to_string()))?;

    let mut labels = BTreeMap::new();
    labels.insert(
        "app.kubernetes.io/managed-by".to_string(),
        "akuma".to_string(),
    );
    labels.insert("iam.akuma.io/user".to_string(), username.to_string());

    let mut data = BTreeMap::new();
    data.insert(
        PASSWORD_HASH_KEY.to_string(),
        ByteString(phc_hash.as_bytes().to_vec()),
    );

    Ok(Secret {
        metadata: ObjectMeta {
            name: Some(secret_name),
            namespace: Some(CREDENTIALS_NAMESPACE.to_string()),
            labels: Some(labels),
            ..Default::default()
        },
        type_: Some(CREDENTIAL_SECRET_TYPE.to_string()),
        data: Some(data),
        ..Default::default()
    })
}

/// Extracts and validates the Argon2id PHC string from a credential `Secret`.
pub fn extract_password_hash(secret: &Secret) -> Result<String, PasswordError> {
    let ns = secret.metadata.namespace.as_deref().unwrap_or("");
    if ns != CREDENTIALS_NAMESPACE {
        return Err(PasswordError::WrongNamespace(ns.to_string()));
    }
    let bytes = secret
        .data
        .as_ref()
        .and_then(|d| d.get(PASSWORD_HASH_KEY))
        .ok_or(PasswordError::MissingHashKey)?;
    let phc = String::from_utf8(bytes.0.clone()).map_err(|_| PasswordError::InvalidUtf8)?;
    PasswordHash::new(&phc).map_err(|e| PasswordError::InvalidHashFormat(e.to_string()))?;
    Ok(phc)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_and_verifies_password_round_trip() {
        let phc = hash_password("admin").expect("hash should succeed");
        assert!(phc.starts_with("$argon2id$v=19$"));
        assert!(verify_password("admin", &phc).unwrap());
        assert!(!verify_password("wrong", &phc).unwrap());
    }

    #[test]
    fn rejects_empty_password_and_corrupted_phc() {
        assert!(matches!(
            hash_password(""),
            Err(PasswordError::EmptyPassword)
        ));
        assert!(matches!(
            verify_password("admin", "not-a-phc-string"),
            Err(PasswordError::InvalidHashFormat(_))
        ));
    }

    #[test]
    fn secret_round_trip_and_namespace_enforcement() {
        let phc = hash_password("admin").unwrap();
        let mut secret = build_credential_secret("admin", &phc).unwrap();
        assert_eq!(secret.metadata.name.as_deref(), Some("user-admin"));
        assert_eq!(
            secret.metadata.namespace.as_deref(),
            Some(CREDENTIALS_NAMESPACE)
        );
        assert_eq!(secret.type_.as_deref(), Some(CREDENTIAL_SECRET_TYPE));

        let extracted = extract_password_hash(&secret).unwrap();
        assert!(verify_password("admin", &extracted).unwrap());

        // Reject Secrets loaded from the wrong namespace (S6).
        secret.metadata.namespace = Some("platform-system".to_string());
        assert!(matches!(
            extract_password_hash(&secret),
            Err(PasswordError::WrongNamespace(_))
        ));
    }
}
