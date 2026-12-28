"""Verify controller Deployment, least-privilege RBAC, and ValidatingAdmissionPolicy in the rendered chart."""
import subprocess
import yaml


def render(enabled: str):
    manifest = subprocess.check_output(
        [
            "helm",
            "template",
            "platform-suite",
            "deploy/helm/platform-suite",
            "-n",
            "platform-system",
            "--set",
            f"controller.enabled={enabled}",
        ],
        text=True,
    )
    return [doc for doc in yaml.safe_load_all(manifest) if doc]


docs = render("true")
by_key = {
    (d["kind"], d["metadata"].get("namespace"), d["metadata"]["name"]): d for d in docs
}

# 1. Verify Deployment security context, probes, /tmp emptyDir, POD_NAME downward API, grace period.
dep = by_key[("Deployment", "platform-system", "platform-controller")]
pod_spec = dep["spec"]["template"]["spec"]
assert pod_spec["serviceAccountName"] == "platform-controller"
assert pod_spec["terminationGracePeriodSeconds"] == 30
pod_sc = pod_spec["securityContext"]
assert pod_sc["runAsNonRoot"] is True
assert pod_sc["seccompProfile"]["type"] == "RuntimeDefault"

container = pod_spec["containers"][0]
csc = container["securityContext"]
assert csc["readOnlyRootFilesystem"] is True
assert csc["allowPrivilegeEscalation"] is False
assert csc["capabilities"]["drop"] == ["ALL"]
assert container["livenessProbe"]["httpGet"]["path"] == "/healthz"
assert container["readinessProbe"]["httpGet"]["path"] == "/readyz"
assert any(
    e["name"] == "POD_NAME"
    and e["valueFrom"]["fieldRef"]["fieldPath"] == "metadata.name"
    for e in container["env"]
)
assert any(m["mountPath"] == "/tmp" and m["name"] == "tmp" for m in container["volumeMounts"])
assert any(v["name"] == "tmp" and "emptyDir" in v for v in pod_spec["volumes"])

# 2. Verify controller RBAC bindings and least-privilege rules (no escalate, no wildcards, no cluster-admin).
roles = {
    (d["kind"], d["metadata"].get("namespace"), d["metadata"]["name"]): d
    for d in docs
    if d["kind"] in {"ClusterRole", "Role"}
}

controller_bindings = []
for d in docs:
    if d["kind"] not in {"ClusterRoleBinding", "RoleBinding"}:
        continue
    if any(
        s["kind"] == "ServiceAccount"
        and s["name"] == "platform-controller"
        and s["namespace"] == "platform-system"
        for s in d.get("subjects", [])
    ):
        controller_bindings.append(d)

assert len(controller_bindings) >= 4, "expected cluster + catalog + system + credentials bindings"

bind_roles_seen = []
cred_secret_verbs = set()
sys_secret_rules = []
apiservice_names = set()

for b in controller_bindings:
    ref = b["roleRef"]
    assert ref["name"] != "cluster-admin", "controller must never bind cluster-admin"
    ns = b["metadata"].get("namespace")
    role = roles[(ref["kind"], ns if ref["kind"] == "Role" else None, ref["name"])]
    for rule in role["rules"]:
        assert "*" not in rule.get("apiGroups", []), f"wildcard apiGroup in {role['metadata']['name']}"
        assert "*" not in rule.get("resources", []), f"wildcard resource in {role['metadata']['name']}"
        assert "*" not in rule.get("verbs", []), f"wildcard verb in {role['metadata']['name']}"
        assert "escalate" not in rule.get("verbs", []), f"escalate verb forbidden in {role['metadata']['name']}"

        if "bind" in rule.get("verbs", []):
            assert rule["apiGroups"] == ["rbac.authorization.k8s.io"]
            assert rule["resources"] == ["clusterroles"]
            bind_roles_seen.extend(rule.get("resourceNames", []))

        if ref["kind"] == "Role" and ns == "akuma-credentials":
            if "" in rule["apiGroups"] and "secrets" in rule["resources"]:
                cred_secret_verbs.update(rule["verbs"])

        if ref["kind"] == "Role" and ns == "platform-system":
            if "" in rule["apiGroups"] and "secrets" in rule["resources"]:
                sys_secret_rules.append((set(rule.get("resourceNames", [])), set(rule["verbs"])))

        if "apiregistration.k8s.io" in rule["apiGroups"] and "apiservices" in rule["resources"]:
            assert set(rule["verbs"]) == {"get", "patch"}
            apiservice_names.update(rule.get("resourceNames", []))

assert set(bind_roles_seen) == {"admin", "edit", "view"}, bind_roles_seen
assert cred_secret_verbs == {"create", "delete"}, f"akuma-credentials must not grant read verbs: {cred_secret_verbs}"
assert (set(), {"create"}) in sys_secret_rules, sys_secret_rules
assert ({"akuma-ca", "platform-apiserver-tls"}, {"get", "patch"}) in sys_secret_rules, sys_secret_rules
assert apiservice_names == {
    "v1alpha1.tenancy.api.akuma.io",
    "v1alpha1.console.api.akuma.io",
    "v1alpha1.iam.api.akuma.io",
}, apiservice_names

# 3. Verify ValidatingAdmissionPolicy & Binding.
vap = by_key[("ValidatingAdmissionPolicy", None, "akuma-managed-namespace-labels")]
assert vap["spec"]["failurePolicy"] == "Fail"
rules = vap["spec"]["matchConstraints"]["resourceRules"]
assert len(rules) == 1
assert rules[0]["apiGroups"] == [""]
assert set(rules[0]["operations"]) == {"CREATE", "UPDATE"}
assert set(rules[0]["resources"]) == {"namespaces", "namespaces/status", "namespaces/finalize"}

var_map = {v["name"]: v["expression"] for v in vap["spec"]["variables"]}
assert "authorizer.group('tenancy.akuma.io').resource('tenants').check('update').allowed()" in var_map["trusted"]
assert "system:serviceaccount:platform-system:platform-controller" in var_map["trusted"]
assert "system:serviceaccount:platform-system:platform-apiserver" in var_map["trusted"]
assert "tenancy.akuma.io/tenant" in var_map["tenantUnchanged"]
assert "tenancy.akuma.io/managed-by-tenant" in var_map["managedByAnnotationUnchanged"]
assert "pod-security.kubernetes.io/" in var_map["podSecurityUnchanged"]

vapb = by_key[("ValidatingAdmissionPolicyBinding", None, "akuma-managed-namespace-labels")]
assert vapb["spec"]["policyName"] == "akuma-managed-namespace-labels"
assert vapb["spec"]["validationActions"] == ["Deny"]

# 4. Verify controller.enabled=false renders zero controller / VAP resources.
disabled_docs = render("false")
forbidden_names = {
    "platform-controller",
    "platform-controller-system",
    "platform-controller-credentials",
    "platform-controller-catalog",
    "akuma-managed-namespace-labels",
}
for d in disabled_docs:
    assert d["metadata"]["name"] not in forbidden_names, f"unexpected resource when disabled: {d['kind']}/{d['metadata']['name']}"
    assert d["kind"] not in {"ValidatingAdmissionPolicy", "ValidatingAdmissionPolicyBinding"}

print("Controller Deployment, least-privilege RBAC, VAP/VAPB, and controller.enabled=false verified")
