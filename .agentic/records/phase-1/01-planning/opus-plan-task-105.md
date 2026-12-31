# Implementation Plan: opus - task-105 Traffic 資源、流向圖與 Explorer 整理

Drafted by: opus（Planner，run 0106）
Date / Version: 2026-12-31 / v1
Phase / Task: phase-1 / task-105
Git Baseline: `691f6ee`（工作區只有 orchestrator 維護的 `sign-off.md` 有變更）
依據：[blueprint](../../../phases/phase-1/phase-1-blueprint.md) 需求 22–24、28、[spec](../../../phases/phase-1/spec.md) 第 7 節、[任務檔](../../../phases/phase-1/tasks/task-105-traffic-topology-and-explorer.md)

---

## 🎯 Goal Summary

以真正的 Traffic 頁取代佔位頁：四類資源可瀏覽與操作，並以流向圖呈現 Ingress → Service → Endpoints → Pod、NetworkPolicy 與斷點。Explorer 改為可搜尋、分組的清單。圖的資料模型與元件供 task-106 直接疊加模擬路徑。

### 可觀察的驗收條件（編號同任務檔）

- **AC22**：Traffic 可瀏覽四類資源；`admin` 可建立、編輯、刪除 Service；`alice` 看不到寫入操作。
- **AC23**：完整鏈路在圖中依序相連；點選 Service → 上下游高亮、其餘淡化，可開啟 YAML；再點一次或按 Esc → 恢復。
- **AC24**：Service 不存在（或 port 不存在）、selector 無 Pod、沒有 ready endpoint 各自標出斷點；沒有 Ingress 的 Service 正常出現；空專案顯示空狀態。
- **AC28**：Explorer 分組顯示，搜尋 `widget` 只剩相符項目，需求 28 的類型都不存在，多版本資源只出現一次；`Widget` 可建立、編輯、刪除。
- **AC1**：五個 web 命令皆 exit 0，相依套件不變。

## 🔎 調查結論

基線實測：lint、typecheck、test（18 檔 94 測試）、check:browser 皆 exit 0，check:browser 約 25 秒。

| 現況 | 對設計的影響 |
| :-- | :-- |
| `useResourceList`、`ResourceActions`、`CreateResource`、`WorkloadTable` 已支援單一專案範圍 | Traffic 直接沿用，不另寫清單、watch 與 CRUD |
| controller 會在每個租戶 namespace 建立 `akuma-tenant-isolation` NetworkPolicy | 「空專案」不能以「沒有 NetworkPolicy」判定，否則真實環境永遠不會出現空狀態 |
| 預設 policy 選中全部 Pod | 若全部畫線會蓋住流向；policy 名稱固定標在 Pod 上，連線只在選取時顯示 |
| `discover()` 會列出每個版本；聚合 discovery 依偏好順序排列版本 | 取第一個可列出的版本；舊式回應則先看 `preferredVersion` |
| Console 目前特別排除 Explorer 的 Secrets，避免通用清單回傳內容 | 排除規則移到 Explorer 後，**直接開網址也不可送出請求** |
| `ResourceEditor` 新建時一律帶 `spec: {}` | EndpointSlice 沒有 `spec`，需要專用範本 |
| 瀏覽器對比檢查不計算 `opacity` | 淡化不可用 `opacity`，否則檢查會通過但文字實際上不達標 |
| 模擬模式的 discovery 每個群組只有一個版本，也沒有四類流量資源 | 需補資料與多版本 |

## 🛠️ Architecture & Target Files

Traffic：
- `[NEW] web/src/features/traffic/Traffic.tsx`
- `[NEW] web/src/features/traffic/Traffic.test.tsx`
- `[NEW] web/src/features/traffic/TrafficTables.tsx`
- `[NEW] web/src/features/traffic/TrafficGraph.tsx`
- `[NEW] web/src/features/traffic/TrafficGraph.test.tsx`
- `[NEW] web/src/features/traffic/topology.ts`
- `[NEW] web/src/features/traffic/topology.test.ts`
- `[NEW] web/src/features/traffic/resources.ts`
- `[NEW] web/src/features/traffic/traffic.css`

Explorer：
- `[NEW] web/src/features/explorer/Explorer.tsx`
- `[NEW] web/src/features/explorer/Explorer.test.tsx`
- `[NEW] web/src/features/explorer/groups.ts`
- `[NEW] web/src/features/explorer/explorer.css`
- `[MODIFY] web/src/api/discovery.ts`
- `[NEW] web/src/api/discovery.test.ts`

共用與既有程式：
- `[MODIFY] web/src/routes/Console.tsx`
- `[MODIFY] web/src/routes/Console.test.tsx`
- `[MODIFY] web/src/features/Resources.tsx`
- `[MODIFY] web/src/features/Resources.test.tsx`
- `[MODIFY] web/src/features/ResourceEditor.tsx`
- `[MODIFY] web/src/features/workloads/data.ts`
- `[MODIFY] web/src/mocks/browser.ts`
- `[MODIFY] web/scripts/browser-check.mjs`

不修改 Rust、CRD、Helm、live e2e 與相依套件。

## 🔗 Interface & Mock Strategy

task-106 可依賴的介面：

```ts
type NodeType = 'ingress' | 'service' | 'endpoints' | 'pod' | 'policy';

interface TopologyNode {
  id: string;            // 穩定且唯一，例如 'service/web'；不使用陣列索引
  type: NodeType;
  column: number;        // 由左至右的欄位；task-106 可自行加入來源節點
  name: string;
  namespace: string;
  details: string[];     // host 與 path、port 等
  missing?: boolean;     // 被指向但不存在的 Service
  breakpoints: Breakpoint[];
  policies?: string[];   // 只有 Pod 使用
}
interface TopologyEdge {
  id: string; from: string; to: string;
  kind: 'flow' | 'policy';
  label?: string;        // Service port
  broken?: boolean;
  ready?: boolean;       // Endpoints → Pod
}
type BreakpointKind = 'service-missing' | 'port-missing' | 'no-matching-pods' | 'no-ready-endpoints';
interface Breakpoint { kind: BreakpointKind; message: string }
interface Topology { nodes: TopologyNode[]; edges: TopologyEdge[] }

interface HighlightedPath {
  nodeIds: string[]; edgeIds: string[];
  status: 'Allowed' | 'Blocked' | 'Undetermined';
}

function buildTopology(input: TrafficSnapshot): Topology;        // 純函式
function connected(topology: Topology, id: string): { nodeIds: Set<string>; edgeIds: Set<string> };
function matchesSelector(selector: LabelSelector | undefined, labels?: Record<string, string>): boolean;
<TrafficGraph topology selected onSelect highlightedPath? />
```

- `TrafficSnapshot` 的五類資料各自帶「是否已成功讀取」，讓缺少權限與「沒有資料」可以區分。
- `TrafficGraph` 不自行讀取資料，也不限制節點來源。task-106 可在傳入前加入其他 namespace 的來源 Pod 與連線，不必改元件。
- 使用者選取優先於 `highlightedPath`；未選取時顯示後者。狀態以顏色加文字或線型表示。

## 📝 Detailed Step-by-Step Execution Plan

### 1. Traffic 頁面與四類資源

1. [ ] `resources.ts` 定義 Ingress、NetworkPolicy（`networking.k8s.io/v1`）、Service（`v1`）、EndpointSlice（`discovery.k8s.io/v1`）與型別。`workloads/data.ts` 的 `ObjectMeta` 補上選填的 `labels`。
2. [ ] `Console.tsx`：`/traffic` 與子路徑對應到 Traffic，以 namespace 為 key，切換專案時清除選取。沒有專案時顯示說明。
3. [ ] 分頁為 Topology（`/traffic`，預設）、Ingresses、Services、Endpoints、Network Policies，各有網址。五類清單（含 Pod）在頁面層以 `useResourceList` 讀取一次共用，只請求目前專案；換分頁不重新讀取。
4. [ ] `TrafficTables.tsx` 欄位：
   - Ingresses：名稱、class、host、path → Service:port、TLS、位址、Age。
   - Services：名稱、類型、cluster IP、port → target port、selector、Age。
   - Endpoints：EndpointSlice 名稱、所屬 Service，以及每個位址的 port、Ready／Not ready、對應 Pod、Age。
   - Network Policies：名稱、Pod selector、方向、套用的 Pod、Age。
5. [ ] YAML、建立、編輯、刪除使用既有的 `ResourceActions` 與 `CreateResource`，依權限顯示。`ResourceEditor` 為 EndpointSlice 提供 `addressType`、`endpoints`、`ports` 範本。
6. [ ] 單一類型讀取失敗時，只在該處顯示錯誤，其他類型照常顯示。

### 2. 拓撲計算（`topology.ts` 純函式）

7. [ ] **Ingress**：每個 host 與 path 規則一個節點，`defaultBackend` 另成一個節點，host 空白顯示 `*`。backend 為 `resource` 而非 Service 時只說明，不判定斷點。相同規則重複時仍須產生唯一 id。
8. [ ] **Service 與 Endpoints**：每個 Service、每個 EndpointSlice 各一個節點，以 `kubernetes.io/service-name` 標籤相連。沒有 Ingress 的 Service 也列入。
9. [ ] **Pod**：以 endpoint 的 `targetRef` 對應，不以 IP 猜測。沒有 `targetRef` 的位址列在 Endpoints 摘要。`conditions.ready` 未設時依 Kubernetes 定義視為 ready。
10. [ ] **斷點**，只在相關資料已成功讀取時判定：

    | 斷點 | 條件 | 標示位置 |
    | :-- | :-- | :-- |
    | Service 不存在 | backend 指向的 Service 不在清單 | Ingress 節點、連線，以及標為 missing 的 Service 節點 |
    | port 不存在 | Service 沒有該 port 號碼或名稱 | Ingress 節點與連線 |
    | selector 找不到 Pod | selector 非空，且沒有相符的未結束 Pod | Service 節點 |
    | 沒有 ready endpoint | 所有 slice 都沒有 ready 位址 | Service 節點 |

    - 已判定「selector 找不到 Pod」時，不再重複標「沒有 ready endpoint」。
    - `ExternalName` 不判定後兩項；沒有 selector 的 Service 不判定「找不到 Pod」。
11. [ ] **NetworkPolicy**：`matchesSelector` 支援 `matchLabels` 與 `matchExpressions` 的 In、NotIn、Exists、DoesNotExist，空 selector 選中全部。方向依 `policyTypes`；未設時為 Ingress，有 egress 規則則加 Egress。
12. [ ] **高亮**：沿連線方向取所有祖先與後代，**不可把整個連通區塊都算入**，否則共用 Pod 的其他 Service 也會被高亮。選 policy 時高亮其 Pod 與這些 Pod 的上游。

### 3. 流向圖

13. [ ] `TrafficGraph.tsx` 以五欄排列節點（Ingress、Service、Endpoints、Pod、NetworkPolicy），節點為 HTML 按鈕，連線為後方的 SVG。以 `ResizeObserver` 量測位置，內容可換行。同一鏈路的節點盡量相鄰，順序固定，更新資料時不跳動。
14. [ ] Pod 節點固定列出套用的 policy 名稱；policy 連線只在選取相關節點或有模擬路徑時顯示。
15. [ ] 點選節點選取，再點一次取消。Esc 在任何 focus 位置都有效，但對話框或帳號選單開啟時由它們先處理。被選取的物件消失時自動取消。
16. [ ] 選取狀態以 `aria-pressed` 表示，節點的可存取名稱包含類型、名稱與斷點。高亮與淡化都用色彩角色與線寬，不用 `opacity`，文字對比維持 4.5:1。斷點以圖示加文字呈現，不只靠顏色。
17. [ ] 選取後在圖下方顯示摘要：重點欄位、斷點說明、套用的 policy，以及依權限的 YAML 等操作。missing 節點沒有 YAML。
18. [ ] 圖在自己的容器內水平捲動並可用鍵盤 focus，整頁不出現水平捲軸。
19. [ ] 沒有 Ingress、Service、EndpointSlice 時顯示空狀態，即使有 NetworkPolicy；此時註明 policy 數量並連到該分頁。讀取中或讀取失敗不可顯示為空狀態。資料不完整時註明哪些類型無法讀取、因此部分斷點未判定。

### 4. Explorer

20. [ ] `discovery.ts`：先過濾可列出的資源，再以 API 群組加資源名稱去重，保留偏好版本；偏好版本沒有該資源時取下一個版本。聚合與舊式回應都要支援。IAM 頁面沿用同一結果。
21. [ ] `groups.ts`：以**群組加資源名稱**排除需求 28 的類型，不以 kind 判斷，避免誤刪同名的第三方資源（例如其他群組的 `Service`）。Ingress 的舊群組 `extensions` 一併排除。
22. [ ] 分類為 Workloads、Cluster、Networking、Storage、Configuration、Access control、Platform、Custom resources。內建群組以明確清單對應，其餘都歸 Custom resources。各類內按名稱排序，同名者以群組區分。
23. [ ] 對排除後的叢集層級資源以 SSAR 檢查 `list`，最多同時 8 個，只列出明確允許者。檢查中顯示進度；失敗的項目不列出，並註明數量與提供重試。
24. [ ] `/explorer` 為清單，搜尋比對 kind、資源名稱與群組，不分大小寫；沒有結果時說明。點選後進入 `/explorer/<群組或 core>/<資源>`，有返回清單的連結，返回時保留搜尋文字。
25. [ ] 直接開啟被排除、不存在或無權限資源的網址時顯示說明，**不送出該資源的任何請求**，包含 Secrets。
26. [ ] 檢視與 CRUD 沿用 `Resources.tsx`，並依 discovery 的 `verbs` 隱藏該資源不支援的操作。移除 `Console.tsx` 的資源下拉選單與 Secrets 特例，IAM 頁面行為不變。

### 5. 模擬模式

27. [ ] `mocks/browser.ts` 增加四類資源。`team-a` 包含：完整鏈路、指向不存在 Service 與 port 的 Ingress、selector 無 Pod 的 Service、沒有 ready endpoint 的 Service、沒有 Ingress 的 Service、兩個 policy。`dev` 有一條完整鏈路。`team-b` 只有 `akuma-tenant-isolation`，作為空專案。Pod 補上對應標籤，既有 Workloads 資料的狀態不變。
28. [ ] 權限比照內建角色：`alice` 四類唯讀；`dev` 可寫 Ingress、Service、NetworkPolicy，但 EndpointSlice 唯讀。
29. [ ] discovery 讓 `widgets` 同時有偏好的 `v1` 與較舊的 `v1beta1`，並加入叢集層級資源供權限檢查。

### 6. 測試

30. [ ] 單元測試：
    - `topology.test.ts`：完整鏈路、四種斷點、具名 port、ExternalName、無 selector、多個 slice、`ready` 未設、selector 運算子、共用 Pod 的高亮範圍，以及資料未讀取時不判定斷點。
    - `TrafficGraph.test.tsx`：選取、再點取消、Esc、對話框開啟時的 Esc、`highlightedPath`、自行加入的來源節點。
    - `Traffic.test.tsx`：只請求目前專案、部分 403、空狀態與讀取失敗的區別、唯讀權限。
    - `discovery.test.ts`：聚合與舊式回應的偏好版本，以及偏好順序不等於字母順序的情況。
    - `Explorer.test.tsx`：分組、搜尋、排除、同名第三方資源保留、無權限隱藏、檢查失敗、直接開啟 Secrets 網址時沒有請求。
    - `Console.test.tsx`、`Resources.test.tsx`：子路徑與 verbs 限制；既有的權限與刪除保護測試保留。
31. [ ] `browser-check.mjs`：
    - 將使用舊下拉選單的步驟改為 Explorer 清單，保留 Widget CRUD 與 Secrets 不出現的檢查。
    - 新增一個獨立 context 的 Traffic 情境，涵蓋 AC22、AC23、AC24。實際檢查連線端點與節點位置相接、`alice` 沒有寫入按鈕、`dev` 沒有送出其他專案的讀取。
    - AC28：搜尋、排除、去重，以及 `dev` 看不到無權限的叢集層級資源。
    - 圖、選取狀態、四個表格與 Explorer 清單加入兩種主題、兩種寬度的對比與水平捲軸檢查。
    - 與既有情境並行，整體目標一分鐘內，不用固定 sleep。

## 🧪 Verification & Rollback Plan

互不相依的檢查並行執行，以 `wait <pid>` 逐一記錄 exit code：

```bash
# 在 web/ 執行
npm run lint & npm run typecheck & npm test & npm run build & npm run check:browser

# 沒有相依或後端變更
git diff --exit-code 691f6ee -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/
```

本 task 不改 Rust，不需重跑 cargo 測試。真實叢集不在此驗證，測試報告須註明。截圖須由 Implementer 與 Reviewer 實際檢視，特別是 390px 的圖與連線位置。

### 驗收卡草案 v1

1. 以 `admin` 開啟 Traffic 的四個資源分頁 → 各有資料；在 Services 建立、編輯、刪除一個 Service → 皆成功。改以 `alice` 登入 → 看得到資料，沒有建立、刪除按鈕。
2. 在 `team-a` 的 Topology 點選 `web` Service → 它的 Ingress、Endpoints、Pod 高亮，其他淡化，可開啟 YAML；按 Esc → 恢復。
3. 檢視同一張圖 → 不存在的 Service、selector 無 Pod、沒有 ready endpoint 各有文字標示，沒有 Ingress 的 Service 也在圖中；切到 `team-b` → 顯示空狀態。
4. 開啟 Explorer 搜尋 `widget` → 只剩 Widget 且只有一筆；清除搜尋 → 清單分組，沒有 Pod、Service、Secret 等類型；對 Widget 建立、編輯、刪除 → 皆成功。
5. 執行 `npm run check:browser` → 全部情境 PASS，兩種主題與寬度的截圖沒有重疊或截斷。

**Rollback**：只有前端變更，由 orchestrator 還原本 task 的 commit 即可，沒有資料遷移。

## ⚠️ 風險與界線

- 圖會列出專案內所有相關 Pod，未做收合；單一 Service 有數百個 Pod 時圖會很長。需求沒有規模門檻，記為已知限制。
- Traffic 固定為目前專案，不提供全叢集視野，與需求 22 一致。
- Explorer 只隱藏無權列出的**叢集層級**資源；namespaced 資源若無權限，開啟後顯示 API 的拒絕訊息。
- 不做：路徑模擬與跨 namespace 讀取（task-106）、Gateway API、CiliumNetworkPolicy。
- 需要修改 Target Files 以外的檔案時，Implementer 應回報 `blocked`。

## ❓ Open Decisions for User

- Pending questions: None
- 指派依 brief：Implementer `neon`、Reviewer `sol`。

<!-- planning complete -->
