"""Verify the bindings and effective Secret permissions in the rendered chart."""
import subprocess

import yaml


def render(enabled):
    manifest = subprocess.check_output([
        "helm", "template", "platform-suite", "deploy/helm/platform-suite",
        "-n", "platform-system", "--set", f"apiserver.enabled={enabled}",
    ], text=True)
    return [doc for doc in yaml.safe_load_all(manifest) if doc]


docs = render("true")
roles = {(d["kind"], d["metadata"].get("namespace"), d["metadata"]["name"]): d
         for d in docs if d["kind"] in {"ClusterRole", "Role"}}
apis = [d for d in docs if d["kind"] == "APIService"]
assert {d["metadata"]["name"] for d in apis} == {
    f"v1alpha1.{g}.api.akuma.io" for g in ("tenancy", "console", "iam")
}
for d in apis:
    assert d["spec"]["service"]["name"] == "platform-apiserver"
    assert "insecureSkipTLSVerify" not in d["spec"] and "caBundle" not in d["spec"]

self_role = roles["ClusterRole", None, "akuma:self-service"]
assert {(r["apiGroups"][0], r["resources"][0]): set(r["verbs"]) for r in self_role["rules"]} == {
    ("console.api.akuma.io", "me"): {"get", "list", "update"},
    ("tenancy.api.akuma.io", "projects"): {"get", "list", "create"},
    ("iam.api.akuma.io", "passwordchanges"): {"create"},
}
secret_grants = []
for d in docs:
    if d["kind"] not in {"ClusterRoleBinding", "RoleBinding"}:
        continue
    ref = d["roleRef"]
    assert ref["name"] != "akuma:iam-admin"
    if not any(s["name"] == "platform-apiserver" and s["kind"] == "ServiceAccount"
               and s["namespace"] == "platform-system" for s in d["subjects"]):
        continue
    ns = d["metadata"].get("namespace")
    if ref["name"] == "extension-apiserver-authentication-reader":
        assert ns == "kube-system" and ref["kind"] == "Role"
        continue
    role = roles[ref["kind"], ns if ref["kind"] == "Role" else None, ref["name"]]
    for rule in role["rules"]:
        if {"", "*"}.intersection(rule["apiGroups"]) and {"secrets", "*"}.intersection(rule["resources"]):
            secret_grants.append((ns, set(rule["verbs"])))
assert secret_grants == [("akuma-credentials", {"get", "create", "patch"})]
assert not any(d["kind"] == "APIService" or d["metadata"]["name"].startswith(
    ("platform-apiserver", "akuma:self-service", "akuma:iam-admin")) for d in render("false"))
print("3 APIServices, self-service verbs, scoped Secret grants and disabled chart verified")
