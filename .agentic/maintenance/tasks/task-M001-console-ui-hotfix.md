# task-M001：依參考圖重新設計 Akuma Console

- Track：Maintenance
- Status：AWAITING_PLAN_APPROVAL
- 建立 / 更新日期：2026-12-31
- 需求來源：run `0146` brief。參照 `tests/custom_errors/phase-1-ui-design-hotfix/` 的五張 Akuma 畫面重設 UI。
- Git 開工基線：`893b236616ce59bb349e16d5ae5600418cd51ad4`。接手時無 tracked diff，已有 v1 任務檔、計畫及 orchestrator 產生的 sign-off。
- Planning Agent：sol
- 執行 Agent：opus
- Reviewer Agent：neon
- Records：`.agentic/records/maintenance/task-M001/`

## 需求與驗收條件

現有 Console 已具備五頁功能。以參考圖重排共用外框、頁首、表格、狀態卡及篩選列，並沿用現有資料、權限和操作。

- **AC1 共用外框**：1280px 下可見約 240px 左欄、頂部叢集與目前頁面、主題切換、Project 和帳號選單。五頁 h1 採參考圖標題，導覽維持原頁名。暗色以深藍表面、細邊與青色主操作呈現。亮暗主題均通過色彩來源與對比度檢查。390px 下外框無整頁水平溢出，窄表可在自身區域捲動。鍵盤可操作導覽、選單及對話框。
- **AC2 Overview**：有叢集權限時顯示四張實際資料摘要卡、更新狀態及 `kube-system`、`platform-system` 兩張各自分頁的核心服務表。`Nodes Ready` 卡片獨立顯示 Ready／總數。可切狀態與搜尋元件，變更條件後回第一頁。容量、事件與受限帳號專案視圖可用。資料缺失時顯示原有降級或明確未提供狀態。
- **AC3 Workloads**：顯示 Scope／Namespace、七個依權限可見的純文字分頁及 Deployments 可搜尋、可翻頁的狀態表。部署名稱與映像可供搜尋。保留部署明細、可用操作、事件、HPA 提示與各分頁權限。
- **AC4 Traffic／Explorer**：Traffic 先呈現路徑模擬，再呈現可搜尋、分頁的 Service → EndpointSlice → Pod 列，原詳細拓撲與路徑高亮仍可操作。Explorer 可依既有欄位搜尋、逐分類翻頁及開啟資源明細，依權限隱藏叢集資源。
- **AC5 Catalog**：呈現 release／授權來源摘要、Charts／Sources 導覽、篩選列與分頁圖卡。可開啟 chart detail、安裝、管理 release 及依權限新增來源。切換 project 時清除上一專案的 release 狀態。

## Target Files 與相依

- Target Files 以 [plan v2 的逐檔表](../../records/maintenance/task-M001/01-planning/sol-plan.md#範圍target-files-與契約) 為準，writer 為 opus。
- 既有介面與權限契約見 [Phase 1 SPEC](../../phases/phase-1/spec.md)。本次行為增量限於前端呈現與導覽互動，無 API 或 schema 變更。
- 視覺依據為指定資料夾內的使用者參考圖。無其他 task 相依。

## 進度與交接

| 項目 | 目前內容 |
| :-- | :-- |
| 當前階段 / 負責 Agent | PLAN / sol |
| Plan / 版本 | [sol-plan.md](../../records/maintenance/task-M001/01-planning/sol-plan.md) / v2 |
| 核可與指派 | [sign-off.md](../../records/maintenance/task-M001/03-approval/sign-off.md) |
| Git 基線 / 本次變更 | 以 brief head 為基線，本階段交付任務檔及 plan |
| 實作 / 測試 | 尚未執行 |
| Code review / 驗收 | 尚未交付 |
| 下一步 | orchestrator 交 Owner 審查 plan v2 |

## Blockers & Notes

暫無阻塞。以既有 API 供應的值對應參考圖的版面，資料對應與測試方式見 plan。

## 結案紀錄

未結案。
