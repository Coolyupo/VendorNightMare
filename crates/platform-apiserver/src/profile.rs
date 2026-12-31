use crate::{
    authn::Caller,
    authz,
    error::{Error, Result},
    Backend,
};
use axum::http::StatusCode;
use k8s_openapi::api::core::v1::Secret;
use kube::{
    api::{Patch, PatchParams, PostParams},
    Api, Client,
};
use platform_api_types::{
    PasswordChange, Theme, User, UserPreference, UserPreferenceSpec, CREDENTIALS_NAMESPACE,
};
use platform_common::{identity::validate_local_username, password::*};
use serde_json::{json, Value};
pub async fn me(client: &Client, c: &Caller, body: Option<Value>, dry: bool) -> Result<Value> {
    validate_local_username(&c.user).map_err(|_| Error(StatusCode::FORBIDDEN))?;
    let wanted: Option<(UserPreferenceSpec, bool)> = body
        .map(|v| {
            for field in [v.get("username"), v.pointer("/metadata/name")]
                .into_iter()
                .flatten()
            {
                if field.as_str() != Some(&c.user) {
                    return Err(Error(StatusCode::BAD_REQUEST));
                }
            }
            let preference = &v["preference"];
            let spec = serde_json::from_value::<UserPreferenceSpec>(preference.clone())
                .map_err(|_| Error(StatusCode::BAD_REQUEST))?;
            Ok((spec, preference.get("theme").is_none()))
        })
        .transpose()?;
    let user = Api::<User>::all(client.clone()).get(&c.user).await?;
    let api = Api::<UserPreference>::all(client.clone());
    let params = PostParams {
        dry_run: dry,
        ..Default::default()
    };
    let mut retry = true;
    let pref = loop {
        let current = api.get_opt(&c.user).await?;
        let Some((ref spec, theme_omitted)) = wanted else {
            break current
                .map(|p| p.spec)
                .unwrap_or_else(|| UserPreferenceSpec {
                    theme: Theme::Dark,
                    ..Default::default()
                });
        };
        let write = match current {
            Some(mut old) => {
                old.spec = spec.clone();
                api.replace(&c.user, &params, &old).await
            }
            None => {
                let mut spec = spec.clone();
                if theme_omitted {
                    spec.theme = Theme::Dark;
                }
                api.create(&params, &UserPreference::new(&c.user, spec))
                    .await
            }
        };
        match write {
            Ok(p) => break p.spec,
            Err(kube::Error::Api(e)) if retry && e.code == 409 => retry = false,
            Err(e) => return Err(e.into()),
        }
    };
    let mut result = json!({"apiVersion":"console.api.akuma.io/v1alpha1","kind":"Me","metadata":{"name":c.user},"username":c.user,"groups":c.groups,"preference":pref});
    if let Some(name) = user.spec.display_name {
        result["displayName"] = json!(name)
    }
    Ok(result)
}
pub async fn password(db: &Backend, c: &Caller, body: Value, dry: bool) -> Result<Value> {
    let change: PasswordChange =
        serde_json::from_value(body).map_err(|_| Error(StatusCode::BAD_REQUEST))?;
    let spec = change.spec;
    let own = c.user == spec.username;
    if !own
        && !authz::allowed(
            &db.client,
            c,
            "update",
            "iam.akuma.io",
            "users",
            Some(&spec.username),
        )
        .await?
    {
        return Err(Error(StatusCode::FORBIDDEN));
    }
    let name = credential_secret_name(&spec.username)
        .map_err(|_| Error(StatusCode::UNPROCESSABLE_ENTITY))?;
    if spec.new_password.is_empty() || spec.new_password.len() > 1024 {
        return Err(Error(StatusCode::UNPROCESSABLE_ENTITY));
    }
    let user = Api::<User>::all(db.client.clone())
        .get(&spec.username)
        .await?;
    let secrets = Api::<Secret>::namespaced(db.client.clone(), CREDENTIALS_NAMESPACE);
    let mut version = None;
    let check = if own {
        if user.spec.disabled {
            return Err(Error(StatusCode::FORBIDDEN));
        }
        let current = spec.current_password.ok_or(Error(StatusCode::FORBIDDEN))?;
        let secret = secrets
            .get_opt(&name)
            .await?
            .ok_or(Error(StatusCode::FORBIDDEN))?;
        version = secret.metadata.resource_version.clone();
        Some((
            current,
            extract_password_hash(&secret).map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR))?,
        ))
    } else {
        None
    };
    let permit = db
        .hash_slots
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR))?;
    let hash = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        if let Some((current, hash)) = check {
            if !verify_password(&current, &hash)
                .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR))?
            {
                return Err(Error(StatusCode::FORBIDDEN));
            }
        }
        hash_password(&spec.new_password).map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR))
    })
    .await
    .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR))??;
    let mut secret = build_credential_secret(&spec.username, &hash)
        .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR))?;
    secret.metadata.resource_version = version;
    let mut params = PatchParams::apply("platform-apiserver").force();
    params.dry_run = dry;
    secrets.patch(&name, &params, &Patch::Apply(secret)).await?;
    Ok(json!({"apiVersion":"v1","kind":"Status","status":"Success","code":201}))
}
