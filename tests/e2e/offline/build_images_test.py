"""Exercise image construction with fake tools and an unrelated working directory."""
import json
import os
import shlex
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / "deploy/gcp/build-images.sh"
REGISTRY = "asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma"
COMPONENTS = (
    ("controller", "Dockerfile.controller", []),
    ("apiserver", "Dockerfile.rust", ["--build-arg", "BIN=platform-apiserver"]),
    ("gateway", "Dockerfile.gateway", ["--build-arg", "BUILD_WEB=true"]),
)
FAKE = """#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
tool = Path(sys.argv[0]).name
args = sys.argv[1:]
with open(os.environ["FAKE_LOG"], "a") as log:
    log.write(json.dumps([tool, *args]) + "\\n")
if tool != "docker" or args[:1] != ["build"]:
    sys.exit(98)
sys.exit(17 if os.environ.get("FAIL_IMAGE") in args else 0)
"""


def expected_build(root, registry, tag, component):
    name, filename, args = component
    return ["docker", "build", "--file", str(root / "docker" / filename),
            "--tag", f"{registry}/platform-{name}:{tag}", *args, str(root)]


def check_output(stdout, root, registry, tag, components):
    lines = [shlex.split(line) for line in stdout.splitlines() if line.strip()]
    assert lines[:-1] == [["docker", "push", f"{registry}/platform-{name}:{tag}"] for name, *_ in components]
    helm = ["helm", "upgrade", "--install", "platform-suite", str(root / "deploy/helm/platform-suite"),
            "-n", "platform-system", "--create-namespace"]
    for name, *_ in components:
        helm += ["--set-string", f"{name}.image.repository={registry}/platform-{name}",
                 "--set-string", f"{name}.image.tag={tag}", "--set", f"{name}.image.pullPolicy=Always"]
    assert lines[-1] == helm


with tempfile.TemporaryDirectory(prefix="akuma-build-test-") as directory:
    work = Path(directory)
    fake_bin = work / "bin"
    fake_bin.mkdir()
    log = work / "calls"
    for tool in ("docker", "gcloud", "helm"):
        fake = fake_bin / tool
        fake.write_text(FAKE)
        fake.chmod(0o755)

    def run(*args, script=SCRIPT, fail_image=""):
        log.write_text("")
        env = {**os.environ, "PATH": f"{fake_bin}:{os.environ['PATH']}",
               "FAKE_LOG": str(log), "FAIL_IMAGE": fail_image}
        result = subprocess.run(["bash", str(script), *args], cwd=work, env=env,
                                capture_output=True, text=True, timeout=15)
        return result, [json.loads(line) for line in log.read_text().splitlines()]

    result, calls = run()
    assert result.returncode == 0, result.stderr
    assert calls == [expected_build(ROOT, REGISTRY, "dev", c) for c in COMPONENTS]
    check_output(result.stdout, ROOT, REGISTRY, "dev", COMPONENTS)
    print("PASS all three default builds from another directory, Console build arg and printed commands")

    copied_root = work / "checkout with spaces"
    copied = copied_root / "deploy/gcp/build-images.sh"
    copied.parent.mkdir(parents=True)
    copied.write_bytes(SCRIPT.read_bytes())
    override = "registry.example:5000/team/demo"
    chosen = COMPONENTS[2:]
    result, calls = run("--registry", override + "//", "--tag", "001", "gateway", "gateway", script=copied)
    assert result.returncode == 0, result.stderr
    assert calls == [expected_build(copied_root, override, "001", c) for c in chosen]
    check_output(result.stdout, copied_root, override, "001", chosen)
    print("PASS overrides with string tag, repeated component and checkout path with spaces")

    result, calls = run("gateway", "controller")
    assert result.returncode == 0, result.stderr
    assert calls == [expected_build(ROOT, REGISTRY, "dev", c) for c in (COMPONENTS[0], COMPONENTS[2])]
    check_output(result.stdout, ROOT, REGISTRY, "dev", (COMPONENTS[0], COMPONENTS[2]))
    print("PASS partial selection uses fixed build order")

    image = f"{REGISTRY}/platform-apiserver:dev"
    result, calls = run(fail_image=image)
    assert result.returncode == 1 and "apiserver" in result.stderr and image in result.stderr
    assert calls == [expected_build(ROOT, REGISTRY, "dev", c) for c in COMPONENTS[:2]]
    assert "docker push" not in result.stdout and "helm upgrade" not in result.stdout
    print("PASS failure stops before the third build and emits no follow-up commands")

    result, calls = run("--help")
    assert result.returncode == 0 and "Usage:" in result.stdout and not calls
    for bad_args in (("gateway", "unknown"), ("--unknown",), ("--registry",), ("--tag", "--help"),
                     ("--tag", " "), ("--tag", ""), ("--registry", "/")):
        result, calls = run(*bad_args)
        assert result.returncode == 2 and "error:" in result.stderr and not calls, (bad_args, result)
    print("PASS help and argument validation run no external tools")
