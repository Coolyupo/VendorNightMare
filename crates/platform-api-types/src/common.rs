use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::{
    CustomResourceDefinition, ValidationRule,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Namespace where core platform controllers, apiserver, gateway, CA Secret, and Sessions live.
pub const PLATFORM_SYSTEM_NAMESPACE: &str = "platform-system";

/// Dedicated namespace for user password-hash Secrets and catalog repo auth Secrets (S6).
pub const CREDENTIALS_NAMESPACE: &str = "akuma-credentials";

/// Single-source-of-truth Namespace label binding a Namespace to a `Tenant` CR (C2).
pub const TENANT_LABEL_KEY: &str = "tenancy.akuma.io/tenant";

/// Standard Kubernetes-style status condition.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct Condition {
    #[serde(rename = "type")]
    pub type_: String,
    pub status: String,
    pub reason: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_transition_time: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub observed_generation: Option<i64>,
}

/// Kind of RBAC subject referenced by a `Tenant` (C1).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub enum SubjectKind {
    User,
    Group,
}

/// Structured subject entry for `Tenant.spec.{admins,members,viewers}` (C1).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct Subject {
    pub kind: SubjectKind,
    pub name: String,
}

/// Reference to a Kubernetes `Secret` storing credentials (locked to `akuma-credentials` via CEL).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SecretReference {
    pub namespace: String,
    pub name: String,
}

/// Pod Security Admission enforcement level applied to tenant namespaces (S1).
/// `privileged` is intentionally disallowed for tenants.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum PodSecurityLevel {
    #[default]
    Baseline,
    Restricted,
}

impl PodSecurityLevel {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Baseline => "baseline",
            Self::Restricted => "restricted",
        }
    }
}

/// Helper to attach root-level Kubernetes CEL `x-kubernetes-validations` rules to a CRD's v1alpha1 schema.
pub(crate) fn attach_root_cel_rules(
    mut crd: CustomResourceDefinition,
    rules: Vec<ValidationRule>,
) -> CustomResourceDefinition {
    if let Some(version) = crd.spec.versions.first_mut() {
        if let Some(schema) = version.schema.as_mut() {
            if let Some(open_api) = schema.open_api_v3_schema.as_mut() {
                let target = open_api
                    .x_kubernetes_validations
                    .get_or_insert_with(Vec::new);
                target.extend(rules);
            }
        }
    }
    crd
}

pub(crate) fn cel_rule(rule: impl Into<String>, message: impl Into<String>) -> ValidationRule {
    ValidationRule {
        rule: rule.into(),
        message: Some(message.into()),
        ..Default::default()
    }
}

/// DNS label regex enforcing lowercase alphanumeric and '-', which inherently forbids
/// `:` and reserved prefixes like `system:` or `oidc:` at zero CEL cost.
pub const DNS_LABEL_PATTERN: &str = "^[a-z0-9]([-a-z0-9]*[a-z0-9])?$";

/// Applies `maxItems` and DNS-label `pattern`/`minLength`/`maxLength` directly to a
/// `spec.<array_field>` string-array schema property (avoids root CEL `.all()` cost blowup).
pub(crate) fn constrain_spec_string_array_dns_labels(
    mut crd: CustomResourceDefinition,
    array_field: &str,
    max_items: i64,
) -> CustomResourceDefinition {
    use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::JSONSchemaPropsOrArray;

    if let Some(arr) = crd
        .spec
        .versions
        .first_mut()
        .and_then(|v| v.schema.as_mut())
        .and_then(|s| s.open_api_v3_schema.as_mut())
        .and_then(|o| o.properties.as_mut())
        .and_then(|p| p.get_mut("spec"))
        .and_then(|spec| spec.properties.as_mut())
        .and_then(|sp| sp.get_mut(array_field))
    {
        arr.max_items = Some(max_items);
        if let Some(JSONSchemaPropsOrArray::Schema(item)) = arr.items.as_mut() {
            item.min_length = Some(1);
            item.max_length = Some(63);
            item.pattern = Some(DNS_LABEL_PATTERN.to_string());
        }
    }
    crd
}

/// Applies `maxItems` and DNS-label `pattern`/`minLength`/`maxLength` to `items.properties.name`
/// on a `spec.<array_field>` `Subject` array schema property (avoids root CEL `.all()` cost blowup).
pub(crate) fn constrain_spec_subject_array_names(
    mut crd: CustomResourceDefinition,
    array_field: &str,
    max_items: i64,
) -> CustomResourceDefinition {
    use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::JSONSchemaPropsOrArray;

    if let Some(arr) = crd
        .spec
        .versions
        .first_mut()
        .and_then(|v| v.schema.as_mut())
        .and_then(|s| s.open_api_v3_schema.as_mut())
        .and_then(|o| o.properties.as_mut())
        .and_then(|p| p.get_mut("spec"))
        .and_then(|spec| spec.properties.as_mut())
        .and_then(|sp| sp.get_mut(array_field))
    {
        arr.max_items = Some(max_items);
        if let Some(JSONSchemaPropsOrArray::Schema(item)) = arr.items.as_mut() {
            if let Some(name_prop) = item.properties.as_mut().and_then(|p| p.get_mut("name")) {
                name_prop.min_length = Some(1);
                name_prop.max_length = Some(63);
                name_prop.pattern = Some(DNS_LABEL_PATTERN.to_string());
            }
        }
    }
    crd
}

/// Sets an OpenAPI v3 `format` (e.g. `"date-time"`) on a `spec.<field>` property (m11).
pub(crate) fn set_spec_field_format(
    mut crd: CustomResourceDefinition,
    field_name: &str,
    format: &str,
) -> CustomResourceDefinition {
    if let Some(prop) = crd
        .spec
        .versions
        .first_mut()
        .and_then(|v| v.schema.as_mut())
        .and_then(|s| s.open_api_v3_schema.as_mut())
        .and_then(|o| o.properties.as_mut())
        .and_then(|p| p.get_mut("spec"))
        .and_then(|spec| spec.properties.as_mut())
        .and_then(|sp| sp.get_mut(field_name))
    {
        prop.format = Some(format.to_string());
    }
    crd
}

/// Marks a `spec.<field>` JSON value property as a nullable `object` with
/// `x-kubernetes-preserve-unknown-fields: true` so `kube-apiserver` accepts arbitrary
/// Helm values / JSON Schema objects under structural OpenAPI v3 validation.
pub(crate) fn set_preserve_unknown_spec_object(
    mut crd: CustomResourceDefinition,
    field_name: &str,
) -> CustomResourceDefinition {
    if let Some(prop) = crd
        .spec
        .versions
        .first_mut()
        .and_then(|v| v.schema.as_mut())
        .and_then(|s| s.open_api_v3_schema.as_mut())
        .and_then(|o| o.properties.as_mut())
        .and_then(|p| p.get_mut("spec"))
        .and_then(|spec| spec.properties.as_mut())
        .and_then(|sp| sp.get_mut(field_name))
    {
        prop.type_ = Some("object".to_string());
        prop.nullable = Some(true);
        prop.x_kubernetes_preserve_unknown_fields = Some(true);
    }
    crd
}
