//! Mock the Kubernetes HTTP transport so requests still use the production kube-rs client.
use axum::http::{Request, Response};
use k8s_openapi::api::core::v1::ConfigMap;
use kube::{client::Body, Client};
use platform_api_types::TENANT_LABEL_KEY;
use platform_common::password::{build_credential_secret, hash_password};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    convert::Infallible,
    sync::{Arc, Mutex},
};

pub fn config(ca: &str) -> ConfigMap {
    serde_json::from_value(json!({"metadata":{},"data":{
 "requestheader-client-ca-file":ca,"requestheader-allowed-names":"[\"proxy\"]","requestheader-username-headers":"[\"X-Remote-User\"]","requestheader-group-headers":"[\"X-Remote-Group\"]","requestheader-uid-headers":"[\"X-Remote-Uid\"]","requestheader-extra-headers-prefix":"[\"X-Remote-Extra-\"]"
}})).unwrap()
}
#[derive(Default)]
pub struct Store {
    pub objects: BTreeMap<String, Value>,
    pub reviews: Vec<Value>,
}
pub fn client() -> (Client, Arc<Mutex<Store>>) {
    let mut store = Store::default();
    for name in ["team-a", "team-b"] {
        store.objects.insert(
            format!("/api/v1/namespaces/{name}"),
            json!({"metadata":{"name":name,"labels":{TENANT_LABEL_KEY:name}}}),
        );
        store.objects.insert(format!("/apis/tenancy.akuma.io/v1alpha1/tenants/{name}"),json!({"metadata":{"name":name},"spec":{"members":[{"kind":"Group","name":format!("{name}-dev")}],"admins":[{"kind":"User","name":format!("{name}-admin")}]}}));
    }
    for name in ["alice", "bob"] {
        store.objects.insert(
            format!("/apis/iam.akuma.io/v1alpha1/users/{name}"),
            json!({"metadata":{"name":name},"spec":{}}),
        );
    }
    store.objects.insert(
        "/api/v1/namespaces/akuma-credentials/secrets/user-alice".into(),
        json!(build_credential_secret("alice", &hash_password("initial").unwrap()).unwrap()),
    );
    let shared = Arc::new(Mutex::new(store));
    let state = shared.clone();
    let svc = tower::service_fn(move |req: Request<Body>| {
        let state = state.clone();
        async move {
            let (parts, body) = req.into_parts();
            let bytes = body.collect_bytes().await.unwrap();
            let body: Value = if bytes.is_empty() {
                Value::Null
            } else {
                serde_json::from_slice(&bytes).unwrap()
            };
            let path = parts.uri.path().trim_end_matches('/');
            let dry = parts.uri.query().is_some_and(|q| q.contains("dryRun=All"));
            let mut store = state.lock().unwrap();
            let (code, value) = match (parts.method.as_str(), path) {
                ("POST", "/apis/authorization.k8s.io/v1/subjectaccessreviews") => {
                    let spec = &body["spec"];
                    let attr = &spec["resourceAttributes"];
                    let user = spec["user"].as_str().unwrap();
                    let allowed = user != "denied"
                        && (attr["group"]
                            .as_str()
                            .unwrap_or("")
                            .ends_with(".api.akuma.io")
                            || user == "root"
                            || (user == "iam-admin"
                                && attr["resource"] == "users"
                                && attr["verb"] == "update"
                                && attr["name"] == "bob"));
                    store.reviews.push(spec.clone());
                    if user == "sar-error" {
                        (500, Value::Null)
                    } else {
                        (201, json!({"spec":spec,"status":{"allowed":allowed}}))
                    }
                }
                ("GET", "/api/v1/namespaces" | "/apis/tenancy.akuma.io/v1alpha1/tenants") => {
                    let prefix = format!("{path}/");
                    let items: Vec<_> = store
                        .objects
                        .iter()
                        .filter(|(k, _)| k.strip_prefix(&prefix).is_some_and(|s| !s.contains('/')))
                        .map(|(_, v)| v)
                        .collect();
                    (200, json!({"items":items,"metadata":{}}))
                }
                ("GET", _) => store
                    .objects
                    .get(path)
                    .cloned()
                    .map(|v| (200, v))
                    .unwrap_or((404, Value::Null)),
                ("POST" | "PUT" | "PATCH", _) => {
                    let key = if parts.method == "POST" {
                        format!("{path}/{}", body["metadata"]["name"].as_str().unwrap())
                    } else {
                        path.to_owned()
                    };
                    if parts.method == "POST" && store.objects.contains_key(&key) {
                        (409, Value::Null)
                    } else {
                        if !dry {
                            store.objects.insert(key, body.clone());
                        }
                        (201, body)
                    }
                }
                _ => panic!("unexpected backend request"),
            };
            let result = if value.is_null() {
                json!({"kind":"Status","apiVersion":"v1","status":"Failure","code":code,"message":"mock error","reason":"Failure"})
            } else {
                value
            };
            Ok::<_, Infallible>(
                Response::builder()
                    .status(code)
                    .header("content-type", "application/json")
                    .body(Body::from(result.to_string().into_bytes()))
                    .unwrap(),
            )
        }
    });
    (Client::new(svc, "default"), shared)
}
