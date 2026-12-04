# Implementation Plan: Antigravity - task-005 / Service Catalog (Helm Charts)

- **Drafted by**: Antigravity
- **Date / Version**: 2026-12-04 / v3（納入使用者 2026-12-04 裁決「Phase 0 保留 Catalog、採 Helm charts」與 Claude 審查建議 S4、4b）
- **Phase**: `phase-0-mvp`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`)
- **Task**: [task-005-service-catalog-helm.md](../../../phases/phase-0-mvp/tasks/task-005-service-catalog-helm.md)
- **Status**: `AWAITING_PLAN_APPROVAL`

---

## 🎯 Goal Summary

實作基於經典 HTTP Helm Repository 的 Service Catalog：控制器同步 `index.yaml` 至 `CatalogTemplate` CR，透過固定版本 `helm template` + **Impersonate 目標 Namespace 之 `akuma-catalog-deployer` ServiceAccount**（防 confused-deputy — **S4**）進行 Server-Side Apply 與過時物件修剪（**4b**）；前端直接透過標準 CRD 代理操作 `CatalogTemplate`/`CatalogRelease`（不建立聚合 Catalog API），有 `values.schema.json` 時顯示動態表單、無 schema 時退回 YAML 編輯器。

## 🛠️ Architecture & Files to Change

- `[NEW] crates/platform-controller/src/reconcilers/catalog.rs`、`[MODIFY] crates/platform-controller/src/main.rs`
- `[NEW] web/src/features/catalog/**`、`[MODIFY] web/src/routes/**`、`web/src/layouts/Sidebar.tsx`
- `[NEW] deploy/helm/platform-suite/templates/catalog/**`（`CatalogTemplate` 唯讀 ClusterRole 與 `CatalogRelease` `aggregate-to-admin/edit` ClusterRole）

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] 實作 `CatalogSource` Reconciler：抓取 HTTP Helm repo `index.yaml`（附 digest 檢核），同步為 `CatalogTemplate` CR（若 chart 內含 `values.schema.json` 一併擷取）。
2. [ ] 實作 `CatalogRelease` Reconciler：呼叫容器內固定版本 `helm template --namespace <ns> --kube-version ...`，以 `Impersonate-User: system:serviceaccount:<ns>:akuma-catalog-deployer` 執行 Server-Side Apply（**S4**），追蹤 `status.deployedResources` 並修剪升級移除之物件；文件明載 template 模式限制（無 hooks 順序、`lookup` 為空、僅限 namespace-scoped chart）。
3. [ ] 建立 `deploy/helm/platform-suite/templates/catalog/` RBAC 清單（無需修改 `platform-apiserver`）。
4. [ ] 於 `web/src/features/catalog/` 實作 Catalog 瀏覽、JSON Schema 動態表單 + YAML fallback 編輯器與 Release 狀態/升級/刪除介面。
5. [ ] 撰寫 mock HTTP Helm repo 單元測試與 confused-deputy 防護測試（驗證含 ClusterRole/跨 namespace 物件的 chart 遭 RBAC 攔截）。
