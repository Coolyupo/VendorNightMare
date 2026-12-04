use std::collections::BTreeMap;

use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::CustomResourceDefinition;
use kube::{CustomResource, CustomResourceExt};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::common::{attach_root_cel_rules, cel_rule};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    Light,
    Dark,
    #[default]
    System,
}

/// `UserPreference` CRD (`console.akuma.io/v1alpha1`, Cluster-scoped).
///
/// `metadata.name` matches the canonical username (`User.metadata.name`).
#[derive(
    CustomResource, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema,
)]
#[kube(
    group = "console.akuma.io",
    version = "v1alpha1",
    kind = "UserPreference",
    plural = "userpreferences",
    printcolumn = r#"{"name":"Theme","type":"string","jsonPath":".spec.theme"}"#,
    printcolumn = r#"{"name":"DefaultNamespace","type":"string","jsonPath":".spec.defaultNamespace"}"#,
    printcolumn = r#"{"name":"Age","type":"date","jsonPath":".metadata.creationTimestamp"}"#
)]
#[serde(rename_all = "camelCase")]
pub struct UserPreferenceSpec {
    #[serde(default)]
    pub theme: Theme,
    #[serde(default)]
    pub pinned_resources: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_namespace: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub table_preferences: BTreeMap<String, Vec<String>>,
}

pub fn user_preference_crd() -> CustomResourceDefinition {
    attach_root_cel_rules(
        UserPreference::crd(),
        vec![cel_rule(
            "!self.metadata.name.contains(':') && !self.metadata.name.startsWith('system:')",
            "UserPreference metadata.name must be a valid username without ':' or 'system:'",
        )],
    )
}
