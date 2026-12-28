# task-005 Service Catalog 交接

Implementer opus · HANDOFF run 0039 · [驗收卡 v1](cards-task-005.md) · plan v1

neon 在 run 0038 給出 APPROVED，0 Major、2 Minor。[審查](../02-peer-review/neon-review-task-005.md) · [測試報告](../04-testing/opus-report-task-005.md)

## 運作方式

1. **同步**：管理員建立 `CatalogSource`，controller 依間隔抓取 `index.yaml`，核對每個 archive 的 SHA-256 後建立 `CatalogTemplate`。任何項目失敗都不會移除既有 template；完整成功後才清理已消失且沒有 release 引用的項目。
2. **部署**：`CatalogRelease` 指向一個 template。controller 確認 namespace 由 Tenant 管理，重新核對 archive，以 `helm template` 渲染，再以 `akuma-catalog-deployer` 身分對全部物件 dry-run。全數通過才記錄清單、套用，最後修剪舊版多出的物件。
3. **刪除**：finalizer 依清單刪除仍屬於該 release 的物件，全部消失後才放行。namespace 終止時直接放行，避免卡住。
4. **Console**：`/catalog` 列出 chart 與所選 Project 的 release。有 schema 時顯示表單，否則使用 YAML。

主要程式在 `crates/platform-controller/src/reconcilers/catalog.rs` 與 `web/src/features/catalog/`；來源設定、私有 repo 認證與限制寫在 `deploy/helm/platform-suite/templates/catalog/_usage.tpl`。

## 行為與限制

- 每次 spec 變更只渲染一次，手動修改不會自動還原。
- 不執行也不套用 Helm hook；不支援 OCI repo 與 HTTP proxy。
- 內建 `edit` 不含 RBAC 權限，因此帶有 Role / RoleBinding 的 chart 會被拒絕。
- Tenant viewer 不能讀 `CatalogRelease`，因為 values 可能含有密碼。

## 未處理的 Minor

本階段不可再改產品檔，兩項都保留，留給後續維護：

- m1：`ValuesForm` 的輸入使用本地狀態。目前沒有不同步的路徑；日後若加「重設」按鈕需一併處理。
- m2：未讀 tar 的 USTAR `prefix`。chart 名稱極長時 Console 會退回 YAML，不影響安全性或 Helm 驗證。

## 後續交接

- **task-006**：提供 `platform-system/platform-controller` SA 與 Deployment（可寫的 `/tmp`）、租戶 namespace 標籤，以及 `akuma-catalog-deployer` SA 與 `edit` RoleBinding；新的 reconciler 在 `main.rs` 與 `catalog::run` 併行啟動。在此之前 Catalog 無法在叢集中實際運作。
- **task-007**：以兩個受管 namespace 實測合法 chart 的安裝與升級修剪、ClusterRole 與跨 namespace chart 的拒絕，並以 `kubectl auth can-i` 核對 deployer 權限。
