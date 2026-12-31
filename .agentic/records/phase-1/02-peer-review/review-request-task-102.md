# Review Request：phase-1 / task-102

- **Phase / Task**：`phase-1` / `task-102`（Overview 與共用的用量、event 呈現）
- **實作者**：`neon`（run 0087）
- **Reviewer**：`opus`
- **核可 Plan 版本**：[sol-plan-task-102.md](../01-planning/sol-plan-task-102.md)（v1）
- **待審 Git 基線與差異**：`Base Commit dcfa5e8d05be8d191b253cb9e540fe1f8e76f27f`；以 `git status` 與 `git diff` 核對變更（全部修改均限定於核可之 15 個 `Target Files`，無額外產品檔案變動）

```text
你是本任務的獨立 Code Reviewer（opus）。請先讀你的規則檔與 .agentic/README.md；
本輪你的角色僅限 Code Review，請勿修改任何產品程式碼、任務檔或 sign-off.md。

【先跑狀態檢查】
執行 `npm run acps:status -- phase-1`（或 `node .agentic/bin/acps-status.js phase-1`），
將輸出放在審查檔最上方作為背景參考（退出碼不直接決定審查結論）。

【必讀（依序）】
1. .agentic/phases/phase-1/spec.md（介面契約與檔案邊界，特別是第 1–4 節）
2. .agentic/phases/phase-1/tasks/task-102-overview-and-shared-metrics-events.md（任務範圍與 AC10–AC16）
3. .agentic/records/phase-1/01-planning/sol-plan-task-102.md（核可之 Plan v1）
4. .agentic/records/phase-1/03-approval/sign-off.md（核可與指派依據）
5. .agentic/records/phase-1/04-testing/neon-report-task-102.md（實測報告）
6. 實際變更檔案與測試（請執行 `git diff` 並檢查未追蹤新檔）：
   - web/src/api/quantity.ts
   - web/src/api/metrics.ts
   - web/src/api/metrics.test.ts
   - web/src/components/EventsPanel.tsx
   - web/src/components/EventsPanel.css
   - web/src/components/EventsPanel.test.tsx
   - web/src/features/overview/data.ts
   - web/src/features/overview/data.test.ts
   - web/src/features/overview/Overview.tsx
   - web/src/features/overview/overview.css
   - web/src/features/overview/Overview.test.tsx
   - web/src/routes/Console.tsx
   - web/src/routes/Console.test.tsx
   - web/src/mocks/browser.ts
   - web/scripts/browser-check.mjs

【審查重點】
- 契約與計畫符合度：
  - `MetricsProvider` / `ResourceUsage` / `NodeMetricsSnapshot` / `PodMetricsSnapshot` 與 `spec.md` 第 3 節一致，404/503/403 降級且取消請求（AbortError / Session changed）照常拋出。
  - `EventsPanel` 時間欄位優先序、`events.k8s.io/v1` 欄位、UID 優先物件篩選、最新 500 筆上限與總數標示、Warning 顏色＋圖示區分與切換、刷新時捲動錨點保留與切範圍重置。
  - Overview 嚴格以 Node list SSAR 分流（無權限者絕不送叢集請求、不顯示叢集資料或權限錯誤）；Node 暫時失敗保留先前資料並轉 `Unknown`、Node 403 停止顯示並重查權限；`Scaled to zero` 不影響整體健康。
  - 容量與有效 Pod requests（含 init 峰值、sidecar init、pod-level requests、overhead）計算正確，排除 `Succeeded`/`Failed` 與未排程 Pod，且 Pod usage 排除終止 Pod 樣本並標示不完整覆蓋。
  - 30 秒非疊加輪詢、保留舊內容與 `Last updated` 行為（失敗不推進）。
- 模組邊界與 Git 乾淨度：僅修改核可之 15 個 Target Files，無新增相依套件，無寫死色碼（全採 M3 tokens）。
- 正確性、邊界條件與退化風險：確認 `mocks/browser.ts` 跨 namespace collection 授權不破壞 `dev`/`alice` 隔離、CSRF 與既有測試保護。
- 測試證據：確認 `lint`、`typecheck`、`test`、`build`、`check:browser` 全數通過。

【輸出要求】
依 .agentic/records/template/02-peer-review/review-template.md 寫入
.agentic/records/phase-1/02-peer-review/opus-review-task-102.md（複審加 -round-N）。
每條問題須附 `path:line`、問題描述、影響與建議修法，區分 Major（阻擋）與 Minor。
Verdict 僅限 APPROVED 或 REQUEST_CHANGES（有未解 Major 不得 APPROVED）。
檔案末行請務必放上 `<!-- review complete -->` 定稿標記；切勿代勾 sign-off.md。
```

<!-- review complete -->
