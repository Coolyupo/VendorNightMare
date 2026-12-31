"""The runner must refuse every cluster it was not explicitly given, and every cluster that is not fresh."""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

RUN = str(Path(__file__).resolve().parents[1] / "run.sh")
FAKE = """#!/usr/bin/env python3
import json, os, sys
name, args = os.path.basename(sys.argv[0]), sys.argv[1:]
with open(os.environ["FAKE_LOG"], "a") as log:
    log.write(json.dumps([name, *args]) + "\\n")
if name != "kubectl":
    sys.exit(f"fake {name} stops here")
world = json.loads(os.environ["FAKE_WORLD"])
rest = args[4:]
names = lambda key: print(json.dumps({"items": [{"metadata": {"name": n}} for n in world[key]]}))
if rest[0] == "version":
    print(json.dumps({"serverVersion": {"major": "1", "minor": world["minor"], "gitVersion": "v1." + world["minor"] + ".0"}}))
elif rest[0] == "get" and rest[1] in world:
    names(rest[1])
else:
    sys.exit("unexpected kubectl call")
"""
FRESH = {
    "minor": "37", "namespaces": ["default", "kube-system", "kube-public", "kube-node-lease", "local-path-storage"],
    "customresourcedefinitions": [], "daemonsets": ["kube-proxy", "kindnet"],
}
problems = 0

with tempfile.TemporaryDirectory() as directory:
    tools, log, config = Path(directory, "bin"), Path(directory, "log"), Path(directory, "config")
    tools.mkdir()
    config.write_text("{}")
    for tool in ("kubectl", "helm", "kind", "docker"):
        Path(tools, tool).write_text(FAKE)
        Path(tools, tool).chmod(0o755)
    base = {k: v for k, v in os.environ.items() if not k.startswith("AKUMA_E2E_")}
    base |= {
        "PATH": f"{tools}:{os.environ['PATH']}", "FAKE_LOG": str(log), "AKUMA_E2E_STATE": str(Path(directory, "state")),
        # What a developer's shell may well have: it must never be used.
        "KUBECONFIG": str(config),
    }
    given = {"AKUMA_E2E_KUBECONFIG": str(config), "AKUMA_E2E_CONTEXT": "test", "AKUMA_E2E_DISPOSABLE": "test"}

    def case(name, command, env, code, text, world=FRESH, calls=()):
        """`calls` lists the only tools that may have been started."""
        global problems
        log.write_text("")
        result = subprocess.run(
            ["bash", RUN, command], env={**base, "FAKE_WORLD": json.dumps(world), **env}, capture_output=True, text=True, timeout=60
        )
        made = [json.loads(line) for line in log.read_text().splitlines()]
        good = (
            result.returncode == code and text in result.stdout + result.stderr and {c[0] for c in made} == set(calls)
            and all(c[1:5] == ["--kubeconfig", str(config), "--context", "test"] and c[5] in ("version", "get") for c in made if c[0] == "kubectl")
        )
        problems += not good
        print(f"{'PASS' if good else 'FAIL'} {name}{'' if good else f': exit {result.returncode}, {made}, {result.stdout}{result.stderr}'}")
        return made

    case("no cluster named: KUBECONFIG is ignored", "install", {}, 2, "set AKUMA_E2E_KUBECONFIG")
    case("no context named", "install", {**given, "AKUMA_E2E_CONTEXT": ""}, 2, "set AKUMA_E2E_CONTEXT")
    case("not confirmed as disposable", "install", {**given, "AKUMA_E2E_DISPOSABLE": ""}, 2, "set AKUMA_E2E_DISPOSABLE")
    case("another context confirmed as disposable", "all", {**given, "AKUMA_E2E_DISPOSABLE": "other"}, 1, "set AKUMA_E2E_DISPOSABLE")
    for name, change, text in [
        ("Kubernetes 1.36", {"minor": "36"}, "Kubernetes 1.37 or 1.38 is required"),
        ("Kubernetes 1.39", {"minor": "39"}, "Kubernetes 1.37 or 1.38 is required"),
        ("a cluster in use", {"namespaces": [*FRESH["namespaces"], "production"]}, "not fresh, it has namespaces: production"),
        ("leftover CRDs", {"customresourcedefinitions": ["users.iam.akuma.io"]}, "not fresh, it has CRDs"),
        ("a CNI without NetworkPolicy", {"daemonsets": ["kube-proxy", "kube-flannel-ds"]}, "no CNI known to enforce NetworkPolicy"),
    ]:
        case(f"install refuses {name}", "install", given, 1, text, {**FRESH, **change}, {"kubectl"})
    for command in ("rbac", "tenants", "gateway", "browser", "catalog"):
        case(f"{command} needs an installation by this runner", command, given, 1, "no installation is recorded")
    case("cluster-down needs a cluster of this runner", "cluster-down", {}, 2, "no cluster created by this runner")
    case("images needs a cluster of this runner", "images", {}, 2, "only loads into the cluster made by cluster-up")
    case("an unknown command", "instal", given, 2, "unknown command")

    chart = str(Path(RUN).parents[2] / "deploy/helm/platform-suite")
    for minor in ("37", "38", "38+"):
        made = case(f"Kubernetes 1.{minor} reaches one helm install and reports its failure",
                    "install", given, 1, "exit 1: fake helm stops here",
                    {**FRESH, "minor": minor}, calls={"kubectl", "helm"})
        installs = [c for c in made if c[0] == "helm"]
        good = (len(installs) == 1
                and installs[0][1:7] == ["install", "platform-suite", chart, "-n", "platform-system", "--create-namespace"]
                and installs[0][-4:] == ["--kubeconfig", str(config), "--kube-context", "test"]
                and "gateway.allowedOrigins[0]=https://localhost:9443" in installs[0]
                and "preflight.image.tag=1.38.0" in installs[0])
        problems += not good
        print(f"{'PASS' if good else 'FAIL'} the helm command is the documented one for 1.{minor}{'' if good else f': {installs}'}")

print(f"== guards: {problems} failed")
sys.exit(1 if problems else 0)
