# 驗收卡 v1 · task-102 Overview 與共用的用量、event 呈現

- 交付版本為 `dcfa5e8d05be8d191b253cb9e540fe1f8e76f27f` 加上 run `0088` 審查通過的工作區差異（15 個 Target Files，無新增相依套件）。
- 前置：在 `web/` 執行各測試命令，或啟動 `npm run dev:mock` 並以瀏覽器開啟本機網址（帳號與密碼相同：`admin`、`dev`、`alice`）。完整指令與驗證細節見 [walkthrough-task-102.md](walkthrough-task-102.md)。

請逐條確認：

1. **叢集視圖總覽（AC10）**：在 `web/` 啟動 `npm run dev:mock`（或透過 `npm run check:browser` 的模擬模式）以 `admin`／`admin` 登入並開啟 `/` 與 `/overview` → 畫面顯示 Kubernetes 版本 `v1.37.0`、Nodes ready `2 / 2`、整體狀態 `Healthy`、`kube-system`（含 `coredns`、`cilium` 與四項控制平面 Static Pod）及 `platform-system` 核心服務的 ready/desired 與重啟數、容量與 Pod usage 表格，以及含 `Namespace` 欄位的跨 namespace 事件清單。
2. **健康狀態邊界、手算容量與 Metrics 降級／替換（AC11–AC14）**：在 `web/` 執行 `npm test -- src/api/metrics.test.ts src/features/overview/data.test.ts src/features/overview/Overview.test.tsx` → 全部測試 exit 0，覆蓋 Deployment `1/2`（`Degraded`）、`0/1`（`Down`）、`0/0`（`Scaled to zero` 不影響整體狀態）、Node 失敗轉 `Unknown` 並保留既有資料與時間戳、Node A/B 固定資料手算容量與排除 `Succeeded`/`Failed` 及未排程 Pod、metrics 404/503 降級顯示 `—` 並附說明，以及注入假 `MetricsProvider` 不改畫面即可顯示自訂用量。
3. **專案視圖與權限隔離（AC15）**：在模擬模式以 `dev`／`dev` 與 `alice`／`alice` 開啟 Overview，並執行 `npm test -- src/routes/Console.test.tsx src/features/overview/Overview.test.tsx` → `dev` 顯示 `Project: dev`、Pod 各狀態計數、Deployment 可用數、`dev-quota` 配額與專案事件（無 `Namespace` 欄、無 Node／`kube-system`／錯誤訊息，且網路未請求 `/version`、`/api/v1/nodes`、跨 namespace 清單或 metrics）；`alice` 顯示 `Project: team-a` 與 `No ResourceQuota configured for this project.`。
4. **共用事件上限、捲動錨點、30 秒輪詢與全站品質（AC1、AC16）**：在 `web/` 依序執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser`，並於 repo 根目錄確認 `git diff --exit-code dcfa5e8d05be8d191b253cb9e540fe1f8e76f27f -- web/package.json web/package-lock.json` → 各命令皆 exit 0；600 筆混合時間格式事件顯示最新 500 筆並註明總數 600、Warning 篩選與圖示生效、30 秒輪詢更新事件與 `Last updated` 且不清空既有內容，瀏覽器滑鼠滾輪捲動事件區後注入新事件刷新仍保留原可見列位置，1440px 與 390px 的 Dark／Light 對比、M3 色碼掃描與無整頁水平捲軸檢查皆通過。

Owner 實測後以條次記錄操作、實際輸出與判定，彙整至 `04-testing/evidence/task-102-owner-acceptance-round-1.md`。
