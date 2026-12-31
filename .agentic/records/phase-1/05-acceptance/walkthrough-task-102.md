# Walkthrough & Acceptance: neon - task-102

- **Agent**: neon（Implementer，HANDOFF run 0089）
- **Date**: 2026-12-31
- **Track / Task**: Phase Track / `phase-1` `task-102`（Overview 與共用的用量、event 呈現）
- **Delivery Git Baseline & Card Version**: Base Commit `dcfa5e8d05be8d191b253cb9e540fe1f8e76f27f` + run `0088` 審查 `APPROVED` 之工作區差異；Acceptance Card `v1`
- **相關文件**：[核可計畫 v1](../01-planning/sol-plan-task-102.md) · [測試報告](../04-testing/neon-report-task-102.md) · [獨立審查](../02-peer-review/opus-review-task-102.md) · [驗收卡 v1](cards-task-102.md)

---

## 🚀 Accomplishments & Changes

依 [spec.md](../../../phases/phase-1/spec.md) 第 1–4 節與核可計畫完成以下成果：

1. **Kubernetes 數量解析與可替換 `MetricsProvider` 契約（需求 11–13）**：
   - 建立 [quantity.ts](file:///mnt/g/VendorNightmare/web/src/api/quantity.ts) 精確解析 CPU（nanocores）、記憶體（bytes）與 Pod 數（支援十進位／二進位後綴與科學記號）並提供格式化工具。
   - 建立 [metrics.ts](file:///mnt/g/VendorNightmare/web/src/api/metrics.ts) 匯出 `ResourceUsage`、`NodeMetricsSnapshot`、`PodMetricsSnapshot`、`MetricsProvider` 介面、`metrics.k8s.io/v1beta1` 預設實作與 React Context／prop 注入機制；404／503／403 降級回傳不可用 snapshot 與原因，取消請求則照常拋出 `AbortError`／`Session changed`。
2. **共用事件呈現元件 `EventsPanel`（需求 14、20）**：
   - 建立 [EventsPanel.tsx](file:///mnt/g/VendorNightmare/web/src/components/EventsPanel.tsx) 與 [EventsPanel.css](file:///mnt/g/VendorNightmare/web/src/components/EventsPanel.css)，供 Overview 及後續 `task-103`／`task-104` 沿用。
   - 支援 `eventTime` → `series.lastObservedTime` → `lastTimestamp` → `deprecatedLastTimestamp` → `firstTimestamp` → `deprecatedFirstTimestamp` → `metadata.creationTimestamp` 正規化與 `events.k8s.io/v1` 欄位、UID 優先物件篩選、穩定由新至舊排序、最新 500 筆上限並標示範圍總數、Warning 顏色與圖示雙重區分及切換、固定高度捲動區與刷新捲動錨點保留。
3. **Overview 叢集視圖與專案視圖（需求 9–16）**：
   - 建立 [data.ts](file:///mnt/g/VendorNightmare/web/src/features/overview/data.ts)、[Overview.tsx](file:///mnt/g/VendorNightmare/web/src/features/overview/Overview.tsx)、[overview.css](file:///mnt/g/VendorNightmare/web/src/features/overview/overview.css)。
   - 嚴格以 `list nodes` SSAR 結果分流：有權限者進入叢集視圖（K8s 版本、Node Ready、整體狀態 `Healthy`/`Degraded`/`Unknown`、`kube-system` 與 `platform-system` 核心服務與控制平面 static Pod、跨舊新 ReplicaSet 的 owner UID 重啟加總、含 init／sidecar／pod-level／overhead 的有效 Pod requests 與 Pod usage、跨 namespace 事件）；Node 回 403 時立即停止呈現叢集資料並重查權限。
   - 無權限者進入專案視圖（Pod 各狀態計數、Deployment 可用數、ResourceQuota 用量或未設定說明、專案事件），嚴格不發送叢集或跨 namespace 請求，且無權限錯誤畫面。
   - 每 30 秒非疊加同步輪詢，刷新期間保留既有資料，失敗不推進 `Last updated` 並標示狀態。
4. **接線、模擬模式與瀏覽器驗證**：
   - 更新 [Console.tsx](file:///mnt/g/VendorNightmare/web/src/routes/Console.tsx) 接上 `<Overview />`，更新 [Console.test.tsx](file:///mnt/g/VendorNightmare/web/src/routes/Console.test.tsx) 驗證專案隔離。
   - 擴充 [browser.ts](file:///mnt/g/VendorNightmare/web/src/mocks/browser.ts) 支援跨 namespace 集合授權與完整叢集／專案 fixtures，並於 [browser-check.mjs](file:///mnt/g/VendorNightmare/web/scripts/browser-check.mjs) 驗證 1440px／390px Dark／Light 布局與對比、事件滾輪與刷新錨點、`dev` 與 `alice` 專案視圖。

### Modified / New Files（15 個 Target Files）

- [quantity.ts](file:///mnt/g/VendorNightmare/web/src/api/quantity.ts)
- [metrics.ts](file:///mnt/g/VendorNightmare/web/src/api/metrics.ts)
- [metrics.test.ts](file:///mnt/g/VendorNightmare/web/src/api/metrics.test.ts)
- [EventsPanel.tsx](file:///mnt/g/VendorNightmare/web/src/components/EventsPanel.tsx)
- [EventsPanel.css](file:///mnt/g/VendorNightmare/web/src/components/EventsPanel.css)
- [EventsPanel.test.tsx](file:///mnt/g/VendorNightmare/web/src/components/EventsPanel.test.tsx)
- [data.ts](file:///mnt/g/VendorNightmare/web/src/features/overview/data.ts)
- [data.test.ts](file:///mnt/g/VendorNightmare/web/src/features/overview/data.test.ts)
- [Overview.tsx](file:///mnt/g/VendorNightmare/web/src/features/overview/Overview.tsx)
- [overview.css](file:///mnt/g/VendorNightmare/web/src/features/overview/overview.css)
- [Overview.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/overview/Overview.test.tsx)
- [Console.tsx](file:///mnt/g/VendorNightmare/web/src/routes/Console.tsx)
- [Console.test.tsx](file:///mnt/g/VendorNightmare/web/src/routes/Console.test.tsx)
- [browser.ts](file:///mnt/g/VendorNightmare/web/src/mocks/browser.ts)
- [browser-check.mjs](file:///mnt/g/VendorNightmare/web/scripts/browser-check.mjs)

---

## ⚙️ 手動驗收步驟（How to Manually Verify）

所有步驟均使用本機離線測試替身與 MSW 模擬模式，不連線任何真實 Kubernetes 叢集。

1. **叢集視圖總覽（AC10）**
   - 在 `web/` 執行 `npm run dev:mock`，以瀏覽器開啟輸出網址（預設 `http://localhost:5173/`），以 `admin`／`admin` 登入，檢查 `/` 與 `/overview`（或於自動化驗收直接檢視 `npm run check:browser` 執行結果與截圖 `web/node_modules/.cache/console-screenshots/1440-dark-overview.png`、`1440-light-overview.png`、`390-dark-overview.png`）。
   - 應該看到：Kubernetes 版本 `v1.37.0`、Nodes ready `2 / 2`、Overall health `Healthy`、`kube-system`（`cilium`、`coredns`、4 個控制平面 `Static Pod`）與 `platform-system`（`platform-apiserver`、`platform-controller`、`platform-gateway`）服務表（含 Ready 與 Restarts）、Capacity and Pod usage 總計與 `worker-1`/`worker-2` 逐 Node 表格，以及包含 `Namespace` 欄位的 `Cluster events`。

2. **健康狀態邊界、手算容量與 Metrics 降級／替換（AC11–AC14）**
   - 在 `web/` 執行：
     ```sh
     npm test -- src/api/metrics.test.ts src/features/overview/data.test.ts src/features/overview/Overview.test.tsx
     ```
   - 應該看到：3 個測試檔全部通過（exit code `0`），涵蓋 Deployment `1/2`（`Degraded`）、`0/1`（`Down`）、`0/0`（`Scaled to zero` 且整體維持 `Healthy`）、Node 503 刷新失敗轉 `Unknown` 且保留先前 Node 資料與時間戳、固定 Node A/B 容量與請求比例（`16.7%`/`25%`/`6.7%`）排除 `Succeeded`/`Failed`/未排程 Pod、metrics 404/503 顯示 `—` 與不可用說明，以及注入假 `MetricsProvider` 顯示自訂數值。

3. **專案視圖與權限隔離（AC15）**
   - 在模擬模式中以 `dev`／`dev` 登入 Overview（與 `alice`／`alice` 登入 Overview），並執行：
     ```sh
     npm test -- src/routes/Console.test.tsx src/features/overview/Overview.test.tsx
     ```
   - 應該看到：`dev` 僅顯示 `Project: dev`、Pod 各狀態計數、Deployment 可用數、`dev-quota` 配額與 `Project events`（無 `Namespace` 欄、無 `Core services`／`kube-system`／錯誤警告，網路請求僅限 `dev` 專案）；`alice` 顯示 `Project: team-a` 且顯示 `No ResourceQuota configured for this project.`。

4. **共用事件上限、捲動錨點、30 秒輪詢與全站品質（AC1、AC16）**
   - 在 `web/` 依序執行：
     ```sh
     npm run lint
     npm run typecheck
     npm test
     npm run build
     npm run check:browser
     ```
   - 在 repo 根目錄執行相依確認：
     ```sh
     git diff --exit-code dcfa5e8d05be8d191b253cb9e540fe1f8e76f27f -- web/package.json web/package-lock.json
     ```
   - 應該看到：全部指令 exit code `0`；`EventsPanel.test.tsx` 驗證 600 筆混合時間格式事件截斷顯示最新 500 筆並標示總數 600 與 Warning 篩選；`Overview.test.tsx` 驗證 30 秒輪詢不清空內容且更新事件與 `Last updated`；`browser-check.mjs` 驗證實際滾輪捲動與注入新事件刷新後錨點不漂移、1440px／390px Dark／Light 對比與無整頁水平捲軸及 M3 色碼掃描皆通過；無新增 npm 相依套件。
   - 磁碟產物：正式版輸出於 `web/dist/`、模擬版輸出於 `web/node_modules/.cache/mock-dist/`、截圖輸出於 `web/node_modules/.cache/console-screenshots/`（皆為 gitignored 本機建置快取，不影響 git 工作區）。

---

## ⚠️ Known Limitations

- 本任務所有瀏覽器與單元測試均於 MSW 模擬模式與測試替身執行，未連線真實 Kubernetes 叢集或實際 `metrics-server`（依規範禁止存取使用者 kube context）。
- Code Review（[opus-review-task-102.md](../02-peer-review/opus-review-task-102.md)）所列 3 項不阻擋之 Minor 建議（空 Warning 切換後重置錨點順序、`Last updated` 取必要查詢最小值、測試命名整理）保留供後續 `task-103` 整合 Workloads 事件或維護期微調，不在本輪 HANDOFF 改動產品程式碼。

---

## 🏁 User Acceptance Record

- **Status**: Awaiting Owner acceptance（ACCEPT 階段）
- **Acceptance Card**: [cards-task-102.md](cards-task-102.md)
- **Sign-Off（唯一三關 checkbox 來源）**: [sign-off.md](../03-approval/sign-off.md)

實測完成後之逐條輸出與判定將記錄於 `04-testing/evidence/task-102-owner-acceptance-round-1.md`；三關狀態由 orchestrator 維護於 `sign-off.md`。
