# Code Review Request：task-M001 — 依參考圖重新設計 Akuma Console

- 實作者：opus
- Reviewer：neon（第 1 輪）
- 指派依據：[sign-off.md](../03-approval/sign-off.md) 的 ASSIGN 紀錄（run `0145`）
- Plan 版本：[v2](../01-planning/sol-plan.md)
- 待審版本 / Git 基線：Base Commit `19364def75e7c28f2db491e89485e05122edc4d3`，加上工作區未提交差異。範圍為 `git diff 19364de -- web/` 及 4 個未追蹤新檔，無並行的他人變更。

先讀 `.agentic/README.md` 與 `.agentic/maintenance/README.md`。
本輪只做 code review，不改產品程式、task 或 `sign-off.md`，不代替使用者驗收。
在 repo 根目錄執行 `node .agentic/bin/acps-status.js task-M001`（根目錄沒有 `package.json`，`npm run acps:status` 無法使用），把結果作為審查背景。

## 必讀

1. [task-M001](../../../../maintenance/tasks/task-M001-console-ui-hotfix.md)
2. [sol-plan.md v2](../01-planning/sol-plan.md)
3. [sign-off.md](../03-approval/sign-off.md)
4. [opus-report.md](../04-testing/opus-report.md)
5. 實際程式差異與測試（33 檔）：
   - `web/scripts/browser-check.mjs`
   - `web/src/components/Icon.tsx`
   - `web/src/features/catalog/Catalog.test.tsx`
   - `web/src/features/catalog/Catalog.tsx`
   - `web/src/features/catalog/CatalogBrowse.tsx`
   - `web/src/features/catalog/CatalogSources.tsx`
   - `web/src/features/catalog/catalog.css`
   - `web/src/features/explorer/Explorer.test.tsx`
   - `web/src/features/explorer/Explorer.tsx`
   - `web/src/features/explorer/explorer.css`
   - `web/src/features/overview/Overview.test.tsx`
   - `web/src/features/overview/Overview.tsx`
   - `web/src/features/overview/overview.css`
   - `web/src/features/traffic/Traffic.test.tsx`
   - `web/src/features/traffic/Traffic.tsx`
   - `web/src/features/traffic/TrafficSimulation.tsx`
   - `web/src/features/traffic/traffic.css`
   - `web/src/features/workloads/DeploymentsTab.tsx`
   - `web/src/features/workloads/Workloads.test.tsx`
   - `web/src/features/workloads/Workloads.tsx`
   - `web/src/features/workloads/data.ts`
   - `web/src/features/workloads/workloads.css`
   - `web/src/layouts/AccountMenu.tsx`
   - `web/src/layouts/Sidebar.tsx`
   - `web/src/mocks/browser.ts`
   - `web/src/routes/Console.test.tsx`
   - `web/src/routes/Console.tsx`
   - `web/src/style.css`
   - `web/src/styles/theme.css`
   - `web/src/components/Pagination.test.tsx`（NEW）
   - `web/src/components/Pagination.tsx`（NEW）
   - `web/src/features/traffic/ServiceFlows.test.tsx`（NEW）
   - `web/src/features/traffic/ServiceFlows.tsx`（NEW）

## 審查重點

- 是否符合 plan v2 的 UI 契約：五頁 h1、導覽原名、`Nodes Ready`、兩個核心服務區、tabs 純文字名稱。
- Target Files 是否與 `git status` 一致。
- **權限**：Catalog 來源摘要只在有 list 權限時查詢，新增入口只看 create 權限。Explorer 先過濾權限再計數與分頁。`dev` 看不到叢集資源。
- **分頁**：篩選、頁大小、scope 或 project 改變時回第 1 頁，資料縮短時落在最後有效頁（`web/src/components/Pagination.tsx`）。
- **主題切換**：快捷鈕沿用 `preference()`，不覆蓋其他偏好（`web/src/routes/Console.tsx`）。
- **Workloads 工具列**：搜尋框以 portal 放入共用工具列，確認切換 tab 或 scope 時的焦點與狀態。
- **服務流向**：`serviceFlows` 只讀未加入模擬節點的拓撲，確認一對多、未就緒、外部與缺失後端的呈現。
- **全域樣式**：`style.css` 與 `theme.css` 影響所有頁面，包括編輯器、終端機與對話框。
- **誠實呈現**：參考圖中沒有資料來源的遙測已省略，清單見測試報告。
- Mock 與實機結果是否分開說明。實機 e2e 未執行。

## 產出

使用 `.agentic/records/template/02-peer-review/review-template.md`，寫入本 task 的 `02-peer-review/neon-review.md`。
Finding 附 `path:line`、問題、影響與建議，分 Major / Minor。
結論僅選 `APPROVED` 或 `REQUEST_CHANGES`，未解 Major 不得 APPROVED。
審查檔末行固定放 `<!-- review complete -->` 作為定稿標記。

<!-- review complete -->
