"""Least-privilege audit of the platform ServiceAccounts (AC2, S6).

    rbac.py static     evaluate the matrix against `helm template`, plus chart-wide rules and self-tests
    rbac.py live       ask the test cluster's authorizer the same questions (use tests/e2e/run.sh rbac)

Both modes use one matrix, except that the preflight hook must have lost its access once the release is
installed (see live_rows). Only verdicts are printed, never Secret contents.
"""
import copy
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
SYSTEM = "platform-system"
CREDENTIALS = "akuma-credentials"
RELEASE = "platform-suite"
CORE = ""
IAM = "iam.akuma.io"
RBAC = "rbac.authorization.k8s.io"
AUTHN = "authentication.k8s.io"

GATEWAY = (SYSTEM, "platform-gateway")
APISERVER = (SYSTEM, "platform-apiserver")
CONTROLLER = (SYSTEM, "platform-controller")
PREFLIGHT = (SYSTEM, f"{RELEASE}-preflight")
DEPLOYER = ("team-a", "akuma-catalog-deployer")
COMPONENTS = [GATEWAY, APISERVER, CONTROLLER, PREFLIGHT]
ALL = [*COMPONENTS, DEPLOYER]


def rows():
    """Yields (serviceaccount, allowed, verb, api group, resource[/subresource], name, namespace)."""
    # What each component needs.
    for resource in ("users", "groups"):
        yield GATEWAY, True, "impersonate", CORE, resource, None, None
    yield GATEWAY, True, "get", CORE, "secrets", "user-admin", CREDENTIALS
    for verb in ("get", "list", "watch", "create", "delete"):
        yield GATEWAY, True, verb, IAM, "sessions", None, SYSTEM
    for resource in ("users", "groups"):
        yield GATEWAY, True, "watch", IAM, resource, None, None
    yield APISERVER, True, "create", "authorization.k8s.io", "subjectaccessreviews", None, None
    yield APISERVER, True, "create", CORE, "namespaces", None, None
    for verb in ("get", "create", "patch"):
        yield APISERVER, True, verb, CORE, "secrets", None, CREDENTIALS
    yield APISERVER, True, "get", CORE, "configmaps", "extension-apiserver-authentication", "kube-system"
    for name in ("akuma-ca", "platform-apiserver-tls"):
        for verb in ("get", "patch"):
            yield CONTROLLER, True, verb, CORE, "secrets", name, SYSTEM
    yield CONTROLLER, True, "create", CORE, "secrets", None, CREDENTIALS
    yield CONTROLLER, True, "impersonate", CORE, "serviceaccounts", "akuma-catalog-deployer", "team-a"
    for name in ("admin", "edit", "view"):
        yield CONTROLLER, True, "bind", RBAC, "clusterroles", name, None
    yield PREFLIGHT, True, "get", CORE, "configmaps", "extension-apiserver-authentication", "kube-system"
    for verb in ("get", "list", "watch"):
        for account in (GATEWAY, CONTROLLER):
            yield account, True, verb, "catalog.akuma.io", "catalogchartdetails", None, None
    for verb in ("create", "patch", "delete"):
        yield CONTROLLER, True, verb, "catalog.akuma.io", "catalogchartdetails", None, None
    for verb in ("create", "update", "patch", "delete", "deletecollection"):
        yield GATEWAY, False, verb, "catalog.akuma.io", "catalogchartdetails", None, None

    # CA private key and other platform Secrets.
    for account in (GATEWAY, APISERVER, PREFLIGHT, DEPLOYER):
        for verb in ("get", "patch", "update", "delete"):
            yield account, False, verb, CORE, "secrets", "akuma-ca", SYSTEM
        yield account, False, "get", CORE, "secrets", "platform-apiserver-tls", SYSTEM
        for verb in ("list", "watch"):
            yield account, False, verb, CORE, "secrets", None, SYSTEM
        # Running a Pod in platform-system, or minting a token there, would expose the Secrets too.
        yield account, False, "create", CORE, "pods", None, SYSTEM
        yield account, False, "create", CORE, "pods/exec", None, SYSTEM
        yield account, False, "create", CORE, "serviceaccounts/token", "platform-controller", SYSTEM
    for verb in ("list", "watch", "delete"):
        yield CONTROLLER, False, verb, CORE, "secrets", None, SYSTEM
    yield CONTROLLER, False, "get", CORE, "secrets", "any-other", SYSTEM

    # User credentials.
    for verb in ("list", "watch", "create", "patch", "update", "delete"):
        yield GATEWAY, False, verb, CORE, "secrets", None, CREDENTIALS
    for verb in ("list", "watch", "update", "delete"):
        yield APISERVER, False, verb, CORE, "secrets", None, CREDENTIALS
    for account in (CONTROLLER, PREFLIGHT, DEPLOYER):
        yield account, False, "get", CORE, "secrets", "user-admin", CREDENTIALS
        yield account, False, "list", CORE, "secrets", None, CREDENTIALS

    # Impersonation.
    yield GATEWAY, False, "impersonate", CORE, "serviceaccounts", "platform-controller", SYSTEM
    yield GATEWAY, False, "impersonate", CORE, "serviceaccounts", None, None
    yield GATEWAY, False, "impersonate", AUTHN, "uids", None, None
    yield GATEWAY, False, "impersonate", AUTHN, "userextras/scopes", None, None
    for account in (APISERVER, CONTROLLER, PREFLIGHT, DEPLOYER):
        for resource in ("users", "groups"):
            yield account, False, "impersonate", CORE, resource, None, None
    for account in (APISERVER, PREFLIGHT):
        yield account, False, "impersonate", CORE, "serviceaccounts", None, None
    yield CONTROLLER, False, "impersonate", CORE, "serviceaccounts", "default", "team-a"
    yield CONTROLLER, False, "impersonate", CORE, "serviceaccounts", "platform-gateway", SYSTEM
    yield CONTROLLER, False, "impersonate", AUTHN, "uids", None, None

    # Nobody may administer the cluster or raise their own permissions.
    for account in ALL:
        yield account, False, "*", "*", "*", None, None
        yield account, False, "get", CORE, "secrets", None, None
        yield account, False, "escalate", RBAC, "clusterroles", None, None
        yield account, False, "bind", RBAC, "clusterroles", "cluster-admin", None
        yield account, False, "create", RBAC, "clusterrolebindings", None, None
        yield account, False, "create", RBAC, "clusterroles", None, None
        yield account, False, "get", CORE, "nodes", None, None
        yield account, False, "patch", "admissionregistration.k8s.io", "validatingadmissionpolicies", None, None
    for account in (GATEWAY, APISERVER, PREFLIGHT, DEPLOYER):
        yield account, False, "create", RBAC, "rolebindings", None, SYSTEM
    for verb in ("list", "watch", "patch"):
        yield PREFLIGHT, False, verb, CORE, "configmaps", None, "kube-system"
    yield PREFLIGHT, False, "get", CORE, "configmaps", "kubeadm-config", "kube-system"

    # The catalog deployer stays inside its namespace.
    for resource in ("configmaps", "services", "secrets"):
        yield DEPLOYER, False, "create", CORE, resource, None, "team-b"
    yield DEPLOYER, False, "create", CORE, "namespaces", None, None
    yield DEPLOYER, False, "create", RBAC, "rolebindings", None, "team-a"


# Only true once the controller has prepared the namespace, so these cannot be derived from the chart.
LIVE_ONLY = [
    (DEPLOYER, True, "create", CORE, "configmaps", None, "team-a"),
    (DEPLOYER, True, "patch", "apps", "deployments", None, "team-a"),
    (DEPLOYER, True, "delete", CORE, "services", None, "team-a"),
]


def live_rows():
    """The matrix for an installed release.

    Helm deletes the preflight hook's ServiceAccount, Role and RoleBinding once the hook succeeds, so
    its account may do nothing any more. An allowed request means that hook objects were left behind.
    """
    for account, allowed, *question in rows():
        yield (account, allowed and account != PREFLIGHT, *question)
    yield from LIVE_ONLY


def describe(row):
    (namespace, account), allowed, verb, group, resource, name, scope = row
    what = resource + (f".{group}" if group else "") + (f"/{name}" if name else "")
    return f"{namespace}/{account}: {'may' if allowed else 'may not'} {verb} {what} {'in ' + scope if scope else 'cluster-wide'}"


def groups_of(account):
    return ["system:serviceaccounts", f"system:serviceaccounts:{account[0]}", "system:authenticated"]


# ---- static evaluation ---------------------------------------------------------------------------

# Built-in roles that the chart binds but does not contain.
BUILT_IN = {
    ("Role", "kube-system", "extension-apiserver-authentication-reader"): [
        {"apiGroups": [""], "resources": ["configmaps"], "resourceNames": ["extension-apiserver-authentication"], "verbs": ["get", "list", "watch"]}
    ],
    ("ClusterRole", None, "cluster-admin"): [{"apiGroups": ["*"], "resources": ["*"], "verbs": ["*"]}],
}


def render(*args):
    command = ["helm", "template", RELEASE, str(ROOT / "deploy/helm/platform-suite"), "-n", SYSTEM, *args]
    return [d for d in yaml.safe_load_all(subprocess.check_output(command, text=True)) if d]


def grants(docs, account):
    """Yields (scope namespace or None, rule, binding name) for everything bound to `account`."""
    roles = dict(BUILT_IN)
    for d in docs:
        if d["kind"] in ("Role", "ClusterRole"):
            roles[(d["kind"], d["metadata"].get("namespace"), d["metadata"]["name"])] = d.get("rules") or []
    for d in docs:
        if d["kind"] not in ("RoleBinding", "ClusterRoleBinding"):
            continue
        bound = any(
            (s["kind"] == "ServiceAccount" and (s.get("namespace"), s["name"]) == account)
            or (s["kind"] == "Group" and s["name"] in groups_of(account))
            or (s["kind"] == "User" and s["name"] == f"system:serviceaccount:{account[0]}:{account[1]}")
            for s in d.get("subjects") or []
        )
        if not bound:
            continue
        scope = d["metadata"]["namespace"] if d["kind"] == "RoleBinding" else None
        ref = d["roleRef"]
        key = (ref["kind"], scope if ref["kind"] == "Role" else None, ref["name"])
        if key not in roles:
            raise AssertionError(f"binding {d['metadata']['name']} refers to unknown role {key}")
        for rule in roles[key]:
            yield scope, rule, d["metadata"]["name"]


def rule_allows(rule, verb, group, resource, name):
    names = rule.get("resourceNames")
    subresource = resource.partition("/")[2]
    resources = {resource, "*"} | ({f"*/{subresource}"} if subresource else set())
    return (
        bool({verb, "*"} & set(rule["verbs"]))
        and bool({group, "*"} & set(rule.get("apiGroups", [])))
        and bool(resources & set(rule.get("resources", [])))
        and (not names or name in names)
    )


def allowed_by_chart(docs, row):
    account, _, verb, group, resource, name, namespace = row
    return any(
        (scope is None or scope == namespace) and rule_allows(rule, verb, group, resource, name)
        for scope, rule, _ in grants(docs, account)
    )


def chart_findings(docs):
    """Returns every violation of the matrix and of the rules that no list of questions can cover."""
    found = [f"matrix: {describe(row)}" for row in rows() if allowed_by_chart(docs, row) != row[1]]
    impersonation = {GATEWAY: {"users", "groups"}, CONTROLLER: {"serviceaccounts"}}
    for account in ALL:
        for scope, rule, binding in grants(docs, account):
            where = f"{account[1]} via {binding}"
            verbs, resources = set(rule["verbs"]), set(rule.get("resources", []))
            if "*" in verbs | resources | set(rule.get("apiGroups", [])) or any(r.startswith("*/") for r in resources):
                found.append(f"wildcard: {where}")
            if "escalate" in verbs:
                found.append(f"escalate: {where}")
            if "bind" in verbs and set(rule.get("resourceNames", [])) - {"admin", "edit", "view"} or "bind" in verbs and not rule.get("resourceNames"):
                found.append(f"bind is not limited to admin, edit and view: {where}")
            if "secrets" in resources and scope is None:
                found.append(f"cluster-wide secrets: {where}")
            if "secrets" in resources and scope == SYSTEM and account != CONTROLLER:
                found.append(f"{SYSTEM} secrets: {where}")
            if "impersonate" in verbs:
                extra = resources - impersonation.get(account, set())
                if extra or set(rule["apiGroups"]) != {CORE}:
                    found.append(f"impersonation of {sorted(resources)}: {where}")
                if account == CONTROLLER and rule.get("resourceNames") != ["akuma-catalog-deployer"]:
                    found.append(f"impersonation is not limited to the deployer: {where}")
    accounts = {(d["metadata"]["namespace"], d["metadata"]["name"]) for d in docs if d["kind"] == "ServiceAccount"}
    if accounts != set(COMPONENTS):
        found.append(f"ServiceAccounts differ from the audited ones: {sorted(accounts ^ set(COMPONENTS))}")
    for d in docs:
        if d["kind"] in ("Deployment", "Job"):
            found += pod_findings(d["metadata"]["name"], d["spec"]["template"]["spec"])
    return found


def pod_findings(name, spec):
    """The only Secret a platform Pod may use is the API server's own certificate."""
    used = {v["secret"]["secretName"] for v in spec.get("volumes", []) if "secret" in v}
    used |= {
        s["secret"]["name"] for v in spec.get("volumes", []) for s in v.get("projected", {}).get("sources", []) if "secret" in s
    }
    for container in [*spec.get("initContainers", []), *spec["containers"]]:
        used |= {e["secretRef"]["name"] for e in container.get("envFrom", []) if "secretRef" in e}
        used |= {
            e["valueFrom"]["secretKeyRef"]["name"] for e in container.get("env", []) if "secretKeyRef" in e.get("valueFrom", {})
        }
    expected = {"platform-apiserver-tls"} if name.startswith("platform-apiserver") else set()
    return [] if used == expected else [f"Pod {name} uses Secrets {sorted(used)}, expected {sorted(expected)}"]


def self_test(docs):
    """Widens the rendered chart in ways that must be noticed, so that an all-green audit means something."""
    def edit(kind, name, change):
        def apply(changed):
            change(next(d for d in changed if d["kind"] == kind and d["metadata"]["name"] == name))
        return apply

    def bind(role, account):
        return lambda changed: changed.append({
            "kind": "ClusterRoleBinding", "metadata": {"name": "self-test"}, "roleRef": {"kind": "ClusterRole", "name": role},
            "subjects": [{"kind": "ServiceAccount", "namespace": account[0], "name": account[1]}],
        })

    rule = lambda verbs, resources, group="": {"apiGroups": [group], "resources": resources, "verbs": verbs}
    add = lambda extra: lambda d: d["rules"].append(extra)
    pod = lambda d: d["spec"]["template"]["spec"]
    cases = {
        "gateway bound to cluster-admin": bind("cluster-admin", GATEWAY),
        "gateway reads all Secrets": edit("ClusterRole", "platform-gateway", add(rule(["get"], ["secrets"]))),
        "gateway reads platform-system Secrets": edit("Role", "platform-gateway-sessions", add(rule(["get"], ["secrets"]))),
        "gateway impersonates ServiceAccounts": edit("ClusterRole", "platform-gateway", add(rule(["impersonate"], ["serviceaccounts"]))),
        "gateway impersonates extra fields": edit("ClusterRole", "platform-gateway", add(rule(["impersonate"], ["userextras/scopes"], AUTHN))),
        "every user may read Secrets": edit("ClusterRole", "akuma:self-service", add(rule(["get"], ["secrets"]))),
        "controller impersonates any ServiceAccount": edit("ClusterRole", "platform-controller-catalog", lambda d: d["rules"][-1].pop("resourceNames")),
        "controller binds any role": edit(
            "ClusterRole", "platform-controller", lambda d: next(r for r in d["rules"] if "bind" in r["verbs"]).pop("resourceNames")
        ),
        "preflight reads every ConfigMap": edit("Role", PREFLIGHT[1], lambda d: d["rules"][0].pop("resourceNames")),
        "gateway loses session access": edit("Role", "platform-gateway-sessions", lambda d: d["rules"].clear()),
        "gateway mounts the CA": edit("Deployment", GATEWAY[1], lambda d: pod(d).update(volumes=[{"name": "ca", "secret": {"secretName": "akuma-ca"}}])),
    }
    missed = []
    for name, change in cases.items():
        changed = copy.deepcopy(docs)
        change(changed)
        if not chart_findings(changed):
            missed.append(name)
    assert not missed, f"self-test: the audit did not notice: {missed}"
    return len(cases)


def static():
    docs = render()
    failures = 0
    for row in rows():
        good = allowed_by_chart(docs, row) == row[1]
        failures += not good
        print(f"{'PASS' if good else 'FAIL'} {describe(row)}")
    findings = [f for f in chart_findings(docs) if not f.startswith("matrix: ")]
    for finding in findings:
        print(f"FAIL {finding}")
    if not findings:
        print("PASS chart-wide: no wildcard, escalate, open bind, stray impersonation or Secret use")
    print(f"PASS self-test: {self_test(docs)} deliberately widened charts were noticed" if not failures + len(findings) else "SKIP self-test")
    return failures + len(findings)


# ---- live evaluation -----------------------------------------------------------------------------


def kubectl(*args, stdin=None):
    target = ["--kubeconfig", os.environ["AKUMA_E2E_KUBECONFIG"], "--context", os.environ["AKUMA_E2E_CONTEXT"]]
    return subprocess.run(["kubectl", *target, *args], input=stdin, capture_output=True, text=True, timeout=60)


def ask(row):
    """Returns True or False, or raises when the cluster gave no clear answer."""
    account, _, verb, group, resource, name, namespace = row
    user = f"system:serviceaccount:{account[0]}:{account[1]}"
    resource, _, subresource = resource.partition("/")
    if group in (AUTHN, "*") or (group, resource) in ((CORE, "users"), (CORE, "groups")):
        # `can-i` resolves names through discovery. That turns the virtual core `users` and `groups`
        # into the platform's own users.iam.akuma.io, and drops groups it cannot find, so its answer
        # would be about something else. A SubjectAccessReview puts exactly this question.
        attributes = {"verb": verb, "group": group, "resource": resource, "subresource": subresource}
        review = {
            "apiVersion": "authorization.k8s.io/v1", "kind": "SubjectAccessReview",
            "spec": {"user": user, "groups": groups_of(account), "resourceAttributes": attributes},
        }
        result = kubectl("create", "--validate=ignore", "-f", "-", "-o", "json", stdin=json.dumps(review))
        if result.returncode:
            raise RuntimeError(result.stderr.strip())
        return json.loads(result.stdout)["status"].get("allowed", False)
    what = resource + (f".{group}" if group else "") + (f"/{name}" if name else "")
    args = ["auth", "can-i", verb, what, "--as", user]
    args += [a for g in groups_of(account) for a in ("--as-group", g)]
    args += ["--subresource", subresource] if subresource else []
    # Without --namespace kubectl would ask about "default".
    args += ["--namespace", namespace] if namespace else ["--all-namespaces"]
    result = kubectl(*args)
    answer = result.stdout.strip().split(" ")[0]
    if answer not in ("yes", "no") or "doesn't have a resource type" in result.stderr:
        raise RuntimeError(f"no clear answer: {result.stdout.strip()} {result.stderr.strip()}")
    return answer == "yes"


def live():
    def verdict(row):
        try:
            answer = ask(row)
            return answer == row[1], "" if answer == row[1] else f": the cluster says {'yes' if answer else 'no'}"
        except Exception as error:  # A question without an answer is a failure, not a denial.
            return False, f": {error}"

    matrix = list(live_rows())
    failures = 0
    with ThreadPoolExecutor(8) as pool:
        for row, (good, note) in zip(matrix, pool.map(verdict, matrix)):
            failures += not good
            print(f"{'PASS' if good else 'FAIL'} {describe(row)}{note}")
    result = kubectl("get", "pods", "-n", SYSTEM, "-o", "json")
    pods = json.loads(result.stdout)["items"] if result.returncode == 0 else []
    findings = [f for p in pods for f in pod_findings(p["metadata"]["name"], p["spec"])]
    if not pods:
        findings.append(f"no Pods could be read in {SYSTEM}: {result.stderr.strip()}")
    for finding in findings:
        print(f"FAIL {finding}")
    if not findings:
        print(f"PASS {len(pods)} running Pods in {SYSTEM} use no Secret but the API server certificate")
    return failures + len(findings)


if __name__ == "__main__":
    modes = {"static": static, "live": live}
    if len(sys.argv) != 2 or sys.argv[1] not in modes:
        sys.exit(__doc__)
    count = modes[sys.argv[1]]()
    print(f"== rbac {sys.argv[1]}: {count} failed")
    sys.exit(1 if count else 0)
