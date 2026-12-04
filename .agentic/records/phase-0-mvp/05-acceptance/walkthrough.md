# Walkthrough & Acceptance: Antigravity - task-001

- **Agent**: Antigravity
- **Date**: 2026-12-04
- **Task**: `task-001` — Foundation (Workspace, 8 CRDs `*.akuma.io` + `Session`, `platform-common`, Dockerfiles, Helm Skeleton, `deploy/dev`)
- **Track**: Phase Track (`phase-0-mvp`)
- **Delivery / card version**: Commit `fa64a6b` (Claude Round-2 Code Review `APPROVED`) / Acceptance Card `v1`

---

## 🚀 Accomplishments & Changes

Completed the shared Stage 1 foundation unlocking parallel implementation of `task-002`, `task-003`, and `task-006`:
1. **Rust Workspace & Skeletons (D4)**: Pre-registered all 5 workspace crates (`platform-api-types`, `platform-common`, `platform-controller`, `platform-apiserver`, `platform-gateway`) and `[workspace.dependencies]` (Rust `1.97`, `kube 5.2`, `k8s-openapi 0.29` with `v1_37`) so downstream tasks never conflict on root `Cargo.toml`.
2. **8 `*.akuma.io/v1alpha1` CRDs + `crdgen`**: `User` (canonical `metadata.name`, CEL 63-char cap, `akuma-credentials` lock), `Group` (item pattern/maxLength/maxItems bounds), `Session` (64-char hex SHA-256 name, immutable `username`, `date-time` `expiresAt`), `Tenant` (label-driven membership, structured `Subject`, `podSecurityLevel`), `UserPreference`, and Helm-shaped `CatalogSource`/`CatalogTemplate`/`CatalogRelease` (`x-kubernetes-preserve-unknown-fields: true` on `valuesSchema`/`values`, zero `uint*` warnings).
3. **`platform-common` Core Modules**:
   - `identity`: `akuma:` group prefix, `oidc:` reservation, `system:` / `system:masters` hard deny, SHA-256 session hash, `akuma-catalog-deployer` SA helper.
   - `password`: shared Argon2id PHC hashing/verification + `akuma-credentials` Secret builder/extractor, plus `seed-password` dev CLI.
   - `tls`: race-safe (`AlreadyExists` fallback) self-built CA bootstrapper (`platform-system/akuma-ca`, pathlen 0, 10y CA / 90d leaf / 30d renewal), cryptographic CA signature + SAN verification before leaf reuse (`M1`), `APIService` `caBundle` injector, `DynamicCertResolver` hot reloader, and redacting `Debug`.
4. **Packaging & Dev Tooling (C6, M2, m6–m8)**:
   - Multi-stage Dockerfiles (`Dockerfile.rust`, `Dockerfile.controller` with checksum-verified Helm `v4.3.2` in a separate `helm-fetcher` stage, `Dockerfile.gateway` with `web/dist` stage) and `.dockerignore`.
   - Unified Helm chart skeleton `deploy/helm/platform-suite/` enforcing `.Release.Namespace == "platform-system"`, keeping `Namespace/akuma-credentials` via `helm.sh/resource-policy: keep`, binding `akuma:admins` to `cluster-admin`, and providing per-component template directories (`_placeholder.tpl`).
   - WSL2 `deploy/dev/` (`kind-config.yaml`, `seed-alice.yaml`, `dev-setup.sh` with explicit 8-CRD wait and `set-password`).

### Key Files
- [Cargo.toml](file:///c:/Users/User/Desktop/VendorNightmare/Cargo.toml), [.gitignore](file:///c:/Users/User/Desktop/VendorNightmare/.gitignore), [.dockerignore](file:///c:/Users/User/Desktop/VendorNightmare/.dockerignore)
- [crates/platform-api-types](file:///c:/Users/User/Desktop/VendorNightmare/crates/platform-api-types/src/lib.rs) & generated CRDs in `deploy/crds/` + `deploy/helm/platform-suite/crds/`
- [crates/platform-common](file:///c:/Users/User/Desktop/VendorNightmare/crates/platform-common/src/lib.rs) (`identity.rs`, `password.rs`, `tls.rs`, `k8s.rs`, `tracing_init.rs`, `src/bin/seed-password.rs`)
- [deploy/helm/platform-suite](file:///c:/Users/User/Desktop/VendorNightmare/deploy/helm/platform-suite/Chart.yaml) & [docker/](file:///c:/Users/User/Desktop/VendorNightmare/docker/Dockerfile.controller)
- [deploy/dev/dev-setup.sh](file:///c:/Users/User/Desktop/VendorNightmare/deploy/dev/dev-setup.sh)

---

## ⚙️ How to Manually Verify

These exact 4 checks correspond 1:1 to [task-001-acceptance-card.md](task-001-acceptance-card.md):

1. **Workspace Tests & Disk CRD Sync**:
   ```bash
   export CARGO_TARGET_DIR=/tmp/akuma-target
   cargo test --locked --workspace
   cargo run -p platform-api-types --bin crdgen -- --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds
   ```
   Verify 23 tests pass (8 `platform-api-types` + 15 `platform-common`) and all 8 `.yaml` files in `deploy/crds/` match `deploy/helm/platform-suite/crds/` on disk.
2. **Apply All 8 CRDs on Your Live K8s 1.37 Cluster**:
   ```bash
   ./deploy/dev/dev-setup.sh apply-crds
   ```
   Verify zero `unrecognized format` warnings and all 8 `*.akuma.io` CRDs reach `condition=Established`.
3. **Verify Live Valid & Invalid Objects (Server Dry-Run)**:
   ```bash
   kubectl apply --dry-run=server -f deploy/dev/seed-alice.yaml
   echo '{"apiVersion":"iam.akuma.io/v1alpha1","kind":"User","metadata":{"name":"bob"},"spec":{"credentialSecretRef":{"namespace":"platform-system","name":"user-bob"}}}' | kubectl apply --dry-run=server -f -
   ```
   Verify `seed-alice.yaml` validates all 4 resources, while the invalid `User` is rejected by CEL (`must be 'akuma-credentials'`).
4. **Verify Helm 4 Chart Lint & Namespace Safety**:
   ```bash
   helm lint deploy/helm/platform-suite -n platform-system
   helm install --dry-run=server platform-suite ./deploy/helm/platform-suite -n platform-system --create-namespace
   ```
   Verify `0 chart(s) failed`, `Dry run complete`, `Namespace/akuma-credentials` has `helm.sh/resource-policy: keep`, `ClusterRoleBinding/akuma-platform-admins` binds `akuma:admins`, and `Namespace/platform-system` is NOT templated.

---

## Known Limitations & Follow-Up Notes

- **`docker build` not yet executed**: Multi-stage Docker image builds (including the `helm-fetcher` SHA-256 verification step in `Dockerfile.controller`) have not yet been run; the first `docker build` fails closed on any checksum mismatch.
- **Dev `set-password` before `helm install` (`r2-m1`, non-blocking)**: If `./deploy/dev/dev-setup.sh set-password` creates `akuma-credentials` before `helm install` runs, adopt it for Helm with `kubectl label ns akuma-credentials app.kubernetes.io/managed-by=Helm && kubectl annotate ns akuma-credentials meta.helm.sh/release-name=platform-suite meta.helm.sh/release-namespace=platform-system` (or update `dev-setup.sh` in `task-007`).
- **Helm Reinstall & Lint Usage (`r2-m2`)**: Always pass `-n platform-system` to `helm lint`/`helm template`, and reuse the same release name (`platform-suite`) when reinstalling after `helm uninstall` (because `akuma-credentials` is kept).
- **Optional TLS nit (`r2-nit`)**: `parse_certified_key` can additionally assert `CertifiedKey::keys_match()` in a future pass.
- **Contract Amendments for User Confirmation** (noted by Claude): `spec.md` §Phase Goals (controller in `task-006` reconciles `pod-security.kubernetes.io/enforce: restricted` onto `platform-system`), `spec.md` §2.4 (`Tenant.spec` `defaultQuota`/`defaultLimitRange` shapes), and `task-006` AC1.
- **Unrelated File Preserved**: Root `index.html` remains untouched and untracked by Git.

---

## User Acceptance Record

- **Status**: `USER VERIFIED / DONE` (2026-12-04 — User verified all 4 items of `task-001-acceptance-card.md` v1 on commit `fa64a6b`: "1. 看到的是8+15, 通過; 2. ok; 3,4 都通過; 驗收ok")
- **Acceptance card**: [task-001-acceptance-card.md](task-001-acceptance-card.md)
- **Sign-off**: [sign-off.md](../03-approval/sign-off.md) (sole source of gate checkboxes)
