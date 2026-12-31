# 審查請求 · task-103 Workloads 視野與核心分頁

- Implementer sol，run 0094，第 1 輪。Reviewer neon 依 [核可與指派紀錄](../03-approval/sign-off.md) 接手。
- 審查版本為 `69236ade5a64e8253d986cb4baf2433ed3ff9fff` 加上本次 24 個核可檔案的工作區差異。用 `git diff HEAD` 查已追蹤檔案，用 `git ls-files --others --exclude-standard` 查新增檔案。
- [核可計畫 v1](../01-planning/opus-plan-task-103.md) · [任務與驗收條件](../../../phases/phase-1/tasks/task-103-workloads-scope-and-core-tabs.md) · [測試報告](../04-testing/sol-report-task-103.md)

| 範圍 | 待審路徑 |
| --- | --- |
| Workloads 框架與資料 | `web/src/features/workloads/Workloads.tsx`、`Workloads.test.tsx`、`data.ts`、`data.test.ts`、`useResourceList.ts`、`useResourceList.test.tsx`（同目錄） |
| 分頁與操作 | `web/src/features/workloads/ResourceActions.tsx`、`DeploymentsTab.tsx`、`PodsTab.tsx`、`AutoscalingTab.tsx`、`workloads.css`（同目錄） |
| 共用編輯器與 Explorer／IAM | `web/src/features/ResourceEditor.tsx`、`web/src/features/Resources.tsx`、`web/src/features/Resources.test.tsx` |
| 權限與路由 | `web/src/rbac/Can.tsx`、`web/src/rbac/Can.test.tsx`、`web/src/routes/Console.tsx`、`web/src/routes/Console.test.tsx` |
| 共用事件與資源用量 | `web/src/api/metrics.ts`、`web/src/features/overview/Overview.tsx`、`web/src/components/EventsPanel.tsx`、`web/src/components/EventsPanel.test.tsx` |
| 模擬與瀏覽器驗證 | `web/src/mocks/browser.ts`、`web/scripts/browser-check.mjs` |

## 審查重點

- 全叢集 Pod SSAR 必須明確允許才顯示全叢集內容。檢查 403 觸發權限重查、撤銷時的降級、初始權限查詢失敗的請求行為，以及只限專案的 HTTP 與 watch 路徑。
- 檢查 namespace/name 的清單鍵、watch 緩衝、410 relist 及被拒後的輪詢。確認 namespace 篩選在前端完成，分頁導覽保留篩選與視野。
- 檢查 controller UID 歸屬、Pod 狀態優先序、HPA 五種指標配對及用量缺漏提示。
- 驗證同名 Deployment 的 Scale、Restart 與 YAML 寫入作用於所選 namespace。檢查 HPA 取消與覆寫提示、建立必選 namespace、原有 Explorer 衝突後草稿以及建立 User 後的密碼設定。
- 檢視 `web/node_modules/.cache/console-screenshots/` 的 1440px 與 390px 截圖。三個分頁和兩個詳細對話框都有 Dark／Light 圖檔。瀏覽器事件測試使用真實的前端 20 秒輪詢與固定高度捲動區塊。

<!-- review complete -->
