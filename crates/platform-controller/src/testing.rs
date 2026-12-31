//! In-memory fake Kubernetes API server and offline test suites for `task-006` (P1–P5).

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use http::{Method, Request, Response};
use http_body_util::BodyExt;
use k8s_openapi::api::coordination::v1::Lease;
use k8s_openapi::api::core::v1::Secret;
use k8s_openapi::apimachinery::pkg::apis::meta::v1::ObjectMeta;
use kube::client::Body;
use kube::Client;
use platform_api_types::tenancy::DefaultLimitRange;
use platform_api_types::{
    Group, GroupSpec, PodSecurityLevel, Session, SessionSpec, Subject, SubjectKind, Tenant,
    TenantSpec, User, UserPhase, UserSpec, UserStatus, CREDENTIALS_NAMESPACE,
    PLATFORM_SYSTEM_NAMESPACE, TENANT_LABEL_KEY,
};
use platform_common::identity::{CATALOG_DEPLOYER_SA, POD_SECURITY_ENFORCE_LABEL};
use platform_common::password::{
    build_credential_secret, extract_password_hash, hash_password, verify_password,
};
use platform_common::tls::ca_bundle_base64;
use serde_json::{json, Value};
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;
use tokio::sync::{oneshot, watch};

use crate::bootstrap::{
    bootstrap_initial_admin_once, reconcile_certs_once, reconcile_platform_system_psa,
    APISERVER_GROUPS, APISERVER_TLS_SECRET,
};
use crate::leader::{LeaderConfig, LeaderElector};
use crate::reconcilers::identity::{
    reconcile_group, reconcile_session, reconcile_user, USER_CLEANUP_FINALIZER,
};
use crate::reconcilers::namespace::{
    reconcile_namespace, LIMIT_RANGE_DEFAULT, MANAGED_BY_LABEL_KEY, MANAGED_BY_LABEL_VALUE,
    MANAGED_BY_TENANT_ANNOTATION, NETPOL_ISOLATION, QUOTA_DEFAULT, RB_ADMINS, RB_MEMBERS,
    RB_VIEWERS,
};
use crate::reconcilers::tenant::reconcile_tenant;

#[derive(Clone, Debug)]
struct RecordedCall {
    method: Method,
    path: String,
    query: String,
    body: Value,
}

type FailPredicate = Box<dyn Fn(&RecordedCall) -> Option<(u16, String)> + Send + Sync>;
type DelayPredicate = Box<dyn Fn(&RecordedCall) -> Option<Duration> + Send + Sync>;

#[derive(Default)]
struct FakeCluster {
    objects: Mutex<BTreeMap<String, Value>>,
    calls: Mutex<Vec<RecordedCall>>,
    fail_once: Mutex<Option<FailPredicate>>,
    fail_always: Mutex<Option<FailPredicate>>,
    delay_when: Mutex<Option<DelayPredicate>>,
    delay_response_when: Mutex<Option<DelayPredicate>>,
    revision: AtomicU64,
}

fn json_merge(target: &mut Value, patch: &Value) {
    match (target.as_object_mut(), patch.as_object()) {
        (Some(t), Some(p)) => {
            for (k, v) in p {
                if v.is_null() {
                    t.remove(k);
                } else {
                    json_merge(t.entry(k).or_insert(Value::Null), v);
                }
            }
        }
        (None, Some(_)) => {
            *target = json!({});
            json_merge(target, patch);
        }
        _ => *target = patch.clone(),
    }
}

fn parse_query(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            let decoded_v = percent_decode(v);
            map.insert(k.to_string(), decoded_v);
        }
    }
    map
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex_str) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex_str, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn matches_label_selector(obj: &Value, selector: &str) -> bool {
    let labels = obj["metadata"]["labels"].as_object();
    for clause in selector.split(',') {
        let clause = clause.trim();
        if clause.is_empty() {
            continue;
        }
        let Some((k, v)) = clause.split_once('=') else {
            return false;
        };
        let actual = labels.and_then(|m| m.get(k)).and_then(Value::as_str);
        if actual != Some(v) {
            return false;
        }
    }
    true
}

impl FakeCluster {
    fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    fn next_rv(&self) -> String {
        (self.revision.fetch_add(1, Ordering::SeqCst) + 1).to_string()
    }

    fn seed(&self, path: &str, mut obj: Value) {
        if obj["metadata"]["resourceVersion"].is_null() {
            obj["metadata"]["resourceVersion"] = json!(self.next_rv());
        }
        if obj["metadata"]["generation"].is_null() {
            obj["metadata"]["generation"] = json!(1);
        }
        self.objects.lock().unwrap().insert(path.to_string(), obj);
    }

    fn get(&self, path: &str) -> Option<Value> {
        self.objects.lock().unwrap().get(path).cloned()
    }

    fn delete(&self, path: &str) {
        self.objects.lock().unwrap().remove(path);
    }

    fn set_fail_once<F>(&self, pred: F)
    where
        F: Fn(&RecordedCall) -> Option<(u16, String)> + Send + Sync + 'static,
    {
        *self.fail_once.lock().unwrap() = Some(Box::new(pred));
    }

    fn set_fail_always<F>(&self, pred: F)
    where
        F: Fn(&RecordedCall) -> Option<(u16, String)> + Send + Sync + 'static,
    {
        *self.fail_always.lock().unwrap() = Some(Box::new(pred));
    }

    fn clear_fail_always(&self) {
        *self.fail_always.lock().unwrap() = None;
    }

    fn set_delay_when<F>(&self, pred: F)
    where
        F: Fn(&RecordedCall) -> Option<Duration> + Send + Sync + 'static,
    {
        *self.delay_when.lock().unwrap() = Some(Box::new(pred));
    }

    fn set_delay_response_when<F>(&self, pred: F)
    where
        F: Fn(&RecordedCall) -> Option<Duration> + Send + Sync + 'static,
    {
        *self.delay_response_when.lock().unwrap() = Some(Box::new(pred));
    }

    fn calls(&self) -> Vec<RecordedCall> {
        self.calls.lock().unwrap().clone()
    }

    fn clear_calls(&self) {
        self.calls.lock().unwrap().clear();
    }

    fn client(self: &Arc<Self>) -> Client {
        let cluster = Arc::clone(self);
        Client::new(
            tower::service_fn(move |req: Request<Body>| {
                let cluster = Arc::clone(&cluster);
                async move {
                    let (parts, body) = req.into_parts();
                    let bytes = body.collect().await.unwrap().to_bytes();
                    let call = RecordedCall {
                        method: parts.method,
                        path: parts.uri.path().to_string(),
                        query: parts.uri.query().unwrap_or_default().to_string(),
                        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
                    };
                    cluster.calls.lock().unwrap().push(call.clone());
                    let delay = cluster
                        .delay_when
                        .lock()
                        .unwrap()
                        .as_ref()
                        .and_then(|f| f(&call));
                    if let Some(d) = delay {
                        tokio::time::sleep(d).await;
                    }
                    let (code, resp_body) = match cluster.handle(&call) {
                        Ok(val) => (200, val),
                        Err((code, msg)) => (
                            code,
                            json!({
                                "kind": "Status",
                                "apiVersion": "v1",
                                "status": "Failure",
                                "code": code,
                                "reason": match code {
                                    404 => "NotFound",
                                    409 => "Conflict",
                                    422 => "Invalid",
                                    _ => "InternalError",
                                },
                                "message": msg
                            }),
                        ),
                    };
                    let resp_delay = cluster
                        .delay_response_when
                        .lock()
                        .unwrap()
                        .as_ref()
                        .and_then(|f| f(&call));
                    if let Some(d) = resp_delay {
                        tokio::time::sleep(d).await;
                    }
                    Ok::<_, std::convert::Infallible>(
                        Response::builder()
                            .status(code)
                            .header("content-type", "application/json")
                            .body(Body::from(resp_body.to_string().into_bytes()))
                            .unwrap(),
                    )
                }
            }),
            "default",
        )
    }

    fn handle(&self, call: &RecordedCall) -> Result<Value, (u16, String)> {
        if let Some(err) = self
            .fail_always
            .lock()
            .unwrap()
            .as_ref()
            .and_then(|f| f(call))
        {
            return Err(err);
        }
        {
            let mut once = self.fail_once.lock().unwrap();
            if let Some(err) = once.as_ref().and_then(|f| f(call)) {
                *once = None;
                return Err(err);
            }
        }

        let is_status = call.path.ends_with("/status");
        let path = call.path.trim_end_matches("/status");
        let query = parse_query(&call.query);
        let mut objects = self.objects.lock().unwrap();

        match call.method {
            Method::GET => {
                if let Some(obj) = objects.get(path) {
                    return Ok(obj.clone());
                }
                // Check if this is a collection list path (prefix `/.../resource`).
                let prefix = format!("{path}/");
                let is_collection = is_collection_path(path);
                if is_collection {
                    let mut items: Vec<Value> = objects
                        .iter()
                        .filter(|(k, _)| k.starts_with(&prefix) && !k[prefix.len()..].contains('/'))
                        .map(|(_, v)| v.clone())
                        .filter(|v| {
                            query
                                .get("labelSelector")
                                .map(|sel| matches_label_selector(v, sel))
                                .unwrap_or(true)
                        })
                        .collect();
                    if let Some(limit) = query.get("limit").and_then(|s| s.parse::<usize>().ok()) {
                        items.truncate(limit);
                    }
                    return Ok(json!({
                        "apiVersion": "v1",
                        "kind": "List",
                        "metadata": { "resourceVersion": self.next_rv() },
                        "items": items
                    }));
                }
                Err((404, format!("{path} not found")))
            }
            Method::POST => {
                let name = call.body["metadata"]["name"]
                    .as_str()
                    .ok_or_else(|| (422, "metadata.name required".to_string()))?;
                let full_path = format!("{path}/{name}");
                if objects.contains_key(&full_path) {
                    return Err((409, format!("{full_path} already exists")));
                }
                let mut created = call.body.clone();
                created["metadata"]["resourceVersion"] = json!(self.next_rv());
                created["metadata"]["generation"] = json!(1);
                objects.insert(full_path, created.clone());
                Ok(created)
            }
            Method::PUT => {
                let current = objects
                    .get(path)
                    .ok_or_else(|| (404, format!("{path} not found")))?;
                let expected_rv = call.body["metadata"]["resourceVersion"].as_str();
                let actual_rv = current["metadata"]["resourceVersion"].as_str();
                if expected_rv.is_none() || expected_rv != actual_rv {
                    return Err((
                        409,
                        format!(
                            "resourceVersion conflict: expected {expected_rv:?}, actual {actual_rv:?}"
                        ),
                    ));
                }
                let mut updated = call.body.clone();
                updated["metadata"]["resourceVersion"] = json!(self.next_rv());
                objects.insert(path.to_string(), updated.clone());
                Ok(updated)
            }
            Method::PATCH => {
                if query.contains_key("fieldManager") {
                    // Server-Side Apply
                    if objects.contains_key(path)
                        && query.get("force").map(String::as_str) != Some("true")
                    {
                        return Err((409, "SSA conflict without force=true".to_string()));
                    }
                    // Enforce Kubernetes immutable RoleBinding.roleRef rule!
                    if path.contains("/rolebindings/") {
                        if let Some(existing) = objects.get(path) {
                            if existing["roleRef"] != call.body["roleRef"] {
                                return Err((422, "roleRef is immutable".to_string()));
                            }
                        }
                    }
                    let mut next = call.body.clone();
                    next["metadata"]["resourceVersion"] = json!(self.next_rv());
                    objects.insert(path.to_string(), next.clone());
                    Ok(next)
                } else {
                    // Merge patch
                    let mut current = objects
                        .get(path)
                        .cloned()
                        .ok_or_else(|| (404, format!("{path} not found")))?;
                    if let Some(expected_rv) = call.body["metadata"]["resourceVersion"].as_str() {
                        if current["metadata"]["resourceVersion"].as_str() != Some(expected_rv) {
                            return Err((409, "stale resourceVersion".to_string()));
                        }
                    }
                    if is_status {
                        json_merge(&mut current, &json!({ "status": call.body["status"] }));
                    } else {
                        json_merge(&mut current, &call.body);
                    }
                    current["metadata"]["resourceVersion"] = json!(self.next_rv());
                    objects.insert(path.to_string(), current.clone());
                    Ok(current)
                }
            }
            Method::DELETE => {
                if objects.remove(path).is_none() {
                    return Err((404, format!("{path} not found")));
                }
                Ok(json!({
                    "apiVersion": "v1",
                    "kind": "Status",
                    "status": "Success",
                    "code": 200
                }))
            }
            _ => Err((405, "method not supported".to_string())),
        }
    }
}

fn is_collection_path(path: &str) -> bool {
    let last = path.rsplit('/').next().unwrap_or("");
    matches!(
        last,
        "namespaces"
            | "secrets"
            | "serviceaccounts"
            | "resourcequotas"
            | "limitranges"
            | "rolebindings"
            | "networkpolicies"
            | "leases"
            | "apiservices"
            | "tenants"
            | "users"
            | "groups"
            | "sessions"
            | "catalogreleases"
    )
}

fn ns_value(name: &str, tenant_label: Option<&str>, managed_ann: Option<&str>) -> Value {
    let mut labels = serde_json::Map::new();
    if let Some(t) = tenant_label {
        labels.insert(TENANT_LABEL_KEY.to_string(), json!(t));
    }
    let mut annotations = serde_json::Map::new();
    if let Some(a) = managed_ann {
        annotations.insert(MANAGED_BY_TENANT_ANNOTATION.to_string(), json!(a));
    }
    json!({
        "apiVersion": "v1",
        "kind": "Namespace",
        "metadata": {
            "name": name,
            "labels": labels,
            "annotations": annotations
        }
    })
}

fn tenant_value(name: &str, spec: TenantSpec) -> Value {
    let t = Tenant {
        metadata: ObjectMeta {
            name: Some(name.to_string()),
            generation: Some(1),
            ..Default::default()
        },
        spec,
        status: None,
    };
    serde_json::to_value(t).unwrap()
}

fn user_value(name: &str, disabled: bool, finalizers: Vec<&str>, deleting: bool) -> Value {
    let mut u = User {
        metadata: ObjectMeta {
            name: Some(name.to_string()),
            generation: Some(1),
            finalizers: (!finalizers.is_empty())
                .then(|| finalizers.into_iter().map(String::from).collect()),
            ..Default::default()
        },
        spec: UserSpec {
            disabled,
            ..Default::default()
        },
        status: Some(UserStatus {
            phase: if disabled {
                UserPhase::Disabled
            } else {
                UserPhase::Active
            },
            conditions: Vec::new(),
            last_login_time: Some("2026-12-28T10:00:00Z".to_string()),
        }),
    };
    let mut val = serde_json::to_value(&mut u).unwrap();
    if deleting {
        val["metadata"]["deletionTimestamp"] = json!("2026-12-28T12:00:00Z");
    }
    val
}

fn session_value(hash_name: &str, username: &str, expires_at: &str) -> Value {
    let s = Session {
        metadata: ObjectMeta {
            name: Some(hash_name.to_string()),
            namespace: Some(PLATFORM_SYSTEM_NAMESPACE.to_string()),
            ..Default::default()
        },
        spec: SessionSpec {
            username: username.to_string(),
            expires_at: expires_at.to_string(),
        },
    };
    serde_json::to_value(s).unwrap()
}

// ---------------------------------------------------------------------------
// P1 (AC1): Bootstrap tests
// ---------------------------------------------------------------------------

#[tokio::test]
async fn bootstrap_creates_admin_secret_group_user_and_platform_system_psa() {
    let cluster = FakeCluster::new();
    cluster.seed(
        &format!("/api/v1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}"),
        ns_value(PLATFORM_SYSTEM_NAMESPACE, None, None),
    );
    let client = cluster.client();

    // Reconcile platform-system PSA label.
    reconcile_platform_system_psa(&client).await.unwrap();
    let ps_ns = cluster
        .get(&format!("/api/v1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}"))
        .unwrap();
    assert_eq!(
        ps_ns["metadata"]["labels"][POD_SECURITY_ENFORCE_LABEL],
        "restricted"
    );

    // Bootstrap admin on empty cluster.
    let created = bootstrap_initial_admin_once(&client).await.unwrap();
    assert!(created);

    let secret_val = cluster
        .get(&format!(
            "/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/user-admin"
        ))
        .expect("user-admin secret must exist");
    let secret: Secret = serde_json::from_value(secret_val).unwrap();
    let phc = extract_password_hash(&secret).unwrap();
    assert!(verify_password("admin", &phc).unwrap());

    let group_val = cluster
        .get("/apis/iam.akuma.io/v1alpha1/groups/admins")
        .expect("Group/admins must exist");
    assert_eq!(group_val["spec"]["members"], json!(["admin"]));

    let user_val = cluster
        .get("/apis/iam.akuma.io/v1alpha1/users/admin")
        .expect("User/admin must exist");
    assert_eq!(user_val["spec"]["disabled"], json!(false));
    assert_eq!(
        user_val["spec"]["credentialSecretRef"],
        json!({ "namespace": CREDENTIALS_NAMESPACE, "name": "user-admin" })
    );
}

#[tokio::test]
async fn bootstrap_skips_when_any_user_already_exists() {
    let cluster = FakeCluster::new();
    cluster.seed(
        "/apis/iam.akuma.io/v1alpha1/users/alice",
        user_value("alice", false, vec![], false),
    );
    let client = cluster.client();

    let created = bootstrap_initial_admin_once(&client).await.unwrap();
    assert!(!created);

    assert!(cluster
        .get(&format!(
            "/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/user-admin"
        ))
        .is_none());
    assert!(cluster
        .get("/apis/iam.akuma.io/v1alpha1/groups/admins")
        .is_none());
    assert!(cluster
        .get("/apis/iam.akuma.io/v1alpha1/users/admin")
        .is_none());
    // Ensure zero write calls happened.
    assert!(cluster.calls().iter().all(|c| c.method == Method::GET));
}

#[tokio::test]
async fn bootstrap_recovers_after_partial_failure_and_preserves_existing_secret() {
    let cluster = FakeCluster::new();
    // Pre-seed an existing user-admin Secret with a custom password to verify it is NEVER overwritten.
    let custom_phc = hash_password("custom-kept-password").unwrap();
    let existing_secret = build_credential_secret("admin", &custom_phc).unwrap();
    cluster.seed(
        &format!("/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/user-admin"),
        serde_json::to_value(existing_secret).unwrap(),
    );

    // Inject failure when creating User/admin so first attempt fails midway (after Group creation).
    cluster.set_fail_once(|call| {
        if call.method == Method::POST && call.path == "/apis/iam.akuma.io/v1alpha1/users" {
            Some((500, "transient user create error".to_string()))
        } else {
            None
        }
    });

    let client = cluster.client();
    assert!(bootstrap_initial_admin_once(&client).await.is_err());
    // Group/admins was created, User/admin does not exist yet.
    assert!(cluster
        .get("/apis/iam.akuma.io/v1alpha1/groups/admins")
        .is_some());
    assert!(cluster
        .get("/apis/iam.akuma.io/v1alpha1/users/admin")
        .is_none());

    // Retry succeeds and finishes creating User/admin while preserving the pre-existing Secret.
    let created = bootstrap_initial_admin_once(&client).await.unwrap();
    assert!(created);
    assert!(cluster
        .get("/apis/iam.akuma.io/v1alpha1/users/admin")
        .is_some());

    let secret_after: Secret = serde_json::from_value(
        cluster
            .get(&format!(
                "/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/user-admin"
            ))
            .unwrap(),
    )
    .unwrap();
    let phc_after = extract_password_hash(&secret_after).unwrap();
    assert!(verify_password("custom-kept-password", &phc_after).unwrap());
    assert!(!verify_password("admin", &phc_after).unwrap());
}

#[tokio::test]
async fn bootstrap_certs_creates_ca_tls_and_injects_apiservice_ca_bundles() {
    let cluster = FakeCluster::new();
    // Seed 2 of the 3 APIServices; leave the 3rd absent to verify skip-on-missing behavior.
    for group in &APISERVER_GROUPS[..2] {
        let name = format!("v1alpha1.{group}");
        cluster.seed(
            &format!("/apis/apiregistration.k8s.io/v1/apiservices/{name}"),
            json!({
                "apiVersion": "apiregistration.k8s.io/v1",
                "kind": "APIService",
                "metadata": { "name": name },
                "spec": { "group": group, "version": "v1alpha1" }
            }),
        );
    }
    let client = cluster.client();

    reconcile_certs_once(&client).await.unwrap();

    let ca_secret: Secret = serde_json::from_value(
        cluster
            .get(&format!(
                "/api/v1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}/secrets/akuma-ca"
            ))
            .expect("akuma-ca created"),
    )
    .unwrap();
    let ca_cert_pem = String::from_utf8(ca_secret.data.unwrap()["ca.crt"].0.clone()).unwrap();

    let tls_secret = cluster
        .get(&format!(
            "/api/v1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}/secrets/{APISERVER_TLS_SECRET}"
        ))
        .expect("platform-apiserver-tls created");
    assert_eq!(tls_secret["type"], "kubernetes.io/tls");

    let expected_b64 = ca_bundle_base64(&ca_cert_pem);
    for group in &APISERVER_GROUPS[..2] {
        let name = format!("v1alpha1.{group}");
        let api_svc = cluster
            .get(&format!(
                "/apis/apiregistration.k8s.io/v1/apiservices/{name}"
            ))
            .unwrap();
        assert_eq!(api_svc["spec"]["caBundle"], expected_b64);
    }

    // Seed the 3rd APIService and re-run -> all 3 now carry identical caBundle without reissuing CA.
    let third = format!("v1alpha1.{}", APISERVER_GROUPS[2]);
    cluster.seed(
        &format!("/apis/apiregistration.k8s.io/v1/apiservices/{third}"),
        json!({
            "apiVersion": "apiregistration.k8s.io/v1",
            "kind": "APIService",
            "metadata": { "name": third },
            "spec": { "group": APISERVER_GROUPS[2], "version": "v1alpha1" }
        }),
    );
    reconcile_certs_once(&client).await.unwrap();
    let third_svc = cluster
        .get(&format!(
            "/apis/apiregistration.k8s.io/v1/apiservices/{third}"
        ))
        .unwrap();
    assert_eq!(third_svc["spec"]["caBundle"], expected_b64);
}

// ---------------------------------------------------------------------------
// P2 & P3 (AC2): Namespace & Tenant reconciler tests
// ---------------------------------------------------------------------------

#[tokio::test]
async fn namespace_reconciles_all_managed_objects_idempotently_and_updates_tenant_status() {
    let cluster = FakeCluster::new();
    let mut quota = BTreeMap::new();
    quota.insert("requests.cpu".to_string(), "4".to_string());
    quota.insert("pods".to_string(), "20".to_string());

    let tenant = tenant_value(
        "team-a",
        TenantSpec {
            display_name: Some("Team A".to_string()),
            description: None,
            admins: vec![
                Subject {
                    kind: SubjectKind::User,
                    name: "alice".to_string(),
                },
                Subject {
                    kind: SubjectKind::Group,
                    name: "team-a-admins".to_string(),
                },
            ],
            members: vec![Subject {
                kind: SubjectKind::Group,
                name: "team-a-devs".to_string(),
            }],
            viewers: vec![Subject {
                kind: SubjectKind::User,
                name: "viewer1".to_string(),
            }],
            pod_security_level: PodSecurityLevel::Baseline,
            default_quota: Some(quota),
            default_limit_range: Some(DefaultLimitRange {
                default_cpu: Some("500m".to_string()),
                default_memory: Some("512Mi".to_string()),
                default_request_cpu: Some("100m".to_string()),
                default_request_memory: Some("128Mi".to_string()),
            }),
            network_isolation: true,
        },
    );
    cluster.seed("/apis/tenancy.akuma.io/v1alpha1/tenants/team-a", tenant);
    cluster.seed(
        "/api/v1/namespaces/ns-b",
        ns_value("ns-b", Some("team-a"), None),
    );
    cluster.seed(
        "/api/v1/namespaces/ns-a",
        ns_value("ns-a", Some("team-a"), None),
    );
    // Protected namespace labeled with tenant MUST be ignored!
    cluster.seed(
        "/api/v1/namespaces/akuma-credentials",
        ns_value("akuma-credentials", Some("team-a"), None),
    );
    cluster.seed(
        "/api/v1/namespaces/kube-system",
        ns_value("kube-system", Some("team-a"), None),
    );

    let client = cluster.client();
    reconcile_namespace(&client, "ns-a").await.unwrap();
    reconcile_namespace(&client, "ns-b").await.unwrap();
    reconcile_namespace(&client, "akuma-credentials")
        .await
        .unwrap();
    reconcile_namespace(&client, "kube-system").await.unwrap();
    reconcile_tenant(&client, "team-a").await.unwrap();

    // Protected namespaces untouched.
    assert!(cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/akuma-credentials/rolebindings/{RB_ADMINS}"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/kube-system/rolebindings/{RB_ADMINS}"
        ))
        .is_none());

    // Verify all managed objects in `ns-a`.
    let ns_a = cluster.get("/api/v1/namespaces/ns-a").unwrap();
    assert_eq!(
        ns_a["metadata"]["labels"][POD_SECURITY_ENFORCE_LABEL],
        "baseline"
    );
    assert_eq!(
        ns_a["metadata"]["annotations"][MANAGED_BY_TENANT_ANNOTATION],
        "team-a"
    );

    let admins_rb = cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/ns-a/rolebindings/{RB_ADMINS}"
        ))
        .unwrap();
    assert_eq!(admins_rb["roleRef"]["name"], "admin");
    assert_eq!(
        admins_rb["metadata"]["labels"][MANAGED_BY_LABEL_KEY],
        MANAGED_BY_LABEL_VALUE
    );
    assert_eq!(
        admins_rb["subjects"],
        json!([
            { "apiGroup": "rbac.authorization.k8s.io", "kind": "Group", "name": "akuma:team-a-admins" },
            { "apiGroup": "rbac.authorization.k8s.io", "kind": "User", "name": "alice" }
        ])
    );

    let members_rb = cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/ns-a/rolebindings/{RB_MEMBERS}"
        ))
        .unwrap();
    assert_eq!(members_rb["roleRef"]["name"], "edit");
    assert_eq!(members_rb["subjects"][0]["name"], "akuma:team-a-devs");

    let viewers_rb = cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/ns-a/rolebindings/{RB_VIEWERS}"
        ))
        .unwrap();
    assert_eq!(viewers_rb["roleRef"]["name"], "view");
    assert_eq!(viewers_rb["subjects"][0]["name"], "viewer1");

    let deployer_sa = cluster
        .get(&format!(
            "/api/v1/namespaces/ns-a/serviceaccounts/{CATALOG_DEPLOYER_SA}"
        ))
        .unwrap();
    assert_eq!(
        deployer_sa["metadata"]["labels"][MANAGED_BY_LABEL_KEY],
        MANAGED_BY_LABEL_VALUE
    );
    let deployer_rb = cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/ns-a/rolebindings/{CATALOG_DEPLOYER_SA}"
        ))
        .unwrap();
    assert_eq!(deployer_rb["roleRef"]["name"], "edit");
    assert_eq!(deployer_rb["subjects"][0]["kind"], "ServiceAccount");
    assert_eq!(deployer_rb["subjects"][0]["name"], CATALOG_DEPLOYER_SA);

    let np = cluster
        .get(&format!(
            "/apis/networking.k8s.io/v1/namespaces/ns-a/networkpolicies/{NETPOL_ISOLATION}"
        ))
        .unwrap();
    assert_eq!(np["spec"]["policyTypes"], json!(["Ingress"]));
    assert_eq!(
        np["spec"]["ingress"][0]["from"][0]["namespaceSelector"]["matchLabels"][TENANT_LABEL_KEY],
        "team-a"
    );

    let rq = cluster
        .get(&format!(
            "/api/v1/namespaces/ns-a/resourcequotas/{QUOTA_DEFAULT}"
        ))
        .unwrap();
    assert_eq!(rq["spec"]["hard"]["requests.cpu"], "4");

    let lr = cluster
        .get(&format!(
            "/api/v1/namespaces/ns-a/limitranges/{LIMIT_RANGE_DEFAULT}"
        ))
        .unwrap();
    assert_eq!(lr["spec"]["limits"][0]["default"]["cpu"], "500m");
    assert_eq!(lr["spec"]["limits"][0]["defaultRequest"]["memory"], "128Mi");

    // Tenant status lists sorted managedNamespaces excluding protected namespaces.
    let tenant_after = cluster
        .get("/apis/tenancy.akuma.io/v1alpha1/tenants/team-a")
        .unwrap();
    assert_eq!(
        tenant_after["status"]["managedNamespaces"],
        json!(["ns-a", "ns-b"])
    );
    assert_eq!(tenant_after["status"]["conditions"][0]["status"], "True");

    // Re-running is idempotent: Tenant status needs zero patches on second pass.
    cluster.clear_calls();
    reconcile_namespace(&client, "ns-a").await.unwrap();
    reconcile_tenant(&client, "team-a").await.unwrap();
    assert!(!cluster
        .calls()
        .iter()
        .any(|c| c.path.ends_with("/tenants/team-a/status")));
}

#[tokio::test]
async fn namespace_reconcile_enforces_ordering_immutable_roleref_and_nonfatal_quota() {
    let cluster = FakeCluster::new();
    cluster.seed(
        "/apis/tenancy.akuma.io/v1alpha1/tenants/team-a",
        tenant_value(
            "team-a",
            TenantSpec {
                admins: vec![Subject {
                    kind: SubjectKind::User,
                    name: "alice".to_string(),
                }],
                pod_security_level: PodSecurityLevel::Restricted,
                network_isolation: true,
                ..Default::default()
            },
        ),
    );
    cluster.seed(
        "/api/v1/namespaces/ns-guard",
        ns_value("ns-guard", Some("team-a"), None),
    );
    let client = cluster.client();

    // 1. If NetworkPolicy fails, NO RoleBindings may be granted.
    cluster.set_fail_once(|call| {
        if call.path.contains("/networkpolicies/") {
            Some((500, "netpol write failed".to_string()))
        } else {
            None
        }
    });
    assert!(reconcile_namespace(&client, "ns-guard").await.is_err());
    assert!(cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/ns-guard/rolebindings/{RB_ADMINS}"
        ))
        .is_none());

    // 2. Seed a conflicting RoleBinding with wrong immutable roleRef (`view` instead of `admin`).
    cluster.seed(
        &format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/ns-guard/rolebindings/{RB_ADMINS}"
        ),
        json!({
            "apiVersion": "rbac.authorization.k8s.io/v1",
            "kind": "RoleBinding",
            "metadata": { "name": RB_ADMINS, "namespace": "ns-guard" },
            "roleRef": { "apiGroup": "rbac.authorization.k8s.io", "kind": "ClusterRole", "name": "view" },
            "subjects": []
        }),
    );
    reconcile_namespace(&client, "ns-guard").await.unwrap();
    let fixed_rb = cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/ns-guard/rolebindings/{RB_ADMINS}"
        ))
        .unwrap();
    assert_eq!(fixed_rb["roleRef"]["name"], "admin");

    // 3. Invalid quota quantity & invalid subject (`system:masters`) do NOT block valid RoleBindings.
    let mut bad_quota = BTreeMap::new();
    bad_quota.insert("requests.cpu".to_string(), "not-a-quantity".to_string());
    cluster.seed(
        "/apis/tenancy.akuma.io/v1alpha1/tenants/team-a",
        tenant_value(
            "team-a",
            TenantSpec {
                admins: vec![
                    Subject {
                        kind: SubjectKind::User,
                        name: "alice".to_string(),
                    },
                    Subject {
                        kind: SubjectKind::Group,
                        name: "system:masters".to_string(),
                    },
                ],
                default_quota: Some(bad_quota),
                network_isolation: true,
                ..Default::default()
            },
        ),
    );
    assert!(reconcile_namespace(&client, "ns-guard").await.is_err());
    // Valid admin `alice` was still reconciled, invalid `system:masters` was skipped.
    let rb = cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/ns-guard/rolebindings/{RB_ADMINS}"
        ))
        .unwrap();
    assert_eq!(
        rb["subjects"],
        json!([{ "apiGroup": "rbac.authorization.k8s.io", "kind": "User", "name": "alice" }])
    );
    // Tenant status reports InvalidSpec condition.
    reconcile_tenant(&client, "team-a").await.unwrap();
    let t = cluster
        .get("/apis/tenancy.akuma.io/v1alpha1/tenants/team-a")
        .unwrap();
    assert_eq!(t["status"]["conditions"][0]["status"], "False");
    assert_eq!(t["status"]["conditions"][0]["reason"], "InvalidSpec");
}

#[tokio::test]
async fn namespace_cleanup_covers_all_reclaim_cases() {
    let cluster = FakeCluster::new();
    let mut quota = BTreeMap::new();
    quota.insert("pods".to_string(), "10".to_string());

    cluster.seed(
        "/apis/tenancy.akuma.io/v1alpha1/tenants/tenant-a",
        tenant_value(
            "tenant-a",
            TenantSpec {
                admins: vec![Subject {
                    kind: SubjectKind::User,
                    name: "alice".to_string(),
                }],
                members: vec![Subject {
                    kind: SubjectKind::User,
                    name: "bob".to_string(),
                }],
                viewers: vec![Subject {
                    kind: SubjectKind::User,
                    name: "carol".to_string(),
                }],
                default_quota: Some(quota),
                network_isolation: true,
                ..Default::default()
            },
        ),
    );
    cluster.seed(
        "/apis/tenancy.akuma.io/v1alpha1/tenants/tenant-b",
        tenant_value(
            "tenant-b",
            TenantSpec {
                admins: vec![Subject {
                    kind: SubjectKind::User,
                    name: "dave".to_string(),
                }],
                network_isolation: false,
                default_quota: None,
                ..Default::default()
            },
        ),
    );
    cluster.seed(
        "/api/v1/namespaces/app-ns",
        ns_value("app-ns", Some("tenant-a"), None),
    );

    let client = cluster.client();
    reconcile_namespace(&client, "app-ns").await.unwrap();

    // Case 1: Empty viewers + disable networkIsolation on tenant-a -> deletes viewers RB & NetPol.
    cluster.seed(
        "/apis/tenancy.akuma.io/v1alpha1/tenants/tenant-a",
        tenant_value(
            "tenant-a",
            TenantSpec {
                admins: vec![Subject {
                    kind: SubjectKind::User,
                    name: "alice".to_string(),
                }],
                members: vec![],
                viewers: vec![],
                network_isolation: false,
                default_quota: None,
                ..Default::default()
            },
        ),
    );
    reconcile_namespace(&client, "app-ns").await.unwrap();
    assert!(cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/app-ns/rolebindings/{RB_MEMBERS}"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/app-ns/rolebindings/{RB_VIEWERS}"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/apis/networking.k8s.io/v1/namespaces/app-ns/networkpolicies/{NETPOL_ISOLATION}"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/api/v1/namespaces/app-ns/resourcequotas/{QUOTA_DEFAULT}"
        ))
        .is_none());

    // Case 2: Re-assign namespace from tenant-a to tenant-b -> overwrites RoleBindings & updates both Tenants.
    cluster.seed(
        "/api/v1/namespaces/app-ns",
        ns_value("app-ns", Some("tenant-b"), Some("tenant-a")),
    );
    reconcile_namespace(&client, "app-ns").await.unwrap();
    reconcile_tenant(&client, "tenant-a").await.unwrap();
    reconcile_tenant(&client, "tenant-b").await.unwrap();

    let admins_rb = cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/app-ns/rolebindings/{RB_ADMINS}"
        ))
        .unwrap();
    assert_eq!(admins_rb["subjects"][0]["name"], "dave");
    assert_eq!(
        cluster
            .get("/apis/tenancy.akuma.io/v1alpha1/tenants/tenant-a")
            .unwrap()["status"]["managedNamespaces"],
        json!([])
    );
    assert_eq!(
        cluster
            .get("/apis/tenancy.akuma.io/v1alpha1/tenants/tenant-b")
            .unwrap()["status"]["managedNamespaces"],
        json!(["app-ns"])
    );

    // Re-enable isolation on tenant-b, then Case 3: Tenant deleted -> member RBs removed, isolation & deployer kept.
    cluster.seed(
        "/apis/tenancy.akuma.io/v1alpha1/tenants/tenant-b",
        tenant_value(
            "tenant-b",
            TenantSpec {
                admins: vec![Subject {
                    kind: SubjectKind::User,
                    name: "dave".to_string(),
                }],
                network_isolation: true,
                ..Default::default()
            },
        ),
    );
    reconcile_namespace(&client, "app-ns").await.unwrap();
    cluster.delete("/apis/tenancy.akuma.io/v1alpha1/tenants/tenant-b");
    reconcile_namespace(&client, "app-ns").await.unwrap();
    assert!(cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/app-ns/rolebindings/{RB_ADMINS}"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/apis/networking.k8s.io/v1/namespaces/app-ns/networkpolicies/{NETPOL_ISOLATION}"
        ))
        .is_some());
    assert!(cluster
        .get(&format!(
            "/api/v1/namespaces/app-ns/serviceaccounts/{CATALOG_DEPLOYER_SA}"
        ))
        .is_some());

    // Case 4: Remove tenant label while a CatalogRelease exists -> deletes isolation, preserves deployer & PSA.
    cluster.seed(
        "/apis/catalog.akuma.io/v1alpha1/namespaces/app-ns/catalogreleases/rel-1",
        json!({
            "apiVersion": "catalog.akuma.io/v1alpha1",
            "kind": "CatalogRelease",
            "metadata": { "name": "rel-1", "namespace": "app-ns" },
            "spec": { "templateRef": { "name": "t1" }, "paused": false }
        }),
    );
    let mut unlabeled = cluster.get("/api/v1/namespaces/app-ns").unwrap();
    unlabeled["metadata"]["labels"]
        .as_object_mut()
        .unwrap()
        .remove(TENANT_LABEL_KEY);
    cluster.seed("/api/v1/namespaces/app-ns", unlabeled);

    reconcile_namespace(&client, "app-ns").await.unwrap();
    assert!(cluster
        .get(&format!(
            "/apis/networking.k8s.io/v1/namespaces/app-ns/networkpolicies/{NETPOL_ISOLATION}"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/api/v1/namespaces/app-ns/serviceaccounts/{CATALOG_DEPLOYER_SA}"
        ))
        .is_some());
    assert_eq!(
        cluster.get("/api/v1/namespaces/app-ns").unwrap()["metadata"]["labels"]
            [POD_SECURITY_ENFORCE_LABEL],
        "baseline"
    );

    // Once CatalogRelease is deleted -> deployer SA + RB and annotation are cleaned; PSA label stays.
    cluster.delete("/apis/catalog.akuma.io/v1alpha1/namespaces/app-ns/catalogreleases/rel-1");
    reconcile_namespace(&client, "app-ns").await.unwrap();
    assert!(cluster
        .get(&format!(
            "/api/v1/namespaces/app-ns/serviceaccounts/{CATALOG_DEPLOYER_SA}"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/app-ns/rolebindings/{CATALOG_DEPLOYER_SA}"
        ))
        .is_none());
    let final_ns = cluster.get("/api/v1/namespaces/app-ns").unwrap();
    assert!(final_ns["metadata"]["annotations"]
        .get(MANAGED_BY_TENANT_ANNOTATION)
        .is_none());
    assert_eq!(
        final_ns["metadata"]["labels"][POD_SECURITY_ENFORCE_LABEL],
        "baseline"
    );

    // Case 5: Terminating namespace is untouched.
    let mut term = ns_value("term-ns", Some("tenant-a"), None);
    term["metadata"]["deletionTimestamp"] = json!("2026-12-28T12:00:00Z");
    cluster.seed("/api/v1/namespaces/term-ns", term);
    cluster.clear_calls();
    reconcile_namespace(&client, "term-ns").await.unwrap();
    assert!(cluster.calls().iter().all(|c| c.method == Method::GET));
}

// ---------------------------------------------------------------------------
// P4 (AC4): Identity (User, Group, Session GC) tests
// ---------------------------------------------------------------------------

#[tokio::test]
async fn identity_user_disable_reenable_preserves_secret_and_last_login_and_deletes_only_user_sessions(
) {
    let cluster = FakeCluster::new();
    cluster.seed(
        "/apis/iam.akuma.io/v1alpha1/users/alice",
        user_value("alice", false, vec![], false),
    );
    let phc = hash_password("alice-pw").unwrap();
    cluster.seed(
        &format!("/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/user-alice"),
        serde_json::to_value(build_credential_secret("alice", &phc).unwrap()).unwrap(),
    );
    cluster.seed(
        &format!("/apis/iam.akuma.io/v1alpha1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}/sessions/aaa"),
        session_value("aaa", "alice", "2099-01-01T00:00:00Z"),
    );
    cluster.seed(
        &format!("/apis/iam.akuma.io/v1alpha1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}/sessions/bbb"),
        session_value("bbb", "bob", "2099-01-01T00:00:00Z"),
    );

    let client = cluster.client();
    reconcile_user(&client, "alice").await.unwrap();
    let u = cluster
        .get("/apis/iam.akuma.io/v1alpha1/users/alice")
        .unwrap();
    assert_eq!(u["metadata"]["finalizers"], json!([USER_CLEANUP_FINALIZER]));
    assert_eq!(u["status"]["phase"], "Active");
    assert_eq!(u["status"]["lastLoginTime"], "2026-12-28T10:00:00Z");

    // Disable alice -> alice's session deleted, bob's kept, user-alice secret kept, phase Disabled.
    let mut disabled = u.clone();
    disabled["spec"]["disabled"] = json!(true);
    cluster.seed("/apis/iam.akuma.io/v1alpha1/users/alice", disabled);
    reconcile_user(&client, "alice").await.unwrap();

    assert!(cluster
        .get(&format!(
            "/apis/iam.akuma.io/v1alpha1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}/sessions/aaa"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/apis/iam.akuma.io/v1alpha1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}/sessions/bbb"
        ))
        .is_some());
    assert!(cluster
        .get(&format!(
            "/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/user-alice"
        ))
        .is_some());
    let u_dis = cluster
        .get("/apis/iam.akuma.io/v1alpha1/users/alice")
        .unwrap();
    assert_eq!(u_dis["status"]["phase"], "Disabled");
    assert_eq!(u_dis["status"]["lastLoginTime"], "2026-12-28T10:00:00Z");

    // Re-enable alice -> phase returns to Active while still preserving lastLoginTime.
    let mut reenabled = u_dis;
    reenabled["spec"]["disabled"] = json!(false);
    cluster.seed("/apis/iam.akuma.io/v1alpha1/users/alice", reenabled);
    reconcile_user(&client, "alice").await.unwrap();
    let u_act = cluster
        .get("/apis/iam.akuma.io/v1alpha1/users/alice")
        .unwrap();
    assert_eq!(u_act["status"]["phase"], "Active");
    assert_eq!(u_act["status"]["lastLoginTime"], "2026-12-28T10:00:00Z");
}

#[tokio::test]
async fn identity_user_delete_removes_sessions_and_deterministic_secret_before_releasing_finalizer()
{
    let cluster = FakeCluster::new();
    let mut deleting = user_value("alice", false, vec![USER_CLEANUP_FINALIZER], true);
    // Point credentialSecretRef at an unrelated catalog Secret -> must NEVER be deleted!
    deleting["spec"]["credentialSecretRef"] =
        json!({ "namespace": CREDENTIALS_NAMESPACE, "name": "catalog-repo-auth" });
    cluster.seed("/apis/iam.akuma.io/v1alpha1/users/alice", deleting);

    let phc = hash_password("alice-pw").unwrap();
    cluster.seed(
        &format!("/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/user-alice"),
        serde_json::to_value(build_credential_secret("alice", &phc).unwrap()).unwrap(),
    );
    cluster.seed(
        &format!("/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/catalog-repo-auth"),
        json!({ "apiVersion": "v1", "kind": "Secret", "metadata": { "name": "catalog-repo-auth", "namespace": CREDENTIALS_NAMESPACE } }),
    );
    cluster.seed(
        &format!("/apis/iam.akuma.io/v1alpha1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}/sessions/aaa"),
        session_value("aaa", "alice", "2099-01-01T00:00:00Z"),
    );

    // Inject failure on secret delete -> finalizer MUST remain attached.
    cluster.set_fail_once(|call| {
        if call.method == Method::DELETE && call.path.ends_with("/secrets/user-alice") {
            Some((500, "secret delete transient failure".to_string()))
        } else {
            None
        }
    });
    let client = cluster.client();
    assert!(reconcile_user(&client, "alice").await.is_err());
    let still_finalized = cluster
        .get("/apis/iam.akuma.io/v1alpha1/users/alice")
        .unwrap();
    assert_eq!(
        still_finalized["metadata"]["finalizers"],
        json!([USER_CLEANUP_FINALIZER])
    );

    // Retry succeeds: alice's session & `user-alice` deleted, `catalog-repo-auth` intact, finalizer released.
    reconcile_user(&client, "alice").await.unwrap();
    assert!(cluster
        .get(&format!(
            "/apis/iam.akuma.io/v1alpha1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}/sessions/aaa"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/user-alice"
        ))
        .is_none());
    assert!(cluster
        .get(&format!(
            "/api/v1/namespaces/{CREDENTIALS_NAMESPACE}/secrets/catalog-repo-auth"
        ))
        .is_some());
    let released = cluster
        .get("/apis/iam.akuma.io/v1alpha1/users/alice")
        .unwrap();
    assert_eq!(released["metadata"]["finalizers"], json!([]));
}

#[tokio::test]
async fn identity_group_deduplicates_member_count_and_session_gc_handles_expiry_404_and_api_errors()
{
    let cluster = FakeCluster::new();
    let group = Group {
        metadata: ObjectMeta {
            name: Some("devs".to_string()),
            generation: Some(1),
            ..Default::default()
        },
        spec: GroupSpec {
            display_name: Some("Devs".to_string()),
            description: None,
            members: vec!["alice".into(), "bob".into(), "alice".into()],
        },
        status: None,
    };
    cluster.seed(
        "/apis/iam.akuma.io/v1alpha1/groups/devs",
        serde_json::to_value(group).unwrap(),
    );
    cluster.seed(
        "/apis/iam.akuma.io/v1alpha1/users/alice",
        user_value("alice", false, vec![], false),
    );

    let now = OffsetDateTime::from_unix_timestamp(1_760_000_000).unwrap();
    let past = (now - time::Duration::seconds(10))
        .format(&Rfc3339)
        .unwrap();
    let future = (now + time::Duration::seconds(600))
        .format(&Rfc3339)
        .unwrap();

    let s_base =
        format!("/apis/iam.akuma.io/v1alpha1/namespaces/{PLATFORM_SYSTEM_NAMESPACE}/sessions");
    cluster.seed(
        &format!("{s_base}/s-expired"),
        session_value("s-expired", "alice", &past),
    );
    cluster.seed(
        &format!("{s_base}/s-ghost"),
        session_value("s-ghost", "missing-user", &future),
    );
    cluster.seed(
        &format!("{s_base}/s-valid"),
        session_value("s-valid", "alice", &future),
    );

    let client = cluster.client();
    reconcile_group(&client, "devs").await.unwrap();
    let g_after = cluster
        .get("/apis/iam.akuma.io/v1alpha1/groups/devs")
        .unwrap();
    assert_eq!(g_after["status"]["memberCount"], 2);

    // Expired session -> deleted.
    reconcile_session(&client, "s-expired", now).await.unwrap();
    assert!(cluster.get(&format!("{s_base}/s-expired")).is_none());

    // Missing user (404) -> deleted.
    reconcile_session(&client, "s-ghost", now).await.unwrap();
    assert!(cluster.get(&format!("{s_base}/s-ghost")).is_none());

    // Valid active user -> preserved!
    reconcile_session(&client, "s-valid", now).await.unwrap();
    assert!(cluster.get(&format!("{s_base}/s-valid")).is_some());

    // Transient API 500 error looking up User -> MUST NOT delete valid session!
    cluster.set_fail_once(|call| {
        if call.method == Method::GET && call.path == "/apis/iam.akuma.io/v1alpha1/users/alice" {
            Some((500, "apiserver unavailable".to_string()))
        } else {
            None
        }
    });
    assert!(reconcile_session(&client, "s-valid", now).await.is_err());
    assert!(cluster.get(&format!("{s_base}/s-valid")).is_some());
}

// ---------------------------------------------------------------------------
// P5 (D7): Leader election tests (virtual paused Tokio time — instant)
// ---------------------------------------------------------------------------

#[tokio::test(start_paused = true)]
async fn leader_election_single_leader_failover_and_loss_on_renew_failure() {
    let cluster = FakeCluster::new();
    let cfg_a = LeaderConfig {
        namespace: PLATFORM_SYSTEM_NAMESPACE.to_string(),
        lease_name: "platform-controller".to_string(),
        holder_identity: "pod-a".to_string(),
        lease_duration: Duration::from_secs(15),
        renew_interval: Duration::from_secs(2),
        renew_deadline: Duration::from_secs(10),
        retry_interval: Duration::from_secs(2),
    };
    let cfg_b = LeaderConfig {
        holder_identity: "pod-b".to_string(),
        ..cfg_a.clone()
    };

    let elector_a = LeaderElector::new(cluster.client(), cfg_a);
    let elector_b = LeaderElector::new(cluster.client(), cfg_b);

    // 1. pod-a acquires initial Lease; pod-b remains standby while pod-a renews across 20 s.
    let (_sd_tx, mut sd_a) = watch::channel(false);
    let (lease_a, acquired_a) = elector_a
        .acquire(&mut sd_a)
        .await
        .unwrap()
        .expect("pod-a acquires lease");

    let (stop_a_tx, stop_a_rx) = watch::channel(false);
    let (lost_a_tx, _lost_a_rx) = oneshot::channel();
    let renew_a = elector_a
        .clone()
        .spawn_renew_loop(lease_a, acquired_a, stop_a_rx, lost_a_tx);

    let (_sd_b_tx, mut sd_b) = watch::channel(false);
    let elector_b_clone = elector_b.clone();
    let acquire_b = tokio::spawn(async move { elector_b_clone.acquire(&mut sd_b).await });

    // Advance virtual time 20s (> 15s lease_duration): pod-a keeps renewing so pod-b MUST NOT take over!
    for _ in 0..10 {
        tokio::time::advance(Duration::from_secs(2)).await;
        tokio::task::yield_now().await;
    }
    assert!(
        !acquire_b.is_finished(),
        "standby replica must not steal lease while leader renews"
    );

    // 2. pod-a gracefully releases Lease -> pod-b takes over immediately.
    let _ = stop_a_tx.send(true);
    let final_a = renew_a.await.unwrap().expect("clean renew shutdown");
    elector_a.release(final_a).await;

    tokio::time::advance(Duration::from_secs(3)).await;
    tokio::task::yield_now().await;
    let (lease_b, acquired_b) = acquire_b
        .await
        .unwrap()
        .unwrap()
        .expect("pod-b acquires after release");
    assert_eq!(
        lease_b
            .spec
            .as_ref()
            .and_then(|s| s.holder_identity.as_deref()),
        Some("pod-b")
    );

    // 3. Inject persistent Lease replace failures -> pod-b loses leadership after renew_deadline (10s).
    cluster.set_fail_always(|call| {
        if call.method == Method::PUT && call.path.contains("/leases/platform-controller") {
            Some((500, "etcd unavailable".to_string()))
        } else {
            None
        }
    });
    let (_stop_b_tx, stop_b_rx) = watch::channel(false);
    let (lost_b_tx, mut lost_b_rx) = oneshot::channel();
    let renew_b = elector_b
        .clone()
        .spawn_renew_loop(lease_b, acquired_b, stop_b_rx, lost_b_tx);

    for _ in 0..7 {
        tokio::time::advance(Duration::from_secs(2)).await;
        tokio::task::yield_now().await;
    }
    assert!(
        lost_b_rx.try_recv().is_ok(),
        "leader must step down when renewal fails past renew_deadline"
    );
    assert!(renew_b.await.unwrap().is_none());

    // 4. Clear API errors; pod-a observes unchanged Lease held by dead pod-b for 15s -> takes over!
    cluster.clear_fail_always();
    let (_sd_a2_tx, mut sd_a2) = watch::channel(false);
    let elector_a_clone = elector_a.clone();
    let acquire_a2 = tokio::spawn(async move { elector_a_clone.acquire(&mut sd_a2).await });

    // First observation starts the local 15s expiry clock; after 10s pod-a still waits.
    for _ in 0..5 {
        tokio::time::advance(Duration::from_secs(2)).await;
        tokio::task::yield_now().await;
    }
    assert!(
        !acquire_a2.is_finished(),
        "pod-a must wait full lease_duration of unchanged observation"
    );

    // Advance past 15s -> pod-a takes over with incremented leaseTransitions!
    for _ in 0..5 {
        tokio::time::advance(Duration::from_secs(2)).await;
        tokio::task::yield_now().await;
    }
    let (taken, _): (Lease, _) = acquire_a2
        .await
        .unwrap()
        .unwrap()
        .expect("pod-a acquires expired lease");
    assert_eq!(
        taken
            .spec
            .as_ref()
            .and_then(|s| s.holder_identity.as_deref()),
        Some("pod-a")
    );
    assert!(
        taken
            .spec
            .as_ref()
            .and_then(|s| s.lease_transitions)
            .unwrap_or(0)
            >= 2
    );
}

#[tokio::test(start_paused = true)]
async fn leader_election_steps_down_when_renew_rpc_hangs_past_deadline() {
    let cluster = FakeCluster::new();
    let cfg = LeaderConfig {
        namespace: PLATFORM_SYSTEM_NAMESPACE.to_string(),
        lease_name: "platform-controller".to_string(),
        holder_identity: "pod-a".to_string(),
        lease_duration: Duration::from_secs(15),
        renew_interval: Duration::from_secs(2),
        renew_deadline: Duration::from_secs(10),
        retry_interval: Duration::from_secs(2),
    };
    let elector = LeaderElector::new(cluster.client(), cfg);
    let (_sd_tx, mut sd_rx) = watch::channel(false);
    let (lease, acquired_at) = elector
        .acquire(&mut sd_rx)
        .await
        .unwrap()
        .expect("pod-a acquires initial lease");

    // Hang every Lease renewal PUT for 30 s (longer than both renew_deadline=10s and lease_duration=15s).
    cluster.set_delay_when(|call| {
        if call.method == Method::PUT && call.path.contains("/leases/platform-controller") {
            Some(Duration::from_secs(30))
        } else {
            None
        }
    });

    let (_stop_tx, stop_rx) = watch::channel(false);
    let (lost_tx, mut lost_rx) = oneshot::channel();
    let renew_handle = elector.spawn_renew_loop(lease, acquired_at, stop_rx, lost_tx);

    // Advance 2 s so the first renewal PUT enters flight and hangs on the 30 s delay.
    tokio::task::yield_now().await;
    tokio::time::advance(Duration::from_secs(2)).await;
    tokio::task::yield_now().await;

    // Advance to 9 s total (just before renew_deadline=10s): RPC is still hung, not stepped down yet.
    tokio::time::advance(Duration::from_secs(7)).await;
    tokio::task::yield_now().await;
    assert!(
        lost_rx.try_recv().is_err(),
        "leader must not step down before renew_deadline"
    );

    // Crossing 10 s total (renew_deadline) cancels the hung RPC and signals step-down
    // well before the 15 s lease_duration allows another replica to take over.
    tokio::time::advance(Duration::from_secs(1)).await;
    tokio::task::yield_now().await;
    assert!(
        lost_rx.try_recv().is_ok(),
        "leader must step down at renew_deadline even when renewal RPC is hung"
    );
    assert!(renew_handle.await.unwrap().is_none());
}

#[tokio::test(start_paused = true)]
async fn leader_election_anchors_deadline_to_send_time_on_delayed_success_response() {
    let cluster = FakeCluster::new();
    let cfg_a = LeaderConfig {
        namespace: PLATFORM_SYSTEM_NAMESPACE.to_string(),
        lease_name: "platform-controller".to_string(),
        holder_identity: "pod-a".to_string(),
        lease_duration: Duration::from_secs(15),
        renew_interval: Duration::from_secs(2),
        renew_deadline: Duration::from_secs(10),
        retry_interval: Duration::from_secs(1),
    };
    let cfg_b = LeaderConfig {
        holder_identity: "pod-b".to_string(),
        ..cfg_a.clone()
    };

    let elector_a = LeaderElector::new(cluster.client(), cfg_a);
    let elector_b = LeaderElector::new(cluster.client(), cfg_b);

    // t = 0 s: pod-a acquires Lease.
    let (_sd_a_tx, mut sd_a) = watch::channel(false);
    let (lease_a, acquired_a) = elector_a
        .acquire(&mut sd_a)
        .await
        .unwrap()
        .expect("pod-a acquires lease");

    // 1st renewal PUT (at t = 2 s): server commits immediately, but response is delayed 7 s (arrives at t = 9 s).
    // 2nd renewal PUT (at t = 11 s): request hangs for 30 s BEFORE reaching storage (no write).
    let put_count_resp = Arc::new(AtomicU64::new(0));
    let put_count_req = Arc::new(AtomicU64::new(0));
    cluster.set_delay_response_when({
        let counter = Arc::clone(&put_count_resp);
        move |call| {
            if call.method == Method::PUT
                && call.path.contains("/leases/platform-controller")
                && counter.fetch_add(1, Ordering::SeqCst) == 0
            {
                return Some(Duration::from_secs(7));
            }
            None
        }
    });
    cluster.set_delay_when({
        let counter = Arc::clone(&put_count_req);
        move |call| {
            if call.method == Method::PUT
                && call.path.contains("/leases/platform-controller")
                && counter.fetch_add(1, Ordering::SeqCst) >= 1
            {
                return Some(Duration::from_secs(30));
            }
            None
        }
    });

    let (_stop_a_tx, stop_a_rx) = watch::channel(false);
    let (lost_a_tx, mut lost_a_rx) = oneshot::channel();
    let renew_a = elector_a.spawn_renew_loop(lease_a, acquired_a, stop_a_rx, lost_a_tx);

    let (_sd_b_tx, mut sd_b) = watch::channel(false);
    let acquire_b = tokio::spawn(async move { elector_b.acquire(&mut sd_b).await });

    // Advance second-by-second up to t = 12 s (1st PUT send time 2 s + renew_deadline 10 s):
    // - At t = 2 s: 1st PUT writes immediately; pod-b observes new renewTime at t = 2..3 s (takeover at >= 17 s).
    // - At t = 9 s: delayed success response returns to pod-a; last_renewed anchors at 2 s (NOT 9 s!).
    // - At t = 11 s: 2nd PUT starts and hangs without writing.
    // - At t = 12 s: pod-a MUST step down, strictly BEFORE pod-b can take over!
    for _ in 0..12 {
        tokio::time::advance(Duration::from_secs(1)).await;
        tokio::task::yield_now().await;
    }
    assert!(
        lost_a_rx.try_recv().is_ok(),
        "pod-a must step down at send_time(2s) + renew_deadline(10s) = 12s, not response_time(9s) + 10s = 19s"
    );
    assert!(renew_a.await.unwrap().is_none());
    assert!(
        !acquire_b.is_finished(),
        "standby pod-b must not have acquired yet at t=12s (zero split-brain overlap)"
    );

    // Advance past t = 18 s: pod-b cleanly takes over after observing 15 s of no updates.
    for _ in 0..7 {
        tokio::time::advance(Duration::from_secs(1)).await;
        tokio::task::yield_now().await;
    }
    let (lease_b, _) = acquire_b
        .await
        .unwrap()
        .unwrap()
        .expect("pod-b acquires after full lease_duration");
    assert_eq!(
        lease_b
            .spec
            .as_ref()
            .and_then(|s| s.holder_identity.as_deref()),
        Some("pod-b")
    );
}

#[tokio::test]
async fn namespace_reassignment_revokes_old_tenant_rbac_even_when_policy_fails() {
    let cluster = FakeCluster::new();
    cluster.seed(
        "/apis/tenancy.akuma.io/v1alpha1/tenants/tenant-a",
        tenant_value(
            "tenant-a",
            TenantSpec {
                admins: vec![Subject {
                    kind: SubjectKind::User,
                    name: "alice".to_string(),
                }],
                members: vec![Subject {
                    kind: SubjectKind::User,
                    name: "bob".to_string(),
                }],
                viewers: vec![Subject {
                    kind: SubjectKind::User,
                    name: "carol".to_string(),
                }],
                pod_security_level: PodSecurityLevel::Baseline,
                network_isolation: true,
                ..Default::default()
            },
        ),
    );
    cluster.seed(
        "/apis/tenancy.akuma.io/v1alpha1/tenants/tenant-b",
        tenant_value(
            "tenant-b",
            TenantSpec {
                admins: vec![Subject {
                    kind: SubjectKind::User,
                    name: "dave".to_string(),
                }],
                pod_security_level: PodSecurityLevel::Restricted,
                network_isolation: true,
                ..Default::default()
            },
        ),
    );
    cluster.seed(
        "/api/v1/namespaces/shared-ns",
        ns_value("shared-ns", Some("tenant-a"), None),
    );

    let client = cluster.client();
    reconcile_namespace(&client, "shared-ns").await.unwrap();
    for rb in [RB_ADMINS, RB_MEMBERS, RB_VIEWERS] {
        assert!(cluster
            .get(&format!(
                "/apis/rbac.authorization.k8s.io/v1/namespaces/shared-ns/rolebindings/{rb}"
            ))
            .is_some());
    }

    // Reassign `shared-ns` from `tenant-a` to `tenant-b`, then fail the PSA label patch.
    let mut moved = cluster.get("/api/v1/namespaces/shared-ns").unwrap();
    moved["metadata"]["labels"][TENANT_LABEL_KEY] = json!("tenant-b");
    cluster.seed("/api/v1/namespaces/shared-ns", moved);

    cluster.set_fail_once(|call| {
        if call.method == Method::PATCH
            && call.path == "/api/v1/namespaces/shared-ns"
            && call.body["metadata"]["labels"]
                .get(POD_SECURITY_ENFORCE_LABEL)
                .is_some()
        {
            Some((500, "PSA patch failed".to_string()))
        } else {
            None
        }
    });
    assert!(reconcile_namespace(&client, "shared-ns").await.is_err());

    // Old tenant's RoleBindings MUST already be revoked, and new tenant has NOT been granted yet!
    for rb in [RB_ADMINS, RB_MEMBERS, RB_VIEWERS] {
        assert!(
            cluster
                .get(&format!(
                    "/apis/rbac.authorization.k8s.io/v1/namespaces/shared-ns/rolebindings/{rb}"
                ))
                .is_none(),
            "old tenant RoleBinding {rb} must be revoked before policy failure returns"
        );
    }

    // Also verify NetworkPolicy failure on retry still leaves zero member RoleBindings until healthy.
    cluster.set_fail_once(|call| {
        if call.path.contains("/networkpolicies/") {
            Some((500, "NetPol patch failed".to_string()))
        } else {
            None
        }
    });
    assert!(reconcile_namespace(&client, "shared-ns").await.is_err());
    assert!(cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/shared-ns/rolebindings/{RB_ADMINS}"
        ))
        .is_none());

    // Once policies succeed, `tenant-b` receives its RoleBinding and PSA is updated to `restricted`.
    reconcile_namespace(&client, "shared-ns").await.unwrap();
    let new_admins = cluster
        .get(&format!(
            "/apis/rbac.authorization.k8s.io/v1/namespaces/shared-ns/rolebindings/{RB_ADMINS}"
        ))
        .unwrap();
    assert_eq!(new_admins["subjects"][0]["name"], "dave");
    assert_eq!(
        cluster.get("/api/v1/namespaces/shared-ns").unwrap()["metadata"]["labels"]
            [POD_SECURITY_ENFORCE_LABEL],
        "restricted"
    );
}

#[tokio::test]
async fn dev_owner_example_grants_admin_only_in_dev_and_uses_platform_password_hash() {
    let docs: Vec<Value> = serde_yaml_ng::Deserializer::from_str(include_str!(
        "../../../deploy/examples/dev-owner.yaml"
    ))
    .map(|doc| serde::Deserialize::deserialize(doc).unwrap())
    .collect();
    assert_eq!(docs.len(), 4);
    let [namespace, tenant, secret, user] = docs.try_into().unwrap();
    let secret: Secret = serde_json::from_value(secret).unwrap();
    let hash = extract_password_hash(&secret).unwrap();
    assert!(verify_password("dev", &hash).unwrap());
    assert!(!verify_password("wrong-password", &hash).unwrap());
    let user: User = serde_json::from_value(user).unwrap();
    let reference = user.spec.credential_secret_ref.unwrap();
    assert_eq!(reference.name, "user-dev");
    assert_eq!(reference.namespace, CREDENTIALS_NAMESPACE);

    let cluster = FakeCluster::new();
    cluster.seed("/api/v1/namespaces/dev", namespace);
    cluster.seed("/apis/tenancy.akuma.io/v1alpha1/tenants/dev", tenant);
    cluster.seed("/api/v1/namespaces/other", ns_value("other", None, None));
    let client = cluster.client();
    reconcile_namespace(&client, "dev").await.unwrap();
    reconcile_namespace(&client, "other").await.unwrap();
    reconcile_tenant(&client, "dev").await.unwrap();

    let bindings_base = "/apis/rbac.authorization.k8s.io/v1/namespaces/dev/rolebindings";
    let admins = cluster
        .get(&format!("{bindings_base}/{RB_ADMINS}"))
        .unwrap();
    assert_eq!(admins["metadata"]["namespace"], "dev");
    assert_eq!(
        admins["roleRef"],
        json!({ "apiGroup": "rbac.authorization.k8s.io", "kind": "ClusterRole", "name": "admin" })
    );
    assert_eq!(
        admins["subjects"],
        json!([{ "apiGroup": "rbac.authorization.k8s.io", "kind": "User", "name": "dev" }])
    );
    assert!(cluster
        .get(&format!("{bindings_base}/{RB_MEMBERS}"))
        .is_none());
    assert!(cluster
        .get(&format!("{bindings_base}/{RB_VIEWERS}"))
        .is_none());
    let deployer = cluster
        .get(&format!("{bindings_base}/{CATALOG_DEPLOYER_SA}"))
        .unwrap();
    assert_eq!(deployer["roleRef"]["name"], "edit");
    assert_eq!(
        deployer["subjects"],
        json!([{ "apiGroup": "", "kind": "ServiceAccount", "name": CATALOG_DEPLOYER_SA, "namespace": "dev" }])
    );
    assert!(cluster
        .calls()
        .iter()
        .all(|call| !call.path.contains("/clusterrolebindings")));
    let objects = cluster.objects.lock().unwrap();
    let dev_bindings: Vec<_> = objects
        .iter()
        .filter(|(_, object)| {
            object["kind"] == "RoleBinding"
                && object["subjects"].as_array().is_some_and(|subjects| {
                    subjects
                        .iter()
                        .any(|subject| subject["kind"] == "User" && subject["name"] == "dev")
                })
        })
        .map(|(path, _)| path.as_str())
        .collect();
    assert_eq!(dev_bindings, [format!("{bindings_base}/{RB_ADMINS}")]);
}
