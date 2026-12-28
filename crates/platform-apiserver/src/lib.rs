pub mod authn;
mod authz;
mod discovery;
mod error;
mod profile;
mod projects;
pub mod server;
use authn::{Caller, Headers};
use axum::{
    extract::{Path, Query, Request, State},
    http::{Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{any, get},
    Extension, Json, Router,
};
use error::{Error, Result};
use kube::Client;
use serde_json::Value;
use std::{collections::HashMap, sync::Arc};
use tokio::sync::Semaphore;

pub const GROUPS: [&str; 3] = [
    "tenancy.api.akuma.io",
    "console.api.akuma.io",
    "iam.api.akuma.io",
];
#[derive(Clone)]
pub struct Backend {
    client: Client,
    hash_slots: Arc<Semaphore>,
}
impl Backend {
    pub fn new(client: Client) -> Self {
        Self {
            client,
            hash_slots: Arc::new(Semaphore::new(4)),
        }
    }
}

pub fn router(db: Backend, headers: Headers, cn: Option<String>) -> Router {
    let proxy_verified = headers.verify_proxy(cn.as_deref()).is_ok();
    let resources = Router::new()
        .route("/apis/{group}/v1alpha1/{resource}", any(handle))
        .route("/apis/{group}/v1alpha1/{resource}/{name}", any(handle))
        .layer(middleware::from_fn(move |mut req: Request, next: Next| {
            let caller = headers.caller(req.headers());
            async move {
                match caller {
                    Ok(c) => {
                        req.extensions_mut().insert(c);
                        next.run(req).await
                    }
                    Err(e) => e.into_response(),
                }
            }
        }));
    Router::new()
        .route("/apis", get(discovery::groups))
        .route("/apis/{group}", get(discovery::group))
        .route("/apis/{group}/v1alpha1", get(discovery::resources))
        .route("/openapi/v3", get(discovery::index))
        .route("/openapi/v3/apis/{group}/v1alpha1", get(discovery::schema))
        .merge(resources)
        .fallback(|| async { Error(StatusCode::NOT_FOUND) })
        .layer(middleware::from_fn(
            move |req: Request, next: Next| async move {
                if proxy_verified {
                    next.run(req).await
                } else {
                    Error(StatusCode::UNAUTHORIZED).into_response()
                }
            },
        ))
        .with_state(db)
        .merge(server::health(true))
}
async fn handle(
    State(db): State<Backend>,
    Extension(caller): Extension<Caller>,
    Path(path): Path<HashMap<String, String>>,
    Query(query): Query<HashMap<String, String>>,
    req: Request,
) -> Result<Response> {
    let group = &path["group"];
    let resource = path["resource"].as_str();
    let name = path.get("name").map(String::as_str);
    let method = req.method();
    let verb = match (group.as_str(), resource, name, method) {
        ("tenancy.api.akuma.io", "projects", None, &Method::GET) => "list",
        ("tenancy.api.akuma.io", "projects", Some(_), &Method::GET) => "get",
        ("tenancy.api.akuma.io", "projects", None, &Method::POST) => "create",
        ("iam.api.akuma.io", "passwordchanges", None, &Method::POST) => "create",
        ("console.api.akuma.io", "me", None, &Method::GET) => "get",
        ("console.api.akuma.io", "me", None, &Method::PUT) => "update",
        _ if discovery::info(group).is_some_and(|i| i.0 == resource) => {
            return Err(Error(StatusCode::METHOD_NOT_ALLOWED))
        }
        _ => return Err(Error(StatusCode::NOT_FOUND)),
    };
    if !authz::allowed(&db.client, &caller, verb, group, resource, name).await? {
        return Err(Error(StatusCode::FORBIDDEN));
    }
    let dry = match query.get("dryRun").map(String::as_str) {
        None => false,
        Some("All") => true,
        _ => return Err(Error(StatusCode::BAD_REQUEST)),
    };
    let table = req
        .headers()
        .get("accept")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|s| s.split([',', ';']).any(|p| p.trim() == "as=Table"));
    let body = if matches!(verb, "create" | "update") {
        let bytes = axum::body::to_bytes(req.into_body(), 65536)
            .await
            .map_err(|_| Error(StatusCode::PAYLOAD_TOO_LARGE))?;
        serde_json::from_slice(&bytes).map_err(|_| Error(StatusCode::BAD_REQUEST))?
    } else {
        Value::Null
    };
    let result = match resource {
        "projects" => {
            if query.get("watch").is_some_and(|v| v == "true") {
                return Err(Error(StatusCode::METHOD_NOT_ALLOWED));
            }
            if query.contains_key("labelSelector") || query.contains_key("fieldSelector") {
                return Err(Error(StatusCode::BAD_REQUEST));
            }
            if verb == "create" {
                projects::create(&db.client, &caller, body, dry).await?
            } else {
                projects::read(&db.client, &caller, name, table).await?
            }
        }
        "me" => {
            profile::me(
                &db.client,
                &caller,
                if verb == "update" { Some(body) } else { None },
                dry,
            )
            .await?
        }
        _ => profile::password(&db, &caller, body, dry).await?,
    };
    Ok((
        if verb == "create" {
            StatusCode::CREATED
        } else {
            StatusCode::OK
        },
        Json(result),
    )
        .into_response())
}
