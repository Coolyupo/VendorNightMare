use crate::{
    authn::Caller,
    error::{Error, Result},
};
use axum::http::StatusCode;
use k8s_openapi::api::authorization::v1::{
    ResourceAttributes, SubjectAccessReview, SubjectAccessReviewSpec,
};
use kube::{Api, Client};
pub async fn allowed(
    client: &Client,
    caller: &Caller,
    verb: &str,
    group: &str,
    resource: &str,
    name: Option<&str>,
) -> Result<bool> {
    let review = SubjectAccessReview {
        spec: SubjectAccessReviewSpec {
            user: Some(caller.user.clone()),
            uid: caller.uid.clone(),
            groups: Some(caller.groups.clone()),
            extra: Some(caller.extra.clone()),
            resource_attributes: Some(ResourceAttributes {
                verb: Some(verb.into()),
                group: Some(group.into()),
                version: Some(if group.is_empty() { "v1" } else { "v1alpha1" }.into()),
                resource: Some(resource.into()),
                name: name.map(str::to_owned),
                ..Default::default()
            }),
            ..Default::default()
        },
        ..Default::default()
    };
    let failure = || Error(StatusCode::INTERNAL_SERVER_ERROR);
    let status = Api::all(client.clone())
        .create(&Default::default(), &review)
        .await
        .map_err(|_| failure())?
        .status
        .ok_or_else(failure)?;
    if status.evaluation_error.is_some_and(|s| !s.is_empty()) {
        return Err(failure());
    }
    Ok(status.allowed && !status.denied.unwrap_or(false))
}
