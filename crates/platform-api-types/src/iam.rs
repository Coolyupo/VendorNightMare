use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::CustomResourceDefinition;
use kube::{CustomResource, CustomResourceExt};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::common::{
    attach_root_cel_rules, cel_rule, constrain_spec_string_array_dns_labels, set_spec_field_format,
    Condition, SecretReference,
};

/// Lifecycle phase of a `User`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub enum UserPhase {
    #[default]
    Active,
    Disabled,
}

/// `User` CRD (`iam.akuma.io/v1alpha1`, Cluster-scoped).
///
/// `metadata.name` is the canonical username (C1); `spec.username` is intentionally omitted.
#[derive(
    CustomResource, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema,
)]
#[kube(
    group = "iam.akuma.io",
    version = "v1alpha1",
    kind = "User",
    plural = "users",
    status = "UserStatus",
    printcolumn = r#"{"name":"DisplayName","type":"string","jsonPath":".spec.displayName"}"#,
    printcolumn = r#"{"name":"Disabled","type":"boolean","jsonPath":".spec.disabled"}"#,
    printcolumn = r#"{"name":"Phase","type":"string","jsonPath":".status.phase"}"#,
    printcolumn = r#"{"name":"Age","type":"date","jsonPath":".metadata.creationTimestamp"}"#
)]
#[serde(rename_all = "camelCase")]
pub struct UserSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(default)]
    pub disabled: bool,
    /// Reference to the Argon2id password-hash Secret in `akuma-credentials` (C3, S6).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential_secret_ref: Option<SecretReference>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct UserStatus {
    #[serde(default)]
    pub phase: UserPhase,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<Condition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_login_time: Option<String>,
}

/// `Group` CRD (`iam.akuma.io/v1alpha1`, Cluster-scoped).
///
/// A group named `<g>` is impersonated as `akuma:<g>` (C1).
#[derive(
    CustomResource, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema,
)]
#[kube(
    group = "iam.akuma.io",
    version = "v1alpha1",
    kind = "Group",
    plural = "groups",
    status = "GroupStatus",
    printcolumn = r#"{"name":"DisplayName","type":"string","jsonPath":".spec.displayName"}"#,
    printcolumn = r#"{"name":"Members","type":"integer","jsonPath":".status.memberCount"}"#,
    printcolumn = r#"{"name":"Age","type":"date","jsonPath":".metadata.creationTimestamp"}"#
)]
#[serde(rename_all = "camelCase")]
pub struct GroupSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default)]
    pub members: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct GroupStatus {
    #[serde(default)]
    #[schemars(range(min = 0))]
    pub member_count: i32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<Condition>,
}

/// `Session` CRD (`iam.akuma.io/v1alpha1`, Namespaced in `platform-system`, C3).
///
/// `metadata.name` is the lowercase hex SHA-256 hash of the opaque random cookie token.
/// Groups are resolved per request from informers and never frozen into `Session`.
#[derive(
    CustomResource, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema,
)]
#[kube(
    group = "iam.akuma.io",
    version = "v1alpha1",
    kind = "Session",
    plural = "sessions",
    namespaced,
    printcolumn = r#"{"name":"User","type":"string","jsonPath":".spec.username"}"#,
    printcolumn = r#"{"name":"ExpiresAt","type":"string","jsonPath":".spec.expiresAt"}"#,
    printcolumn = r#"{"name":"Age","type":"date","jsonPath":".metadata.creationTimestamp"}"#
)]
#[serde(rename_all = "camelCase")]
pub struct SessionSpec {
    pub username: String,
    /// RFC 3339 UTC timestamp when this session expires.
    pub expires_at: String,
}

pub fn user_crd() -> CustomResourceDefinition {
    attach_root_cel_rules(
        User::crd(),
        vec![
            cel_rule(
                "!self.metadata.name.contains(':') && !self.metadata.name.startsWith('system:') && !self.metadata.name.startsWith('oidc:')",
                "User metadata.name must not contain ':' or reserved prefixes 'system:' / 'oidc:'",
            ),
            cel_rule(
                "size(self.metadata.name) <= 63 && self.metadata.name.matches('^[a-z0-9]([-a-z0-9]*[a-z0-9])?$')",
                "User metadata.name must be a valid DNS label (1-63 chars, lowercase alphanumeric and '-')",
            ),
            cel_rule(
                "!has(self.spec.credentialSecretRef) || self.spec.credentialSecretRef.namespace == 'akuma-credentials'",
                "User spec.credentialSecretRef.namespace must be 'akuma-credentials'",
            ),
        ],
    )
}

pub fn group_crd() -> CustomResourceDefinition {
    // Member username constraints are enforced via OpenAPI item pattern + maxLength + maxItems
    // rather than a root CEL `.all(...)` loop to stay well within K8s CEL static cost budgets.
    let crd = constrain_spec_string_array_dns_labels(Group::crd(), "members", 1000);
    attach_root_cel_rules(
        crd,
        vec![
            cel_rule(
                "!self.metadata.name.contains(':') && !self.metadata.name.startsWith('system:')",
                "Group metadata.name must not contain ':' or reserved prefix 'system:'",
            ),
            cel_rule(
                "size(self.metadata.name) <= 63 && self.metadata.name.matches('^[a-z0-9]([-a-z0-9]*[a-z0-9])?$')",
                "Group metadata.name must be a valid DNS label (1-63 chars, lowercase alphanumeric and '-')",
            ),
        ],
    )
}

pub fn session_crd() -> CustomResourceDefinition {
    let crd = set_spec_field_format(Session::crd(), "expiresAt", "date-time");
    attach_root_cel_rules(
        crd,
        vec![
            cel_rule(
                "self.metadata.name.matches('^[0-9a-f]{64}$')",
                "Session metadata.name must be a 64-character lowercase hex SHA-256 digest",
            ),
            cel_rule(
                "!self.spec.username.contains(':') && !self.spec.username.startsWith('system:')",
                "Session spec.username must not contain ':' or 'system:' prefix",
            ),
            cel_rule(
                "self.spec.username == oldSelf.spec.username",
                "Session spec.username is immutable",
            ),
        ],
    )
}
