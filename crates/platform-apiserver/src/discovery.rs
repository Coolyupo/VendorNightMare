use crate::{
    error::{Error, Result},
    GROUPS,
};
use axum::{
    extract::Path,
    http::{HeaderMap, StatusCode},
    Json,
};
use serde_json::{json, Map, Value};
pub fn info(group: &str) -> Option<(&'static str, &'static str, &'static [&'static str])> {
    Some(match group {
        "tenancy.api.akuma.io" => ("projects", "Project", &["get", "list", "create"]),
        "console.api.akuma.io" => ("me", "Me", &["get", "update"]),
        "iam.api.akuma.io" => ("passwordchanges", "PasswordChange", &["create"]),
        _ => return None,
    })
}
fn descriptor(g: &str) -> Value {
    let version = json!({"groupVersion":format!("{g}/v1alpha1"),"version":"v1alpha1"});
    json!({"apiVersion":"v1","kind":"APIGroup","name":g,"versions":[version],"preferredVersion":version})
}
pub async fn groups(headers: HeaderMap) -> Json<Value> {
    let aggregated = headers
        .get("accept")
        .and_then(|h| h.to_str().ok())
        .is_some_and(|value| {
            value.split(',').any(|media| {
                let fields: Vec<_> = media.split(';').map(str::trim).collect();
                fields.contains(&"application/json")
                    && fields.contains(&"as=APIGroupDiscoveryList")
                    && fields.contains(&"v=v2")
                    && fields.contains(&"g=apidiscovery.k8s.io")
            })
        });
    if aggregated {
        let items = GROUPS.map(|group| {
            let (resource, kind, verbs) = info(group).unwrap();
            json!({
                "metadata":{"name":group},
                "versions":[{"version":"v1alpha1","freshness":"Current","resources":[{
                    "resource":resource,"singularResource":kind.to_lowercase(),"scope":"Cluster",
                    "responseKind":{"group":group,"version":"v1alpha1","kind":kind},"verbs":verbs
                }]}]
            })
        });
        return Json(
            json!({"apiVersion":"apidiscovery.k8s.io/v2","kind":"APIGroupDiscoveryList","metadata":{},"items":items}),
        );
    }
    Json(json!({"apiVersion":"v1","kind":"APIGroupList","groups":GROUPS.map(descriptor)}))
}
pub async fn group(Path(g): Path<String>) -> Result<Json<Value>> {
    info(&g).ok_or(Error(StatusCode::NOT_FOUND))?;
    Ok(Json(descriptor(&g)))
}
pub async fn resources(Path(g): Path<String>) -> Result<Json<Value>> {
    let (name, kind, verbs) = info(&g).ok_or(Error(StatusCode::NOT_FOUND))?;
    Ok(Json(
        json!({"apiVersion":"v1","kind":"APIResourceList","groupVersion":format!("{g}/v1alpha1"),"resources":[{"name":name,"singularName":kind.to_lowercase(),"namespaced":false,"kind":kind,"verbs":verbs}]}),
    ))
}
pub async fn index() -> Json<Value> {
    let paths: Map<_, _> = GROUPS
        .iter()
        .map(|g| {
            let path = format!("apis/{g}/v1alpha1");
            (
                path.clone(),
                json!({"serverRelativeURL":format!("/openapi/v3/{path}")}),
            )
        })
        .collect();
    Json(json!({"paths":paths}))
}
pub async fn schema(Path(g): Path<String>) -> Result<Json<Value>> {
    let (resource, kind, verbs) = info(&g).ok_or(Error(StatusCode::NOT_FOUND))?;
    let settings = schemars::generate::SchemaSettings::openapi3();
    let generator = settings.into_generator();
    let schema = match kind {
        "Me" => generator.into_root_schema_for::<platform_api_types::Me>(),
        "Project" => generator.into_root_schema_for::<platform_api_types::Project>(),
        _ => generator.into_root_schema_for::<platform_api_types::PasswordChange>(),
    };
    let mut root = schema.to_value();
    let mut defs = root
        .pointer_mut("/components/schemas")
        .map(Value::take)
        .unwrap_or(json!({}));
    root.as_object_mut().unwrap().remove("components");
    root["x-kubernetes-group-version-kind"] = json!([{"group":g,"version":"v1alpha1","kind":kind}]);
    defs[kind] = root;
    let path = format!("/apis/{g}/v1alpha1/{resource}");
    let mut paths = json!({});
    for verb in verbs.iter().copied() {
        let named = resource == "projects" && verb == "get";
        let route = if named {
            format!("{path}/{{name}}")
        } else {
            path.clone()
        };
        let method = match verb {
            "create" => "post",
            "update" => "put",
            _ => "get",
        };
        let code = if verb == "create" { "201" } else { "200" };
        let mut op = json!({"operationId":format!("{verb}{kind}"),"responses":{code:{"description":"Success"}}});
        if named {
            op["parameters"] =
                json!([{"name":"name","in":"path","required":true,"schema":{"type":"string"}}])
        }
        if matches!(verb, "create" | "update") {
            op["requestBody"] = json!({"required":true,"content":{"application/json":{"schema":{"$ref":format!("#/components/schemas/{kind}")}}}})
        }
        paths[route][method] = op;
    }
    Ok(Json(
        json!({"openapi":"3.0.3","info":{"title":g,"version":"v1alpha1"},"paths":paths,"components":{"schemas":defs}}),
    ))
}
