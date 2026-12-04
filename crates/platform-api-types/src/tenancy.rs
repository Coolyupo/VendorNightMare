use std::collections::BTreeMap;

use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::CustomResourceDefinition;
use kube::{CustomResource, CustomResourceExt};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::common::{
    attach_root_cel_rules, cel_rule, constrain_spec_subject_array_names, Condition,
    PodSecurityLevel, Subject,
};

/// `Tenant` CRD (`tenancy.akuma.io/v1alpha1`, Cluster-scoped).
///
/// Namespace membership is driven solely by the `tenancy.akuma.io/tenant=<name>` label on
/// `Namespace` objects (`spec.namespaces` is intentionally omitted per C2).
#[derive(
    CustomResource, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema,
)]
#[kube(
    group = "tenancy.akuma.io",
    version = "v1alpha1",
    kind = "Tenant",
    plural = "tenants",
    status = "TenantStatus",
    printcolumn = r#"{"name":"DisplayName","type":"string","jsonPath":".spec.displayName"}"#,
    printcolumn = r#"{"name":"PodSecurity","type":"string","jsonPath":".spec.podSecurityLevel"}"#,
    printcolumn = r#"{"name":"Age","type":"date","jsonPath":".metadata.creationTimestamp"}"#
)]
#[serde(rename_all = "camelCase")]
pub struct TenantSpec {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Subjects bound to built-in `admin` RoleBinding in every managed namespace (C1, C2).
    #[serde(default)]
    pub admins: Vec<Subject>,
    /// Subjects bound to built-in `edit` RoleBinding in every managed namespace.
    #[serde(default)]
    pub members: Vec<Subject>,
    /// Subjects bound to built-in `view` RoleBinding in every managed namespace.
    #[serde(default)]
    pub viewers: Vec<Subject>,
    /// Pod Security Admission enforce level applied to managed namespaces (S1).
    #[serde(default)]
    pub pod_security_level: PodSecurityLevel,
    /// Optional default `ResourceQuota.spec.hard` map (e.g. `{"requests.cpu": "4"}`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_quota: Option<BTreeMap<String, String>>,
    /// Optional default container CPU/memory limits for `LimitRange`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_limit_range: Option<DefaultLimitRange>,
    /// Whether to reconcile baseline tenant-isolation NetworkPolicies (S9).
    #[serde(default = "default_true")]
    pub network_isolation: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DefaultLimitRange {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_cpu: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_memory: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_request_cpu: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_request_memory: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TenantStatus {
    /// Namespaces currently carrying `tenancy.akuma.io/tenant=<this-tenant>` (C2).
    #[serde(default)]
    pub managed_namespaces: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<Condition>,
}

fn default_true() -> bool {
    true
}

pub fn tenant_crd() -> CustomResourceDefinition {
    // Subject name constraints are enforced via OpenAPI item pattern + maxLength + maxItems
    // rather than root CEL `.all(...)` loops to stay well within K8s CEL static cost budgets.
    let crd = constrain_spec_subject_array_names(Tenant::crd(), "admins", 500);
    let crd = constrain_spec_subject_array_names(crd, "members", 500);
    let crd = constrain_spec_subject_array_names(crd, "viewers", 500);
    attach_root_cel_rules(
        crd,
        vec![cel_rule(
            "size(self.metadata.name) <= 63 && self.metadata.name.matches('^[a-z0-9]([-a-z0-9]*[a-z0-9])?$')",
            "Tenant metadata.name must be a valid DNS label (1-63 chars)",
        )],
    )
}
