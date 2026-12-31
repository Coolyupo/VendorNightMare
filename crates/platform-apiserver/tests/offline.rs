mod support;
use anyhow::Result;
use platform_apiserver::{server::Snapshot, Backend};
use platform_common::{
    password::{extract_password_hash, verify_password},
    tls::{generate_self_signed_ca, issue_serving_cert, CaBundle},
};
use rcgen::{CertificateParams, DnType, ExtendedKeyUsagePurpose, Issuer, KeyPair};
use rustls::{ClientConfig, RootCertStore};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_rustls::TlsConnector;
const PROJECTS: &str = "/apis/tenancy.api.akuma.io/v1alpha1/projects";
const ME: &str = "/apis/console.api.akuma.io/v1alpha1/me";
const PASSWORD: &str = "/apis/iam.api.akuma.io/v1alpha1/passwordchanges";
struct Fixture {
    ca: CaBundle,
    server: Snapshot,
    db: Backend,
    state: Arc<Mutex<support::Store>>,
}
impl Fixture {
    fn new() -> Self {
        platform_common::tracing_init::init_tracing("info");
        let ca = generate_self_signed_ca("test CA").unwrap();
        let leaf = issue_serving_cert(&ca, "localhost", &["localhost".into()]).unwrap();
        let server = Snapshot::new(
            leaf.cert_pem.as_bytes(),
            leaf.key_pem.as_bytes(),
            Some(&support::config(&ca.cert_pem)),
        )
        .unwrap();
        let (client, state) = support::client();
        Self {
            ca,
            server,
            db: Backend::new(client),
            state,
        }
    }
    fn connector(&self, identity: Option<(&CaBundle, &str)>) -> TlsConnector {
        let mut roots = RootCertStore::empty();
        roots
            .add(
                rustls_pemfile::certs(&mut self.ca.cert_pem.as_bytes())
                    .next()
                    .unwrap()
                    .unwrap(),
            )
            .unwrap();
        let builder = ClientConfig::builder().with_root_certificates(roots);
        let cfg = if let Some((ca, cn)) = identity {
            let issuer =
                Issuer::from_ca_cert_pem(&ca.cert_pem, KeyPair::from_pem(&ca.key_pem).unwrap())
                    .unwrap();
            let mut p = CertificateParams::default();
            p.distinguished_name.push(DnType::CommonName, cn);
            p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ClientAuth];
            let key = KeyPair::generate().unwrap();
            let leaf = p.signed_by(&key, &issuer).unwrap();
            builder
                .with_client_auth_cert(
                    vec![leaf.der().clone()],
                    rustls::pki_types::PrivatePkcs8KeyDer::from(key.serialize_der()).into(),
                )
                .unwrap()
        } else {
            builder.with_no_client_auth()
        };
        Arc::new(cfg).into()
    }
    async fn wire(
        &self,
        tls: &TlsConnector,
        method: &str,
        path: &str,
        headers: &str,
        body: &str,
    ) -> Result<(u16, Value)> {
        let (a, b) = tokio::io::duplex(256 * 1024);
        let server = self.server.clone();
        let db = self.db.clone();
        let task = tokio::spawn(async move { server.serve(a, db).await });
        let mut stream = tls.connect("localhost".try_into()?, b).await?;
        let req=format!("{method} {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n{headers}Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",body.len());
        stream.write_all(req.as_bytes()).await?;
        stream.flush().await?;
        let mut out = String::new();
        stream.read_to_string(&mut out).await?;
        task.await??;
        let (head, body) = out.split_once("\r\n\r\n").unwrap();
        let code = head.split_whitespace().nth(1).unwrap().parse()?;
        Ok((code, serde_json::from_str(body).unwrap_or(json!(body))))
    }
    async fn request(
        &self,
        method: &str,
        path: &str,
        user: &str,
        body: Value,
        expected: u16,
    ) -> Value {
        let headers=format!("X-Remote-User: {user}\r\nX-Remote-Group: akuma:team-a-dev\r\nX-Remote-Uid: id-{user}\r\nX-Remote-Extra-example%2Fkey: value\r\nAccept: application/json;as=Table\r\n");
        let (code, v) = self
            .wire(
                &self.connector(Some((&self.ca, "proxy"))),
                method,
                path,
                &headers,
                &body.to_string(),
            )
            .await
            .unwrap();
        println!("{method} {path} as {user}: expected {expected}, received {code}");
        assert_eq!(code, expected, "{v}");
        if code >= 400 {
            assert_eq!(v["kind"], "Status")
        }
        v
    }
}
#[tokio::test]
async fn tls_and_discovery() {
    let f = Fixture::new();
    let no = f.connector(None);
    for (path, code) in [
        ("/healthz", 200),
        ("/readyz", 200),
        ("/apis", 401),
        ("/openapi/v3", 401),
    ] {
        assert_eq!(
            f.wire(&no, "GET", path, "X-Remote-User: alice\r\n", "")
                .await
                .unwrap()
                .0,
            code
        )
    }
    let foreign = generate_self_signed_ca("other CA").unwrap();
    assert!(f
        .wire(
            &f.connector(Some((&foreign, "proxy"))),
            "GET",
            "/apis",
            "X-Remote-User: alice\r\n",
            ""
        )
        .await
        .is_err());
    for (cn, user, code) in [
        ("other", "X-Remote-User: alice\r\n", 401),
        ("proxy", "", 200),
        ("proxy", "X-Remote-User: alice\r\n", 200),
    ] {
        assert_eq!(
            f.wire(&f.connector(Some((&f.ca, cn))), "GET", "/apis", user, "")
                .await
                .unwrap()
                .0,
            code
        );
    }
    let proxy = f.connector(Some((&f.ca, "proxy")));
    for (path, code) in [
        ("/apis/tenancy.api.akuma.io", 200),
        ("/apis/tenancy.api.akuma.io/v1alpha1", 200),
        ("/openapi/v3", 200),
        ("/openapi/v3/apis/iam.api.akuma.io/v1alpha1", 200),
        (PROJECTS, 401),
        (ME, 401),
    ] {
        assert_eq!(
            f.wire(&proxy, "GET", path, "", "").await.unwrap().0,
            code,
            "{path}"
        );
    }
    assert!(f.state.lock().unwrap().reviews.is_empty());
    for group in platform_apiserver::GROUPS {
        let v = f
            .request(
                "GET",
                &format!("/openapi/v3/apis/{group}/v1alpha1"),
                "alice",
                Value::Null,
                200,
            )
            .await;
        assert!(v["components"]["schemas"].as_object().unwrap().len() > 1);
        f.request(
            "GET",
            &format!("/apis/{group}/v1alpha1"),
            "alice",
            Value::Null,
            200,
        )
        .await;
    }
}
#[tokio::test]
async fn projects() {
    let f = Fixture::new();
    let view = f.request("GET", PROJECTS, "alice", Value::Null, 200).await;
    assert_eq!(view["kind"], "Table");
    assert_eq!(view["apiVersion"], "meta.k8s.io/v1");
    assert_eq!(view["rows"].as_array().unwrap().len(), 1);
    assert_eq!(view["rows"][0]["cells"][0], "team-a");
    let sar = f.state.lock().unwrap().reviews[0].clone();
    assert_eq!(sar["uid"], "id-alice");
    assert_eq!(sar["extra"]["example/key"][0], "value");
    for (suffix, status) in [
        ("/team-b", 404),
        ("?watch=true", 405),
        ("?labelSelector=a", 400),
        ("?fieldSelector=a", 400),
    ] {
        f.request(
            "GET",
            &format!("{PROJECTS}{suffix}"),
            "alice",
            Value::Null,
            status,
        )
        .await;
    }
    let body = json!({"apiVersion":"tenancy.api.akuma.io/v1alpha1","kind":"Project","metadata":{"name":"project-x"},"spec":{"tenant":"team-a"}});
    let initial = f.state.lock().unwrap().objects.clone();
    f.request("POST", PROJECTS, "alice", body.clone(), 403)
        .await;
    f.request(
        "POST",
        &format!("{PROJECTS}?dryRun=All"),
        "team-a-admin",
        body.clone(),
        201,
    )
    .await;
    assert_eq!(initial, f.state.lock().unwrap().objects);
    f.request("POST", PROJECTS, "team-a-admin", body.clone(), 201)
        .await;
    let ns = f.state.lock().unwrap().objects["/api/v1/namespaces/project-x"].clone();
    assert_eq!(
        ns["metadata"]["labels"]["tenancy.akuma.io/tenant"],
        "team-a"
    );
    assert_eq!(
        ns["metadata"]["labels"]["pod-security.kubernetes.io/enforce"],
        "baseline"
    );
    f.request("POST", PROJECTS, "team-a-admin", body, 409).await;
}
#[tokio::test]
async fn profile_defaults_to_dark_only_for_new_preferences() {
    let f = Fixture::new();
    let path = "/apis/console.akuma.io/v1alpha1/userpreferences/alice";
    let initial = f.state.lock().unwrap().objects.clone();
    let fresh = f.request("GET", ME, "alice", Value::Null, 200).await;
    assert_eq!(fresh["preference"]["theme"], "dark");
    assert_eq!(f.state.lock().unwrap().objects, initial);

    let created = f
        .request(
            "PUT",
            ME,
            "alice",
            json!({"preference":{"defaultNamespace":"team-a"}}),
            200,
        )
        .await;
    assert_eq!(created["preference"]["theme"], "dark");
    assert_eq!(created["preference"]["defaultNamespace"], "team-a");
    assert_eq!(
        f.state.lock().unwrap().objects[path]["spec"]["theme"],
        "dark"
    );

    for (spec, expected) in [
        (json!({"theme":"light"}), "light"),
        (json!({"theme":"system"}), "system"),
        (json!({}), "system"),
    ] {
        f.state.lock().unwrap().objects.insert(
            path.into(),
            json!({"metadata":{"name":"alice"},"spec":spec}),
        );
        let existing = f.request("GET", ME, "alice", Value::Null, 200).await;
        assert_eq!(existing["preference"]["theme"], expected);
    }
    let replaced = f
        .request("PUT", ME, "alice", json!({"preference":{}}), 200)
        .await;
    assert_eq!(replaced["preference"]["theme"], "system");
}

#[tokio::test]
async fn profiles_and_credentials() {
    let f = Fixture::new();
    let initial = f.state.lock().unwrap().objects.clone();
    f.request("GET", ME, "denied", Value::Null, 403).await;
    for id in [
        json!({"username":"bob"}),
        json!({"metadata":{"name":"bob"}}),
    ] {
        let mut body = id;
        body["preference"] = json!({"theme":"dark"});
        f.request("PUT", ME, "alice", body, 400).await;
    }
    assert_eq!(initial, f.state.lock().unwrap().objects);
    f.request(
        "PUT",
        ME,
        "alice",
        json!({"preference":{"theme":"dark"}}),
        200,
    )
    .await;
    let me = f.request("GET", ME, "alice", Value::Null, 200).await;
    assert_eq!(me["username"], "alice");
    assert_eq!(me["preference"]["theme"], "dark");
    let before = f.state.lock().unwrap().objects.clone();
    for (user, target, current, status) in [
        ("alice", "bob", None, 403),
        ("alice", "missing", None, 403),
        ("alice", "alice", None, 403),
        ("alice", "alice", Some("wrong"), 403),
        ("alice", "alice", Some("initial"), 201),
        ("iam-admin", "bob", None, 201),
    ] {
        let body = json!({"apiVersion":"iam.api.akuma.io/v1alpha1","kind":"PasswordChange","spec":{"username":target,"newPassword":"new-test-value","currentPassword":current}});
        let result = f
            .request("POST", PASSWORD, user, body, status)
            .await
            .to_string();
        assert!(!result.contains("new-test-value"));
        assert!(!result.contains("initial"));
        if status == 403 {
            assert_eq!(before, f.state.lock().unwrap().objects);
        } else {
            let path = format!("/api/v1/namespaces/akuma-credentials/secrets/user-{target}");
            let secret =
                serde_json::from_value(f.state.lock().unwrap().objects[&path].clone()).unwrap();
            assert!(
                verify_password("new-test-value", &extract_password_hash(&secret).unwrap())
                    .unwrap()
            );
        }
    }
}

#[tokio::test]
async fn resource_validation_and_dry_run() {
    let f = Fixture::new();
    let auth = f.connector(Some((&f.ca, "proxy")));
    let (status,groups)=f.wire(&auth,"GET","/apis","X-Remote-User: alice\r\nAccept: application/json;g=apidiscovery.k8s.io;v=v2;as=APIGroupDiscoveryList\r\n","").await.unwrap();
    assert_eq!(status, 200);
    assert_eq!(groups["items"].as_array().unwrap().len(), 3);
    let (_, list) = f
        .wire(&auth, "GET", PROJECTS, "X-Remote-User: root\r\n", "")
        .await
        .unwrap();
    assert_eq!(list["items"].as_array().unwrap().len(), 2);
    let (_, list) = f
        .wire(
            &auth,
            "GET",
            PROJECTS,
            "X-Remote-User: alice\r\nX-Remote-Group: team-a-dev\r\n",
            "",
        )
        .await
        .unwrap();
    assert_eq!(list["items"], json!([]));
    let initial = f.state.lock().unwrap().objects.clone();
    for (user, tenant, name, status) in [
        ("root", "missing", "new", 422),
        ("alice", "missing", "new", 403),
        ("team-a-admin", "team-a", "kube-new", 422),
    ] {
        f.request("POST",PROJECTS,user,json!({"apiVersion":"tenancy.api.akuma.io/v1alpha1","kind":"Project","metadata":{"name":name},"spec":{"tenant":tenant}}),status).await;
    }
    f.request("GET", ME, "system:anonymous", Value::Null, 403)
        .await;
    f.request(
        "PUT",
        &format!("{ME}?dryRun=invalid"),
        "alice",
        json!({"preference":{}}),
        400,
    )
    .await;
    f.request(
        "PUT",
        &format!("{ME}?dryRun=All"),
        "alice",
        json!({"preference":{}}),
        200,
    )
    .await;
    let mut body = json!({"apiVersion":"iam.api.akuma.io/v1alpha1","kind":"PasswordChange","spec":{"username":"alice","currentPassword":"initial","newPassword":"temporary"}});
    f.request(
        "POST",
        &format!("{PASSWORD}?dryRun=All"),
        "alice",
        body.clone(),
        201,
    )
    .await;
    for (length, status) in [(0, 422), (1025, 422), (65536, 413)] {
        body["spec"]["newPassword"] = json!("x".repeat(length));
        f.request("POST", PASSWORD, "alice", body.clone(), status)
            .await;
    }
    assert_eq!(initial, f.state.lock().unwrap().objects);
}

#[tokio::test]
async fn unconfigured_proxy_and_authorization_errors() {
    let mut f = Fixture::new();
    let initial = f.state.lock().unwrap().objects.clone();
    f.request("PUT", ME, "sar-error", json!({"preference":{}}), 500)
        .await;
    assert_eq!(initial, f.state.lock().unwrap().objects);
    let leaf = issue_serving_cert(&f.ca, "localhost", &["localhost".into()]).unwrap();
    let mut cm = support::config("not a certificate");
    assert!(Snapshot::new(leaf.cert_pem.as_bytes(), leaf.key_pem.as_bytes(), Some(&cm)).is_err());
    cm.data
        .as_mut()
        .unwrap()
        .remove("requestheader-client-ca-file");
    assert!(Snapshot::new(leaf.cert_pem.as_bytes(), leaf.key_pem.as_bytes(), Some(&cm)).is_err());
    f.server = Snapshot::new(leaf.cert_pem.as_bytes(), leaf.key_pem.as_bytes(), None).unwrap();
    for (path, status) in [("/healthz", 200), ("/readyz", 503), ("/apis", 401)] {
        assert_eq!(
            f.wire(
                &f.connector(None),
                "GET",
                path,
                "X-Remote-User: alice\r\n",
                ""
            )
            .await
            .unwrap()
            .0,
            status
        );
    }
}

#[tokio::test]
async fn disabled_self_service_preserves_credentials() {
    let f = Fixture::new();
    let initial = {
        let mut store = f.state.lock().unwrap();
        store
            .objects
            .get_mut("/apis/iam.akuma.io/v1alpha1/users/alice")
            .unwrap()["spec"]["disabled"] = json!(true);
        store.objects.clone()
    };
    f.request("POST",PASSWORD,"alice",json!({"apiVersion":"iam.api.akuma.io/v1alpha1","kind":"PasswordChange","spec":{"username":"alice","currentPassword":"initial","newPassword":"changed"}}),403).await;
    assert_eq!(initial, f.state.lock().unwrap().objects);
}
