# task-005 獨立 Code Review 請求

Implementer opus · run 0037 · Reviewer neon · plan v1

請以 `af613610d1bda315abc8f6ac185ea2313838cbb9` 對照工作區差異與未追蹤的新檔。`.acps-loop/config.json` 的差異在接手前已存在，不屬於本次變更。[核可計畫](../01-planning/astra-plan-task-005.md) · [測試報告](../04-testing/opus-report-task-005.md)

## 建議重點

1. **授權邊界（S4）**：`deployer_client`、`validate_targets`、`Target::apply`、`delete_objects` 是否讓所有應用物件的寫入都走 impersonation，且全部 dry-run 通過後才寫入。
2. **清單與清理**：套用前先記錄清單、以 UID 判斷擁有權、finalizer 的保留與釋放。
3. **自行實作的 `gunzip` / `inflate` 與 tar 讀取**：邊界與大小上限。
4. **RBAC**：`templates/catalog/rbac.yaml`。

## 需要知道的行為取捨

- 每次 spec 變更只渲染一次，不會自動還原手動修改；重複渲染會讓 `randAlphaNum` 之類的值輪替。
- Helm hook 不執行也不套用；chart 的 CRD 會被渲染，藉此明確拒絕而不是默默略過。
- Tenant viewer 不能讀 `CatalogRelease`，因為 values 可能含有密碼；spec 也只要求 admin / edit。
- 認證 Secret 需以 `catalog.authSecretNames` 授權。`values.yaml` 不在核可範圍，因此只寫在 `_usage.tpl`。
- 不支援 HTTP proxy 與 OCI repo。

## 交接 task-006

需提供 `platform-system/platform-controller` SA、Deployment（可寫的 `/tmp`）、租戶 namespace 標籤，以及 `akuma-catalog-deployer` SA 與 `edit` RoleBinding；新的 reconciler 需與 `catalog::run` 在 `main.rs` 併行啟動。

<!-- review complete -->
