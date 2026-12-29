"""Chart rendering and the preflight script, run against a fake kubectl."""
import os
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
CHART = str(ROOT / "deploy/helm/platform-suite")
failures = 0


def check(name, condition, detail=""):
    global failures
    failures += not condition
    print(f"{'PASS' if condition else 'FAIL'} {name}{'' if condition else f': {detail}'}")


def helm(*args):
    return subprocess.run(["helm", *args], capture_output=True, text=True, timeout=60)


def render(*args, release="platform-suite"):
    result = helm("template", release, CHART, "-n", "platform-system", *args)
    assert result.returncode == 0, result.stderr
    return [d for d in yaml.safe_load_all(result.stdout) if d]


def hooks(docs):
    return [d for d in docs if "helm.sh/hook" in d["metadata"].get("annotations", {})]


lint = helm("lint", CHART, "-n", "platform-system")
check("helm lint", lint.returncode == 0, lint.stdout + lint.stderr)
check("a namespace other than platform-system is refused", helm("template", "x", CHART, "-n", "elsewhere").returncode != 0)
check("no hook with apiserver.enabled=false", not hooks(render("--set", "apiserver.enabled=false")))

docs = hooks(render())
by_kind = {d["kind"]: d for d in docs}
note = lambda d, key: d["metadata"]["annotations"][f"helm.sh/{key}"]
check("the hook is one ServiceAccount, Role, RoleBinding and Job", sorted(d["kind"] for d in docs) == ["Job", "Role", "RoleBinding", "ServiceAccount"], docs)
check("all of it is pre-install and removed after success", all(
    note(d, "hook") == "pre-install" and note(d, "hook-delete-policy") == "before-hook-creation,hook-succeeded" for d in docs
))
weight = {kind: int(note(d, "hook-weight")) for kind, d in by_kind.items()}
check("RBAC exists before the Job", max(weight["ServiceAccount"], weight["Role"]) < weight["RoleBinding"] < weight["Job"], weight)
role, binding, job = by_kind["Role"], by_kind["RoleBinding"], by_kind["Job"]
check("the Role only reads the one ConfigMap in kube-system", role["metadata"]["namespace"] == "kube-system" and role["rules"] == [
    {"apiGroups": [""], "resources": ["configmaps"], "resourceNames": ["extension-apiserver-authentication"], "verbs": ["get"]}
], role)
spec = job["spec"]["template"]["spec"]
subject = {"kind": "ServiceAccount", "name": spec["serviceAccountName"], "namespace": "platform-system"}
check("the binding connects the Job's ServiceAccount to that Role", binding["subjects"] == [subject]
      and binding["roleRef"]["name"] == role["metadata"]["name"] and by_kind["ServiceAccount"]["metadata"]["name"] == subject["name"])
container = spec["containers"][0]
check("the Pod meets the restricted Pod Security level",
      spec["securityContext"]["runAsNonRoot"] and spec["securityContext"]["seccompProfile"]["type"] == "RuntimeDefault"
      and container["securityContext"] == {"readOnlyRootFilesystem": True, "allowPrivilegeEscalation": False, "capabilities": {"drop": ["ALL"]}}
      and all(set(v) <= {"name", "emptyDir"} for v in spec["volumes"]) and not spec.get("hostNetwork"))
check("the Job is bounded", job["spec"]["activeDeadlineSeconds"] <= 240 and job["spec"]["backoffLimit"] <= 3)
long_name = "r" * 53
longest = hooks(render(release=long_name))
check("names follow the release and stay valid for the longest one", all(d["metadata"]["name"] == f"{long_name}-preflight" and len(d["metadata"]["name"]) <= 63 for d in longest))
override = hooks(render("--set", "preflight.image.repository=registry.example/kubectl,preflight.image.tag=v9"))
image = next(d for d in override if d["kind"] == "Job")["spec"]["template"]["spec"]["containers"][0]["image"]
check("the image can be overridden", image == "registry.example/kubectl:v9", image)

# The script from the rendered Job. It writes /tmp/error, so that path is redirected to a private
# directory; everything else is executed exactly as rendered.
script = container["args"][0]
assert container["command"] == ["/bin/sh", "-c"] and "/tmp/error" in script
CASES = [
    # name, kubectl output, kubectl error, kubectl exit code, expected exit code, expected text
    ("configured", "PEM", "", 0, 0, "OK"),
    ("missing key", "", "", 0, 2, "has no requestheader-client-ca-file"),
    ("ConfigMap missing", "", 'Error from server (NotFound): configmaps "extension-apiserver-authentication" not found', 1, 2, "does not exist"),
    ("access denied", "", 'Error from server (Forbidden): configmaps "extension-apiserver-authentication" is forbidden', 1, 1, "was denied"),
    ("API unreachable", "", "Unable to connect to the server: i/o timeout", 1, 1, "i/o timeout"),
]
with tempfile.TemporaryDirectory() as directory:
    fake = Path(directory, "kubectl")
    fake.write_text(
        '#!/bin/sh\nprintf "%s\\n" "$*" >"$FAKE_ARGS"\nprintf "%s" "$FAKE_OUT"\n'
        '[ -z "$FAKE_ERR" ] || echo "$FAKE_ERR" >&2\nexit "$FAKE_CODE"\n'
    )
    fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
    arguments = Path(directory, "args")
    for name, out, err, code, expected, text in CASES:
        env = {"PATH": f"{directory}:{os.environ['PATH']}", "FAKE_ARGS": str(arguments), "FAKE_OUT": out, "FAKE_ERR": err, "FAKE_CODE": str(code)}
        result = subprocess.run(["/bin/sh", "-c", script.replace("/tmp/error", f"{directory}/error")], env=env, capture_output=True, text=True, timeout=30)
        good = result.returncode == expected and text in result.stdout and ("FAILED" in result.stdout) == (expected != 0)
        check(f"preflight, {name}: exit {expected} and a diagnosis", good, (result.returncode, result.stdout, result.stderr))
        if expected == 0:
            check("preflight does not print the CA", "PEM" not in result.stdout, result.stdout)
    asked = arguments.read_text()
    check("preflight asks for exactly the ConfigMap key", "get configmap extension-apiserver-authentication --namespace kube-system" in asked
          and "jsonpath={.data.requestheader-client-ca-file}" in asked, asked)
rules = job["spec"]["podFailurePolicy"]["rules"]
check("a misconfigured cluster (exit 2) is not retried", rules == [
    {"action": "FailJob", "onExitCodes": {"containerName": container["name"], "operator": "In", "values": [2]}}
] and spec["restartPolicy"] == "Never", rules)

print(f"== chart: {failures} failed")
sys.exit(1 if failures else 0)
