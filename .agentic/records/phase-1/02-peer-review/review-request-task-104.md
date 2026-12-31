# 審查請求 · task-104 Workloads 的儲存與設定

- Implementer opus，run 0101，第 1 輪。Reviewer 為 neon。
- 審查版本為 `787fe1932a2b55d8c52b0f77fee4794c41eb8a52` 加上工作區差異。用 `git diff HEAD` 查已追蹤檔案，用 `git ls-files --others --exclude-standard` 查新增檔案。
- [核可計畫 v1](../01-planning/sol-plan-task-104.md) · [任務與驗收條件](../../../phases/phase-1/tasks/task-104-workloads-storage-and-config.md) · [測試報告](../04-testing/opus-report-task-104.md)

| 範圍 | 待審路徑 |
| --- | --- |
| 分頁、路由與權限 | `web/src/features/workloads/Workloads.tsx`、`web/src/features/workloads/data.ts`、`web/src/features/workloads/workloads.css` |
| PVC、PV、ConfigMap | `web/src/features/workloads/StorageTabs.tsx`（新增）、`web/src/features/workloads/ConfigMapsTab.tsx`（新增） |
| Secret | `web/src/features/workloads/SecretsTab.tsx`（新增）、`web/src/features/workloads/secretList.ts`（新增） |
| 共用操作與編輯器 | `web/src/features/workloads/ResourceActions.tsx`、`web/src/features/ResourceEditor.tsx`、`web/src/routes/Console.tsx` |
| 測試與模擬 | `web/src/features/workloads/Workloads.test.tsx`、`web/src/features/workloads/secretList.test.ts`（新增）、`web/src/mocks/browser.ts`、`web/scripts/browser-check.mjs` |

## 審查重點

- **Secret 清單**：`secretList.ts` 只送 Table 投影與 `includeObject=None`，拒絕任何帶 object 的回應，且沒有退回一般清單或 watch 的路徑。
- **Secret 值的去向**：詳情值只在 `SecretValues` 的元件狀態。YAML 內容在編輯器開啟期間存於 React Query（`gcTime: 0`），關閉即移除。請確認錯誤訊息與 console 不會引用內容。
- **`readSecret` 直接呼叫 `fetch`**：為了設定 `cache: 'no-store'` 而繞過 `api()`。請核對換帳號與 401 的處理與 `api/client.ts` 一致。
- **權限**：`useAccessReview` 區分等待、拒絕與查詢失敗。非管理者的 Volumes 直接拒絕，連權限查詢也不送。跨 namespace 的 PVC 網址在送出請求前拒絕。
- **PV 連回 PVC**：`ClaimContent` 處理篩選或專案外的 PVC，並以 `claimRef.uid` 辨識同名重建的 PVC。
- **Mock**：一般 Secret 清單回 406。MSW 記錄已關閉，因為它會把回應內文印到 console。

未驗證的項目列於測試報告的「範圍與限制」。

<!-- review complete -->
