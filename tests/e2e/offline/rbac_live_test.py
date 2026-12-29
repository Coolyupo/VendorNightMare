"""Runs `rbac.py live` with the real kubectl against a stub API server that authorizes like an installed release."""
import json
import os
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

E2E = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(E2E))
import rbac  # noqa: E402

rendered = rbac.render()
# Helm deletes the hook objects after a successful install, so the authorizer must not know them.
hooks = [d for d in rendered if "helm.sh/hook" in (d["metadata"].get("annotations") or {})]
docs = [d for d in rendered if d not in hooks]
# Stands in for the binding to `edit` that the controller creates in a tenant namespace.
docs += [
    {"kind": "Role", "metadata": {"namespace": "team-a", "name": "edit"}, "rules": [
        {"apiGroups": ["", "apps"], "resources": ["configmaps", "services", "deployments"], "verbs": ["create", "patch", "delete"]}
    ]},
    {"kind": "RoleBinding", "metadata": {"namespace": "team-a", "name": "deployer"}, "roleRef": {"kind": "Role", "name": "edit"},
     "subjects": [{"kind": "ServiceAccount", "namespace": rbac.DEPLOYER[0], "name": rbac.DEPLOYER[1]}]},
]
resources = {}
for _, _, _, group, resource, _, _ in rbac.live_rows():
    name = resource.partition("/")[0]
    # Like a real server, discovery knows neither the virtual users and groups nor authentication.k8s.io.
    if name != "*" and group != rbac.AUTHN and (group, name) not in {("", "users"), ("", "groups")}:
        resources.setdefault(group, set()).add(name)
CLUSTER_SCOPED = {"nodes", "namespaces", "clusterroles", "clusterrolebindings", "validatingadmissionpolicies", "users", "groups", "subjectaccessreviews"}
KINDS = {"pods": "Pod", "subjectaccessreviews": "SubjectAccessReview"}
asked, ca_mounted = set(), False


def fields(message):
    """Decodes the length-delimited fields of a protobuf message, the only kind used here."""
    found, at = {}, 0

    def varint():
        nonlocal at
        value = shift = 0
        while True:
            byte = message[at]
            at += 1
            value |= (byte & 127) << shift
            shift += 7
            if byte < 128:
                return value

    while at < len(message):
        key = varint()
        assert key & 7 == 2, "unexpected protobuf wire type"
        size = varint()
        found[key >> 3] = message[at:at + size]
        at += size
    return found


def attributes_of(body):
    """`kubectl auth can-i` sends its SelfSubjectAccessReview as protobuf: envelope, raw, spec, resourceAttributes."""
    raw = fields(fields(fields(body[4:])[2])[2])[1]
    names = {1: "namespace", 2: "verb", 3: "group", 4: "version", 5: "resource", 6: "subresource", 7: "name"}
    return {names[number]: value.decode() for number, value in fields(raw).items() if number in names}


class Stub(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, body):
        data = json.dumps(body).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?")[0].strip("/")
        if path == "api":
            return self.reply({"kind": "APIVersions", "versions": ["v1"]})
        if path == "apis":
            versions = [(g, {"groupVersion": f"{g}/v1", "version": "v1"}) for g in resources if g]
            return self.reply({"kind": "APIGroupList", "apiVersion": "v1", "groups": [{"name": g, "versions": [v], "preferredVersion": v} for g, v in versions]})
        if path == f"api/v1/namespaces/{rbac.SYSTEM}/pods":
            volumes = [{"name": "ca", "secret": {"secretName": "akuma-ca"}}] if ca_mounted else []
            pod = {"apiVersion": "v1", "kind": "Pod", "metadata": {"name": "platform-gateway-0"}, "spec": {"containers": [{"name": "c"}], "volumes": volumes}}
            return self.reply({"apiVersion": "v1", "kind": "PodList", "metadata": {}, "items": [pod]})
        group = "" if path == "api/v1" else path.split("/")[1]
        listed = [{"name": n, "singularName": "", "kind": KINDS.get(n, n), "namespaced": n not in CLUSTER_SCOPED, "verbs": ["get", "list", "create"]} for n in sorted(resources.get(group, []))]
        self.reply({"kind": "APIResourceList", "apiVersion": "v1", "groupVersion": f"{group}/v1".strip("/"), "resources": listed})

    def do_POST(self):
        body = self.rfile.read(int(self.headers["content-length"]))
        if body.startswith(b"k8s\0"):
            review, spec = {"apiVersion": "authorization.k8s.io/v1", "kind": "SelfSubjectAccessReview"}, {}
            a = attributes_of(body)
        else:
            review = json.loads(body)
            spec = review["spec"]
            a = spec["resourceAttributes"]
        user = spec.get("user") or self.headers["Impersonate-User"]
        groups = spec.get("groups") or self.headers.get_all("Impersonate-Group")
        account = tuple(user.split(":")[2:])
        resource = a.get("resource", "") + (f"/{a['subresource']}" if a.get("subresource") else "")
        question = (account, a["verb"], a.get("group", ""), resource, a.get("name") or None, a.get("namespace") or None)
        asked.add(question)
        account, verb, group, resource, name, namespace = question
        allowed = sorted(groups) == sorted(rbac.groups_of(account)) and rbac.allowed_by_chart(docs, (account, None, verb, group, resource, name, namespace))
        self.reply({**review, "status": {"allowed": allowed}})


def run(directory, port):
    config = Path(directory, "config")
    config.write_text(json.dumps({
        "apiVersion": "v1", "kind": "Config", "clusters": [{"name": "stub", "cluster": {"server": f"http://127.0.0.1:{port}"}}],
        "contexts": [{"name": "stub", "context": {"cluster": "stub", "user": "stub"}}], "users": [{"name": "stub", "user": {}}],
    }))
    env = {**os.environ, "HOME": directory, "AKUMA_E2E_KUBECONFIG": str(config), "AKUMA_E2E_CONTEXT": "stub"}
    return subprocess.run([sys.executable, "-B", str(E2E / "rbac.py"), "live"], env=env, capture_output=True, text=True, timeout=100)


server = ThreadingHTTPServer(("127.0.0.1", 0), Stub)
Thread(target=server.serve_forever, daemon=True).start()
problems = []
with tempfile.TemporaryDirectory() as directory:
    result = run(directory, server.server_port)
    if result.returncode:
        problems.append("a chart-conforming cluster failed:\n" + "\n".join(l for l in result.stdout.splitlines() if not l.startswith("PASS")) + result.stderr)
    # kubectl must have put every question exactly as the matrix means it.
    expected = set()
    for account, _, verb, group, resource, name, namespace in rbac.live_rows():
        expected.add((account, verb, group, resource, name, namespace))
    for question in sorted(expected - asked, key=str):
        problems.append(f"never asked: {question}")
    for question in sorted(asked - expected, key=str):
        problems.append(f"asked instead: {question}")
    # Hook objects that outlive the install must be reported, and nothing else.
    installed, docs = docs, [*docs, *hooks]
    left = run(directory, server.server_port)
    failed = [line for line in left.stdout.splitlines() if line.startswith("FAIL")]
    leftover = "FAIL platform-system/platform-suite-preflight: may not get configmaps/extension-apiserver-authentication in kube-system: the cluster says yes"
    if left.returncode != 1 or failed != [leftover]:
        problems.append(f"leftover preflight RBAC: expected only [{leftover}], got {failed}")
    docs = installed
    # A cluster that is wider than the chart must be reported.
    docs.append({"kind": "ClusterRoleBinding", "metadata": {"name": "x"}, "roleRef": {"kind": "ClusterRole", "name": "cluster-admin"},
                 "subjects": [{"kind": "ServiceAccount", "namespace": rbac.SYSTEM, "name": "platform-gateway"}]})
    ca_mounted = True
    wide = run(directory, server.server_port)
    for text in ("FAIL platform-system/platform-gateway: may not get secrets/akuma-ca", "FAIL Pod platform-gateway-0 uses Secrets ['akuma-ca']"):
        if wide.returncode != 1 or text not in wide.stdout:
            problems.append(f"not reported on a widened cluster: {text}")
    # An unreachable cluster must not look like a series of denials.
    server.shutdown()
    server.server_close()
    down = run(directory, server.server_port)
    if down.returncode != 1 or "PASS" in down.stdout:
        problems.append("an unreachable cluster produced passes")
for problem in problems:
    print(f"FAIL {problem}")
if not problems:
    print(f"PASS live audit: {len(asked)} questions reach the authorizer as intended; leftover hook RBAC, a widened and an unreachable cluster fail")
sys.exit(1 if problems else 0)
