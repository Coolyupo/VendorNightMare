# Task task-103: Workloads 的視野切換與 Deployments、Pods、Autoscaling

- **Phase**: `phase-1`
- **Status**: `CLOSED`
- **Spec Reference**: [spec.md](../spec.md)
- **Blueprint Reference**: [phase-1-blueprint.md](../phase-1-blueprint.md)
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Dependencies**: `task-101`, `task-102`

---

## 🎯 Scope

涵蓋 blueprint 需求 **17–21、42、43**（分頁架構與前三個分頁 Deployments、Pods、Autoscaling，以及 Workloads 雙視野與事件總覽）：

1. **管理者與使用者雙視野（需求 42、43）**：
   - 依實際權限（能否列出所有 namespace 的 Pod，不依帳號或群組名稱）判定管理者／使用者視野。
   - 管理者預設為 `All namespaces`（cluster scope），可與單一專案（namespace scope）切換，畫面清楚標示目前視野；`All namespaces` 時各 namespaced 分頁多一欄 `Namespace` 並提供 namespace 篩選，切換分頁保留視野與篩選。
   - 使用者固定為目前專案，隱藏切換選項，不顯示也不請求全叢集資料。
   - 列操作作用於該列所屬 namespace；在 `All namespaces` 建立資源前必須先選擇 namespace。
2. **Workloads 分頁框架（需求 17）**：建立清晰的純文字分頁（預設 Deployments），不出現 `v1`、`apps/v1`、`autoscaling/` 等 API 版本或群組字樣（YAML 內容除外），保留插槽供 `task-104` 接入 Volume Claims、Volumes、ConfigMaps、Secrets。
3. **Deployments 與 Autoscaling 分頁（需求 18）**：
   - Deployments 列出名稱、狀態、Ready（ready／desired）、Up-to-date、Available、HPA 摘要（目前副本數、min–max、各指標目前值／目標值，無則 `—`）、CPU／記憶體用量（經 `task-102` 的 `MetricsProvider`）、Age；點開可檢視其所屬 ReplicaSet（revision、desired、ready、Age）與 Pod。
   - Autoscaling 分頁列出目標、min、max、目前與期望副本數、各指標目前值／目標值，以及無法擴縮原因。
4. **Pods 分頁（需求 19）**：列出名稱、狀態（反映真實原因如 `CrashLoopBackOff`、`ImagePullBackOff`、`Terminating`，非僅 phase）、Ready 容器數、重啟次數、Node、IP、CPU／記憶體用量、Age；點開顯示容器狀態與該 Pod 的 event。
5. **Workloads 事件總覽（需求 20）**：整合 `task-102` 共用事件元件，顯示目前視野（單專案或 `All namespaces` 含 namespace 欄）最新 500 筆事件（超過註明總數）、固定高度滾輪捲動、Warning 區分與篩選、30 秒內更新且不打斷捲動位置；Pod 展開事件使用相同排序與呈現。
6. **既有操作與 HPA Scale 保護（需求 21）**：保留 YAML 檢視／編輯、建立、刪除（M3 對話框）、Scale、Restart rollout、Logs、Terminal 並依權限顯示；對受 HPA 管理的 Deployment 執行 Scale 時，先顯示副本數會被 HPA 覆寫的 M3 提示，確認後仍可送出。

---

## 🔌 Contracts

- 消費 `task-101` 的 M3 設計系統與對話框，以及 `task-102` 的 `MetricsProvider` 與共用事件元件。
- 遵守 [spec.md](../spec.md) 第 5 節（Workloads 視野與分頁契約），提供可擴充的視野狀態、namespace 篩選與分頁容器供 `task-104` 無縫接入儲存與設定分頁。

---

## ✅ Acceptance Criteria

對應 blueprint 驗收條件 **18–21、44（視野切換與 `dev` 隔離核心部分）、45、46**（並維持驗收條件 **1、13** 通過）：

- **AC18（對應總表 18）**：測試資料含一個由 HPA 管理的 Deployment（min 2、max 5、目前 3、CPU 60%／80%）→ Deployments 與 Autoscaling 顯示相同數值；點開 Deployment → 列出其 ReplicaSet 與 Pod，不含其他 Deployment 的。
- **AC19（對應總表 19）**：測試資料含 `CrashLoopBackOff`、`ImagePullBackOff` 與刪除中的 Pod → 分別顯示該原因與 `Terminating`；點開 Pod → 只顯示該 Pod 的 event。
- **AC20（對應總表 20）**：提供 600 筆時間欄位格式不同的 event → 顯示最新 500 筆、由新到舊，並註明總數 600；在區塊內滾動滑鼠滾輪 → 區塊捲動而頁面版面不變；切換只看 Warning → 只剩 Warning；向下捲動後加入新事件 → 30 秒內出現，且原本看的項目位置不變。
- **AC21（對應總表 21）**：對有 HPA 的 Deployment 執行 Scale → 先出現覆寫提示，確認後送出；YAML 編輯、Restart rollout、Logs、Terminal 在模擬模式皆可完成；`alice` 看不到其無權限的操作。
- **AC44（對應總表 44 核心部分）**：以 `admin` 開啟 Workloads → 預設為 `All namespaces`，同時列出多個 namespace 的資源且有 namespace 欄；依 namespace 篩選後切換分頁 → 視野與篩選保留；切到單一專案 → 只剩該專案的資源。以 `dev` 開啟 → 沒有切換選項，只有 `dev` 專案的資源，且過程中沒有送出跨 namespace 的讀取請求。
- **AC45（對應總表 45）**：以測試替身提供一個不屬於 `admins` 群組、但能列出所有 namespace Pod 的帳號 → 得到管理者視野。
- **AC46（對應總表 46）**：在 `All namespaces` 中，對兩個 namespace 內同名的 Deployment 之一執行 Scale → 只有所選 namespace 的那個改變；建立資源（含為 `task-104` 共用之建立流程）時未選 namespace → 無法送出。
