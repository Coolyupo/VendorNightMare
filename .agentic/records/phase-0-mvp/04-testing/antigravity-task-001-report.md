# Test Report: Antigravity - task-001

- **Agent**: Antigravity
- **Date**: 2026-12-04
- **Task**: `task-001` (Foundation: Workspace, 8 CRDs `*.akuma.io` + `Session` + CEL, `platform-common`, Dockerfiles, Helm Skeleton, `deploy/dev`)
- **Track / delivery version**: Phase Track (`phase-0-mvp`), uncommitted working tree on repo root (no baseline git commits yet; unrelated `index.html` preserved untouched)
- **Evidence source**: Agent-executed in Windows WSL2 Ubuntu (`rustc 1.100.1`, `cargo 1.100.1`, `CARGO_TARGET_DIR=/tmp/akuma-target`), 2026-12-04

---

## 🧪 Testing Summary

- [x] **Formatting Check**
  - Command run: `CARGO_TARGET_DIR=/tmp/akuma-target cargo fmt --check` (WSL2 Ubuntu)
  - Output: Passed (exit code `0`, zero formatting diffs)
- [x] **Static Analysis (Clippy)**
  - Command run: `CARGO_TARGET_DIR=/tmp/akuma-target cargo clippy --workspace --all-targets -- -D warnings` (WSL2 Ubuntu)
  - Output: Passed across all 5 workspace crates (`platform-api-types`, `platform-common`, `platform-controller`, `platform-apiserver`, `platform-gateway`) with zero warnings (exit code `0`)
- [x] **CRD Generation & Sync Verification (`crdgen`)**
  - Command run: `CARGO_TARGET_DIR=/tmp/akuma-target cargo run -p platform-api-types --bin crdgen -- --out deploy/crds --helm-out deploy/helm/platform-suite/crds` followed by `--check`
  - Output: Passed (exit code `0`); generated and verified 8 CRD YAML files in both `deploy/crds/` and `deploy/helm/platform-suite/crds/`
- [x] **Unit Tests**
  - Command run: `CARGO_TARGET_DIR=/tmp/akuma-target cargo test --workspace` (WSL2 Ubuntu)
  - Output: **18 passed, 0 failed**
    - `platform-api-types` (6 tests): all 8 `*.akuma.io` CRDs serialize cleanly; `User` CEL rules + no `spec.username`; `Group` & `Session` CEL rules (incl. `oldSelf` immutability); `Tenant` drops `spec.namespaces` and includes `podSecurityLevel` + `admins`; `Catalog*` Helm-shaped fields + `x-kubernetes-preserve-unknown-fields: true`; recursive structural-schema check across all 8 CRDs.
    - `platform-common` (12 tests): `identity` naming guards (`akuma:` prefix, `oidc:` reservation, `system:` & `system:masters` hard deny, SHA-256 session token hash, `akuma-catalog-deployer` SA); `password` Argon2id PHC hashing/verification + `akuma-credentials` Secret round-trip & wrong-namespace rejection; `tls` CA & leaf cert issuance, `x509-parser` renewal window checks, simulated concurrent `AlreadyExists` CA bootstrapper race convergence, serving cert reuse, and `DynamicCertResolver` hot-reload.
- [x] **Real-Cluster Integration Tests (`kubectl apply` + live CEL / OpenAPI pattern checks)**
  - Commands run (WSL2 Ubuntu against live cluster via user's kubeconfig):
    - `kubectl apply -f deploy/crds/` → All 8 CRDs applied cleanly (`groups.iam.akuma.io` and `tenants.tenancy.akuma.io` fixed after replacing root `.all()` CEL loops with item-level `pattern` + `maxLength: 63` + `maxItems` to satisfy K8s CEL static cost budget).
    - `kubectl get crd` → All 8 `*.akuma.io` CRDs report `ESTABLISHED: True`.
    - `kubectl apply --dry-run=server -f deploy/dev/seed-alice.yaml` → `Namespace/team-a`, `Tenant/team-a`, `Group/team-a-dev`, `User/alice` all passed server validation.
    - Negative server dry-run (`Group` member `system:masters`) → Rejected by OpenAPI pattern (`should match '^[a-z0-9]([-a-z0-9]*[a-z0-9])?$'`).
    - Negative server dry-run (`User` with `credentialSecretRef.namespace: platform-system`) → Rejected by CEL (`User spec.credentialSecretRef.namespace must be 'akuma-credentials'`).
- [x] **Mock Verification**
  - `InMemorySecretStore` in `crates/platform-common/src/tls.rs` simulates the Kubernetes `409 AlreadyExists` start-up race (D7) and Secret upsert/get lifecycle. Mocks verify unit logic only and do **not** replace real Kubernetes 1.37 cluster acceptance.

## Unrun Checks / Limitations

- **`helm lint deploy/helm/platform-suite` / `helm template`**: Not run — `helm` binary was not found on PATH in WSL2 Ubuntu or Windows PowerShell during this session.
- **`docker build` of `docker/Dockerfile.{rust,controller,gateway}`**: Not run — deferred until image build/push verification on the target cluster environment.
- **Note from live cluster**: `kube-apiserver` emitted a non-blocking warning `Warning: unrecognized format "uint32"` for `Group.status.memberCount` (from `schemars` `u32` mapping); noted for review/follow-up if clean-warning polish is desired.
- **ACPS Status Check**: Ran `node .agentic/bin/acps-status.js phase-0-mvp` — exit code `0`.

---

## 📊 Test Logs & Output

```text
   Compiling platform-api-types v0.1.0 (/mnt/c/Users/User/Desktop/VendorNightmare/crates/platform-api-types)
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.94s
     Running `/tmp/akuma-target/debug/crdgen --out deploy/crds --helm-out deploy/helm/platform-suite/crds`
   Compiling platform-api-types v0.1.0 (/mnt/c/Users/User/Desktop/VendorNightmare/crates/platform-api-types)
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.62s
     Running `/tmp/akuma-target/debug/crdgen --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds`
    Checking platform-api-types v0.1.0 (/mnt/c/Users/User/Desktop/VendorNightmare/crates/platform-api-types)
    Checking platform-common v0.1.0 (/mnt/c/Users/User/Desktop/VendorNightmare/crates/platform-common)
    Checking platform-controller v0.1.0 (/mnt/c/Users/User/Desktop/VendorNightmare/crates/platform-controller)
    Checking platform-apiserver v0.1.0 (/mnt/c/Users/User/Desktop/VendorNightmare/crates/platform-apiserver)
    Checking platform-gateway v0.1.0 (/mnt/c/Users/User/Desktop/VendorNightmare/crates/platform-gateway)
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.73s
    Finished `test` profile [unoptimized + debuginfo] target(s) in 1.19s
     Running unittests src/lib.rs (platform-api-types)
running 6 tests
test tests::group_and_session_crds_have_cel_rules ... ok
test tests::user_crd_enforces_cel_rules_and_no_spec_username ... ok
test tests::tenant_crd_drops_spec_namespaces_and_uses_structured_subjects ... ok
test tests::catalog_crds_have_helm_shaped_fields ... ok
test tests::all_crds_satisfy_structural_schema_types ... ok
test tests::generates_all_eight_akuma_crds ... ok
test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s

     Running unittests src/lib.rs (platform-common)
running 12 tests
test identity::tests::accepts_valid_local_usernames_and_groups ... ok
test identity::tests::builds_catalog_deployer_sa_identity ... ok
test identity::tests::rejects_reserved_and_malformed_identities ... ok
test identity::tests::gateway_impersonation_guard_blocks_system_masters_and_unprefixed_groups ... ok
test identity::tests::session_token_hash_is_64_lowercase_hex_chars ... ok
test password::tests::rejects_empty_password_and_corrupted_phc ... ok
test tls::tests::ca_bootstrapper_converges_on_already_exists_race ... ok
test tls::tests::serving_cert_secret_reuses_valid_cert ... ok
test tls::tests::generates_ca_and_leaf_cert_and_checks_renewal_window ... ok
test tls::tests::dynamic_cert_resolver_hot_reloads_pem ... ok
test password::tests::secret_round_trip_and_namespace_enforcement ... ok
test password::tests::hashes_and_verifies_password_round_trip ... ok
test result: ok. 12 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.73s
```
