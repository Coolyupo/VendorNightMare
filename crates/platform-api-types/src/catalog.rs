use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::CustomResourceDefinition;
use kube::{CustomResource, CustomResourceExt};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::common::{
    attach_root_cel_rules, cel_rule, set_preserve_unknown_spec_object, Condition, SecretReference,
};

/// Supported catalog source types in Phase 0 MVP (4b: classic HTTP Helm repositories).
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "kebab-case")]
pub enum CatalogSourceType {
    #[default]
    HelmRepo,
}

/// `CatalogSource` CRD (`catalog.akuma.io/v1alpha1`, Cluster-scoped, 4b).
#[derive(
    CustomResource, Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema,
)]
#[kube(
    group = "catalog.akuma.io",
    version = "v1alpha1",
    kind = "CatalogSource",
    plural = "catalogsources",
    status = "CatalogSourceStatus",
    printcolumn = r#"{"name":"Type","type":"string","jsonPath":".spec.sourceType"}"#,
    printcolumn = r#"{"name":"URL","type":"string","jsonPath":".spec.url"}"#,
    printcolumn = r#"{"name":"Templates","type":"integer","jsonPath":".status.templateCount"}"#,
    printcolumn = r#"{"name":"Age","type":"date","jsonPath":".metadata.creationTimestamp"}"#
)]
#[serde(rename_all = "camelCase")]
pub struct CatalogSourceSpec {
    pub display_name: String,
    pub url: String,
    #[serde(default)]
    pub source_type: CatalogSourceType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_secret_ref: Option<SecretReference>,
    #[serde(default = "default_sync_interval")]
    #[schemars(range(min = 30))]
    pub sync_interval_seconds: i64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CatalogSourceStatus {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_sync_time: Option<String>,
    #[serde(default)]
    #[schemars(range(min = 0))]
    pub template_count: i32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<Condition>,
}

/// `CatalogTemplate` CRD (`catalog.akuma.io/v1alpha1`, Cluster-scoped, 4b).
///
/// Read directly via Kubernetes RBAC (`system:authenticated` read-only ClusterRole).
/// README and default values belong in the separately fetched CatalogChartDetail.
#[derive(CustomResource, Clone, Debug, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[kube(
    group = "catalog.akuma.io",
    version = "v1alpha1",
    kind = "CatalogTemplate",
    plural = "catalogtemplates",
    printcolumn = r#"{"name":"Source","type":"string","jsonPath":".spec.sourceName"}"#,
    printcolumn = r#"{"name":"Chart","type":"string","jsonPath":".spec.chart"}"#,
    printcolumn = r#"{"name":"Version","type":"string","jsonPath":".spec.version"}"#,
    printcolumn = r#"{"name":"Age","type":"date","jsonPath":".metadata.creationTimestamp"}"#
)]
#[serde(rename_all = "camelCase")]
pub struct CatalogTemplateSpec {
    pub source_name: String,
    pub chart: String,
    pub version: String,
    /// SHA-256 digest from Helm repo `index.yaml` pinning the exact chart archive (4b).
    pub digest: String,
    pub display_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_version: Option<String>,
    /// Publication time in RFC 3339 format.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kube_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub home: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sources: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub maintainers: Vec<Maintainer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail_ref: Option<String>,
    /// Optional `values.schema.json` extracted from the chart for dynamic Console form rendering.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub values_schema: Option<Value>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct Maintainer {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

/// On-demand content from the latest successfully synchronized version of one chart.
#[derive(CustomResource, Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[kube(
    group = "catalog.akuma.io",
    version = "v1alpha1",
    kind = "CatalogChartDetail",
    plural = "catalogchartdetails",
    printcolumn = r#"{"name":"Source","type":"string","jsonPath":".spec.sourceName"}"#,
    printcolumn = r#"{"name":"Chart","type":"string","jsonPath":".spec.chart"}"#,
    printcolumn = r#"{"name":"Version","type":"string","jsonPath":".spec.version"}"#,
    printcolumn = r#"{"name":"Age","type":"date","jsonPath":".metadata.creationTimestamp"}"#
)]
#[serde(rename_all = "camelCase")]
pub struct CatalogChartDetailSpec {
    pub source_name: String,
    pub chart: String,
    pub version: String,
    pub digest: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(length(max = 131072))]
    pub readme: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub readme_truncated: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(length(max = 524288))]
    pub default_values: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_values_omitted: Option<bool>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct TemplateRef {
    pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub enum ReleasePhase {
    #[default]
    Pending,
    Ready,
    Failed,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct DeployedResourceRef {
    pub api_version: String,
    pub kind: String,
    pub namespace: String,
    pub name: String,
}

/// `CatalogRelease` CRD (`catalog.akuma.io/v1alpha1`, Namespaced, 4b & S4).
///
/// Reconciled via `helm template` + Server-Side Apply impersonating the release namespace's
/// `akuma-catalog-deployer` ServiceAccount.
#[derive(CustomResource, Clone, Debug, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[kube(
    group = "catalog.akuma.io",
    version = "v1alpha1",
    kind = "CatalogRelease",
    plural = "catalogreleases",
    namespaced,
    status = "CatalogReleaseStatus",
    printcolumn = r#"{"name":"Template","type":"string","jsonPath":".spec.templateRef.name"}"#,
    printcolumn = r#"{"name":"Phase","type":"string","jsonPath":".status.phase"}"#,
    printcolumn = r#"{"name":"Paused","type":"boolean","jsonPath":".spec.paused"}"#,
    printcolumn = r#"{"name":"Age","type":"date","jsonPath":".metadata.creationTimestamp"}"#
)]
#[serde(rename_all = "camelCase")]
pub struct CatalogReleaseSpec {
    pub template_ref: TemplateRef,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub values: Option<Value>,
    #[serde(default)]
    pub paused: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CatalogReleaseStatus {
    #[serde(default)]
    pub phase: ReleasePhase,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rendered_digest: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub deployed_resources: Vec<DeployedResourceRef>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<Condition>,
}

fn default_sync_interval() -> i64 {
    300
}

pub fn catalog_source_crd() -> CustomResourceDefinition {
    attach_root_cel_rules(
        CatalogSource::crd(),
        vec![
            cel_rule(
                "self.spec.url.startsWith('https://') || self.spec.url.startsWith('http://')",
                "CatalogSource spec.url must start with http:// or https://",
            ),
            cel_rule(
                "!has(self.spec.authSecretRef) || self.spec.authSecretRef.namespace == 'akuma-credentials'",
                "CatalogSource spec.authSecretRef.namespace must be 'akuma-credentials'",
            ),
            cel_rule(
                "self.spec.syncIntervalSeconds >= 30",
                "CatalogSource spec.syncIntervalSeconds must be at least 30 seconds",
            ),
        ],
    )
}

pub fn catalog_template_crd() -> CustomResourceDefinition {
    let crd = set_preserve_unknown_spec_object(CatalogTemplate::crd(), "valuesSchema");
    attach_root_cel_rules(
        crd,
        vec![cel_rule(
            "size(self.spec.chart) > 0 && size(self.spec.version) > 0 && size(self.spec.digest) > 0",
            "CatalogTemplate spec.{chart,version,digest} must all be non-empty",
        )],
    )
}

pub fn catalog_chart_detail_crd() -> CustomResourceDefinition {
    attach_root_cel_rules(
        CatalogChartDetail::crd(),
        vec![cel_rule(
            "size(self.spec.chart) > 0 && size(self.spec.version) > 0 && size(self.spec.digest) > 0",
            "CatalogChartDetail spec.{chart,version,digest} must all be non-empty",
        )],
    )
}

pub fn catalog_release_crd() -> CustomResourceDefinition {
    let crd = set_preserve_unknown_spec_object(CatalogRelease::crd(), "values");
    attach_root_cel_rules(
        crd,
        vec![cel_rule(
            "size(self.spec.templateRef.name) > 0",
            "CatalogRelease spec.templateRef.name must be non-empty",
        )],
    )
}
