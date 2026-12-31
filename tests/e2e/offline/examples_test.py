"""Check the dev-owner example against the structural schema without a cluster."""
import base64
import copy
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
EXAMPLE = ROOT / "deploy/examples/dev-owner.yaml"
TYPES = {"object": dict, "array": list, "string": str, "boolean": bool, "integer": int}


def require(ok, path, message):
    if not ok:
        raise ValueError(f"{path}: {message}")


def validate(value, schema, path):
    if value is None and schema.get("nullable"):
        return
    kind = schema["type"]
    require(type(value) is TYPES[kind], path, f"expected {kind}")
    if "enum" in schema:
        require(value in schema["enum"], path, "not in enum")
    if kind == "object":
        fields = schema.get("properties", {})
        require(set(schema.get("required", [])) <= value.keys(), path, "required fields missing")
        for key, item in value.items():
            field = fields.get(key, schema.get("additionalProperties"))
            require(isinstance(field, dict), f"{path}.{key}", "unknown field")
            validate(item, field, f"{path}.{key}")
    elif kind == "array":
        require(schema.get("minItems", 0) <= len(value) <= schema.get("maxItems", len(value)),
                path, "invalid array length")
        for index, item in enumerate(value):
            validate(item, schema["items"], f"{path}[{index}]")
    elif kind == "string":
        require(schema.get("minLength", 0) <= len(value) <= schema.get("maxLength", len(value)),
                path, "invalid string length")
        if "pattern" in schema:
            require(re.search(schema["pattern"], value) is not None, path, "does not match pattern")


def validate_resource(document, filename):
    crd = yaml.safe_load((ROOT / "deploy/crds" / filename).read_text())
    definition = crd["spec"]
    version, = [entry for entry in definition["versions"]
                if document["apiVersion"] == f"{definition['group']}/{entry['name']}" and entry["served"]]
    require(document["kind"] == definition["names"]["kind"], "kind", "does not match CRD")
    require(set(document) == {"kind", "apiVersion", "metadata", "spec"}, "resource", "unexpected field")
    validate(document["spec"], version["schema"]["openAPIV3Schema"]["properties"]["spec"], "spec")


namespace, tenant, secret, user = yaml.safe_load_all(EXAMPLE.read_text())
assert [doc["kind"] for doc in (namespace, tenant, secret, user)] == ["Namespace", "Tenant", "Secret", "User"]
assert all(doc["metadata"]["name"] == "dev" for doc in (namespace, tenant, user))
assert "namespace" not in user["metadata"] and "namespace" not in tenant["metadata"]
assert namespace["metadata"]["labels"]["tenancy.akuma.io/tenant"] == "dev"
assert tenant["spec"]["admins"] == [{"kind": "User", "name": "dev"}]
assert not tenant["spec"].get("members") and not tenant["spec"].get("viewers")
assert tenant["spec"]["podSecurityLevel"] == "baseline" and tenant["spec"]["networkIsolation"] is True
assert secret["metadata"]["namespace"] == "akuma-credentials" and secret["metadata"]["name"] == "user-dev"
assert user["spec"]["credentialSecretRef"] == {"namespace": "akuma-credentials", "name": "user-dev"}
assert user["spec"].get("groups", []) == [] and not user["spec"].get("disabled", False)
assert secret["metadata"]["labels"] == {"app.kubernetes.io/managed-by": "akuma", "iam.akuma.io/user": "dev"}
assert set(secret) == {"apiVersion", "kind", "metadata", "data", "type"}
assert secret["type"] == "akuma.io/credentials" and set(secret["data"]) == {"password-hash"}
assert base64.b64decode(secret["data"]["password-hash"], validate=True).startswith(b"$argon2id$")
validate_resource(tenant, "tenancy.akuma.io_tenants.yaml")
validate_resource(user, "iam.akuma.io_users.yaml")
print("PASS dev-owner schema, namespace isolation and hashed-only Secret")

for key, change in [("unknownField", True), ("networkIsolation", "true"), ("podSecurityLevel", "privileged"),
                    ("admins", [{"kind": "User", "name": "BadName"}]), ("admins", [{"kind": "User"}])]:
    broken = copy.deepcopy(tenant)
    broken["spec"][key] = change
    try:
        validate_resource(broken, "tenancy.akuma.io_tenants.yaml")
    except ValueError:
        continue
    raise AssertionError(f"invalid {key} accepted")
print("PASS schema check rejects unknown fields, wrong types, enums, patterns and missing required fields")
