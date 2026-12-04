# Task task-001：Foundation — Workspace、8 種 CRDs（`*.akuma.io` + `Session`）、`platform-common`、Dockerfiles 與 Helm 骨架

- **Phase**: `phase-0-mvp`
- **Status**: `CLOSED`（2026-12-04 結案 — `APPROVED` + Claude Round-2 `REVIEWED` + 使用者實機 `USER VERIFIED` 通過，交付提交 `fa64a6b` / 驗收卡 v1）
- **Assigned Agent**: Antigravity
- **Reviewer Agent**: Claude（獨立審查）
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [antigravity-task-001-plan.md](../../../records/phase-0-mvp/01-planning/antigravity-task-001-plan.md) (`v3`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)（三關 checkbox 唯一來源）
- **Target Files**:
  - `[NEW] .gitignore`（排除 `target/`、`web/node_modules/`、`web/dist/`、`.env` 等）
  - `[NEW] Cargo.toml`、`Cargo.lock`（註冊全部 5 個 workspace members 與 `[workspace.dependencies]`，解除 `task-002`/`003`/`006` 並行鎖定 — **D4**）
  - `[NEW] crates/platform-api-types/**`（8 種 CRD：`User`、`Group`、`Session`、`Tenant`、`UserPreference`、`CatalogSource`、`CatalogTemplate`、`CatalogRelease`，含 CEL 驗證與 Helm 欄位 + `crdgen` binary）
  - `[NEW] crates/platform-common/**`（`tracing`、K8s client helper、`identity` 命名守衛與常數、`password` Argon2id PHC 與 Secret 格式模組、`tls` 自建 CA bootstrapper 與 `rustls` 熱重載）
  - `[NEW] crates/platform-controller/{Cargo.toml,src/main.rs}`（骨架，實際邏輯交 `task-006`）
  - `[NEW] crates/platform-apiserver/{Cargo.toml,src/main.rs}`（骨架，實際邏輯交 `task-002`）
  - `[NEW] crates/platform-gateway/{Cargo.toml,src/main.rs}`（骨架，實際邏輯交 `task-003`）
  - `[NEW] deploy/crds/*.yaml`（由 `crdgen` 生成之 8 份 CRD YAML）
  - `[NEW] docker/Dockerfile.rust`、`docker/Dockerfile.controller`（內含固定版本 `helm` 二進位 — **4b**）、`docker/Dockerfile.gateway`（預留 `web/dist` 建置階段 — **C6**）
  - `[NEW] deploy/helm/platform-suite/{Chart.yaml,values.yaml,crds/*.yaml,templates/common/**,templates/{controller,apiserver,gateway,catalog}/.gitkeep}`（統一 Chart 骨架與各組件獨立模板目錄 — **C6**）
  - `[NEW] deploy/dev/{kind-config.yaml,seed-alice.yaml,dev-setup.sh}`（支援 `kind` / `kubeadm` 1.37 叢集與 `alice` 測試夾具）
- **Dependencies**: None（為 `task-002`、`task-003`、`task-006` 的共同基礎）

---

## 🎯 Acceptance Criteria

- **AC1**：於 WSL2 執行 `cargo fmt --check`、`cargo clippy --workspace --all-targets -- -D warnings` 與 `cargo test --workspace` 全數通過（涵蓋 `platform-api-types` CRD schema/CEL 檢查、`platform-common::password` Argon2id 雜湊/驗證、`platform-common::identity` 命名守衛、`platform-common::tls` CA/leaf 簽發與並發 `AlreadyExists` 處理）。
- **AC2**：`cargo run -p platform-api-types --bin crdgen` 生成 8 份合法 `apiextensions.k8s.io/v1` CRD YAML（`deploy/crds/` 與 `deploy/helm/platform-suite/crds/` 同步），包含 `User`/`Group`/`Session`/`Tenant`/`UserPreference`/`CatalogSource`/`CatalogTemplate`/`CatalogRelease` 且內嵌 CEL `x-kubernetes-validations`（拒絕 `system:` / `:`、鎖定 `akuma-credentials` namespace）。
- **AC3**：`deploy/helm/platform-suite/` 結構完整（強制檢查 `.Release.Namespace == "platform-system"`、僅模板化帶 `helm.sh/resource-policy: keep` 的 `akuma-credentials`、`akuma:admins` ClusterRoleBinding 與 per-component 模板目錄；`platform-system` 由 `--create-namespace` 建立並由 `task-006` controller 補上 PSA `restricted` 標籤），`helm lint` 與 `helm template -n platform-system` 通過，`deploy/dev/` 支援 `kind` / `kubeadm` K8s 1.37 叢集並驗證所有 8 份 CRD 可成功 `kubectl apply` 至實機叢集達 `Established=True`（且 CEL / pattern 規則實際生效）。
- **AC4**：所有 5 個 workspace crate 均可無誤編譯，且保留工作區既有未關聯檔案（如根目錄 `index.html`）。

---

## 📝 Implementation Progress

- [x] **Setup & Verification**
  - [x] Update `spec.md` v3 and `antigravity-task-001-plan.md` v3 incorporating Claude's review
  - [x] Record user approval & Antigravity/Claude assignment in `sign-off.md`
- [x] **Development**
  - [x] Initialize `.gitignore`, workspace `Cargo.toml`, and all 5 crate skeletons (`D4`)
  - [x] Implement 8 CRDs (`*.akuma.io` + `Session` + CEL + Helm fields) and `crdgen`
  - [x] Implement `platform-common` (`tracing`, `k8s`, `identity`, `password`, `tls` CA bootstrapper & hot reload)
  - [x] Create Dockerfiles, Helm chart skeleton (`C6`), and `deploy/dev/` (`kind`/`kubeadm`)
- [x] **Testing**
  - [x] Run `cargo fmt --check`, `cargo clippy`, `cargo test`, `crdgen` in WSL2 (18/18 passed; `kubectl`/`helm`/`docker build` unrun and documented)
  - [x] Record observed test outputs & environment in `04-testing/antigravity-task-001-report.md`
- [x] **Review & Handover**
  - [x] Submit `02-peer-review/task-001-review-request.md` (ending with `<!-- review complete -->`) for Claude review
  - [x] Pass Claude independent Code Review (`APPROVED`, Round 2 on commit `fa64a6b`)
  - [x] Deliver `05-acceptance/task-001-acceptance-card.md` & `walkthrough.md` for user real-machine acceptance

---

## ⚠️ Blockers & Notes

- 起始基線：Round-1 審查基線 `4817fd1`；Round-2 交付提交 `fa64a6b`；根目錄既有未關聯檔案 `index.html` 全程完整保留未修改。
- 結案證據：
  - 測試報告：[antigravity-task-001-report.md](../../../records/phase-0-mvp/04-testing/antigravity-task-001-report.md)
  - 獨立審查：[claude-review-on-antigravity-task-001-round-2.md](../../../records/phase-0-mvp/02-peer-review/claude-review-on-antigravity-task-001-round-2.md) (`APPROVED`)
  - 驗收卡 / Walkthrough：[task-001-acceptance-card.md](../../../records/phase-0-mvp/05-acceptance/task-001-acceptance-card.md) · [walkthrough.md](../../../records/phase-0-mvp/05-acceptance/walkthrough.md)
  - 核可紀錄：[sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)（`APPROVED` / `REVIEWED` / `USER VERIFIED` / `DONE`）
- 後續已解鎖可並行之任務：`task-002`、`task-003`、`task-006`（以及原本即可並行的 `task-004`），待使用者核可並指派即可開工。
