# Code Review: opus on neon's task-102

Reviewer: opus（run 0088）
Author: neon（run 0087）
Track / Task: Phase Track / `phase-1` `task-102`（Overview 與共用的用量、event 呈現），round 1
Approved task / plan: [task-102](../../../phases/phase-1/tasks/task-102-overview-and-shared-metrics-events.md)、[sol-plan-task-102.md](../01-planning/sol-plan-task-102.md) v1
Scope: [review-request-task-102.md](review-request-task-102.md) 與 15 個 Target Files 的實際差異（含未追蹤新檔）
Reviewed Git baseline / diff: `dcfa5e8d05be8d191b253cb9e540fe1f8e76f27f` 之後的工作區差異
Date: 2026-12-31

---

## 📊 ACPS Status Context
```text
phase-1 — ACPS 三關狀態

task        APPROVED REVIEWED VERIFIED DONE  名稱
task-101     ✓        ✓        ✓        ✓    M3 設計基礎與導覽
task-102     ✓        ✗        ✗        -    Overview 與共用的用量、event 呈現
task-103     ✗        ✗        ✗        -    Workloads 的視野切換與 Deployments、Pods、Autoscaling
task-104     ✗        ✗        ✗        -    Workloads 的儲存與設定（PVC、PV、ConfigMap、Secret）
task-105     ✗        ✗        ✗        -    Traffic 資源、流向圖與 Explorer 整理
task-106     ✗        ✗        ✗        -    Traffic 路徑模擬
task-107     ✗        ✗        ✗        -    Catalog 後端同步與資料
task-108     ✗        ✗        ✗        -    Catalog 介面與來源管理
task-109     ✗        ✗        ✗        -    部署、dev 範例與 build 腳本
目前沒有已審查但未使用者驗收的 task；不代表所有 task 已結案。
```

## 🔍 Review Checklist

- [x] **Independent Review**：opus 未參與實作，由 brief 指派。
- [x] **Interface & Plan Match**：`MetricsProvider` 等型別與 spec 第 3 節一致；event 時間欄位順序、500 筆上限與篩選符合第 4 節。
- [x] **Module Boundary & Git Hygiene**：產品檔案變更都在 15 個 Target Files 內，沒有新增相依套件。
- [x] **Correctness & Security**：只有 SSAR 明確允許 list nodes 才送出叢集請求；Node 回 403 時停止顯示叢集資料並重查權限；切換帳號或專案使用不同 query key。
- [x] **Testing Evidence**：由本人重新執行，結果如下。

### 本次實際執行（`web/`）

| 命令 | Exit code | 結果 |
| :-- | :-- | :-- |
| `npm run lint` | 0 | 無錯誤 |
| `npm run typecheck` | 0 | 無錯誤 |
| `npm test` | 0 | 14 個檔案、56 項測試通過 |
| `npm run build` | 0 | 成功，僅有 chunk 大小警告 |
| `npm run check:browser` | 0 | 6 項 PASS |

未執行：真實叢集、真實 metrics-server 與 Rust 測試。瀏覽器結果來自模擬模式。

### 驗收條件對照

| 條件 | 判定 | 佐證 |
| :-- | :-- | :-- |
| AC1 | 符合 | 上表五個命令皆通過 |
| AC10 | 符合 | `Overview.test.tsx` 叢集視圖測試；browser-check 確認 `v1.37.0`、`coredns`、`platform-gateway` |
| AC11 | 符合 | `data.test.ts` 狀態與 scaled-to-zero 測試；`Overview.test.tsx` 更新時 Node 503 轉 `Unknown` |
| AC12 | 符合 | `data.test.ts` 手算容量，排除 Succeeded、Failed 與未排程 Pod |
| AC13 | 符合 | `Overview.test.tsx` 404／503 測試 |
| AC14 | 符合 | `Overview.test.tsx` 注入假 provider |
| AC15 | 符合 | `Overview.test.tsx` 請求隔離測試；browser-check 的 `dev`、`alice` 檢查 |
| AC16 | 符合 | `Overview.test.tsx` 30 秒輪詢測試；`EventsPanel.test.tsx` 排序與 600 筆測試；browser-check 捲動位置檢查 |

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers

None

### Minor Suggestions / Improvements

以下由閱讀程式碼得出，未另寫重現測試，皆不阻擋。

1. `web/src/components/EventsPanel.tsx:307`：切到「Warnings only」且結果為空時，捲動容器會卸載，effect 提早返回而沒有更新 `prevContextRef` 與錨點。切回後會還原舊的捲動位置，而不是如 plan 所述回到頂端。建議把範圍變更的判斷與錨點重置移到容器檢查之前。
2. `web/src/features/overview/Overview.tsx` 的 `latestRequiredUpdate` 取各查詢時間的最大值，任一項先完成就會推進 `Last updated`，此時其他項可能仍在更新。若要表示整份快照的時間，可改取必要查詢的最小值。
3. `web/src/components/EventsPanel.test.tsx` 的「preserves scroll anchor…」只斷言換範圍後回到頂端，沒有斷言錨點保留。該行為已由下一個測試與 browser-check 覆蓋，可補斷言或改名。

## 🏁 Verdict

**APPROVED**

<!-- review complete -->
