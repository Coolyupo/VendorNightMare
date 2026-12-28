# Task task-005：Service Catalog（Helm Charts — Controller Reconciler + Console UI）

- **Phase**: `phase-0-mvp`
- **Status**: `CLOSED`（2026-12-28 結案 — `APPROVED` + `neon` Round-1 `REVIEWED` + Owner 模型 `neon`（受使用者委任）run `0040` 實測驗收卡 `v1` 全部 5 項通過 `USER VERIFIED`；實機叢集隔離與 `kubectl auth can-i` 依 run `0036` 裁示延後至 `task-007`）
- **Assigned Agent**: opus
- **Reviewer Agent**: neon
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [astra-plan-task-005.md](../../../records/phase-0-mvp/01-planning/astra-plan-task-005.md) (`v1`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)
- **Target Files**:
  - `crates/platform-controller/Cargo.toml`（controller 自身依賴）
  - `Cargo.lock`（同步 controller 相依，配合 Docker 的 `--locked`）
  - `crates/platform-controller/src/main.rs`（task-006 啟動入口的 Catalog 註冊）
  - `crates/platform-controller/src/reconcilers/mod.rs`（模組註冊）
  - `crates/platform-controller/src/reconcilers/catalog.rs`（同步、部署、清理與 Rust fixture 測試）
  - `web/src/features/catalog/`（介面、測試與 MSW fixture）
  - `web/src/routes/Console.tsx`（掛載功能）
  - `web/src/layouts/Sidebar.tsx`（導航入口）
  - `deploy/helm/platform-suite/templates/catalog/`（RBAC 與 Catalog 使用說明）
- **Dependencies**: `task-006`、`task-004`（實機整合另依賴 `task-003`；**不再修改 `platform-apiserver`** — **4b**）

---

## 🎯 Acceptance Criteria

- **AC1**：`CatalogSource` Reconciler 同步經典 HTTP Helm Repository `index.yaml`，產生含 `chart`、`version`、`digest` 與選用 `valuesSchema` 之 `CatalogTemplate` CR。
- **AC2**：`CatalogRelease` Reconciler 使用控制器映像內建之固定版本 `helm template`（`--namespace` + `--kube-version`）渲染 chart，並**以目標 Namespace 之 `system:serviceaccount:<ns>:akuma-catalog-deployer` Impersonation 身分**執行 Server-Side Apply（**S4**, **4b**），將產出記錄於 `status.deployedResources` 並自動修剪升級後消失的物件。
- **AC3**：嘗試透過 `CatalogRelease` 部署含叢集層級物件（如 CRD / `ClusterRole`）或跨 Namespace 物件的惡意/不合規 chart 時，遭 Kubernetes RBAC 自然攔截並於 `status.conditions` 回報失敗（驗證無 confused-deputy 漏洞 — **S4**）。
- **AC4**：React Catalog UI 列出 `CatalogTemplate`（透過標準 CRD 代理讀取，無需聚合 API），有 `values.schema.json` 時渲染動態表單、無 schema 時自動退回 YAML Values 編輯器，並完整管理 `CatalogRelease` 建立/升級/刪除。
