"""Chart rendering, and the preflight script run against a fake kubectl and against the real one."""
import json
import os
import ssl
import stat
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread

import yaml

ROOT = Path(__file__).resolve().parents[3]
CHART = str(ROOT / "deploy/helm/platform-suite")
failures = 0


def check(name, condition, detail=""):
    global failures
    failures += not condition
    print(f"{'PASS' if condition else 'FAIL'} {name}{'' if condition else f': {detail}'}")


def helm(*args, env=None):
    return subprocess.run(["helm", *args], env=env, capture_output=True, text=True, timeout=60)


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
check("the ServiceAccount token is mounted explicitly and /tmp is writable for the Pod's group", by_kind["ServiceAccount"]["automountServiceAccountToken"] is True
      and spec["automountServiceAccountToken"] is True and spec["securityContext"]["fsGroup"] == 65532)
check("the Job is bounded", job["spec"]["activeDeadlineSeconds"] <= 240 and job["spec"]["backoffLimit"] <= 3)
long_name = "r" * 53
longest = hooks(render(release=long_name))
check("names follow the release and stay valid for the longest one", all(d["metadata"]["name"] == f"{long_name}-preflight" and len(d["metadata"]["name"]) <= 63 for d in longest))
override = hooks(render("--set", "preflight.image.repository=registry.example/kubectl,preflight.image.tag=v9"))
image = next(d for d in override if d["kind"] == "Job")["spec"]["template"]["spec"]["containers"][0]["image"]
check("the image can be overridden", image == "registry.example/kubectl:v9", image)

# Gateway settings and supported Kubernetes versions (task-109).
HOST = "console.example.com"
INGRESS = ("--set", f"gateway.ingress.enabled=true,gateway.ingress.host={HOST}")
DEFAULT_ORIGINS = ["http://localhost:5173", "http://localhost:8080"]


def gateway(docs):
    deployment = next(d for d in docs if d["kind"] == "Deployment" and d["metadata"]["name"] == "platform-gateway")
    env = {e["name"]: e["value"] for e in deployment["spec"]["template"]["spec"]["containers"][0]["env"]}
    ingress = next((d for d in docs if d["kind"] == "Ingress"), None)
    return env, ingress


defaults = render()
env, ingress = gateway(defaults)
check("default render has no Ingress or dev example and retains Secure cookies",
      ingress is None and env["AKUMA_COOKIE_SECURE"] == "true"
      and env["AKUMA_ALLOWED_ORIGINS"].split(",") == DEFAULT_ORIGINS
      and "AKUMA_TRUST_PROXY_HEADERS" not in env
      and not any(d["kind"] in {"User", "Tenant", "Namespace"} and d["metadata"]["name"] == "dev" for d in defaults))
check("null Ingress renders like disabled", gateway(render("--set", "gateway.ingress=null")) == (env, None))

env, ingress = gateway(render(*INGRESS))
check("an exact host adds its HTTPS origin, uses the default IngressClass and keeps Secure cookies",
      ingress["spec"]["rules"][0]["host"] == HOST and "ingressClassName" not in ingress["spec"]
      and "tls" not in ingress["spec"] and env["AKUMA_COOKIE_SECURE"] == "true"
      and env["AKUMA_ALLOWED_ORIGINS"].split(",") == [*DEFAULT_ORIGINS, f"https://{HOST}"]
      and env["AKUMA_TRUST_PROXY_HEADERS"] == "true")
env, ingress = gateway(render(*INGRESS, "--set", "gateway.ingress.className=cilium,gateway.ingress.tlsSecretName=console-tls",
                              "--set-json", 'gateway.ingress.annotations={"example.com/proxy":"enabled"}'))
check("className, annotations and tlsSecretName render",
      ingress["spec"]["ingressClassName"] == "cilium"
      and ingress["metadata"]["annotations"] == {"example.com/proxy": "enabled"}
      and ingress["spec"]["tls"] == [{"hosts": [HOST], "secretName": "console-tls"}]
      and env["AKUMA_COOKIE_SECURE"] == "true")

legacy = [{"hosts": [HOST], "secretName": "legacy"}]
_, ingress = gateway(render(*INGRESS, "--set-json", "gateway.ingress.tls=" + json.dumps(legacy)))
check("legacy TLS list remains usable", ingress["spec"]["tls"] == legacy)
env, _ = gateway(render(*INGRESS, "--set-json", "gateway.allowedOrigins=" + json.dumps([f"https://{HOST}", *DEFAULT_ORIGINS])))
check("Ingress origin is deduplicated without reordering existing origins",
      env["AKUMA_ALLOWED_ORIGINS"].split(",") == [f"https://{HOST}", *DEFAULT_ORIGINS])

env, ingress = gateway(render(*INGRESS, "--set", "gateway.ingress.host=*.example.com"))
check("a wildcard host remains usable without adding a wildcard origin",
      ingress["spec"]["rules"][0]["host"] == "*.example.com"
      and env["AKUMA_ALLOWED_ORIGINS"].split(",") == DEFAULT_ORIGINS)
env, _ = gateway(render(*INGRESS, "--set-string", "gateway.ingress.insecureHttp=false"))
check("string false keeps Secure cookies", env["AKUMA_COOKIE_SECURE"] == "true"
      and env["AKUMA_ALLOWED_ORIGINS"].split(",")[-1] == f"https://{HOST}")
env, _ = gateway(render("--set", "gateway.ingress.insecureHttp=true"))
check("insecureHttp only takes effect with Ingress enabled", env["AKUMA_COOKIE_SECURE"] == "true")
for flag in ("--set", "--set-string"):
    env, ingress = gateway(render(*INGRESS, flag, "gateway.ingress.insecureHttp=true"))
    check(f"{flag} true opts into HTTP without a Secure cookie",
          env["AKUMA_COOKIE_SECURE"] == "false" and "tls" not in ingress["spec"]
          and env["AKUMA_ALLOWED_ORIGINS"].split(",") == [*DEFAULT_ORIGINS, f"http://{HOST}"])


def rejected(name, args, diagnostic):
    result = helm("template", "test", CHART, "-n", "platform-system", *args)
    check(name, result.returncode != 0 and diagnostic in result.stderr, result.stderr)


rejected("enabled Ingress requires a host", ("--set", "gateway.ingress.enabled=true"), "gateway.ingress.host is required")
for bad in ("Console.example.com", "https://example.com", "example.com:8080", "example.com/abc", "bad name", "bad..example.com", "10.0.0.1"):
    rejected(f"invalid Ingress host {bad!r} is rejected", (*INGRESS, "--set-string", f"gateway.ingress.host={bad}"), "lowercase DNS hostname")
rejected("insecure HTTP conflicts with tlsSecretName even with Ingress disabled",
         ("--set", "gateway.ingress.insecureHttp=true,gateway.ingress.tlsSecretName=console-tls"), "cannot be used with gateway.ingress.tlsSecretName")
rejected("insecure HTTP conflicts with the legacy TLS list",
         (*INGRESS, "--set", "gateway.ingress.insecureHttp=true", "--set-json", "gateway.ingress.tls=" + json.dumps(legacy)),
         "cannot be used with gateway.ingress.tls")

with tempfile.TemporaryDirectory() as folder:
    config = Path(folder) / "empty-kubeconfig"
    config.touch(mode=0o600)
    for host, http in ((HOST, False), (HOST, True), ("*.example.com", False)):
        result = helm("install", "test", CHART, "-n", "platform-system", "--dry-run=client",
                      "--set-string", f"gateway.ingress.host={host}",
                      "--set", f"gateway.ingress.enabled=true,gateway.ingress.insecureHttp={str(http).lower()}",
                      env={**os.environ, "KUBECONFIG": str(config)})
        notes = result.stdout.partition("NOTES:")[2]
        expected_url = f"{'http' if http else 'https'}://{host}"
        check(f"install notes for {host} with insecureHttp={http}", result.returncode == 0
              and ("WARNING: insecureHttp is for testing only" in notes) == http
              and ("session cookie is `Secure`" in notes) == (not http)
              and all(origin in notes for origin in DEFAULT_ORIGINS)
              and ("wildcard host *.example.com" in notes and expected_url not in notes
                   if host.startswith("*.") else "The Ingress serves " + expected_url in notes),
              result.stderr + notes)

for version in ("1.37.0", "1.38.0", "1.38.0-gke.100"):
    preflight = next(d for d in hooks(render("--kube-version", version)) if d["kind"] == "Job")
    image = preflight["spec"]["template"]["spec"]["containers"][0]["image"]
    check(f"Kubernetes {version} renders with the 1.38.0 preflight image", image == "alpine/kubectl:1.38.0", image)
rejected("Kubernetes 1.36 cannot render the chart", ("--kube-version", "1.36.0"), "kubeVersion")

# The script from the rendered Job. Only the two fixed paths are redirected to a private directory;
# everything else is executed exactly as rendered.
SECRETS = "/var/run/secrets/kubernetes.io/serviceaccount"
TOKEN = "synthetic-token-do-not-print"
script = container["args"][0]
assert container["command"] == ["/bin/sh", "-c"] and SECRETS in script and "/tmp/kubeconfig" in script


class Preflight:
    """One private stand-in for the Pod's filesystem."""

    def __init__(self, directory, ca="CA"):
        self.root = Path(directory)
        self.secrets, self.tmp, self.bin = (self.root / n for n in ("secrets", "tmp", "bin"))
        for path in (self.secrets, self.tmp, self.bin):
            path.mkdir()
        (self.secrets / "ca.crt").write_text(ca)
        (self.secrets / "token").write_text(TOKEN)
        self.calls = self.root / "calls"
        self.foreign = self.root / "foreign-kubeconfig"
        self.foreign.write_text("{}")

    def fake_kubectl(self):
        fake = self.bin / "kubectl"
        fake.write_text(
            '#!/bin/sh\nprintf "%s KUBECONFIG=%s\\n" "$*" "${KUBECONFIG-unset}" >>"$FAKE_CALLS"\nprintf "%s" "$FAKE_OUT"\n'
            '[ -z "$FAKE_ERR" ] || echo "$FAKE_ERR" >&2\nexit "$FAKE_CODE"\n'
        )
        fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
        return self

    def run(self, host="10.96.0.1", port="443", out="PEM", err="", code=0):
        env = {
            "PATH": f"{self.bin}:{os.environ['PATH']}", "HOME": str(self.tmp), "KUBECONFIG": str(self.foreign),
            "FAKE_CALLS": str(self.calls), "FAKE_OUT": out, "FAKE_ERR": err, "FAKE_CODE": str(code),
        }
        env |= {k: v for k, v in {"KUBERNETES_SERVICE_HOST": host, "KUBERNETES_SERVICE_PORT": port}.items() if v is not None}
        self.calls.write_text("")
        text = script.replace("/tmp/", f"{self.tmp}/").replace(SECRETS, str(self.secrets))
        result = subprocess.run(["/bin/sh", "-c", text], env=env, capture_output=True, text=True, timeout=30)
        result.args = "preflight"  # Keeps the whole script out of failure messages.
        return result

    def kubeconfig(self):
        return yaml.safe_load((self.tmp / "kubeconfig").read_text())


def diagnosed(result, code, text):
    output = result.stdout + result.stderr
    return result.returncode == code and text in result.stdout and ("FAILED" in result.stdout) == (code != 0) and TOKEN not in output


CASES = [
    # name, kubectl output, kubectl error, kubectl exit code, expected exit code, expected text
    ("configured", "PEM", "", 0, 0, "OK"),
    ("missing key", "", "", 0, 2, "has no requestheader-client-ca-file"),
    ("ConfigMap missing", "", 'Error from server (NotFound): configmaps "extension-apiserver-authentication" not found', 1, 2, "does not exist"),
    ("access denied", "", 'Error from server (Forbidden): configmaps "extension-apiserver-authentication" is forbidden', 1, 1, "was denied"),
    ("API unreachable", "", "Unable to connect to the server: i/o timeout", 1, 1, "i/o timeout"),
]
with tempfile.TemporaryDirectory() as directory:
    pod = Preflight(directory).fake_kubectl()
    for name, out, err, code, expected, text in CASES:
        result = pod.run(out=out, err=err, code=code)
        check(f"preflight, {name}: exit {expected} and a diagnosis", diagnosed(result, expected, text), result)
        if expected == 0:
            check("preflight does not print the CA", "PEM" not in result.stdout, result.stdout)
    call = pod.calls.read_text()
    check("preflight asks for exactly the ConfigMap key", "get configmap extension-apiserver-authentication --namespace kube-system" in call
          and "jsonpath={.data.requestheader-client-ca-file}" in call, call)
    check("kubectl uses the generated kubeconfig, an inherited KUBECONFIG is dropped, the token is not in argv",
          call.startswith(f"--kubeconfig={pod.tmp}/kubeconfig ") and "KUBECONFIG=unset" in call and TOKEN not in call, call)
    config = pod.kubeconfig()
    check("the kubeconfig names the mounted CA and token files, and is private",
          config["clusters"][0]["cluster"] == {"server": "https://10.96.0.1:443", "certificate-authority": f"{pod.secrets}/ca.crt"}
          and config["users"][0]["user"] == {"tokenFile": f"{pod.secrets}/token"} and config["current-context"] == config["contexts"][0]["name"]
          and TOKEN not in (pod.tmp / "kubeconfig").read_text() and stat.S_IMODE((pod.tmp / "kubeconfig").stat().st_mode) == 0o600, config)
    for host, server in [("fd00::1", "https://[fd00::1]:443"), ("[fd00::1]", "https://[fd00::1]:443"), ("kubernetes.default.svc", "https://kubernetes.default.svc:443")]:
        result = pod.run(host=host)
        check(f"API address {host} becomes {server}", result.returncode == 0 and pod.kubeconfig()["clusters"][0]["cluster"]["server"] == server, result)

    def refused(name, text, **options):
        result = pod.run(**options)
        check(f"preflight, {name}: exit 2 without calling kubectl", diagnosed(result, 2, text) and not pod.calls.read_text(), result)

    refused("no API host", "KUBERNETES_SERVICE_HOST is not set", host=None)
    refused("no API port", "KUBERNETES_SERVICE_PORT is not set", port=None)
    for host in ("host/path", 'a"b', "a b", "[10.0.0.1]", "fd00::1/x"):
        refused(f"API host {host!r}", "KUBERNETES_SERVICE_HOST is not a valid address", host=host)
    for port in ("44x", "123456"):
        refused(f"API port {port!r}", "KUBERNETES_SERVICE_PORT is not a valid port", port=port)
    for name in ("ca.crt", "token"):
        file = pod.secrets / name
        content = file.read_text()
        file.write_text("")
        refused(f"empty {name}", f"{name} is empty")
        file.unlink()
        refused(f"missing {name}", f"{name} is missing or not readable")
        if os.getuid() != 0:  # root can read everything
            file.write_text(content)
            file.chmod(0)
            refused(f"unreadable {name}", f"{name} is missing or not readable")
            file.unlink()
        file.write_text(content)
    result = pod.run(host=None, port=None)
    check("every missing part is named at once", "SERVICE_HOST is not set; KUBERNETES_SERVICE_PORT is not set" in result.stdout, result)


# ---- the real kubectl against a loopback HTTPS API ------------------------------------------------

requests, api_data = [], {}


class Api(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        path = self.path.split("?")[0]
        requests.append((path, self.headers["Authorization"]))
        named = "/api/v1/namespaces/kube-system/configmaps/extension-apiserver-authentication"
        body = {
            "/api": {"kind": "APIVersions", "versions": ["v1"]},
            "/apis": {"kind": "APIGroupList", "apiVersion": "v1", "groups": []},
            "/api/v1": {"kind": "APIResourceList", "groupVersion": "v1", "resources": [
                {"name": "configmaps", "singularName": "configmap", "namespaced": True, "kind": "ConfigMap", "verbs": ["get"]}
            ]},
            named: {"apiVersion": "v1", "kind": "ConfigMap", "metadata": {"name": named.rsplit("/", 1)[1], "namespace": "kube-system"}, "data": api_data},
        }.get(path)
        status = 200 if body else 404
        if self.headers["Authorization"] != f"Bearer {TOKEN}":
            status, body = 401, None
        data = json.dumps(body or {"kind": "Status", "apiVersion": "v1", "status": "Failure", "code": status}).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class QuietServer(HTTPServer):
    def handle_error(self, *_):
        """The refused TLS handshake below is expected."""


def certificate(directory, name):
    """A CA and a certificate for 127.0.0.1 signed by it. Returns (CA file, certificate file, key file)."""
    ca, ca_key, cert, key, request, extension = (Path(directory, f"{name}-{n}") for n in ("ca", "ca-key", "cert", "key", "csr", "ext"))
    extension.write_text("subjectAltName=IP:127.0.0.1\n")
    for command in (
        ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", f"/CN={name}-ca", "-keyout", ca_key, "-out", ca],
        ["req", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=api", "-keyout", key, "-out", request],
        ["x509", "-req", "-in", request, "-CA", ca, "-CAkey", ca_key, "-CAcreateserial", "-days", "1", "-extfile", extension, "-out", cert],
    ):
        made = subprocess.run(["openssl", *map(str, command)], capture_output=True, text=True, timeout=30)
        assert made.returncode == 0, made.stderr
    return ca, cert, key


version = json.loads(subprocess.check_output(["kubectl", "version", "--client", "-o", "json"], text=True))["clientVersion"]["gitVersion"]
with tempfile.TemporaryDirectory() as directory:
    ca, cert, key = certificate(directory, "trusted")
    other_ca, _, _ = certificate(directory, "other")
    server = QuietServer(("127.0.0.1", 0), Api)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
    Thread(target=server.serve_forever, daemon=True).start()
    where = {"host": "127.0.0.1", "port": str(server.server_port)}
    pod_root = Path(directory, "pod")
    pod_root.mkdir()
    pod = Preflight(pod_root, ca.read_text())

    api_data["requestheader-client-ca-file"] = "PEM"
    result = pod.run(**where)
    check(f"real kubectl {version} reads the key over HTTPS", diagnosed(result, 0, "OK"), (result, requests))
    check("every request carried the mounted token, the last one asked for the ConfigMap", requests and {t for _, t in requests} == {f"Bearer {TOKEN}"}
          and requests[-1][0] == "/api/v1/namespaces/kube-system/configmaps/extension-apiserver-authentication", requests)
    api_data.clear()
    result = pod.run(**where)
    check("real kubectl, missing key: exit 2", diagnosed(result, 2, "has no requestheader-client-ca-file"), result)
    requests.clear()
    (pod.secrets / "ca.crt").write_text(other_ca.read_text())
    result = pod.run(**where)
    check("real kubectl, API certificate from another CA: exit 1 and no request", diagnosed(result, 1, "certificate signed by unknown authority") and not requests, (result, requests))
    server.shutdown()
    server.server_close()
    result = pod.run(**where)
    check("real kubectl, nothing listening: exit 1, and not localhost:8080", diagnosed(result, 1, "refused") and "8080" not in result.stdout, result)

rules = job["spec"]["podFailurePolicy"]["rules"]
check("a misconfigured cluster (exit 2) is not retried", rules == [
    {"action": "FailJob", "onExitCodes": {"containerName": container["name"], "operator": "In", "values": [2]}}
] and spec["restartPolicy"] == "Never", rules)

print(f"== chart: {failures} failed")
sys.exit(1 if failures else 0)
