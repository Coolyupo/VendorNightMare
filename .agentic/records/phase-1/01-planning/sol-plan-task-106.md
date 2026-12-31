# Implementation Plan · task-106 Traffic 路徑模擬

- Planner：sol（run 0117）
- 日期與版本：2026-12-31 / **v1**（初版）
- 實作基線：`0f00f810978939c0188d9a797ddfe2a0e5c3d348`。接手時只有 orchestrator 管理的 `sign-off.md` 有未提交差異。
- 依據：[任務](../../../phases/phase-1/tasks/task-106-traffic-path-simulation.md)、[Blueprint](../../../phases/phase-1/phase-1-blueprint.md) 需求 25–27、[Spec](../../../phases/phase-1/spec.md) 第 7 節。task-105 已結案。

## 可觀察的驗收條件

| 條件 | 結果 |
| :-- | :-- |
| AC25 | 純函式測試覆蓋無隔離、default-deny ingress／egress、多 policy 取聯集、Pod／namespace selector 同一 peer 取交集、分開的 peer 取聯集、數字 port 與 inclusive endPort、具名 port 和 TCP／UDP／SCTP。阻擋方向列出造成隔離且未放行的 policy。 |
| AC26 | 必要讀取權限不足、Pod 使用 hostNetwork、唯一可能的放行來自 ipBlock、Ingress 結果依賴未知 controller 身分，分別得到 Undetermined 與原因。Ingress 情境提示改選 controller Pod。權限失敗與成功讀到空清單有不同結果。 |
| AC27 | 模擬模式可選來源、Service 與 port，逐段顯示規則、Service、endpoint、來源 egress、目的 ingress；Blocked 說明 policy 或斷點。選定後端的路徑在原圖高亮，在多後端時可切換結果與高亮。固定說明結果由設定推算、非即時封包、不含 CiliumNetworkPolicy。 |
| AC1 | lint、typecheck、test、build、check:browser 全部 exit 0。既有 Traffic 的節點選取、Esc、權限與資源操作仍通過。 |

## 現況與 Target Files

- `ProjectTraffic` 依專案掛載，已取得 Ingress、Service、EndpointSlice、Pod、NetworkPolicy 的清單，使用 `TrafficSnapshot` 記錄資料是否讀取成功。可沿用現有 project snapshot 與 watch 更新。
- `topology.ts` 已有 selector、方向預設和 Endpoint ready helper。Ingress 節點已有逐規則 ID，但 backend port 目前只供顯示。EndpointSlice 的拓撲連線按 Pod 去重，且 ready 狀態不區分 Service port，所以判定須使用原始 Slice 欄位，最後才對應圖上的已存在 ID。沿用 task-105 的 namespace／UID 核對。
- `TrafficGraph` 接收 `highlightedPath`，也已有三種狀態樣式和文字徽標。手動選取暫時優先，清除後恢復模擬路徑。

| 狀態 | 路徑 | 用途 |
| :-- | :-- | :-- |
| NEW | `web/src/features/traffic/simulation.ts` | 純函式路由與 NetworkPolicy 判定 |
| NEW | `web/src/features/traffic/simulation.test.ts` | 判定表、斷點、未知原因及多後端測試 |
| NEW | `web/src/features/traffic/TrafficSimulation.tsx` | 來源、Service port、跨 namespace 讀取與逐段結果 |
| MODIFY | `web/src/features/traffic/resources.ts` | NetworkPolicy rule／peer／port 與 namespace 資料型別 |
| MODIFY | `web/src/features/traffic/topology.ts` | 保留結構化 Ingress backend、共用 Pod 參照判定、依結果轉換圖路徑 |
| MODIFY | `web/src/features/traffic/Traffic.tsx` | 模擬面板與圖疊加接線 |
| MODIFY | `web/src/features/traffic/TrafficGraph.tsx` | 顯示模擬來源節點與邏輯連線 |
| MODIFY | `web/src/features/traffic/topology.test.ts` | 來源節點、port 對應與模擬高亮範圍 |
| MODIFY | `web/src/features/traffic/Traffic.test.tsx` | 讀取權限、互動、逐段結果與 lifecycle |
| MODIFY | `web/src/features/traffic/traffic.css` | 模擬表單、結果與窄螢幕版面 |
| MODIFY | `web/src/features/workloads/data.ts` | Pod API 型別補 hostNetwork 與具名容器 port |
| MODIFY | `web/src/mocks/browser.ts` | 跨專案來源、namespace labels 及隔離／放行 fixtures |
| MODIFY | `web/scripts/browser-check.mjs` | 模擬流程、圖高亮、讀取權限與操作回歸 |

驗證暫存輸出包括 `web/dist/`、`web/node_modules/.cache/mock-dist/` 與 `web/node_modules/.cache/console-screenshots/`。實作階段記錄結果後清理本次新增暫存資料。

## 實作步驟與契約

1. **輸入、讀取範圍與權限。** 在 Topology 頁加入 Path simulation 區塊。可選專案內的 Pod 或圖上的 Ingress rule／default backend，再選專案內 Service 與具體 port/protocol。Pod 選項以 namespace/name/UID 識別。對跨 namespace，查 `list namespaces` 的 SSAR，已授權時提供可選的 namespace；沒有清單權限時可輸入已知 namespace 名稱。選定 namespace 後先核對該範圍的 Pod list SSAR，只有明確允許才讀取 Pod 清單。外部來源的 NetworkPolicy 清單同樣以該 namespace 的權限核可後才請求。Namespace 標籤在 peer 比對有必要時透過具名 `get namespaces` 檢查及請求；缺權限形成該段的未知原因。所有讀取沿用 `api`、signal 與登入者身分。使用 namespace 與資源型別區隔 query key；來源、專案切換或 403 時移除該來源的可選資料及舊結果。對缺失、載入中及讀取失敗的必要資料保留不同狀態。沒有新增探測、封包或寫入請求。
2. **路由逐段評估。** 以純函式接收選擇與明確的讀取狀態，輸出整體狀態、各候選後端的五段結果、原因、policy 名稱與拓撲節點／邊識別。Ingress 使用從 `buildTopology` 保留的結構化 backend，以 name 或 number 比對所選 Service port，Pod 來源的規則段說明直接使用指定 Service。成功讀取後才將不存在的 Service／port、backend 不符、selector 沒有匹配的 Pod 或沒有可用 endpoint 判為具體斷點。非 Service Ingress backend 或 ExternalName／外部位址等缺少可評估 Pod 身分的情況說明為 Undetermined。
   - 以同 namespace 的 `kubernetes.io/service-name` 關聯 Slice，再用所選 Service port 的名稱（含未命名）和 protocol 對應 Slice port，將實際數字後端 port 交給 policy；不把 Service 對外 port 當作 Pod port。只採 ready 且有位址的候選。核對 targetRef 的 namespace/name 與 UID，身份無法確認時呈現原因。依實際候選逐一評估，避免用第一個 endpoint 代表所有後端。若有多個後端且結果不一，整體顯示 Undetermined 並清楚呈現各分支結果；同一後端內已證實的斷點／阻擋可決定該分支為 Blocked，其餘必要段為未知時該分支為 Undetermined。
3. **雙向 NetworkPolicy 純運算。** 重用 `matchesSelector` 與 `policyDirections`。只套用方向匹配、同 namespace 且選中該方向 Pod 的 policy。沒有選中的 policy 時放行；任何一條 rule 同時允許 peer 與 port 即為確定放行。空 rule list 表示該 policy 未授予流量；rule 內無 peer／ports 則對該欄位不限制。Pod-only peer 比對 policy namespace 的 Pod；namespace-only peer 比對 namespace；同一 peer 兩種 selector 同時存在須一併成立；不同 peer、rule、policy 為聯集。需要 namespace 標籤而讀不到時不能推定比對失敗。HTTP Service 對應的 port 仍按 Service 宣告 protocol 計算；省略 policy port protocol 時預設 TCP。數值區間含首尾，具名 port 在流量的目的 Pod 及相同 protocol 上解析，包括可持續執行且宣告 port 的 init sidecar 並排除僅存在於來源 Pod 的同名 port。支援相同 Pod 的自身通訊語意。 [Kubernetes NetworkPolicy 語意](https://kubernetes.io/docs/concepts/services-networking/network-policies/) · [EndpointSlice 資料模型](https://kubernetes.io/docs/reference/kubernetes-api/service-resources/endpoint-slice-v1/)
   - `hostNetwork` 觸發受影響方向的 Undetermined。當無已證實的 selector／無條件放行且符合 port 的 ipBlock 是唯一可能放行的分支時標示 Undetermined，說明 Pod 流量看到的來源／目的 IP 未必能由設定推出。對 Ingress 來源評估 backend hop，不推定 controller Pod 或 namespace。可獨立證實的目的 ingress（例如無隔離、所有來源放行、default-deny）照樣回報；若取決於 controller 標籤或 namespace，標示 Undetermined。無已識別 controller 時，其 egress 也保留未知並提示可改選 controller Pod。前置資料缺失時只讓受影響的段落未知，未經過的段落以原因註明。Blocked 列出選中該端點並造成隔離的 `namespace/name` 或具體斷點。
4. **畫面與圖。** 以可鍵盤操作的 M3 表單和逐段文字狀態呈現，必要時提供後端分支選擇。擇定分支後以 `HighlightedPath` 標示精確的 Ingress rule、Service、相符 Slice 與 verified Pod，包含該圖上存在且適用的 policy 邊；斷點只延伸至相關的斷處。Pod 來源若沒有前端節點，使用具名、只在模擬結果出現的來源節點與標有 Simulation 的邏輯邊，避免新增可操作的假資源或把該邊當成發現的叢集拓撲。開始新模擬時清除手動選取，之後沿用既有手動選取與 Esc 行為。改來源、目的或專案時撤下舊高亮；snapshot 更新使路徑失效時重新評估或撤下結果。固定顯示由叢集設定推算、非真實封包或即時流量、不含 CiliumNetworkPolicy 的說明。
5. **Mock 與回歸。** 沿用 team-a 的 web → web-slice → web-2 完整鏈與隔離 policy，增加具名 Pod port、namespace 標籤、team-b 來源及針對性的允許／阻擋 fixture。保留 task-105 的斷點、空專案與 ACL fixtures。Admin 可試跨 namespace；Dev/Alice 測試顯示選項與請求紀錄都不越權。測試替身再覆蓋 Pod 可讀、NetworkPolicy 或 namespace labels 不可讀的局部權限差異。

## 測試與驗收卡草案 v1

在 `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser`，記錄 exit code。可以用 `npm test -- src/features/traffic` 定向驗證。PLAN 階段尚未執行產品測試。

- 單元測試應放入同名跨 namespace Pod、UID 變更、不同 Service port 共用 Slice、協定不符、無 ready endpoint、兩個後端判定分歧等案例；鎖定 selector 聯集、空 rule、default policy types、port 區間端點與四種未知。受限資料不得變成空 policy 而放行，已證實的獨立放行不被另一條未知 peer 否決。
- 全部驗收使用 mock 或測試替身。回復時由 Owner 依本次實作提交對指定 Target Files 回復；模擬功能不寫入叢集。

1. 執行 Traffic 定向測試 → AC25 允許／阻擋案例全過，方向、policy 名稱、選定 Service port 與 endpoint port 的對應正確。
2. 執行四種未知案例 → 各自為 Undetermined 且有可辨識的理由，Ingress 額外提示改選 controller Pod。
3. 在 `npm run dev:mock` 以 Admin 選 team-a Ingress 規則與 web Service port，執行隔離案例 → 逐段顯示受阻 policy，圖上高亮同一條路徑；重新選擇或清除時不保留上一條路徑，模擬說明固定可見。
4. 以 Admin 選 team-b 的來源 Pod，再以 Dev 測試同一選擇 → Admin 可選已授權的跨 namespace Pod；Dev 不會取得 team-b 的 Pod 或 policy 清單。瀏覽器檢查既有節點選取／Esc 及 390px、1440px 版面，五項前端檢查全過。

<!-- planning complete -->
