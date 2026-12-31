# Implementation Plan：sol · task-102 Overview 與共用的用量、event 呈現

- Planner：sol（run 0085）
- 日期與版本：2026-12-31 / **v1**（初版）
- Phase / Task：phase-1 / task-102
- 實作基線：`885fc5ce563c889253f7fe458eb95385497917f3`，與 brief 一致。接手時只有 orchestrator 管理的 `sign-off.md` 有未提交差異。
- 依據：[Blueprint](../../../phases/phase-1/phase-1-blueprint.md) 需求 9–16、20 的共用部分、[Spec](../../../phases/phase-1/spec.md) 第 1–4 節、[Task](../../../phases/phase-1/tasks/task-102-overview-and-shared-metrics-events.md)。前序 task-101 已結案。

## 目標與驗收條件

| 條件 | 可觀察結果 |
| :-- | :-- |
| AC1 | 前端 lint、typecheck、test、build、check:browser 全部結束碼 0。Overview 在 1440px／390px、Dark／Light 通過既有對比與頁面溢出檢查。 |
| AC10 | `admin` 從 `/` 或 `/overview` 看到版本、Node Ready／總數、`Healthy`，以及兩個系統 namespace 的服務、ready／desired、重啟數。只列實際存在的控制平面 static Pod。 |
| AC11 | Deployment 1/2、0/1、0/0 分別顯示 `Degraded`、`Down`、`Scaled to zero`。前兩者或 Node NotReady 使整體為 `Degraded`。僅有 scaled-to-zero 的例外時仍可為 `Healthy`。Node 或必要的健康資料讀取失敗時整體為 `Unknown`，含成功載入後的更新失敗。 |
| AC12 | 固定 Node、Pod、metrics 測試資料的 CPU／記憶體／Pod 配額、已 request、百分比、CPU／記憶體實際用量可逐 Node 與全叢集手算驗證。即使有舊樣本，Succeeded 與 Failed Pod 都排除。 |
| AC13–14 | metrics 404、503 時用量顯示 `—` 與說明，健康、request、event 仍可用。注入假的 `MetricsProvider` 可改變畫面用量值，畫面無須更動。 |
| AC15 | `dev` 只看到目前 `dev` 專案的 Pod 狀態計數、Deployment 可用數與配額、事件。空 quota 清單顯示未設定。確認 Network 紀錄沒有 Node、版本、跨 namespace 清單或 metrics 請求。以 `alice` 驗證同一分流適用於 `team-a`。 |
| AC16 | 跨 namespace event 有 Namespace 欄，600 筆顯示最新 500 筆與總數 600，Warning 篩選有效。推進 30 秒後新事件與最後更新時間出現，請求期間原資料維持，捲動後保留同一筆可見事件的位置。 |

## 調查結果

- `Console.tsx` 已將 `/` 與 `/overview` 對應至同一個 Overview 佔位頁，並由 projects/profile 計算目前 namespace。直接接上功能元件，沿用選擇器、頁首、登入狀態與 M3 角色。
- `api/client.ts` 已有 `api`、`ApiError.status`、`AbortSignal`、CSRF 與登入切換時的 cache 清理。Gateway 既有代理允許 `/version` 並注入登入者的 impersonation headers。`useAllowed` 遇到錯誤或 incomplete 會樂觀放行，因此 Overview 使用嚴格的 Node SSAR 結果作為分流。
- `mocks/browser.ts` 的 `target()` 目前略過沒有 namespace 的 namespaced resource，因此實作跨 namespace 清單時需辨識 collection 路徑，並先依該範圍授權。Mock 已有專案規則、CSRF 與三帳號。
- `Console.test.tsx` 目前驗證佔位頁不查 Pod 或 Deployment。功能上線後仍需維持根路徑及導覽驗證，並把請求斷言改為允許所選專案的清單、拒絕叢集或其他專案清單。
- Blueprint 檔名與 spec、brief 都指向 phase-1，檔首標題寫 Phase 2。本計畫以既有 task 與 spec 的需求編號為準。

## Target Files

| 狀態 | 路徑 | 用途 |
| :-- | :-- | :-- |
| NEW | `web/src/api/metrics.ts` | Spec 的 provider 型別、預設實作及用量讀取 |
| NEW | `web/src/api/quantity.ts` | Metrics 與容量共用的 Kubernetes 數量轉換 |
| NEW | `web/src/api/metrics.test.ts` | Provider 路徑、單位、聚合、降級與取消測試 |
| NEW | `web/src/components/EventsPanel.tsx` | 共用事件正規化、排序、物件比對與可捲動呈現 |
| NEW | `web/src/components/EventsPanel.css` | 事件表與固定高度捲動區的共用 M3 樣式 |
| NEW | `web/src/components/EventsPanel.test.tsx` | 事件格式、上限、排序、篩選與更新測試 |
| NEW | `web/src/features/overview/Overview.tsx` | 權限、查詢、輪詢與兩種視圖 |
| NEW | `web/src/features/overview/data.ts` | API 路徑與畫面資料的純運算 |
| NEW | `web/src/features/overview/data.test.ts` | 容量、Pod 資源請求、服務健康與所有權 fixture |
| NEW | `web/src/features/overview/Overview.test.tsx` | 權限、請求隔離、資料更新、降級與 provider 注入 |
| NEW | `web/src/features/overview/overview.css` | Overview 容量表與摘要的響應式版面 |
| MODIFY | `web/src/routes/Console.tsx` | 用目前專案接上 Overview |
| MODIFY | `web/src/routes/Console.test.tsx` | 更新根路徑測試並維護 IAM 保護測試 |
| MODIFY | `web/src/mocks/browser.ts` | 授權後回傳叢集與專案 fixtures |
| MODIFY | `web/scripts/browser-check.mjs` | 實際瀏覽器檢查 Overview、事件捲動及窄版 |

測試產生的 `web/dist/`、`web/node_modules/.cache/mock-dist/` 與 `web/node_modules/.cache/console-screenshots/` 只用於本機驗證。測試後清理由本次新增的暫存輸出，保留執行前已有的檔案。交付範圍為表內列出的原始碼與測試檔。

## 實作步驟與契約

1. **分流與查詢生命週期。** 在 Overview 經 `api` POST `/apis/authorization.k8s.io/v1/selfsubjectaccessreviews`，送 `verb: 'list'`、`group: ''`、`resource: 'nodes'`，不帶 namespace。只有明確允許才啟動 cluster 查詢，明確拒絕則啟動目前 namespace 的查詢。權限未決先顯示載入狀態，SSAR 本身失敗時顯示無法確認的狀態並重試輪詢。已允許時遇 Node 請求暫時失敗保留先前內容，健康改為 `Unknown`；若回 403，停止顯示叢集資料、重新確認權限。使用不同的 query key 區隔權限、叢集、各專案及 metrics provider；切 namespace 或登入身分時取消過期請求，不跨 key 顯示上一視野內容。所有請求沿用 `api` 並傳入 signal。
2. **叢集健康與應用程式歸屬。** 讀 `/version` 的 `gitVersion`、`/api/v1/nodes` 的 `Ready=True` 條件，以及兩個系統 namespace 的 `apps/v1` Deployment、StatefulSet、DaemonSet、ReplicaSet 清單。使用跨 namespace Pod 清單同時計算容量及服務重啟數。Deployment 用 ReplicaSet 的 controller owner UID 接到 Deployment，再由 Pod 的 controller owner UID 接 ReplicaSet，包含新舊 ReplicaSet。StatefulSet／DaemonSet 用 Pod 的直接 owner UID。加總現存所屬 Pod 的一般及 init 容器 `restartCount`。Deployment／StatefulSet 取 `readyReplicas/spec.replicas`（`replicas` 未填預設 1），DaemonSet 取 `numberReady/desiredNumberScheduled`。在 `kube-system` 用 mirror Pod 標記與四種控制平面元件名稱識別，每個 Pod 以 `Ready` 條件顯示 0/1 或 1/1。必要健康讀取有失敗或資料不足時顯示 `Unknown`；資料齊全時，有 NotReady Node 或未就緒的服務則為 `Degraded`，desired=0 的服務略過整體判斷。零 Node 保守顯示 `Degraded`。Event 與 metrics 是獨立區塊，其錯誤不覆蓋健康判定。
3. **容量與 MetricsProvider。** 逐 Node 讀 `status.allocatable`，以 `spec.nodeName` 歸屬非終止 Pod，尚未排程的 Pod 不占 Node 容量。每 Pod 計一個 Pod slot，CPU／記憶體按有效 requests 計算，包括一般容器合計、init 階段峰值與持續執行的 init sidecar、Pod 級 requests 及 overhead。依 API 欄位數值處理，未設定的 request 視為 0。將數量轉成 CPU nanocores、記憶體 bytes，涵蓋十進位／二進位後綴與指數，保留固定尺度再加總。分別加總全叢集分子與分母後才算比例，分母為零顯示 `—`。缺少必要容量資料時顯示未知，避免把查詢失敗算成零。
   - 依 spec 原樣匯出 `ResourceUsage`、`NodeMetricsSnapshot`、`PodMetricsSnapshot`、`MetricsProvider`。走 `/apis/metrics.k8s.io/v1beta1/nodes`、`/apis/metrics.k8s.io/v1beta1/pods` 或 `/apis/metrics.k8s.io/v1beta1/namespaces/<ns>/pods`。Pod usage 由容器相加並以 `namespace/name` 索引。404、503、403 或來源不可用時回傳不可用 snapshot 與原因；正常取消照取消流程處理，不轉成不可用結果。
   - Overview 以可注入的 `metricsProvider` prop 讀取 snapshot，預設使用上述來源。容量表的實際用量明示為「Pod usage」，只歸集有 Node 且非 Succeeded／Failed 的 PodMetrics，可排除終止 Pod 的殘留樣本。沒有觀測值顯示 `—`，樣本不齊時標明涵蓋不足，避免把部分樣本呈現為完整總量。Provider 也保留 Node metrics 方法供契約使用。task-103 可直接使用同一 provider 與相同降級語意接 Workloads。
4. **專案資料。** 僅從目前 namespace 取得 `/api/v1/namespaces/<ns>/{pods,resourcequotas,events}` 和 `/apis/apps/v1/namespaces/<ns>/deployments`，沒有專案時顯示空狀態。依 Pod phase 分組，Deployment 以 `availableReplicas > 0` 計算有可用副本的 Deployment 數並顯示總數。逐 quota 顯示 `status.used/status.hard`，保留不同 quota 的界線，以成功的空清單判定未設定。任何個別區塊 403 只呈現該區塊無可用資料，避免向其他 namespace 查詢或出現整頁權限錯誤。
5. **共用 EventsPanel。** 用 props 接受事件陣列、是否顯示 Namespace、可選 namespace／物件條件。叢集以 `/api/v1/events` 取得資料，其他視野先經 namespace API 限定。正規化時間依 spec 順序取第一個有效值（`eventTime` → `series.lastObservedTime` → `lastTimestamp` → `firstTimestamp` → `metadata.creationTimestamp`），也接 `events.k8s.io/v1` 的對應物件、訊息、deprecated 時間與 count 欄位。次數優先用 `series.count`，再取一般或 deprecated count，最後為 1。物件篩選優先 UID，無 UID 限於同 namespace、kind、name。穩定由新至舊排序，取所選範圍最新 500，再做 Warning 顯示切換；截斷時標明範圍總數。每列有時間、類型、原因、物件、訊息、次數和有條件的 Namespace 欄。沿用 M3 色彩角色、可見焦點、可用鍵盤的 Warning 開關與固定高度可捲動區，寬表格在容器內橫向捲動。
   - 以事件 UID（缺則使用穩定的 namespace/name）作列識別。捲動時記錄最上方可見列及其容器內位移；同一範圍的資料刷新後還原該列位移，頂端仍跟隨最新列。若錨點落出 500 筆，找下一筆仍存在的可見列，找不到才保留可用的捲動偏移。明確更換範圍或切換 Warning 時回到頂端。task-103／104 掛接各自的讀取與輪詢，沿用呈現及篩選。
6. **更新、模擬與接線。** Overview 掛載後立即抓取並每 30 秒觸發同一視野的重抓；進行中的請求不重複堆疊，卸載清除計時器。將必要 Overview 資料的成功快照時間顯示為帶 `dateTime` 的 `Last updated`，失敗不推進成功時間。每個區塊保留既有內容至回應或範圍更換，更新失敗時標示狀態。接上 `Console.tsx`，沿用 `TableScroll` 的可及性模式與 M3 設計 token。
   - 擴充 MSW 的授權後 dispatch，版本、Node、核心服務／ReplicaSet、metrics、quota、叢集／專案 event 都需走相符範圍。僅為 dev 與 alice 的可用專案加所需的唯讀規則，保留禁止跨專案、CSRF 與既有資源操作測試。放入雙 namespace、少量可識別核心服務、quota、非終止與終止 Pod，以及可測捲動和輪詢的事件樣本。以測試控制的資料更新模擬下一次 GET 新增事件，避免依賴外部服務。瀏覽器截圖與對比檢查應等待真正的 Overview 資料出現。

## 測試與驗收卡草案

- 在 `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser`，記錄 exit code。定向測試可用 `npm test -- src/api/metrics.test.ts src/components/EventsPanel.test.tsx src/features/overview src/routes/Console.test.tsx`。本階段只做唯讀調查，尚未執行產品測試。
- 用 API 替身驗證請求路徑、SSAR 明確允許與拒絕、CSRF、Node 503、不同核心服務、所有權 UID 關聯、空 quota 與專案切換後的遲到回應。用延遲可控的回應與虛擬時鐘檢查 30 秒內開始更新、舊內容先保留、回應後才推進更新時間，並確認切頁後停止輪詢。
- 容量 fixture 可用 Node A（2 CPU／4 Gi／10 Pods）與 B（4 CPU／8 Gi／20 Pods），活躍 Pod 分別 request 250m／1 Gi 與 750m／2 Gi，預期全叢集 6 CPU／12 Gi／30 Pods、request 1000m／3 Gi／2 Pods，比例約 16.67%／25%／6.67%。另給活躍 Pod 100m／128 Mi 與 200m／256 Mi 的 metrics，預期全叢集 300m／384 Mi。加入有大 request 與舊 metrics 的 Succeeded／Failed Pod，重算結果相同。另測缺樣本、未排程、零容量及 init/sidecar/overhead。
- 在瀏覽器用實際滾輪移動事件區，記錄可見事件相對容器的位置，插入一筆更新事件後驗證位置保留及頁面無橫向溢出。Vitest 覆蓋 600 筆混合時間欄位、篩選上限與注入假 provider，瀏覽器驗證實際布局及捲動。測試使用 mock 或本機替身，禁止存取實際 kube context。

### 驗收卡草案 v1

前提為本次核可後的實作差異與上述 Git 基線。手動項目在 `web/` 啟動 `npm run dev:mock`；測試項目同樣從 `web/` 執行。

1. 以 `admin/admin` 開啟 `/` 及 `/overview` → 顯示 Kubernetes 版本、Node Ready／總數、`Healthy`、兩區的服務及重啟數，且事件含 Namespace 欄。
2. 執行 `npm test -- src/features/overview src/api/metrics.test.ts` → 測試通過，覆蓋 1/2、0/1、0/0、Node 讀取失敗、容量手算、metrics 404／503 及替換來源，確認用量缺失時其他區塊仍有內容。
3. 以 `dev/dev` 開啟 Overview → 顯示 dev 的 Pod 狀態、Deployment 可用數、quota 及專案事件，Network 只出現該專案的資源清單。以 `alice/alice` 檢查空 quota → 顯示未設定。
4. 執行 `npm test -- src/components/EventsPanel.test.tsx src/features/overview/Overview.test.tsx` 及 `npm run check:browser` → 600 筆事件只顯示最新 500 筆並註明總數；Warning 可篩選，30 秒輪詢維持既有內容與捲動位置並更新時間。1440px 與 390px 的 Dark／Light 檢查都通過。

如需回復，由 Owner 依本次實作提交與上述基線反向套用本 task 的檔案差異。本功能為唯讀查詢，沒有資料搬移或叢集寫入。

<!-- planning complete -->
