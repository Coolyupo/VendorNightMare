//! Wire schemas for the custom Aggregated APIs (`*.api.akuma.io/v1alpha1`, C4 & D3).
//! Shared between `platform-apiserver` (`task-002`) and OpenAPI generation for `web/` (`task-004`).

use std::fmt;

use k8s_openapi::apimachinery::pkg::apis::meta::v1::ObjectMeta;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::console::UserPreferenceSpec;

/// Aggregated virtual resource representing a user-accessible project/namespace
/// (`tenancy.api.akuma.io/v1alpha1`, C4).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub api_version: String,
    pub kind: String,
    pub metadata: ObjectMeta,
    pub spec: ProjectSpec,
    #[serde(default)]
    pub status: ProjectStatus,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSpec {
    pub tenant: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ProjectStatus {
    #[serde(default)]
    pub phase: String,
}

/// Aggregated self-service profile & UI preference resource
/// (`console.api.akuma.io/v1alpha1/me`, C4).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct Me {
    pub api_version: String,
    pub kind: String,
    pub metadata: ObjectMeta,
    pub username: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(default)]
    pub groups: Vec<String>,
    #[serde(default)]
    pub preference: UserPreferenceSpec,
}

/// Create-only password mutation resource (`iam.api.akuma.io/v1alpha1/passwordchanges`, D3).
/// Avoids colliding with `iam.akuma.io/v1alpha1/users`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PasswordChange {
    pub api_version: String,
    pub kind: String,
    pub spec: PasswordChangeSpec,
}

#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct PasswordChangeSpec {
    pub username: String,
    pub new_password: String,
    /// Required for self-service password change; optional for IAM administrators.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_password: Option<String>,
}

impl fmt::Debug for PasswordChangeSpec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PasswordChangeSpec")
            .field("username", &self.username)
            .field("new_password", &"<redacted>")
            .field(
                "current_password",
                &self.current_password.as_ref().map(|_| "<redacted>"),
            )
            .finish()
    }
}
