# Owner Acceptance Evidence · task-102（Round 1）

- **Phase / Task**: `phase-1` / `task-102`（Overview 與共用的用量、event 呈現）
- **Owner**: `neon`（run `0090`，代使用者執行 ACCEPT）
- **Date**: `2026-12-31`
- **Acceptance Card**: [cards-task-102.md](../../05-acceptance/cards-task-102.md)（`v1`）
- **Walkthrough**: [walkthrough-task-102.md](../../05-acceptance/walkthrough-task-102.md)
- **Evaluated Baseline**: `dcfa5e8d05be8d191b253cb9e540fe1f8e76f27f` + run `0088` 審查通過工作區差異

---

## 逐條實測紀錄與判定

### 第 1 條：叢集視圖總覽（AC10）

- **執行指令／操作**：以隔離 Chromium 情境透過 Playwright 連線本機 Vite mock 伺服器（`./node_modules/.bin/vite --mode mock --host 127.0.0.1 --port 5197`），以 `admin`/`admin` 登入並分別檢查 `/` 與 `/overview`，驗證 Kubernetes 版本、Node Ready 數、整體狀態、`kube-system` 與 `platform-system` 核心服務與 Static Pod、容量與 Pod usage 表格及 `Cluster events` 欄位，並實際檢視 `1440-dark-overview.png`、`1440-light-overview.png`、`390-dark-overview.png`、`390-light-overview.png`。
- **實際輸出**：
  ```text
  CARD1_PASS version=v1.37.0 nodesReady=2/2 overall=Healthy services=9_verified clusterEventHeaders=["Time","Type","Namespace","Reason","Object","Message","Count"] rootMatchesOverview=true
  ```
- **截圖目視確認**：畫面清楚顯示 `v1.37.0`、`2 / 2`、`Healthy`、`kube-system`（`cilium`、`coredns` 及四項控制平面 `Static Pod`）與 `platform-system`（`platform-apiserver`、`platform-controller`、`platform-gateway`）服務表（含 Ready／Restarts／Status）、Capacity and Pod usage（總計與 `worker-1`/`worker-2`）與帶 `Namespace` 欄及 Warning 雙重標示的 `Cluster events`。
- **判定**：**PASS**

### 第 2 條：健康狀態邊界、手算容量與 Metrics 降級／替換（AC11–AC14）

- **執行指令**：在 `web/` 執行 `npm test -- src/api/metrics.test.ts src/features/overview/data.test.ts src/features/overview/Overview.test.tsx`
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  ✓ src/features/overview/data.test.ts (5 tests) 10ms
  ✓ src/api/metrics.test.ts (7 tests) 9ms
  ✓ src/features/overview/Overview.test.tsx (7 tests) 249ms

  Test Files  3 passed (3)
       Tests  19 passed (19)
  ```
- **判定**：**PASS**（3 測試檔共 19 項測試全數通過，完整涵蓋 Deployment `1/2`／`0/1`／`0/0`、Node 失敗轉 `Unknown` 並保留既有資料與時間戳、固定 Node A/B 容量手算與排除 `Succeeded`/`Failed`/未排程 Pod、metrics 404/503 降級顯示 `—` 並附說明，以及注入假 `MetricsProvider` 顯示自訂數值。）

### 第 3 條：專案視圖與權限隔離（AC15）

- **執行指令／操作**：
  1. 以隔離 Chromium 情境透過 Playwright 分別以 `dev`/`dev`（同步錄製所有 `/k8s/` 網路請求）與 `alice`/`alice` 登入模擬模式檢查 Overview。
  2. 在 `web/` 執行 `npm test -- src/routes/Console.test.tsx src/features/overview/Overview.test.tsx`。
- **實際輸出**：
  - 瀏覽器實測（exit `0`）：
    ```text
    CARD3_BROWSER_PASS devAlerts=0 devEventHeaders=["Time","Type","Reason","Object","Message","Count"] forbiddenClusterRequests=0 aliceEmptyQuota=verified
    ```
  - 定向單元測試（exit `0`）：
    ```text
    ✓ src/features/overview/Overview.test.tsx (7 tests) 255ms
    ✓ src/routes/Console.test.tsx (2 tests) 122ms

    Test Files  2 passed (2)
         Tests  9 passed (9)
    ```
- **判定**：**PASS**（`dev` 顯示 `Project: dev`、Pod 狀態、Deployment 可用數、`dev-quota` 與無 `Namespace` 欄之 `Project events`，畫面無 `kube-system`／`Core services`／錯誤訊息，且網路請求零觸發 `/version`、`/api/v1/nodes`、跨 namespace 清單或 `metrics.k8s.io`；`alice` 顯示 `Project: team-a` 與 `No ResourceQuota configured for this project.`。）

### 第 4 條：共用事件上限、捲動錨點、30 秒輪詢與全站品質（AC1、AC16）

- **執行指令與實際輸出**：

| 目錄 | 命令 | Exit Code | 實際輸出摘要 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | `0` | ESLint 通過（0 errors） |
| `web/` | `npm run typecheck` | `0` | `tsc --noEmit` 通過（0 errors） |
| `web/` | `npm test` | `0` | 14 個測試檔、56 個測試全數通過（含 `EventsPanel.test.tsx` 600 筆截斷 500 筆＋總數與 Warning 篩選、`Overview.test.tsx` 30 秒輪詢與時間更新） |
| `web/` | `npm run build` | `0` | `vite build` 建置成功（1.30s） |
| `web/` | `npm run check:browser` | `0` | 6 組檢查全數 PASS（含 1440px／390px Dark／Light 布局與對比、M3 色碼掃描、事件區滾輪捲動與刷新錨點保留、無整頁水平捲軸） |
| repo 根目錄 | `git diff --exit-code dcfa5e8d05be8d191b253cb9e540fe1f8e76f27f -- web/package.json web/package-lock.json` | `0` | 無新增 npm 相依套件 |

- **判定**：**PASS**

---

## 🏁 總結判定

驗收卡 `v1` 共 4 條全數實測通過（**ALL PASS**），核可結案並將任務檔狀態更新為 `CLOSED`。
