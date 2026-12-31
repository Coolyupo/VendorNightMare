# Implementation Plan: opus - task-103 Workloads 的視野切換與 Deployments、Pods、Autoscaling

Drafted by: opus（Planner，run 0092）
Date / Version: 2026-12-31 / v1
Phase / Task: phase-1 / task-103
Git Baseline: `77eb358`（工作區只有 orchestrator 維護的 `sign-off.md` 有變更）
依據：[blueprint](../../../phases/phase-1/phase-1-blueprint.md) 需求 17–21、42、43、[spec](../../../phases/phase-1/spec.md) 第 3–5 節、[任務檔](../../../phases/phase-1/tasks/task-103-workloads-scope-and-core-tabs.md)

---

## 🎯 Goal Summary

以新的 Workloads 頁取代目前的資源下拉選單：依實際權限提供全叢集或單一專案視野，完成 Deployments、Pods、Autoscaling 三個分頁與事件總覽，保留既有操作，並留下 task-104 可直接接入的分頁介面。

### 可觀察的驗收條件（編號同任務檔）

- **AC18**：HPA（min 2、max 5、目前 3、CPU 60%／80%）在 Deployments 與 Autoscaling 顯示相同數值；點開 Deployment 只列出它自己的 ReplicaSet 與 Pod。
- **AC19**：分別顯示 `CrashLoopBackOff`、`ImagePullBackOff`、`Terminating`；點開 Pod 只有該 Pod 的 event。
- **AC20**：600 筆時間格式不同的 event 只顯示最新 500 筆、由新到舊並註明 600；滾輪只捲動區塊；可只看 Warning；新事件 30 秒內出現且捲動位置不變。
- **AC21**：對有 HPA 的 Deployment 執行 Scale 會先提示覆寫，確認後才能送出；YAML 編輯、Restart、Logs、Terminal 可完成；`alice` 看不到無權限的操作。
- **AC44（核心）**：`admin` 預設 `All namespaces` 且有 namespace 欄，切換分頁保留視野與篩選，可切到單一專案；`dev` 沒有切換選項，也沒有送出跨 namespace 的讀取。
- **AC45**：不在 `admins` 群組但能列出所有 Pod 的帳號得到管理者視野。
- **AC46**：同名 Deployment 只 Scale 所選 namespace 的那個；全叢集視野建立資源時，未選 namespace 無法送出。
- **AC1、AC13**：五個 web 命令皆 exit 0；metrics 回 404／503 時用量為 `—` 並有說明，其他內容正常。

## 🔎 調查結論

基線實測：lint、typecheck、test（14 檔 56 測試）、check:browser 皆 exit 0，check:browser 約 10 秒。

| 現況 | 對設計的影響 |
| :-- | :-- |
| `useAllowed` 在查詢失敗時回傳 true | 適合「顯示操作按鈕」，**不可用於判定視野**；視野須明確得到 `allowed: true` 才成立 |
| `Resources.tsx` 的 watch 更新只比對 `metadata.name` | 全叢集視野會讓不同 namespace 的同名物件互相覆蓋；新清單一律以 `namespace/name` 為鍵 |
| 列操作的網址由清單路徑組成 | 全叢集清單路徑不可用於寫入；須由該列的 namespace 重新組路徑 |
| namespace 內的權限以 `SelfSubjectRulesReview` 逐一查詢 | 全叢集視野若逐 namespace 查會送出大量請求；先查全叢集權限，不足才逐 namespace |
| gateway 的 watch 接受一般 collection 路徑，每條連線上限 64 個訂閱 | 全叢集 watch 可直接使用，不必改 gateway |
| `Console.tsx` 以完整路徑比對頁面 | `/workloads/pods` 會變成 Unknown page，需改為前綴比對；萬用路由已涵蓋子路徑 |
| `PromptDialog`／`ConfirmDialog` 在 `onConfirm` 完成後一定呼叫 `onClose` | HPA 提示不能直接以 `ConfirmDialog` 串接 `PromptDialog`，見步驟 13 |
| `EventsPanel` 在結果為空時，不會重置範圍與捲動錨點（task-102 review Minor 1） | namespace 篩選會更常遇到，本 task 一併修正 |
| 模擬模式：watch 只通知 namespaced 路徑、PATCH 只淺層合併 `spec`、沒有 HPA 與 namespaces | 需補齊，否則全叢集畫面不更新，Restart 也會破壞 template |

## 🛠️ Architecture & Target Files

Workloads：
- `[NEW] web/src/features/workloads/Workloads.tsx`
- `[NEW] web/src/features/workloads/Workloads.test.tsx`
- `[NEW] web/src/features/workloads/data.ts`
- `[NEW] web/src/features/workloads/data.test.ts`
- `[NEW] web/src/features/workloads/useResourceList.ts`
- `[NEW] web/src/features/workloads/useResourceList.test.tsx`
- `[NEW] web/src/features/workloads/ResourceActions.tsx`
- `[NEW] web/src/features/workloads/DeploymentsTab.tsx`
- `[NEW] web/src/features/workloads/PodsTab.tsx`
- `[NEW] web/src/features/workloads/AutoscalingTab.tsx`
- `[NEW] web/src/features/workloads/workloads.css`

共用與既有程式：
- `[NEW] web/src/features/ResourceEditor.tsx`
- `[MODIFY] web/src/features/Resources.tsx`
- `[MODIFY] web/src/features/Resources.test.tsx`
- `[MODIFY] web/src/rbac/Can.tsx`
- `[MODIFY] web/src/rbac/Can.test.tsx`
- `[MODIFY] web/src/api/metrics.ts`
- `[MODIFY] web/src/features/overview/Overview.tsx`
- `[MODIFY] web/src/components/EventsPanel.tsx`
- `[MODIFY] web/src/components/EventsPanel.test.tsx`
- `[MODIFY] web/src/routes/Console.tsx`
- `[MODIFY] web/src/routes/Console.test.tsx`

模擬模式與瀏覽器檢查：
- `[MODIFY] web/src/mocks/browser.ts`
- `[MODIFY] web/scripts/browser-check.mjs`

不修改 Rust、CRD、Helm 與相依套件。

## 🔗 Interface & Mock Strategy

task-104 可依賴的介面：

```ts
type WorkloadScope =
  | { kind: 'cluster'; namespace?: string }  // namespace 為篩選值；未設即全部
  | { kind: 'project'; namespace: string };

interface WorkloadTabProps { scope: WorkloadScope; namespaces: string[] }

interface WorkloadTab {
  id: string;                         // 網址片段，例如 'pods'
  label: string;                      // 純文字名稱
  Component: ComponentType<WorkloadTabProps>;
  access?: (scope: WorkloadScope) => Access; // 未通過時隱藏分頁，直接開網址則 Access denied
  clusterScoped?: boolean;            // 不受視野與篩選影響，例如 Volumes
}

function useResourceList<T>(r: Resource, scope: WorkloadScope,
  options?: { enabled?: boolean; accept?: string; watch?: boolean }): ResourceList<T>;
```

- `accept` 與 `watch` 供 task-104 的 Secret 清單使用 metadata-only 投影並關閉 watch，避免內容隨清單或事件送出。
- 建立、YAML、刪除集中在 `ResourceActions.tsx`，各分頁只傳入 `Resource` 與該列物件。
- 本 task 只註冊前三個分頁。後四個分頁由 task-104 加入，此處不顯示空殼。

## 📝 Detailed Step-by-Step Execution Plan

### 1. 視野與頁面框架

1. [ ] `Workloads.tsx` 以 SSAR（`list pods`、不帶 namespace）判定視野，寫法比照 `checkNodeListAccess`。查詢中與失敗時不送出任何資源請求；失敗時顯示訊息並自動重試。不讀取帳號或群組名稱。
2. [ ] 管理者預設 `All namespaces`，以標示為 `Scope` 的選單切換到 `Project: <name>`；沒有可用專案時停用該選項。一般使用者只看到文字 `Project: <name>`，沒有選單；沒有專案時顯示說明。
3. [ ] 全叢集請求回 403 時重新查詢權限；權限已撤銷就回到使用者視野，並移除畫面上的全叢集資料。
4. [ ] 全叢集視野提供 `Namespace` 篩選。選項取自 `/api/v1/namespaces`；讀取被拒時，改用專案與已載入資料中的 namespace。只有管理者視野會送出這個請求。
5. [ ] 分頁以連結呈現，網址為 `/workloads`（Deployments）、`/workloads/pods`、`/workloads/autoscaling`，並標 `aria-current`。`Workloads` 不可因換分頁而重新掛載，視野與篩選才會保留。未知分頁顯示說明。
6. [ ] `Console.tsx`：`/workloads/*` 對應到 Workloads；移除 Workloads 對資源下拉選單與 discovery 的依賴。Explorer 與 IAM 頁面不變。使用者視野的專案改變時重置頁面狀態。

### 2. 資料層

7. [ ] `useResourceList.ts`：依視野選擇全叢集或 namespaced 路徑，再以 watch 更新。物件鍵為 `namespace/name`；事件緩衝約 250ms 後一次套用；410 重新 list；watch 被拒或中止時改為每 30 秒輪詢，不顯示整頁錯誤。更新失敗時保留舊資料並提示。
8. [ ] namespace 篩選在前端進行，不重新請求。單一專案視野只請求該 namespace。
9. [ ] 用量取自 `MetricsProvider.getPodMetrics`，每 30 秒更新。把 `Overview.tsx` 內的 `providerQueryKey` 移到 `api/metrics.ts` 共用，行為不變。

### 3. 計算規則（`data.ts` 純函式）

10. [ ] **Pod 狀態**，依優先順序：有 `deletionTimestamp` → `Terminating`；init 容器未完成的原因（加 `Init:` 前綴）；容器的 waiting 或 terminated 原因；`status.reason`（如 `Evicted`）；最後才是 phase。`restartPolicy: Always` 的 init 容器視為 sidecar，計入 Ready 容器數。重啟次數沿用 `getPodRestarts`。
11. [ ] **Deployment 狀態**：`Terminating`、`Scaled to zero`、`Failed`（`ProgressDeadlineExceeded` 或 `ReplicaFailure`）、`Paused`、`Progressing`、`Available`。`spec.replicas` 未設時視為 1，並檢查 `observedGeneration`。
    - ReplicaSet 與 Pod 的歸屬**只看 controller `ownerReferences` 的 uid**，不用名稱前綴或 selector。
    - 用量為所屬、未結束 Pod 的合計。只有部分 Pod 有資料時註明 `n of m pods`；全無則為 `—`。
12. [ ] **HPA**：以 `scaleTargetRef` 的 kind、name、API 群組與同一 namespace 比對 Deployment。指標以類型加名稱（ContainerResource 另加容器名）配對目前值與目標值，不依陣列順序。
    - 支援 `autoscaling/v2` 的 Resource、ContainerResource、Pods、Object、External，以及 utilization、averageValue、value；缺目前值時顯示 `Unknown / 80%`。
    - Deployments 與 Autoscaling 共用同一個格式化函式，確保數值一致。
    - 無法擴縮的原因取自 `AbleToScale=False`、`ScalingActive=False`；`ScalingLimited=True` 另標為受限。
    - HPA 清單讀取失敗時顯示 `Unavailable`，不可顯示代表「沒有 HPA」的 `—`。

### 4. 分頁與操作

13. [ ] `DeploymentsTab.tsx`：欄位依需求 18。點名稱開啟詳細對話框，列出 ReplicaSet（revision、desired、ready、Age）與 Pod。Scale 流程：
    - 沒有 HPA：直接輸入副本數。
    - 有 HPA：先顯示 HPA 名稱與 min–max，說明副本數會被覆寫；按 Continue 才進入輸入步驟，Cancel 不送出任何請求。
    - HPA 狀態尚未載入或讀取失敗：提示無法確認是否由 HPA 管理，仍可繼續。
    - 以單一 `step` 狀態切換兩個不同的對話框元件，關閉後 focus 回到 Scale 按鈕。
14. [ ] `PodsTab.tsx`：欄位依需求 19。詳細對話框顯示各容器（含 init）的狀態、原因、重啟次數與上次結束原因，並以 `EventsPanel` 的 `target`（uid、namespace、kind、name）列出該 Pod 的 event。
15. [ ] `AutoscalingTab.tsx`：目標（如 `Deployment/web`）、min、max、目前與期望副本數、指標、無法擴縮原因、Age，以及依權限的 YAML、建立、刪除。
16. [ ] 三個分頁在全叢集視野都多一欄 Namespace。Age 每分鐘更新。詳細對話框跟隨最新資料；物件已刪除時顯示說明。畫面文字不出現 API 版本或群組，YAML 對話框內容除外。
17. [ ] 將 `Resources.tsx` 的 YAML 對話框抽成 `ResourceEditor.tsx` 共用，並移除不再使用的 `work` 分支。衝突時保留編輯內容、建立 User 後設定密碼等既有行為與測試不變。
18. [ ] `ResourceActions.tsx`：所有寫入路徑由該列的 namespace 與名稱組成，並在開啟對話框時固定目標。刪除仍須輸入完整名稱。編輯 YAML 時若 `metadata.namespace` 或名稱與目標不符，送出前就提示錯誤。
19. [ ] 在全叢集視野建立時先選 namespace，未選則 Continue 停用；已有篩選時預選該 namespace。所選 namespace 沒有建立權限時說明並停用。編輯器中若改掉 namespace，同樣拒絕送出。

### 5. 權限

20. [ ] `Can.tsx` 增加供全叢集視野使用的判斷：先以不帶 namespace 的 SSAR 查一次，允許即適用全部列；不允許或查詢失敗才查該列 namespace 的規則。既有 `useAllowed`、`Can` 的行為不變。
21. [ ] 全叢集視野的建立按鈕：未篩選時依全叢集權限，已篩選時依該 namespace 的權限。

### 6. 事件總覽

22. [ ] 三個分頁下方顯示同一個 `EventsPanel`：全叢集視野使用叢集 event 並顯示 namespace 欄，namespace 篩選同時套用；單一專案只請求該 namespace。每 20 秒更新，確保新事件在 30 秒內出現。Pod 詳細內容共用同一份查詢。
23. [ ] 修正 `EventsPanel`：範圍或 Warning 篩選改變時，即使結果為空也要重置捲動錨點，並補測試。

### 7. 模擬模式

24. [ ] `mocks/browser.ts` 增加 `namespaces` 與 `horizontalpodautoscalers`（`autoscaling/v2`）；`dev` 可讀寫自己專案的 HPA。維持三個帳號，AC45 的帳號只在單元測試以替身提供。
25. [ ] 資料：`team-a` 的 `web`（兩個 ReplicaSet、三個 Pod、AC18 的 HPA）、不同狀態的 Pod、一個無法擴縮的 HPA。三個專案既有的同名 `frontend` 補上 ReplicaSet 關係。`dev` 的 Overview 既有檢查須繼續通過。
26. [ ] watch 同時通知 namespaced 與全叢集路徑；PATCH 改為遞迴 merge patch（`null` 代表刪除）；POST、PUT 的 body namespace 與路徑不符時回 400，與真實 API 一致。`__akumaMock` 增加批次加入 event 的功能，可指定使用的時間欄位。

### 8. 測試

27. [ ] 單元測試：
    - `data.test.ts`：各種 Pod 與 Deployment 狀態、sidecar、所有權排除其他 Deployment、HPA 五種指標與順序不同的配對、用量部分缺漏。
    - `useResourceList.test.tsx`：跨 namespace 同名物件的新增、修改、刪除互不影響；410 重新 list；watch 被拒後輪詢。
    - `Workloads.test.tsx`：AC45 替身；SSAR 失敗時沒有資源請求；使用者視野沒有全叢集請求；切換分頁保留篩選；403 後降級；AC18、AC19；同名 Scale 的請求路徑；未選 namespace 不可建立；HPA 提示取消時沒有寫入；metrics 404／503；注入假 `MetricsProvider`。
    - `Can.test.tsx`：全叢集允許時不逐 namespace 查詢；失敗時改查 namespace。
    - `Console.test.tsx`：`/workloads/pods` 顯示 Workloads，且 `alice` 只請求 `team-a`。
28. [ ] `browser-check.mjs`：更新使用舊下拉選單的步驟，並新增一個獨立 context 的 Workloads 情境：
    - AC44：檢查 namespace 欄、篩選保留、切換專案；記錄 `dev` 的所有請求與 WebSocket 訂閱，除權限查詢外不得有全叢集或其他 namespace 的路徑。
    - AC18、AC19、AC21、AC46：以 `admin` 實際操作，檢查寫入的路徑與另一個 namespace 的物件未變。`alice` 沒有寫入按鈕。
    - AC20：注入 600 筆 event，檢查筆數、排序、滾輪、Warning；捲動後加入新事件，不按重新整理，等待 30 秒內出現並比對捲動位置。
    - 三個分頁的文字不含 `v1`、`apps/`、`autoscaling/`；兩種主題、兩種寬度的對比與整頁水平捲軸檢查涵蓋三個分頁、Deployment 與 Pod 詳細內容。
    - 與既有三個情境並行，整體目標一分鐘內；唯一較長的等待是上述最多 30 秒的真實輪詢。

## 🧪 Verification & Rollback Plan

互不相依的檢查並行執行，以 `wait <pid>` 逐一記錄 exit code：

```bash
# 在 web/ 執行
npm run lint & npm run typecheck & npm test & npm run build & npm run check:browser

# 沒有相依或後端變更
git diff --exit-code 77eb358 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/
```

本 task 不改 Rust 或 e2e 腳本，不需重跑 cargo 測試。live e2e 只使用 Workloads 導覽連結，該連結不變。真實叢集與 metrics-server 不在此驗證，測試報告須註明。截圖須由 Implementer 與 Reviewer 實際檢視。

### 驗收卡草案 v1

1. 以 `admin` 開啟 Workloads → 預設 `All namespaces` 且有 Namespace 欄；篩選 `team-a` 後切到 Pods → 篩選保留；Scope 改為單一專案 → 只剩該專案。改以 `dev` 登入 → 沒有 Scope 選單，只有 `dev` 的資源。
2. 檢視 `team-a` 的 `web` → Deployments 與 Autoscaling 都顯示 3 個副本、2–5、CPU 60% / 80%；點開 `web` → 只有它的 ReplicaSet 與 Pod。
3. 開啟 Pods → 看到 `CrashLoopBackOff`、`ImagePullBackOff`、`Terminating`；點開其中一個 → 只有該 Pod 的 event。
4. 在 `All namespaces` 對 `web` 按 Scale → 先出現 HPA 覆寫提示，確認後才能輸入並送出；對 `team-a` 的 `frontend` 執行 Scale → `team-b` 的同名項目不變；建立資源但未選 namespace → 無法繼續。
5. 執行 `npm run check:browser` → 600 筆 event 顯示最新 500 筆並註明總數，新事件 30 秒內出現且捲動位置不變，全部情境 PASS。

**Rollback**：只有前端變更，由 orchestrator 還原本 task 的 commit 即可，沒有資料遷移。

## ⚠️ 風險與界線

- 全叢集視野會一次載入所有 Pod，且未做虛擬捲動；數千個 Pod 時畫面可能變慢。需求沒有規模門檻，本 task 不加分頁載入，記為已知限制。
- 視野與篩選在換分頁時保留，但離開 Workloads 或重新整理後回到預設。
- 不做：PVC、PV、ConfigMap、Secret 分頁（task-104）、Explorer 整理（task-105）、HPA 專用表單。
- 需要修改 Target Files 以外的檔案時，Implementer 應回報 `blocked`。

## ❓ Open Decisions for User

- Pending questions: None
- 指派依 brief：Implementer `sol`、Reviewer `neon`。

<!-- planning complete -->
