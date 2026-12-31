# Owner Acceptance Evidence: task-M001 (Round 1)

- **Owner**: neon（run `0153`，受使用者委任代行驗收）
- **Date**: 2026-12-31
- **Track / Task**: Maintenance / `task-M001`
- **Acceptance Card**: [acceptance-card.md](../../05-acceptance/acceptance-card.md)（v1）
- **Git Baseline & Scope**: Base Commit `19364def75e7c28f2db491e89485e05122edc4d3` + 33 個核可 Target Files 的工作區差異（[neon-review.md](../../02-peer-review/neon-review.md) 第 1 輪 APPROVED）
- **Execution Environment**: WSL2、Playwright Chromium、實際啟動 `web/` 的 `npm run dev:mock -- --port 5173 --strictPort`（`http://localhost:5173`），每條均開啟全新瀏覽器 context 重新整理後實測，並以 1280×900 及 390×844 視窗驗證；實測截圖目視對照五張參考圖後已清理 `/tmp/accept-m001-shots`。

## 執行指令

在 `/mnt/g/VendorNightmare/web` 透過 Node + Playwright 啟動 `npm run dev:mock -- --port 5173 --strictPort`，並對 `http://localhost:5173` 逐條自動化操作驗收卡 v1 第 1～5 條（每個情境獨立 `browser.newContext`，依前置條件選擇 Project `team-a`、`admin`/`alice`/`dev` 登入），並對五頁 1280px dark 畫面擷圖目視比對。

## 逐條實測結果與判定

### 第 1 條：【外框／Overview】— **PASS**

- **執行動作**：以 `admin` 登入、選 `team-a`，檢查摘要卡數與 `Nodes Ready`；於 `kube-system` 表按 `Next`，再於該表搜尋 `kube-`，同時檢視 `platform-system` 表列數；點擊頂列 `Light` 按鈕並執行 `page.reload()`；將視窗縮至 `390×844`，逐一透過 `Main menu` 切換開啟 Overview、Workloads、Traffic、Catalog、Explorer 五頁，量測 `document.documentElement.scrollWidth <= clientWidth`。
- **實際輸出**：
  ```text
  SERVER_READY: http://localhost:5173
  1.cardCount: 4
  1.nodesReadyCard: Nodes Ready 2 / 2 Ready / total
  1.kubeSummaryBefore: Showing 1–6 of 7 services
  1.kubeSummaryPage2: Showing 7–7 of 7 services
  1.kubeSummaryFiltered: Showing 1–4 of 4 services
  1.platformSystemRows: 3
  1.themeBefore: dark | themeAfterReload: light
  1.390pxOverflow: Overview: 390/390, Workloads: 390/390, Traffic: 390/390, Catalog: 390/390, Explorer: 390/390
  ITEM_1_PASS
  ```
- **判定**：**PASS**。四張摘要卡 `Nodes Ready` 顯示 `2 / 2`；`kube-system` 翻頁與搜尋後頁碼文字依序由 `Showing 7–7 of 7 services` 變為 `Showing 1–4 of 4 services`，`platform-system` 維持 3 列不受影響；切亮色重整後維持 `light`；390px 下五頁均為 `390/390` 無整頁水平溢出。

### 第 2 條：【Workloads】— **PASS**

- **執行動作**：以 `admin` 開 Workloads → Deployments，檢視 tabs 文字與首列操作按鈕；按 `Next`，再搜尋 `EXAMPLE/FRONTEND`；清空搜尋後把 Scope 改為 `Project: team-a`；另以全新 context 登入 `alice` 檢視 Deployments 列操作按鈕與 `Create Deployment` 按鈕。
- **實際輸出**：
  ```text
  2.tabTexts: ["Deployments","Pods","Autoscaling","Volume Claims","Volumes","ConfigMaps","Secrets"]
  2.adminFirstRowActions: ["YAML","Delete","Scale","Restart rollout"]
  2.page1: Showing 1–6 of 8 deployments | page2: Showing 7–8 of 8 deployments
  2.filtered: Showing 1–3 of 3 deployments
  2.projectTeamA: Showing 1–2 of 2 deployments
  2.aliceActionButtons: ["YAML"] | createCount: 0
  ITEM_2_PASS
  ```
- **判定**：**PASS**。頁碼依序顯示 `Showing 7–8 of 8 deployments`、`Showing 1–3 of 3 deployments`、`Showing 1–2 of 2 deployments`；七個 tabs 皆為純文字無數字；`admin` 具 `YAML`、`Delete`、`Scale`、`Restart rollout`，`alice` 僅有 `YAML` 且無 `Create Deployment`。

### 第 3 條：【Traffic】— **PASS**

- **執行動作**：以 `admin` 開 Traffic，量測 `Path simulation`、`Service flows`、`Traffic flow graph` 三區塊的垂直座標 `y`；Source type 選 `Ingress rule`、Source rule 選 `web-ingress`，按 `Simulate` 檢視結果與拓撲節點 `service/web` 的 `data-state`；於服務流向搜尋框輸入 `web-2`。
- **實際輸出**：
  ```text
  3.verticalOrderY: { simY: 264, flowsY: 456, graphY: 1165 }
  3.simResultText: Result Blocked At least one step blocks this traffic. Ingress rule Allowed The rule sends traffic to Service web on port 80. Service Allowed Service web exposes port 80/TCP. Endpoint Allowed web-2:8080 is ready. Source egress Undetermined ... (assert.ok includes 'Blocked' & 'allow-web-ingress' 通過)
  3.webNodeState: path-blocked
  3.flowSearchInfo: Showing 1–1 of 1 service flows
  ITEM_3_PASS
  ```
- **判定**：**PASS**。由上而下依序為路徑模擬（`y=264`）、服務流向（`y=456`）、完整拓撲（`y=1165`）；模擬結果判定為 `Blocked` 且列出 `allow-web-ingress`，拓撲節點 `service/web` 同步標示 `path-blocked`；搜尋 `web-2` 後顯示 `Showing 1–1 of 1 service flows`。

### 第 4 條：【Explorer】— **PASS**

- **執行動作**：以 `admin` 開 Explorer，在 `Workloads` 分類按 `Next`，再於 `Search resources` 輸入 `storageclass` 並點擊進入；另以全新 context 登入 `dev` 搜尋 `storageclass`，並直接瀏覽 `/explorer/storage.k8s.io/storageclasses`。
- **實際輸出**：
  ```text
  4.adminWorkloadsPage2: Showing 7–7 of 7 kinds
  4.adminStorageClassUrl: http://localhost:5173/explorer/storage.k8s.io/storageclasses
  4.adminStorageClassContent: ← Back to Explorer StorageClass Loading resources…
  4.devSearchMsg: No resources match "storageclass".
  4.devDirectUrlResult: Access denied
  ITEM_4_PASS
  ```
- **判定**：**PASS**。`admin` 於 `Workloads` 第 2 頁看到 `Showing 7–7 of 7 kinds`，搜尋 `storageclass` 可點開進入 `/explorer/storage.k8s.io/storageclasses`；`dev` 搜尋顯示 `No resources match "storageclass".`，直接開網址顯示 `Access denied`。

### 第 5 條：【Catalog】— **PASS**

- **執行動作**：以 `admin` 開 Catalog（Project `team-a`），將 `Per page` 改為 `16`；點 `Install Plain Chart`、Release name 填 `accept-demo` 完成安裝；切 Project 到 `team-b` 檢查是否可見 `accept-demo`，切回 `team-a` 後刪除 `accept-demo`（輸入名稱確認）；另以全新 context 登入 `dev` 開 Catalog 檢視來源摘要、`Sources` 連結與 `Add source` 按鈕。
- **實際輸出**：
  ```text
  5.initialInstalledBadge: 1 installed
  5.chartsInfoAfter16: Showing 1–9 of 9 charts
  5.afterInstallBadge: 2 installed
  5.teamBHasAcceptDemo: 0
  5.afterDeleteBadge: 1 installed
  5.devCatalogCounts: {
    devSourcesLink: 0,
    devAddSourceBtn: 0,
    devSummaryCardCount: 1,
    devSummaryCards: [ 'Installed releases\n\nIn project dev\n\n0 installed' ]
  }
  ITEM_5_PASS
  ```
- **判定**：**PASS**。改為每頁 16 後圖卡顯示 `Showing 1–9 of 9 charts`；安裝後計數由 `1 installed` 變為 `2 installed`，切換至 `team-b` 看不到 `accept-demo`，刪除後回復 `1 installed`；`dev` 僅見 releases 摘要卡，無來源摘要、`Sources` 連結與 `Add source` 按鈕。

## 視覺對照與未執行範圍

- 已目視檢視本次實測於 1280px dark 擷取的五頁畫面（Overview、Workloads、Traffic、Explorer、Catalog），均與 `tests/custom_errors/phase-1-ui-design-hotfix/` 五張參考圖的深藍外框、青色主操作、頁首控制列與內容階層一致，且未杜撰無 API 來源之遙測數據。
- **未執行項目（依驗收卡與 walkthrough 既定限制）**：`tests/e2e/run.sh browser` 與 `tests/e2e/run.sh catalog` 需連接已安裝實機叢集，本次驗收依驗收卡前置在 `dev:mock` 環境完成，實機叢集整合測試未執行。
- **暫存檔清理**：本次驗收於 `/tmp/accept-m001-shots` 產生的暫存截圖已全數刪除，未改動任何產品檔案。

## 總判定

**ALL PASS（5 / 5 通過）** — 核可驗收卡 v1，將 `task-M001` 設為 `CLOSED` 並回報 `approve`。
