# Implementation Plan: Antigravity - task-001 / Foundation, 8 CRDs (`*.akuma.io` + `Session`), `platform-common`, Dockerfiles & Helm Skeleton

- **Drafted by**: Antigravity
- **Date / Version**: 2026-12-04 / v3（完整納入 Claude 審查建議 C1–C6、S1–S10、D2/D4/D7、4b 與使用者 2026-12-04 裁決）
- **Phase**: `phase-0-mvp`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`)
- **Task**: [task-001-foundation-and-crds.md](../../../phases/phase-0-mvp/tasks/task-001-foundation-and-crds.md)
- **Status**: `APPROVED`（使用者於 2026-12-04 核可並指派 Antigravity 實作、Claude 審查；詳見 `../03-approval/sign-off.md`）

---

## 🎯 Goal Summary

建立 `phase-0-mvp` 完整共享地基，一次性解除後續 `task-002`、`task-003`、`task-006` 並行開發阻塞：
1. 註冊全部 5 個 Rust workspace members 與 `[workspace.dependencies]`（**D4**），避免後續跨任務爭搶根 `Cargo.toml`。
2. 定義全部 8 種 `*.akuma.io/v1alpha1` CRD（含 `Session` — **C3**、Helm-shaped Catalog 欄位 — **4b**、結構化 `Subject` 與去重 `User.metadata.name` — **C1/C2**、CRD CEL `x-kubernetes-validations` — **D2**）與 `crdgen`。
3. 實作 `platform-common`：共享 `identity` 命名守衛（`akuma:` 群組前綴、`oidc:` 保留前綴、`system:` 禁令 — **C1**）、`password` Argon2id PHC 與 `akuma-credentials` Secret 模組（**C3/S6**）、 race-safe 自建 CA bootstrapper（10 年 CA、`create-if-absent`、`caBundle` 注入與 leaf 憑證熱重載 — **D7**）、`tracing` 與 K8s client builder。
4. 建立多階段 Dockerfiles（`platform-controller` 映像內嵌固定版本 `helm` — **4b**、`platform-gateway` 預留 `web/dist` — **C6**）、統一 Helm Chart 骨架 `deploy/helm/platform-suite/`（含 per-component 目錄與 `akuma:admins` 基礎設定 — **C6**）、WSL2 適用之 `kind`/`kubeadm` 1.37 開發腳本與 `.gitignore`。

## 🛠️ Architecture & Files to Change

- `[NEW] .gitignore`
- `[NEW] Cargo.toml`、`Cargo.lock`
- `[NEW] crates/platform-api-types/**`（8 種 CRD + CEL 驗證 + `crdgen`）
- `[NEW] crates/platform-common/**`（`tracing`、`k8s`、`identity`、`password`、`tls`）
- `[NEW] crates/platform-controller/{Cargo.toml,src/main.rs}`（骨架，供 `task-006`）
- `[NEW] crates/platform-apiserver/{Cargo.toml,src/main.rs}`（骨架，供 `task-002`）
- `[NEW] crates/platform-gateway/{Cargo.toml,src/main.rs}`（骨架，供 `task-003`）
- `[NEW] deploy/crds/*.yaml`（8 份 CRD YAML）
- `[NEW] docker/{Dockerfile.rust,Dockerfile.controller,Dockerfile.gateway}`
- `[NEW] deploy/helm/platform-suite/{Chart.yaml,values.yaml,crds/*.yaml,templates/common/**,templates/{controller,apiserver,gateway,catalog}/.gitkeep}`
- `[NEW] deploy/dev/{kind-config.yaml,seed-alice.yaml,dev-setup.sh}`

## 🔗 Interface & Mock Strategy

- **Contract Reference**: `.agentic/phases/phase-0-mvp/spec.md` (`v3`)
- **Mocks to write**: 單元測試覆蓋全部 8 種 CRD 序列化與 CEL 規則檢查、`platform-common::password` Argon2id 雜湊/驗證/Secret 建構、`platform-common::identity` 邊界與 `system:` 攔截、`platform-common::tls` CA/leaf 憑證簽發、過期續簽判斷與並發 `AlreadyExists` 競態模擬。

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] 建立 `.gitignore` 與根目錄 `Cargo.toml`（註冊 5 個 crate 成員與 `[workspace.dependencies]`，`k8s-openapi` 使用 crates.io 最新支援版本如 `v1_36`，完整相容 K8s 1.37 叢集）。
2. [ ] 實作 `crates/platform-api-types` 8 種 CRD 與 `crdgen`（`User`、`Group`、`Session`、`Tenant`、`UserPreference`、`CatalogSource`、`CatalogTemplate`、`CatalogRelease`，內嵌 CEL `x-kubernetes-validations`）。
3. [ ] 實作 `crates/platform-common`（`tracing`、`k8s`、`identity`、`password` Argon2id PHC + `akuma-credentials`、`tls` CA bootstrapper + `rustls` hot reloader）。
4. [ ] 建立 `platform-controller`、`platform-apiserver`、`platform-gateway` 可編譯空骨架。
5. [ ] 執行 `crdgen` 同步輸出至 `deploy/crds/` 與 `deploy/helm/platform-suite/crds/`。
6. [ ] 建立 `docker/`、Helm Chart 骨架 `deploy/helm/platform-suite/` 與 `deploy/dev/`（`kind` / `kubeadm` 1.37 + `alice` seed）。
7. [ ] 於 WSL2 執行 `cargo fmt --check`、`cargo clippy`、`cargo test`（使用 Linux `CARGO_TARGET_DIR`），填寫 `04-testing/antigravity-task-001-report.md` 並提交 `02-peer-review/task-001-review-request.md` 供 Claude 審查。

## 🧪 Verification Plan & Acceptance Card Draft

- **Automated Tests (WSL2)**:
  - `CARGO_TARGET_DIR=/tmp/akuma-target cargo fmt --check`
  - `CARGO_TARGET_DIR=/tmp/akuma-target cargo clippy --workspace --all-targets -- -D warnings`
  - `CARGO_TARGET_DIR=/tmp/akuma-target cargo test --workspace`
  - `CARGO_TARGET_DIR=/tmp/akuma-target cargo run -p platform-api-types --bin crdgen -- --out deploy/crds --helm-out deploy/helm/platform-suite/crds`
- **Acceptance Card Draft**（前置：WSL2 Rust 環境 + 實機 K8s 1.37 `kind` 或 `kubeadm` 叢集）：
  1. `kubectl apply -f deploy/crds/` 後 `kubectl get crd | grep akuma.io` → 8 個 `*.akuma.io` CRD 皆為 `Established=True`。
  2. 嘗試套用違反 CEL 的 `User` CR（如名稱含 `:` 或 `system:`，或 `credentialSecretRef.namespace` 非 `akuma-credentials`）→ `kube-apiserver` 原生 CEL 立即拒絕。
  3. 執行 `helm lint deploy/helm/platform-suite`（若已安裝 Helm）與 `kubectl apply -f deploy/dev/seed-alice.yaml` → Chart 語法通過，測試資料套用成功。
  4. 於 WSL2 執行 `cargo test --workspace` → 密碼雜湊、身分守衛、CRD schema 與自建 CA bootstrapper 測試全數通過。
