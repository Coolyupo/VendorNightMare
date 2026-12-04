//! Race-safe self-built CA bootstrapper, serving cert issuance/renewal, `APIService`
//! `caBundle` injection, and `rustls` hot-reloading certificate resolver (D7, S6, M1).
//!
//! ## Lifecycle Policy (Phase 0 MVP)
//! - CA Secret: `platform-system/akuma-ca` (10-year lifetime; CA rotation is out of Phase 0 MVP).
//! - Leaf Serving Certs: 90-day lifetime, automatically reissued whenever:
//!   - the leaf does not cryptographically chain to the active CA (`M1`),
//!   - the leaf's DNS SANs do not cover all requested `dns_sans` (`M1`), or
//!   - the leaf expires within <= 30 days (`LEAF_RENEWAL_WINDOW_DAYS`).
//! - Concurrency Safety (D7): CA creation uses atomic create-if-absent; on `AlreadyExists`,
//!   replicas read the existing CA Secret rather than overwriting.

use std::collections::{BTreeMap, HashSet};
use std::fmt;
use std::fs;
use std::future::Future;
use std::path::Path;
use std::sync::{Arc, RwLock};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use k8s_openapi::api::core::v1::Secret;
use k8s_openapi::apimachinery::pkg::apis::meta::v1::ObjectMeta;
use k8s_openapi::kube_aggregator::pkg::apis::apiregistration::v1::APIService;
use k8s_openapi::ByteString;
use kube::api::{Patch, PatchParams, PostParams};
use kube::{Api, Client};
use platform_api_types::PLATFORM_SYSTEM_NAMESPACE;
use rcgen::{
    BasicConstraints, CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose, IsCa,
    Issuer, KeyPair, KeyUsagePurpose, SanType,
};
use rustls::server::{ClientHello, ResolvesServerCert};
use rustls::sign::CertifiedKey;
use rustls_pki_types::{CertificateDer, PrivateKeyDer};
use thiserror::Error;
use time::{Duration, OffsetDateTime};
use x509_parser::extensions::GeneralName;
use x509_parser::pem::parse_x509_pem;

/// Fixed CA Secret name in `platform-system` (readable only by controller/bootstrapper, S6).
pub const CA_SECRET_NAME: &str = "akuma-ca";
pub const CA_CERT_KEY: &str = "ca.crt";
pub const CA_KEY_KEY: &str = "ca.key";
pub const TLS_CERT_KEY: &str = "tls.crt";
pub const TLS_KEY_KEY: &str = "tls.key";

/// CA validity lifetime: 10 years (CA rotation is out of Phase 0 MVP, D7).
pub const CA_LIFETIME_DAYS: i64 = 3650;
/// Leaf serving certificate lifetime: 90 days.
pub const LEAF_LIFETIME_DAYS: i64 = 90;
/// Leaf serving certificates are renewed when <= 30 days remain before expiry.
pub const LEAF_RENEWAL_WINDOW_DAYS: i64 = 30;

#[derive(Clone, PartialEq, Eq)]
pub struct CaBundle {
    pub cert_pem: String,
    pub key_pem: String,
}

impl fmt::Debug for CaBundle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CaBundle")
            .field("cert_pem_len", &self.cert_pem.len())
            .field("key_pem", &"<redacted>")
            .finish()
    }
}

#[derive(Clone, PartialEq, Eq)]
pub struct ServingCert {
    pub cert_pem: String,
    pub key_pem: String,
}

impl fmt::Debug for ServingCert {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ServingCert")
            .field("cert_pem_len", &self.cert_pem.len())
            .field("key_pem", &"<redacted>")
            .finish()
    }
}

#[derive(Debug, Error)]
pub enum TlsError {
    #[error("certificate generation error: {0}")]
    Rcgen(#[from] rcgen::Error),
    #[error("x509 parse error: {0}")]
    X509Parse(String),
    #[error("invalid PEM material: {0}")]
    InvalidPem(String),
    #[error("secret '{0}' is missing key '{1}'")]
    MissingSecretKey(String, String),
    #[error("secret already exists")]
    AlreadyExists,
    #[error("secret not found")]
    NotFound,
    #[error("kubernetes error: {0}")]
    Kube(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("rustls signing key error: {0}")]
    Rustls(String),
}

/// Generates a self-signed ECDSA P-256 CA certificate (pathlen=0) valid for [`CA_LIFETIME_DAYS`].
pub fn generate_self_signed_ca(common_name: &str) -> Result<CaBundle, TlsError> {
    let mut params = CertificateParams::default();
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, common_name);
    dn.push(DnType::OrganizationName, "akuma.io");
    params.distinguished_name = dn;
    params.is_ca = IsCa::Ca(BasicConstraints::Constrained(0));
    params.key_usages = vec![
        KeyUsagePurpose::KeyCertSign,
        KeyUsagePurpose::CrlSign,
        KeyUsagePurpose::DigitalSignature,
    ];
    let now = OffsetDateTime::now_utc();
    params.not_before = now - Duration::minutes(5);
    params.not_after = now + Duration::days(CA_LIFETIME_DAYS);

    let key_pair = KeyPair::generate()?;
    let cert = params.self_signed(&key_pair)?;
    Ok(CaBundle {
        cert_pem: cert.pem(),
        key_pem: key_pair.serialize_pem(),
    })
}

/// Issues a server-auth ECDSA leaf certificate signed by `ca` valid for [`LEAF_LIFETIME_DAYS`].
pub fn issue_serving_cert(
    ca: &CaBundle,
    common_name: &str,
    dns_sans: &[String],
) -> Result<ServingCert, TlsError> {
    let ca_key = KeyPair::from_pem(&ca.key_pem)?;
    let issuer = Issuer::from_ca_cert_pem(&ca.cert_pem, ca_key)?;

    let mut params = CertificateParams::default();
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, common_name);
    params.distinguished_name = dn;
    params.is_ca = IsCa::NoCa;
    params.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    for dns in dns_sans {
        params
            .subject_alt_names
            .push(SanType::DnsName(dns.clone().try_into()?));
    }
    let now = OffsetDateTime::now_utc();
    params.not_before = now - Duration::minutes(5);
    params.not_after = now + Duration::days(LEAF_LIFETIME_DAYS);

    let leaf_key = KeyPair::generate()?;
    let leaf_cert = params.signed_by(&leaf_key, &issuer)?;
    Ok(ServingCert {
        cert_pem: leaf_cert.pem(),
        key_pem: leaf_key.serialize_pem(),
    })
}

/// Returns `true` if the PEM certificate expires within `renew_before_days` (or is already expired).
pub fn cert_needs_renewal(cert_pem: &str, renew_before_days: i64) -> Result<bool, TlsError> {
    let (_, pem) =
        parse_x509_pem(cert_pem.as_bytes()).map_err(|e| TlsError::X509Parse(e.to_string()))?;
    let cert = pem
        .parse_x509()
        .map_err(|e| TlsError::X509Parse(e.to_string()))?;
    let not_after = cert.validity().not_after.timestamp();
    let threshold =
        (OffsetDateTime::now_utc() + Duration::days(renew_before_days)).unix_timestamp();
    Ok(not_after <= threshold)
}

/// Verifies whether an existing serving certificate can be safely reused (M1):
/// 1. Issuer matches `ca_cert_pem`'s subject and cryptographic signature verifies under `ca`'s public key.
/// 2. DNS SAN extension covers every requested entry in `expected_dns_sans` (case-insensitive).
/// 3. Validity window is outside `renew_before_days`.
pub fn serving_cert_is_valid_for(
    cert_pem: &str,
    ca_cert_pem: &str,
    expected_dns_sans: &[String],
    renew_before_days: i64,
) -> Result<bool, TlsError> {
    let (_, leaf_pem) =
        parse_x509_pem(cert_pem.as_bytes()).map_err(|e| TlsError::X509Parse(e.to_string()))?;
    let leaf = leaf_pem
        .parse_x509()
        .map_err(|e| TlsError::X509Parse(e.to_string()))?;

    let (_, ca_pem) =
        parse_x509_pem(ca_cert_pem.as_bytes()).map_err(|e| TlsError::X509Parse(e.to_string()))?;
    let ca = ca_pem
        .parse_x509()
        .map_err(|e| TlsError::X509Parse(e.to_string()))?;

    // 1. Verify issuer DN and cryptographic signature against the current CA public key.
    if leaf.issuer() != ca.subject() {
        return Ok(false);
    }
    if leaf.verify_signature(Some(ca.public_key())).is_err() {
        return Ok(false);
    }

    // 2. Verify all required DNS SANs are covered by the leaf certificate.
    let actual_dns: HashSet<String> = match leaf.subject_alternative_name() {
        Ok(Some(san_ext)) => san_ext
            .value
            .general_names
            .iter()
            .filter_map(|gn| match gn {
                GeneralName::DNSName(d) => Some(d.to_ascii_lowercase()),
                _ => None,
            })
            .collect(),
        Ok(None) => HashSet::new(),
        Err(e) => return Err(TlsError::X509Parse(e.to_string())),
    };
    for required in expected_dns_sans {
        if !actual_dns.contains(&required.to_ascii_lowercase()) {
            return Ok(false);
        }
    }

    // 3. Verify certificate is currently valid and outside the renewal window.
    let now = OffsetDateTime::now_utc().unix_timestamp();
    let not_before = leaf.validity().not_before.timestamp();
    let not_after = leaf.validity().not_after.timestamp();
    let threshold =
        (OffsetDateTime::now_utc() + Duration::days(renew_before_days)).unix_timestamp();
    Ok(now >= not_before && not_after > threshold)
}

/// Base64-encodes a PEM CA certificate for Kubernetes `APIService.spec.caBundle`.
pub fn ca_bundle_base64(ca_cert_pem: &str) -> String {
    BASE64.encode(ca_cert_pem.as_bytes())
}

/// Minimal async storage abstraction enabling deterministic unit tests of the D7 CA start-up race.
pub trait SecretStore: Send + Sync {
    fn get_secret(
        &self,
        namespace: &str,
        name: &str,
    ) -> impl Future<Output = Result<Secret, TlsError>> + Send;

    fn create_secret(
        &self,
        namespace: &str,
        secret: Secret,
    ) -> impl Future<Output = Result<Secret, TlsError>> + Send;

    fn upsert_secret(
        &self,
        namespace: &str,
        secret: Secret,
    ) -> impl Future<Output = Result<Secret, TlsError>> + Send;
}

/// Real Kubernetes `Secret` store backed by `kube::Client`.
pub struct KubeSecretStore {
    client: Client,
}

impl KubeSecretStore {
    pub fn new(client: Client) -> Self {
        Self { client }
    }
}

impl SecretStore for KubeSecretStore {
    async fn get_secret(&self, namespace: &str, name: &str) -> Result<Secret, TlsError> {
        let api: Api<Secret> = Api::namespaced(self.client.clone(), namespace);
        api.get(name).await.map_err(|e| match &e {
            kube::Error::Api(resp) if resp.code == 404 => TlsError::NotFound,
            _ => TlsError::Kube(e.to_string()),
        })
    }

    async fn create_secret(&self, namespace: &str, secret: Secret) -> Result<Secret, TlsError> {
        let api: Api<Secret> = Api::namespaced(self.client.clone(), namespace);
        api.create(&PostParams::default(), &secret)
            .await
            .map_err(|e| match &e {
                kube::Error::Api(resp) if resp.code == 409 => TlsError::AlreadyExists,
                _ => TlsError::Kube(e.to_string()),
            })
    }

    async fn upsert_secret(&self, namespace: &str, secret: Secret) -> Result<Secret, TlsError> {
        let name = secret
            .metadata
            .name
            .clone()
            .ok_or_else(|| TlsError::Kube("secret missing metadata.name".to_string()))?;
        let api: Api<Secret> = Api::namespaced(self.client.clone(), namespace);
        api.patch(
            &name,
            &PatchParams::apply("akuma-ca-bootstrapper").force(),
            &Patch::Apply(&secret),
        )
        .await
        .map_err(|e| TlsError::Kube(e.to_string()))
    }
}

fn secret_string(secret: &Secret, key: &str) -> Result<String, TlsError> {
    let name = secret.metadata.name.as_deref().unwrap_or("<unnamed>");
    let bytes = secret
        .data
        .as_ref()
        .and_then(|d| d.get(key))
        .ok_or_else(|| TlsError::MissingSecretKey(name.to_string(), key.to_string()))?;
    String::from_utf8(bytes.0.clone())
        .map_err(|_| TlsError::InvalidPem(format!("secret {name} key {key} is not UTF-8")))
}

fn build_ca_secret(namespace: &str, name: &str, ca: &CaBundle) -> Secret {
    let mut data = BTreeMap::new();
    data.insert(
        CA_CERT_KEY.to_string(),
        ByteString(ca.cert_pem.as_bytes().to_vec()),
    );
    data.insert(
        CA_KEY_KEY.to_string(),
        ByteString(ca.key_pem.as_bytes().to_vec()),
    );
    Secret {
        metadata: ObjectMeta {
            name: Some(name.to_string()),
            namespace: Some(namespace.to_string()),
            ..Default::default()
        },
        type_: Some("Opaque".to_string()),
        data: Some(data),
        ..Default::default()
    }
}

fn build_tls_secret(namespace: &str, name: &str, cert: &ServingCert) -> Secret {
    let mut data = BTreeMap::new();
    data.insert(
        TLS_CERT_KEY.to_string(),
        ByteString(cert.cert_pem.as_bytes().to_vec()),
    );
    data.insert(
        TLS_KEY_KEY.to_string(),
        ByteString(cert.key_pem.as_bytes().to_vec()),
    );
    Secret {
        metadata: ObjectMeta {
            name: Some(name.to_string()),
            namespace: Some(namespace.to_string()),
            ..Default::default()
        },
        type_: Some("kubernetes.io/tls".to_string()),
        data: Some(data),
        ..Default::default()
    }
}

/// Race-safe CA bootstrapper (D7): attempts atomic create-if-absent on `platform-system/akuma-ca`;
/// if another replica won the race (`AlreadyExists`), reads and returns the existing CA.
pub async fn ensure_ca_secret(
    store: &impl SecretStore,
    namespace: &str,
    secret_name: &str,
) -> Result<CaBundle, TlsError> {
    match store.get_secret(namespace, secret_name).await {
        Ok(existing) => {
            return Ok(CaBundle {
                cert_pem: secret_string(&existing, CA_CERT_KEY)?,
                key_pem: secret_string(&existing, CA_KEY_KEY)?,
            });
        }
        Err(TlsError::NotFound) => {}
        Err(e) => return Err(e),
    }

    let generated = generate_self_signed_ca("akuma-platform-ca")?;
    let secret = build_ca_secret(namespace, secret_name, &generated);

    match store.create_secret(namespace, secret).await {
        Ok(_) => Ok(generated),
        Err(TlsError::AlreadyExists) => {
            let existing = store.get_secret(namespace, secret_name).await?;
            Ok(CaBundle {
                cert_pem: secret_string(&existing, CA_CERT_KEY)?,
                key_pem: secret_string(&existing, CA_KEY_KEY)?,
            })
        }
        Err(e) => Err(e),
    }
}

/// Ensures a `kubernetes.io/tls` serving certificate Secret exists and is cryptographically
/// chained to `ca`, covers all `dns_sans`, and is outside [`LEAF_RENEWAL_WINDOW_DAYS`] (M1, D7).
pub async fn ensure_serving_cert_secret(
    store: &impl SecretStore,
    ca: &CaBundle,
    namespace: &str,
    secret_name: &str,
    common_name: &str,
    dns_sans: &[String],
) -> Result<ServingCert, TlsError> {
    if let Ok(existing) = store.get_secret(namespace, secret_name).await {
        if let (Ok(cert_pem), Ok(key_pem)) = (
            secret_string(&existing, TLS_CERT_KEY),
            secret_string(&existing, TLS_KEY_KEY),
        ) {
            if serving_cert_is_valid_for(
                &cert_pem,
                &ca.cert_pem,
                dns_sans,
                LEAF_RENEWAL_WINDOW_DAYS,
            )
            .unwrap_or(false)
            {
                return Ok(ServingCert { cert_pem, key_pem });
            }
        }
    }

    let issued = issue_serving_cert(ca, common_name, dns_sans)?;
    let secret = build_tls_secret(namespace, secret_name, &issued);
    store.upsert_secret(namespace, secret).await?;
    Ok(issued)
}

/// Convenience helper bootstrapping the canonical `platform-system/akuma-ca` Secret.
pub async fn ensure_default_ca(client: &Client) -> Result<CaBundle, TlsError> {
    let store = KubeSecretStore::new(client.clone());
    ensure_ca_secret(&store, PLATFORM_SYSTEM_NAMESPACE, CA_SECRET_NAME).await
}

/// Injects the CA certificate into an `APIService`'s `spec.caBundle` via merge patch.
pub async fn inject_apiservice_ca_bundle(
    client: &Client,
    apiservice_name: &str,
    ca_cert_pem: &str,
) -> Result<(), TlsError> {
    let api: Api<APIService> = Api::all(client.clone());
    let patch = serde_json::json!({
        "spec": {
            "caBundle": ca_bundle_base64(ca_cert_pem),
        }
    });
    api.patch(
        apiservice_name,
        &PatchParams::default(),
        &Patch::Merge(&patch),
    )
    .await
    .map_err(|e| TlsError::Kube(e.to_string()))?;
    Ok(())
}

fn parse_certified_key(cert_pem: &str, key_pem: &str) -> Result<Arc<CertifiedKey>, TlsError> {
    let mut cert_reader = cert_pem.as_bytes();
    let certs: Vec<CertificateDer<'static>> = rustls_pemfile::certs(&mut cert_reader)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| TlsError::InvalidPem(e.to_string()))?;
    if certs.is_empty() {
        return Err(TlsError::InvalidPem(
            "no certificates found in PEM".to_string(),
        ));
    }

    let mut key_reader = key_pem.as_bytes();
    let key: PrivateKeyDer<'static> = rustls_pemfile::private_key(&mut key_reader)
        .map_err(|e| TlsError::InvalidPem(e.to_string()))?
        .ok_or_else(|| TlsError::InvalidPem("no private key found in PEM".to_string()))?;

    let signing_key = rustls::crypto::ring::sign::any_supported_type(&key)
        .map_err(|e| TlsError::Rustls(e.to_string()))?;
    Ok(Arc::new(CertifiedKey::new(certs, signing_key)))
}

/// Hot-reloading `rustls` server certificate resolver shared by `platform-apiserver` (D7).
#[derive(Debug)]
pub struct DynamicCertResolver {
    current: RwLock<Arc<CertifiedKey>>,
}

impl DynamicCertResolver {
    pub fn from_pem(cert_pem: &str, key_pem: &str) -> Result<Self, TlsError> {
        let key = parse_certified_key(cert_pem, key_pem)?;
        Ok(Self {
            current: RwLock::new(key),
        })
    }

    pub fn from_files(cert_path: &Path, key_path: &Path) -> Result<Self, TlsError> {
        let cert_pem = fs::read_to_string(cert_path)?;
        let key_pem = fs::read_to_string(key_path)?;
        Self::from_pem(&cert_pem, &key_pem)
    }

    /// Atomically swaps the active serving certificate in memory without dropping connections.
    pub fn update_from_pem(&self, cert_pem: &str, key_pem: &str) -> Result<(), TlsError> {
        let key = parse_certified_key(cert_pem, key_pem)?;
        let mut guard = self.current.write().expect("cert lock poisoned");
        *guard = key;
        Ok(())
    }

    pub fn reload_from_files(&self, cert_path: &Path, key_path: &Path) -> Result<(), TlsError> {
        let cert_pem = fs::read_to_string(cert_path)?;
        let key_pem = fs::read_to_string(key_path)?;
        self.update_from_pem(&cert_pem, &key_pem)
    }
}

impl ResolvesServerCert for DynamicCertResolver {
    fn resolve(&self, _client_hello: ClientHello<'_>) -> Option<Arc<CertifiedKey>> {
        let guard = self.current.read().expect("cert lock poisoned");
        Some(Arc::clone(&guard))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct InMemorySecretStore {
        secrets: Mutex<BTreeMap<(String, String), Secret>>,
        fail_first_create_with_race: Mutex<bool>,
    }

    impl InMemorySecretStore {
        fn new() -> Self {
            Self {
                secrets: Mutex::new(BTreeMap::new()),
                fail_first_create_with_race: Mutex::new(false),
            }
        }

        fn with_simulated_race(winner_ca: &CaBundle) -> Self {
            let store = Self::new();
            *store.fail_first_create_with_race.lock().unwrap() = true;
            store.secrets.lock().unwrap().insert(
                (
                    PLATFORM_SYSTEM_NAMESPACE.to_string(),
                    CA_SECRET_NAME.to_string(),
                ),
                build_ca_secret(PLATFORM_SYSTEM_NAMESPACE, CA_SECRET_NAME, winner_ca),
            );
            store
        }
    }

    impl SecretStore for InMemorySecretStore {
        async fn get_secret(&self, namespace: &str, name: &str) -> Result<Secret, TlsError> {
            let mut race_flag = self.fail_first_create_with_race.lock().unwrap();
            if *race_flag {
                *race_flag = false;
                return Err(TlsError::NotFound);
            }
            drop(race_flag);
            self.secrets
                .lock()
                .unwrap()
                .get(&(namespace.to_string(), name.to_string()))
                .cloned()
                .ok_or(TlsError::NotFound)
        }

        async fn create_secret(&self, namespace: &str, secret: Secret) -> Result<Secret, TlsError> {
            let name = secret.metadata.name.clone().unwrap();
            let mut map = self.secrets.lock().unwrap();
            let key = (namespace.to_string(), name);
            if map.contains_key(&key) {
                return Err(TlsError::AlreadyExists);
            }
            map.insert(key, secret.clone());
            Ok(secret)
        }

        async fn upsert_secret(&self, namespace: &str, secret: Secret) -> Result<Secret, TlsError> {
            let name = secret.metadata.name.clone().unwrap();
            self.secrets
                .lock()
                .unwrap()
                .insert((namespace.to_string(), name), secret.clone());
            Ok(secret)
        }
    }

    #[test]
    fn generates_ca_and_leaf_cert_and_checks_renewal_window() {
        let ca = generate_self_signed_ca("akuma-test-ca").unwrap();
        let sans = vec![
            "platform-apiserver.platform-system.svc".to_string(),
            "platform-apiserver.platform-system.svc.cluster.local".to_string(),
        ];
        let leaf =
            issue_serving_cert(&ca, "platform-apiserver.platform-system.svc", &sans).unwrap();

        assert!(!cert_needs_renewal(&leaf.cert_pem, LEAF_RENEWAL_WINDOW_DAYS).unwrap());
        assert!(cert_needs_renewal(&leaf.cert_pem, LEAF_LIFETIME_DAYS + 1).unwrap());
        assert!(serving_cert_is_valid_for(
            &leaf.cert_pem,
            &ca.cert_pem,
            &sans,
            LEAF_RENEWAL_WINDOW_DAYS
        )
        .unwrap());
        assert!(!ca_bundle_base64(&ca.cert_pem).is_empty());
    }

    #[tokio::test]
    async fn ca_bootstrapper_converges_on_already_exists_race() {
        let winner = generate_self_signed_ca("winner-ca").unwrap();
        let store = InMemorySecretStore::with_simulated_race(&winner);

        let resolved = ensure_ca_secret(&store, PLATFORM_SYSTEM_NAMESPACE, CA_SECRET_NAME)
            .await
            .expect("bootstrapper must fall back to existing CA on AlreadyExists");
        assert_eq!(resolved, winner);
    }

    #[tokio::test]
    async fn serving_cert_secret_reuses_valid_cert() {
        let store = InMemorySecretStore::new();
        let ca = ensure_ca_secret(&store, PLATFORM_SYSTEM_NAMESPACE, CA_SECRET_NAME)
            .await
            .unwrap();
        let sans = vec!["platform-apiserver.platform-system.svc".to_string()];

        let first = ensure_serving_cert_secret(
            &store,
            &ca,
            PLATFORM_SYSTEM_NAMESPACE,
            "apiserver-tls",
            "platform-apiserver",
            &sans,
        )
        .await
        .unwrap();

        let second = ensure_serving_cert_secret(
            &store,
            &ca,
            PLATFORM_SYSTEM_NAMESPACE,
            "apiserver-tls",
            "platform-apiserver",
            &sans,
        )
        .await
        .unwrap();

        assert_eq!(
            first, second,
            "valid leaf cert should be reused without churn"
        );
    }

    #[tokio::test]
    async fn serving_cert_reissues_when_ca_changes() {
        let store = InMemorySecretStore::new();
        let old_ca = generate_self_signed_ca("akuma-platform-ca").unwrap();
        let new_ca = generate_self_signed_ca("akuma-platform-ca").unwrap();
        let sans = vec!["platform-apiserver.platform-system.svc".to_string()];

        let old_leaf = ensure_serving_cert_secret(
            &store,
            &old_ca,
            PLATFORM_SYSTEM_NAMESPACE,
            "apiserver-tls",
            "platform-apiserver",
            &sans,
        )
        .await
        .unwrap();

        // Even with identical CA CommonName, signature verification detects the rotated keypair.
        let new_leaf = ensure_serving_cert_secret(
            &store,
            &new_ca,
            PLATFORM_SYSTEM_NAMESPACE,
            "apiserver-tls",
            "platform-apiserver",
            &sans,
        )
        .await
        .unwrap();

        assert_ne!(old_leaf, new_leaf, "leaf signed by old CA must be reissued");
        assert!(serving_cert_is_valid_for(
            &new_leaf.cert_pem,
            &new_ca.cert_pem,
            &sans,
            LEAF_RENEWAL_WINDOW_DAYS
        )
        .unwrap());
    }

    #[tokio::test]
    async fn serving_cert_reissues_when_dns_sans_change() {
        let store = InMemorySecretStore::new();
        let ca = generate_self_signed_ca("akuma-platform-ca").unwrap();
        let initial_sans = vec!["platform-apiserver.platform-system.svc".to_string()];
        let expanded_sans = vec![
            "platform-apiserver.platform-system.svc".to_string(),
            "platform-apiserver.platform-system.svc.cluster.local".to_string(),
        ];

        let first = ensure_serving_cert_secret(
            &store,
            &ca,
            PLATFORM_SYSTEM_NAMESPACE,
            "apiserver-tls",
            "platform-apiserver",
            &initial_sans,
        )
        .await
        .unwrap();

        let second = ensure_serving_cert_secret(
            &store,
            &ca,
            PLATFORM_SYSTEM_NAMESPACE,
            "apiserver-tls",
            "platform-apiserver",
            &expanded_sans,
        )
        .await
        .unwrap();

        assert_ne!(first, second, "leaf missing new SAN must be reissued");
        assert!(serving_cert_is_valid_for(
            &second.cert_pem,
            &ca.cert_pem,
            &expanded_sans,
            LEAF_RENEWAL_WINDOW_DAYS
        )
        .unwrap());
    }

    #[test]
    fn dynamic_cert_resolver_hot_reloads_pem() {
        let ca = generate_self_signed_ca("akuma-hot-reload-ca").unwrap();
        let cert1 = issue_serving_cert(&ca, "svc1", &["svc1.local".to_string()]).unwrap();
        let cert2 = issue_serving_cert(&ca, "svc2", &["svc2.local".to_string()]).unwrap();

        let resolver = DynamicCertResolver::from_pem(&cert1.cert_pem, &cert1.key_pem).unwrap();
        let initial_bytes = resolver.current.read().unwrap().cert[0].as_ref().to_vec();

        resolver
            .update_from_pem(&cert2.cert_pem, &cert2.key_pem)
            .unwrap();
        let updated_bytes = resolver.current.read().unwrap().cert[0].as_ref().to_vec();

        assert_ne!(initial_bytes, updated_bytes);
    }

    #[test]
    fn debug_redacts_private_keys() {
        let ca = generate_self_signed_ca("akuma-redact-ca").unwrap();
        let leaf = issue_serving_cert(&ca, "svc", &["svc.local".to_string()]).unwrap();

        let ca_dbg = format!("{ca:?}");
        assert!(ca_dbg.contains("<redacted>"));
        assert!(!ca_dbg.contains("PRIVATE KEY"));

        let leaf_dbg = format!("{leaf:?}");
        assert!(leaf_dbg.contains("<redacted>"));
        assert!(!leaf_dbg.contains("PRIVATE KEY"));
    }
}
