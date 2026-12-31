# Task task-102: Overview 與共用的用量、event 呈現

- **Phase**: `phase-1`
- **Status**: `CLOSED`
- **Spec Reference**: [spec.md](../spec.md)
- **Blueprint Reference**: [phase-1-blueprint.md](../phase-1-blueprint.md)
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Dependencies**: `task-101`

---

## 🎯 Scope

涵蓋 blueprint 需求 **9–16** 及需求 **20** 之共用事件呈現基礎：

1. **叢集視圖（能列出 Node 者）**：顯示 Kubernetes 版本、Node Ready 數／總數與整體狀態（全部 Node Ready 且核心服務皆 Healthy 為 `Healthy`，否則 `Degraded`；讀取失敗為 `Unknown`，不可顯示成 Healthy）。
2. **核心服務監控**：分兩區列出 `kube-system` 與 `platform-system` 的 Deployment、StatefulSet、DaemonSet，以及 `kube-system` 中存在的控制平面 static Pod（`kube-apiserver`、`etcd`、`kube-controller-manager`、`kube-scheduler`）；每項顯示 ready／desired、重啟次數與狀態（`Healthy`、`Degraded`、`Down`、`Scaled to zero` 且 desired=0 不影響整體狀態）。
3. **容量與用量計算**：顯示 CPU、記憶體、Pod 數的全叢集合計與各 Node 的 allocatable、已 request 量與比例；metrics API 可用時另顯示 CPU 與記憶體實際用量；已結束（`Succeeded`、`Failed`）的 Pod 不計入。
4. **Metrics 降級與可替換來源界線**：建立 `MetricsProvider` 介面與 `metrics.k8s.io` 實作；metrics API 回應 404／503 或不可用時，畫面其他內容照常顯示，用量欄位顯示 `—` 並說明無法取得，不出現整頁錯誤；日後替換資料來源不需修改畫面元件。
5. **共用事件呈現元件與叢集 Event**：叢集視圖顯示跨 namespace event（含 namespace 欄），並設計為共用事件元件以供 `task-103`／`task-104` 沿用（依最後發生時間由新到舊、固定高度捲動、最多最新 500 筆並註明總數、Warning 顏色與文字／圖示區分、只看 Warning 篩選、更新不打斷捲動位置）。
6. **專案視圖（不能列出 Node 者）**：顯示目前專案的 Pod 各狀態數量、Deployment 可用數量、ResourceQuota 用量（未設定時明確說明）與該 namespace 的 event；不可出現叢集層級資料，也不因權限不足顯示錯誤。
7. **自動更新**：Overview 資料最慢每 30 秒更新一次，顯示最後更新時間，更新時不清空既有內容。

---

## 🔌 Contracts

- 遵守 [spec.md](../spec.md) 第 3 節（可替換 Metrics 資料來源契約）與第 4 節（共用 Event 清單契約）。
- 嚴格以登入者透過 gateway 的實際權限讀取資料，不得對無 Node 權限的使用者呈現叢集資訊或錯誤訊息。
- 沿用 `task-101` 的 M3 色彩角色與響應式版面規範；擴充模擬模式資料涵蓋叢集視圖與專案視圖。

---

## ✅ Acceptance Criteria

對應 blueprint 驗收條件 **10–16**（並維持驗收條件 **1** 通過）：

- **AC10（對應總表 10）**：以 `admin` 開啟 Overview，且所有 Node 與核心服務正常 → 顯示版本、Node 數、`Healthy`，以及兩個 namespace 的核心服務與 ready／desired。
- **AC11（對應總表 11）**：以測試替身讓一個 `kube-system` Deployment 為 1/2，另一個為 0/1 → 分別顯示 `Degraded`、`Down`，整體為 `Degraded`；讓 Node 讀取失敗 → 整體為 `Unknown`；讓某服務 desired 為 0 → 顯示 `Scaled to zero` 且整體狀態不受影響。
- **AC12（對應總表 12）**：以固定的 Node、Pod（含一個 Succeeded Pod）與 metrics 資料執行測試 → allocatable、request、用量與比例等於手算結果，Succeeded Pod 不計入。
- **AC13（對應總表 13）**：讓 metrics API 回應 404 與 503 → Overview（及後續 Workloads 共用元件）其他內容正常，用量為 `—` 並有說明。
- **AC14（對應總表 14）**：測試中以另一個假的用量來源取代 `metrics.k8s.io` 來源 → 不改動畫面元件即可顯示該來源的數值。
- **AC15（對應總表 15）**：以 `dev` 開啟 Overview → 顯示 `dev` 專案的 Pod、Deployment、quota 與 event，畫面沒有 Node、`kube-system` 資料或錯誤訊息。
- **AC16（對應總表 16）**：叢集 event 有跨 namespace 的資料 → 由新到舊排列且顯示 namespace；更新測試資料並推進時間 30 秒 → 內容與最後更新時間都改變，期間既有內容沒有消失。
