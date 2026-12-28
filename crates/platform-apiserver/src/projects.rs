use crate::{
    authn::Caller,
    authz,
    error::{Error, Result},
};
use axum::http::StatusCode;
use k8s_openapi::api::core::v1::Namespace;
use kube::{api::PostParams, Api, Client, ResourceExt};
use platform_api_types::{Project, Subject, SubjectKind, Tenant, TENANT_LABEL_KEY};
use serde_json::{json, Value};
use std::collections::HashSet;
const DISPLAY: &str = "tenancy.akuma.io/display-name";
fn matches(c: &Caller, s: &Subject) -> bool {
    match s.kind {
        SubjectKind::User => s.name == c.user,
        SubjectKind::Group => c.groups.contains(&format!("akuma:{}", s.name)),
    }
}
fn project(ns: Namespace) -> Value {
    let mut spec =
        json!({"tenant":ns.labels().get(TENANT_LABEL_KEY).map(String::as_str).unwrap_or("")});
    if let Some(v) = ns.annotations().get(DISPLAY) {
        spec["displayName"] = json!(v)
    }
    json!({"apiVersion":"tenancy.api.akuma.io/v1alpha1","kind":"Project","metadata":{"name":ns.name_any(),"creationTimestamp":ns.metadata.creation_timestamp},"spec":spec,"status":{"phase":ns.status.and_then(|s|s.phase).unwrap_or_else(||"Active".into())}})
}
pub async fn read(client: &Client, c: &Caller, name: Option<&str>, table: bool) -> Result<Value> {
    if name.is_some_and(|n| platform_common::identity::validate_local_username(n).is_err()) {
        return Err(Error(StatusCode::NOT_FOUND));
    }
    let all = authz::allowed(client, c, "list", "", "namespaces", None).await?;
    let mut visible = HashSet::new();
    if !all {
        for t in Api::<Tenant>::all(client.clone())
            .list(&Default::default())
            .await?
            .items
        {
            if t.spec
                .admins
                .iter()
                .chain(&t.spec.members)
                .chain(&t.spec.viewers)
                .any(|s| matches(c, s))
            {
                visible.insert(t.name_any());
            }
        }
    }
    let api = Api::<Namespace>::all(client.clone());
    let namespaces = match name {
        Some(n) => vec![api.get(n).await?],
        None => api.list(&Default::default()).await?.items,
    };
    let mut items: Vec<_> = namespaces
        .into_iter()
        .filter(|ns| {
            all || ns
                .labels()
                .get(TENANT_LABEL_KEY)
                .is_some_and(|v| visible.contains(v))
        })
        .map(project)
        .collect();
    if name.is_some() && items.is_empty() {
        return Err(Error(StatusCode::NOT_FOUND));
    }
    if table {
        let rows:Vec<_>=items.into_iter().map(|p|json!({"cells":[p["metadata"]["name"],p["spec"]["tenant"],p["status"]["phase"]],"object":p})).collect();
        return Ok(
            json!({"apiVersion":"meta.k8s.io/v1","kind":"Table","metadata":{},"columnDefinitions":(["Name","Tenant","Phase"].map(|s|json!({"name":s,"type":"string","format":"","description":s,"priority":0}))),"rows":rows}),
        );
    }
    Ok(if name.is_some() {
        items.remove(0)
    } else {
        json!({"apiVersion":"tenancy.api.akuma.io/v1alpha1","kind":"ProjectList","metadata":{},"items":items})
    })
}
pub async fn create(client: &Client, c: &Caller, body: Value, dry: bool) -> Result<Value> {
    let p: Project = serde_json::from_value(body).map_err(|_| Error(StatusCode::BAD_REQUEST))?;
    let name = p.metadata.name.unwrap_or_default();
    if platform_common::identity::validate_local_username(&name).is_err()
        || name.starts_with("kube-")
        || platform_common::identity::validate_local_username(&p.spec.tenant).is_err()
    {
        return Err(Error(StatusCode::UNPROCESSABLE_ENTITY));
    }
    let admin = authz::allowed(client, c, "create", "", "namespaces", None).await?;
    let tenant = Api::<Tenant>::all(client.clone())
        .get_opt(&p.spec.tenant)
        .await?
        .ok_or(Error(if admin {
            StatusCode::UNPROCESSABLE_ENTITY
        } else {
            StatusCode::FORBIDDEN
        }))?;
    if !admin && !tenant.spec.admins.iter().any(|s| matches(c, s)) {
        return Err(Error(StatusCode::FORBIDDEN));
    }
    let mut ns = Namespace::default();
    ns.metadata.name = Some(name);
    ns.labels_mut()
        .insert(TENANT_LABEL_KEY.into(), p.spec.tenant);
    ns.labels_mut().insert(
        "pod-security.kubernetes.io/enforce".into(),
        tenant.spec.pod_security_level.as_str().into(),
    );
    if let Some(display) = p.spec.display_name {
        ns.annotations_mut().insert(DISPLAY.into(), display);
    }
    Ok(project(
        Api::all(client.clone())
            .create(
                &PostParams {
                    dry_run: dry,
                    ..Default::default()
                },
                &ns,
            )
            .await?,
    ))
}
