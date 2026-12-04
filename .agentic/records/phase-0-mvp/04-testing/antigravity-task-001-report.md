# Test Report: Antigravity - task-001 (Round 2 — Post Review Fixes)

- **Agent**: Antigravity
- **Date**: 2026-12-04
- **Task**: `task-001` (Foundation: Workspace, 8 CRDs `*.akuma.io` + `Session` + CEL, `platform-common`, Dockerfiles, Helm Skeleton, `deploy/dev`)
- **Track / delivery version**: Phase Track (`phase-0-mvp`), Round-2 fixes on top of Round-1 reviewed baseline commit `4817fd1` (unrelated root `index.html` preserved untouched and excluded from git)
- **Evidence source**: Agent-executed in Windows WSL2 Ubuntu (`rustc 1.100.1`, `cargo 1.100.1`, `CARGO_TARGET_DIR=/tmp/akuma-target`, `kubectl` Client `v1.37.3` / Server `v1.37.2`, `helm v4.3.2`), 2026-12-04

---

## 🔧 Resolution Summary for Claude's Round-1 Review (`REQUEST_CHANGES`)

| Finding | Resolution |
| :--- | :--- |
| **M1** (Major) | `crates/platform-common/src/tls.rs`: Added `serving_cert_is_valid_for()` checking issuer DN + cryptographic signature against CA public key (`x509-parser` `verify` feature), full DNS SAN coverage, and renewal window before reusing leaf Secrets. Added unit tests `serving_cert_reissues_when_ca_changes` & `serving_cert_reissues_when_dns_sans_change`. |
| **M2** (Major) | `deploy/helm/platform-suite/templates/common/namespaces.yaml`: Stopped templating `platform-system`, added `fail` guard requiring `.Release.Namespace == "platform-system"`, annotated `akuma-credentials` with `helm.sh/resource-policy: keep`, replaced `.gitkeep` with `_placeholder.tpl` (Helm 4 lint requirement), and documented `task-006` controller ownership of `platform-system` PSA `restricted` labels in `spec.md`, `task-001`, and `task-006`. |
| **m1** | Added `size(self.metadata.name) <= 63` to `User`, `Group`, and `Tenant` CEL rules + unit & live-cluster negative test. |
| **m2** | Changed `GroupStatus.member_count` (`i32`), `CatalogSourceStatus.template_count` (`i32`), and `CatalogSourceSpec.sync_interval_seconds` (`i64`) with `#[schemars(range(min = ...))]`; verified zero `unrecognized format` warnings on live `kubectl apply`. |
| **m3** | Implemented redacting `fmt::Debug` on `PasswordChangeSpec`, `CaBundle`, and `ServingCert` + unit tests verifying no secret leakage. |
| **m4** | Aligned `spec.md` §2.4 `Tenant.spec` (`defaultQuota`, `defaultLimitRange`) with `crates/platform-api-types/src/tenancy.rs`. |
| **m5** | Removed ignored hard-coded knobs from `deploy/helm/platform-suite/values.yaml` and `admin-rbac.yaml`; documented them as fixed Phase 0 constants. |
| **m6** | Updated `docker/Dockerfile.controller` to download pinned Helm `v4.3.2` in a separate `helm-fetcher` stage with verified official SHA-256 (`amd64`/`arm64`) and copy only `/usr/local/bin/helm` into runtime (no `curl`/`tar` in runtime). |
| **m7** | Added `.dockerignore` excluding `.git/`, `.agentic/`, `target/`, `deploy/`, secrets, and `index.html`. |
| **m8** | Fixed `deploy/dev/dev-setup.sh apply-crds` to wait on all 8 explicit CRD names, and added `seed-password` CLI + `dev-setup.sh set-password <username> <password>`. |
| **m9** | Replaced report log with fresh observed Round-2 output matching exact current test names and recorded live `kubectl version` (`v1.37.2`) & `helm version` (`v4.3.2`). |
| **m10** | Committed Round-1 reviewed tree at `4817fd1` before applying Round-2 fixes; bumped `Cargo.toml` `rust-version` and Dockerfiles from `1.95` to `1.97` (verified on `1.97` & `1.100`). |
| **m11** | Added `format: date-time` to `Session.spec.expiresAt` + unit & live-cluster negative test. |
| **Nits** | `tls.rs`: set CA `BasicConstraints::Constrained(0)` and removed `KeyEncipherment` from ECDSA leaf `key_usages`. |

---

## 🧪 Testing Summary

- [x] **Formatting Check**: `CARGO_TARGET_DIR=/tmp/akuma-target cargo fmt --check` → exit `0`
- [x] **Static Analysis**: `CARGO_TARGET_DIR=/tmp/akuma-target cargo clippy --workspace --all-targets -- -D warnings` → exit `0` (0 warnings across all 5 crates)
- [x] **CRD Generation & Sync**: `crdgen --out deploy/crds --helm-out deploy/helm/platform-suite/crds` & `--check` → exit `0`
- [x] **Unit Tests**: `CARGO_TARGET_DIR=/tmp/akuma-target cargo test --workspace` → **23 passed, 0 failed** (8 `platform-api-types` + 15 `platform-common`)
- [x] **Helm 4 Validation (`helm v4.3.2`)**:
  - `helm lint deploy/helm/platform-suite -n platform-system` → `1 chart(s) linted, 0 chart(s) failed` (exit `0`)
  - `helm template platform-suite deploy/helm/platform-suite -n platform-system` → renders ONLY `Namespace/akuma-credentials` (`helm.sh/resource-policy: keep`) and `ClusterRoleBinding/akuma-platform-admins` (`akuma:admins`)
  - `helm template platform-suite deploy/helm/platform-suite -n wrong-ns` → fails with clear `platform-system` namespace error guard
  - `helm install --dry-run=server platform-suite ./deploy/helm/platform-suite -n platform-system --create-namespace` → `STATUS: pending-install`, `DESCRIPTION: Dry run complete` (exit `0`)
- [x] **Real-Cluster Kubernetes Validation (Client `v1.37.3` / Server `v1.37.2`)**:
  - `kubectl apply -f deploy/crds/` → all 8 `*.akuma.io` CRDs applied/configured with **zero warnings** and `ESTABLISHED: True`
  - `kubectl apply --dry-run=server -f deploy/dev/seed-alice.yaml` → all 4 resources valid
  - Live negative tests (server dry-run):
    - 64-char `User` name → rejected by CEL (`User metadata.name must be a valid DNS label (1-63 chars, lowercase alphanumeric and '-')`)
    - `Session.spec.expiresAt: "not-a-timestamp"` → rejected (`spec.expiresAt in body must be of type date-time`)
    - `Group` member `system:masters` → rejected by OpenAPI `pattern`
    - `User.spec.credentialSecretRef.namespace: platform-system` → rejected by CEL
- [x] **CLI Smoke Test**: `echo -n testpass | cargo run --quiet -p platform-common --bin seed-password -- alice --password-stdin` → emitted valid `akuma-credentials/user-alice` Secret (`type: akuma.io/credentials`, base64 Argon2id PHC)
- [x] **Mock Verification**: `InMemorySecretStore` in `crates/platform-common/src/tls.rs` deterministically tests `AlreadyExists` race, valid leaf reuse, CA rotation reissuance, and SAN expansion reissuance (unit-level only; does not substitute for live controller acceptance in `task-006`).

## Unrun Checks / Limitations

- **`docker build` of `docker/Dockerfile.{rust,controller,gateway}`**: Not executed in this session (Docker CLI exists in WSL2, but full multi-stage base image builds are deferred to image build / `task-006`+ integration).
- **Live `helm install` & `helm uninstall` mutation**: Verified via `helm install --dry-run=server` to avoid mutating the user's cluster state outside CRD installation; full install/uninstall cycle will be verified during user acceptance.

---

## 📊 Fresh Round-2 Test Logs & Output

```text
=== Rust (WSL2 Ubuntu, rustc 1.100.1, CARGO_TARGET_DIR=/tmp/akuma-target) ===
   Compiling platform-api-types v0.1.0 (/mnt/c/Users/User/Desktop/VendorNightmare/crates/platform-api-types)
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 2.82s
     Running `/tmp/akuma-target/debug/crdgen --out deploy/crds --helm-out deploy/helm/platform-suite/crds`
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.16s
     Running `/tmp/akuma-target/debug/crdgen --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds`
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.56s  # cargo clippy --workspace --all-targets -- -D warnings
    Finished `test` profile [unoptimized + debuginfo] target(s) in 2.27s

running 8 tests (platform-api-types)
test tests::password_change_spec_debug_redacts_secrets ... ok
test tests::group_and_session_crds_have_cel_and_schema_bounds ... ok
test tests::user_crd_enforces_cel_rules_and_no_spec_username ... ok
test tests::tenant_crd_drops_spec_namespaces_and_uses_bounded_structured_subjects ... ok
test tests::catalog_crds_have_helm_shaped_fields ... ok
test tests::user_group_tenant_enforce_63_char_cap_and_session_datetime_format ... ok
test tests::all_crds_satisfy_structural_schema_types ... ok
test tests::generates_all_eight_akuma_crds ... ok
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s

running 15 tests (platform-common)
test identity::tests::accepts_valid_local_usernames_and_groups ... ok
test identity::tests::builds_catalog_deployer_sa_identity ... ok
test identity::tests::rejects_reserved_and_malformed_identities ... ok
test identity::tests::session_token_hash_is_64_lowercase_hex_chars ... ok
test identity::tests::gateway_impersonation_guard_blocks_system_masters_and_unprefixed_groups ... ok
test password::tests::rejects_empty_password_and_corrupted_phc ... ok
test tls::tests::ca_bootstrapper_converges_on_already_exists_race ... ok
test tls::tests::debug_redacts_private_keys ... ok
test tls::tests::dynamic_cert_resolver_hot_reloads_pem ... ok
test tls::tests::generates_ca_and_leaf_cert_and_checks_renewal_window ... ok
test tls::tests::serving_cert_secret_reuses_valid_cert ... ok
test tls::tests::serving_cert_reissues_when_ca_changes ... ok
test tls::tests::serving_cert_reissues_when_dns_sans_change ... ok
test password::tests::secret_round_trip_and_namespace_enforcement ... ok
test password::tests::hashes_and_verifies_password_round_trip ... ok
test result: ok. 15 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.77s

=== Helm v4.3.2 & Live K8s Server v1.37.2 ===
==> Linting deploy/helm/platform-suite
[INFO] Chart.yaml: icon is recommended
1 chart(s) linted, 0 chart(s) failed

customresourcedefinition.apiextensions.k8s.io/catalogreleases.catalog.akuma.io unchanged
customresourcedefinition.apiextensions.k8s.io/catalogsources.catalog.akuma.io configured
customresourcedefinition.apiextensions.k8s.io/catalogtemplates.catalog.akuma.io unchanged
customresourcedefinition.apiextensions.k8s.io/userpreferences.console.akuma.io unchanged
customresourcedefinition.apiextensions.k8s.io/groups.iam.akuma.io configured
customresourcedefinition.apiextensions.k8s.io/sessions.iam.akuma.io configured
customresourcedefinition.apiextensions.k8s.io/users.iam.akuma.io configured
customresourcedefinition.apiextensions.k8s.io/tenants.tenancy.akuma.io configured

helm install --dry-run=server platform-suite ./deploy/helm/platform-suite -n platform-system --create-namespace
STATUS: pending-install / DESCRIPTION: Dry run complete
```
