# Task task-005：Service Catalog（Helm Charts — Controller Reconciler + Console UI）

- **Phase**: `phase-0-mvp`
- **Status**: `AWAITING_PLAN_APPROVAL`
- **Assigned Agent**: 待使用者指派
- **Reviewer Agent**: 待使用者指派（不得參與本 task 實作）
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [antigravity-task-005-plan.md](../../../records/phase-0-mvp/01-planning/antigravity-task-005-plan.md) (`v3`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)
- **Target Files**:
  - `[NEW] crates/platform-controller/src/reconcilers/catalog.rs`、`[MODIFY] crates/platform-controller/src/main.rs`（僅在 `task-006` 交付後註冊）
  - `[NEW] web/src/features/catalog/**`、`[MODIFY] web/src/routes/**`、`web/src/layouts/Sidebar.tsx`（僅在 `task-004` 交付後註冊）
  - `[NEW] deploy/helm/platform-suite/templates/catalog/**`（`CatalogTemplate` 唯讀 ClusterRole 與 `CatalogRelease` `aggregate-to-admin/edit` ClusterRole）
- **Dependencies**: `task-006`、`task-004`（實機整合另依賴 `task-003`；**不再修改 `platform-apiserver`** — **4b**）

---

## 🎯 Acceptance Criteria

- **AC1**：`CatalogSource` Reconciler 同步經典 HTTP Helm Repository `index.yaml`，產生含 `chart`、`version`、`digest` 與選用 `valuesSchema` 之 `CatalogTemplate` CR。
- **AC2**：`CatalogRelease` Reconciler 使用控制器映像內建之固定版本 `helm template`（`--namespace` + `--kube-version`）渲染 chart，並**以目標 Namespace 之 `system:serviceaccount:<ns>:akuma-catalog-deployer` Impersonation 身分**執行 Server-Side Apply（**S4**, **4b**），將產出記錄於 `status.deployedResources` 並自動修剪升級後消失的物件。
- **AC3**：嘗試透過 `CatalogRelease` 部署含叢集層級物件（如 CRD / `ClusterRole`）或跨 Namespace 物件的惡意/不合規 chart 時，遭 Kubernetes RBAC 自然攔截並於 `status.conditions` 回報失敗（驗證無 confused-deputy 漏洞 — **S4**）。
- **AC4**：React Catalog UI 列出 `CatalogTemplate`（透過標準 CRD 代理讀取，無需聚合 API），有 `values.schema.json` 時渲染動態表單、無 schema 時自動退回 YAML Values 編輯器，並完整管理 `CatalogRelease` 建立/升級/刪除。
