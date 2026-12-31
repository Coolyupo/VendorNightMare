//! Shared CustomResourceDefinitions (`*.akuma.io/v1alpha1`) and Aggregated API
//! wire schemas (`*.api.akuma.io/v1alpha1`) for the Phase 0 MVP platform suite.

pub mod aggregated;
pub mod catalog;
pub mod common;
pub mod console;
pub mod iam;
pub mod tenancy;

use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::CustomResourceDefinition;

pub use aggregated::{Me, PasswordChange, PasswordChangeSpec, Project, ProjectSpec, ProjectStatus};
pub use catalog::{
    CatalogChartDetail, CatalogChartDetailSpec, CatalogRelease, CatalogReleaseSpec,
    CatalogReleaseStatus, CatalogSource, CatalogSourceSpec, CatalogSourceStatus, CatalogSourceType,
    CatalogTemplate, CatalogTemplateSpec, DeployedResourceRef, Maintainer, ReleasePhase,
    TemplateRef,
};
pub use common::{
    Condition, PodSecurityLevel, SecretReference, Subject, SubjectKind, CREDENTIALS_NAMESPACE,
    PLATFORM_SYSTEM_NAMESPACE, TENANT_LABEL_KEY,
};
pub use console::{Theme, UserPreference, UserPreferenceSpec};
pub use iam::{
    Group, GroupSpec, GroupStatus, Session, SessionSpec, User, UserPhase, UserSpec, UserStatus,
};
pub use tenancy::{Tenant, TenantSpec, TenantStatus};

/// Returns all platform CRDs with their Kubernetes CEL validation rules attached,
/// paired with deterministic output filenames.
pub fn all_crds() -> Vec<(&'static str, CustomResourceDefinition)> {
    vec![
        ("iam.akuma.io_users.yaml", iam::user_crd()),
        ("iam.akuma.io_groups.yaml", iam::group_crd()),
        ("iam.akuma.io_sessions.yaml", iam::session_crd()),
        ("tenancy.akuma.io_tenants.yaml", tenancy::tenant_crd()),
        (
            "console.akuma.io_userpreferences.yaml",
            console::user_preference_crd(),
        ),
        (
            "catalog.akuma.io_catalogsources.yaml",
            catalog::catalog_source_crd(),
        ),
        (
            "catalog.akuma.io_catalogtemplates.yaml",
            catalog::catalog_template_crd(),
        ),
        (
            "catalog.akuma.io_catalogchartdetails.yaml",
            catalog::catalog_chart_detail_crd(),
        ),
        (
            "catalog.akuma.io_catalogreleases.yaml",
            catalog::catalog_release_crd(),
        ),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::JSONSchemaProps;

    fn root_schema(crd: &CustomResourceDefinition) -> &JSONSchemaProps {
        crd.spec
            .versions
            .first()
            .and_then(|v| v.schema.as_ref())
            .and_then(|s| s.open_api_v3_schema.as_ref())
            .expect("CRD must have v1alpha1 OpenAPI v3 schema")
    }

    #[test]
    fn generates_all_nine_akuma_crds() {
        let crds = all_crds();
        assert_eq!(crds.len(), 9);
        for (filename, crd) in &crds {
            assert!(filename.ends_with(".yaml"));
            assert!(
                crd.spec.group.ends_with(".akuma.io"),
                "unexpected group {} in {}",
                crd.spec.group,
                filename
            );
            let yaml = serde_yaml_ng::to_string(crd).expect("CRD should serialize to YAML");
            assert!(yaml.contains("apiextensions.k8s.io/v1"));
        }
    }

    #[test]
    fn user_crd_enforces_cel_rules_and_no_spec_username() {
        let crd = iam::user_crd();
        let root = root_schema(&crd);
        let rules = root
            .x_kubernetes_validations
            .as_ref()
            .expect("User CRD must have CEL validations");
        let combined: String = rules
            .iter()
            .map(|r| r.rule.as_str())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(combined.contains("metadata.name"));
        assert!(combined.contains("system:"));
        assert!(combined.contains("oidc:"));
        assert!(combined.contains("akuma-credentials"));

        let spec_props = root
            .properties
            .as_ref()
            .and_then(|p| p.get("spec"))
            .and_then(|s| s.properties.as_ref())
            .expect("User.spec properties");
        assert!(
            !spec_props.contains_key("username"),
            "User.spec.username must not exist; metadata.name is canonical (C1)"
        );
    }

    #[test]
    fn group_and_session_crds_have_cel_and_schema_bounds() {
        use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::JSONSchemaPropsOrArray;

        let group_crd = iam::group_crd();
        let group_root = root_schema(&group_crd);
        let group_rules = group_root
            .x_kubernetes_validations
            .as_ref()
            .expect("Group CEL rules");
        assert!(group_rules.iter().any(|r| r.rule.contains("system:")));
        assert!(
            !group_rules.iter().any(|r| r.rule.contains(".all(")),
            "Group must not use unbounded CEL .all() loops that exceed K8s CEL cost budget"
        );
        let members_prop = group_root
            .properties
            .as_ref()
            .and_then(|p| p.get("spec"))
            .and_then(|s| s.properties.as_ref())
            .and_then(|sp| sp.get("members"))
            .expect("Group.spec.members");
        assert_eq!(members_prop.max_items, Some(1000));
        if let Some(JSONSchemaPropsOrArray::Schema(item)) = &members_prop.items {
            assert_eq!(item.max_length, Some(63));
            assert_eq!(item.pattern.as_deref(), Some(common::DNS_LABEL_PATTERN));
        } else {
            panic!("Group.spec.members.items must be a schema");
        }

        let session_crd = iam::session_crd();
        assert_eq!(session_crd.spec.scope, "Namespaced");
        let session_rules = root_schema(&session_crd)
            .x_kubernetes_validations
            .as_ref()
            .expect("Session CEL rules");
        assert!(session_rules.iter().any(|r| r.rule.contains("oldSelf")));
    }

    #[test]
    fn tenant_crd_drops_spec_namespaces_and_uses_bounded_structured_subjects() {
        use k8s_openapi::apiextensions_apiserver::pkg::apis::apiextensions::v1::JSONSchemaPropsOrArray;

        let crd = tenancy::tenant_crd();
        let root = root_schema(&crd);
        let rules = root
            .x_kubernetes_validations
            .as_ref()
            .expect("Tenant CEL rules");
        assert!(
            !rules.iter().any(|r| r.rule.contains(".all(")),
            "Tenant must not use unbounded CEL .all() loops that exceed K8s CEL cost budget"
        );

        let spec_props = root
            .properties
            .as_ref()
            .and_then(|p| p.get("spec"))
            .and_then(|s| s.properties.as_ref())
            .expect("Tenant.spec properties");
        assert!(
            !spec_props.contains_key("namespaces"),
            "Tenant.spec.namespaces must not exist; namespace label is truth (C2)"
        );
        assert!(spec_props.contains_key("podSecurityLevel"));
        for field in ["admins", "members", "viewers"] {
            let arr = spec_props.get(field).expect("subject array");
            assert_eq!(arr.max_items, Some(500));
            if let Some(JSONSchemaPropsOrArray::Schema(item)) = &arr.items {
                let name_prop = item
                    .properties
                    .as_ref()
                    .and_then(|p| p.get("name"))
                    .expect("Subject.name");
                assert_eq!(name_prop.max_length, Some(63));
                assert_eq!(
                    name_prop.pattern.as_deref(),
                    Some(common::DNS_LABEL_PATTERN)
                );
            } else {
                panic!("Tenant.spec.{field}.items must be a schema");
            }
        }
    }

    #[test]
    fn catalog_metadata_is_optional_and_content_is_separate() {
        let template = catalog::catalog_template_crd();
        let spec = &root_schema(&template).properties.as_ref().unwrap()["spec"];
        let props = spec.properties.as_ref().unwrap();
        for key in [
            "appVersion",
            "created",
            "kubeVersion",
            "home",
            "sources",
            "maintainers",
            "detailRef",
        ] {
            assert!(props.contains_key(key));
            assert!(!spec
                .required
                .as_ref()
                .unwrap()
                .iter()
                .any(|name| name == key));
        }
        let detail = catalog::catalog_chart_detail_crd();
        assert_eq!(detail.spec.scope, "Cluster");
        let detail_props = root_schema(&detail).properties.as_ref().unwrap()["spec"]
            .properties
            .as_ref()
            .unwrap();
        for key in [
            "readme",
            "readmeTruncated",
            "defaultValues",
            "defaultValuesOmitted",
        ] {
            assert!(!props.contains_key(key));
            assert!(detail_props.contains_key(key));
        }
        let legacy = serde_json::json!({
            "sourceName": "repo", "chart": "web", "version": "1.0.0", "digest": "abc",
            "displayName": "Web", "valuesSchema": {"type":"object"}
        });
        let parsed: CatalogTemplateSpec = serde_json::from_value(legacy.clone()).unwrap();
        assert_eq!(serde_json::to_value(parsed).unwrap(), legacy);
    }

    #[test]
    fn catalog_crds_have_helm_shaped_fields() {
        let source_crd = catalog::catalog_source_crd();
        let source_props = root_schema(&source_crd)
            .properties
            .as_ref()
            .and_then(|p| p.get("spec"))
            .and_then(|s| s.properties.as_ref())
            .expect("CatalogSource.spec properties");
        assert!(source_props.contains_key("sourceType"));
        assert!(source_props.contains_key("url"));

        let tmpl_crd = catalog::catalog_template_crd();
        let tmpl_props = root_schema(&tmpl_crd)
            .properties
            .as_ref()
            .and_then(|p| p.get("spec"))
            .and_then(|s| s.properties.as_ref())
            .expect("CatalogTemplate.spec properties");
        assert!(tmpl_props.contains_key("chart"));
        assert!(tmpl_props.contains_key("version"));
        assert!(tmpl_props.contains_key("digest"));
        assert!(tmpl_props.contains_key("valuesSchema"));

        let release_crd = catalog::catalog_release_crd();
        assert_eq!(release_crd.spec.scope, "Namespaced");

        let values_schema_prop = tmpl_props.get("valuesSchema").unwrap();
        assert_eq!(values_schema_prop.type_.as_deref(), Some("object"));
        assert_eq!(
            values_schema_prop.x_kubernetes_preserve_unknown_fields,
            Some(true)
        );

        let release_values_prop = root_schema(&release_crd)
            .properties
            .as_ref()
            .and_then(|p| p.get("spec"))
            .and_then(|s| s.properties.as_ref())
            .and_then(|sp| sp.get("values"))
            .expect("CatalogRelease.spec.values");
        assert_eq!(release_values_prop.type_.as_deref(), Some("object"));
        assert_eq!(
            release_values_prop.x_kubernetes_preserve_unknown_fields,
            Some(true)
        );
    }

    fn assert_structural_schema(path: &str, schema: &JSONSchemaProps) {
        assert!(
            schema.type_.is_some() || schema.x_kubernetes_preserve_unknown_fields == Some(true),
            "structural schema violation at {path}: missing type and x-kubernetes-preserve-unknown-fields"
        );
        if let Some(fmt) = &schema.format {
            assert!(
                fmt != "uint32" && fmt != "uint64",
                "unsupported Kubernetes OpenAPI format '{fmt}' at {path} (m2)"
            );
        }
        if let Some(props) = &schema.properties {
            for (k, v) in props {
                assert_structural_schema(&format!("{path}.{k}"), v);
            }
        }
    }

    #[test]
    fn all_crds_satisfy_structural_schema_types() {
        for (filename, crd) in all_crds() {
            assert_structural_schema(filename, root_schema(&crd));
        }
    }

    #[test]
    fn user_group_tenant_enforce_63_char_cap_and_session_datetime_format() {
        for (name, crd) in [
            ("User", iam::user_crd()),
            ("Group", iam::group_crd()),
            ("Tenant", tenancy::tenant_crd()),
        ] {
            let rules = root_schema(&crd)
                .x_kubernetes_validations
                .as_ref()
                .expect("CEL rules");
            assert!(
                rules
                    .iter()
                    .any(|r| r.rule.contains("size(self.metadata.name) <= 63")),
                "{name} must cap metadata.name at 63 chars (m1)"
            );
        }

        let session_crd = iam::session_crd();
        let expires_at = root_schema(&session_crd)
            .properties
            .as_ref()
            .and_then(|p| p.get("spec"))
            .and_then(|s| s.properties.as_ref())
            .and_then(|sp| sp.get("expiresAt"))
            .expect("Session.spec.expiresAt");
        assert_eq!(expires_at.format.as_deref(), Some("date-time"));
    }

    #[test]
    fn password_change_spec_debug_redacts_secrets() {
        let spec = PasswordChangeSpec {
            username: "alice".to_string(),
            new_password: "super-secret-new-password".to_string(),
            current_password: Some("super-secret-old-password".to_string()),
        };
        let rendered = format!("{spec:?}");
        assert!(rendered.contains("alice"));
        assert!(rendered.contains("<redacted>"));
        assert!(!rendered.contains("super-secret-new-password"));
        assert!(!rendered.contains("super-secret-old-password"));
    }
}
