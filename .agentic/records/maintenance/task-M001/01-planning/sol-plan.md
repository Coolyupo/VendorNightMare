# Implementation Plan：task-M001 — 依參考圖重新設計 Akuma Console

- Track：Maintenance
- Planner：sol
- 日期 / 版本：2026-12-31 / v2
- Task：[task-M001-console-ui-hotfix.md](../../../../maintenance/tasks/task-M001-console-ui-hotfix.md)
- Git 調查基線：`893b236616ce59bb349e16d5ae5600418cd51ad4`，與 brief head 相符。接手時 tracked diff 為空，已有 v1 任務檔、計畫及 orchestrator 產生的 sign-off。
- 狀態：依 run `0147` 的退回意見修訂，待 Owner 審查 v2。依 run `0145` 已登記 opus 實作、neon 審查。

## 需求理解與調查

已查看 `tests/custom_errors/phase-1-ui-design-hotfix/` 的 `png_akuma_{overview,workloads,traffic,catalog,explorer}.png`。五張圖共用深藍外框、青色主操作、頁首右側 controls、圓角細邊面板及緊湊工具列，差異主要是內容密度和操作順序。截圖是視覺參考，內有特定 cluster、資源名與遙測示例。

| 頁面 | 現有程式與差異 |
| :-- | :-- |
| 共用 | `routes/Console.tsx` 分開渲染 top bar 和 Project，`layouts/Sidebar.tsx` 有行動選單，`layouts/AccountMenu.tsx` 已處理鍵盤與 IAM 選項，`theme.ts` 依偏好解析主題。 |
| Overview | `Overview.tsx` 依 Nodes list 權限分流，目前叢集摘要為三卡，核心服務逐 namespace 列出，容量與事件區獨立。現有資料含版本、ready、重啟計數、容量及可用的 Pod metrics。 |
| Workloads | `Workloads.tsx` 管理 scope、namespace、tab 和事件，`DeploymentsTab.tsx` 提供 HPA、Pod 用量、明細和受權限約束的操作。Deployment 列尚無名稱／映像篩選或頁碼。 |
| Traffic | `Traffic.tsx` 依 project 組裝節點／邊和選取摘要，`TrafficGraph.tsx` 有全拓撲與模擬高亮。模擬面板目前位於拓撲後。現有資料可辨識端點與 Pod 關聯。 |
| Explorer | `Explorer.tsx` 先檢查權限再分組、搜尋，卡片現在一次列出全部結果。 |
| Catalog | `Catalog.tsx` 提供 release 按專案查詢，`CatalogBrowse.tsx` 已有聯合篩選。來源查詢與新增對話框目前在 `CatalogSources.tsx`。 |

## 範圍、Target Files 與契約

| 動作 | 檔案 | 修改目的 / 邊界 |
| :-- | :-- | :-- |
| MODIFY | `web/src/styles/theme.css` | 亮暗兩套表面、文字、狀態及焦點 token。 |
| MODIFY | `web/src/style.css` | 共用外框、頂欄、表面、按鈕、表格與響應式規則。 |
| MODIFY | `web/src/routes/Console.tsx` | 頁首、Project 移位、主題快捷切換與頁面標題。 |
| MODIFY | `web/src/layouts/Sidebar.tsx` | 品牌列、桌面收合、行動導覽及叢集識別。 |
| MODIFY | `web/src/layouts/AccountMenu.tsx` | 帳號頭像與選單樣式結構，沿用既有權限及鍵盤行為。 |
| MODIFY | `web/src/components/Icon.tsx` | 補齊介面控制所需圖示。 |
| NEW | `web/src/components/Pagination.tsx` | 共用本地分頁計算、頁碼、範圍提示及頁大小控制。 |
| MODIFY | `web/src/features/overview/Overview.tsx` | 四張摘要卡、核心服務搜尋、狀態篩選及分頁。 |
| MODIFY | `web/src/features/overview/overview.css` | 摘要卡、狀態標示、表格工具列與排版。 |
| MODIFY | `web/src/features/workloads/Workloads.tsx` | Scope／Namespace 與分頁導覽版面。 |
| MODIFY | `web/src/features/workloads/data.ts` | 定義 Deployment Pod template 及選填映像欄位。 |
| MODIFY | `web/src/features/workloads/DeploymentsTab.tsx` | 映像搜尋、頁碼、狀態與資料欄整合。 |
| MODIFY | `web/src/features/workloads/workloads.css` | 緊湊控制列、圓角 tabs、表格與窄版樣式。 |
| MODIFY | `web/src/features/traffic/Traffic.tsx` | 模擬前置、服務流向摘要與完整拓撲區安排。 |
| MODIFY | `web/src/features/traffic/TrafficSimulation.tsx` | 表單控制列、判定提示位置和窄版欄位換行。 |
| NEW | `web/src/features/traffic/ServiceFlows.tsx` | 由既有拓撲衍生服務流向列，提供搜尋與分頁。 |
| MODIFY | `web/src/features/traffic/traffic.css` | 流向列、模擬表單與完整拓撲的分區樣式。 |
| MODIFY | `web/src/features/explorer/Explorer.tsx` | 逐組計數、分頁、scope 標籤及搜尋。 |
| MODIFY | `web/src/features/explorer/explorer.css` | 搜尋面板、三欄分類卡與窄版排版。 |
| MODIFY | `web/src/features/catalog/Catalog.tsx` | Release／來源摘要、頁首導覽、開啟既有新增流程。 |
| MODIFY | `web/src/features/catalog/CatalogSources.tsx` | 共用授權來源查詢與新增對話框入口。 |
| MODIFY | `web/src/features/catalog/CatalogBrowse.tsx` | 原篩選列、圖卡、頁大小與分頁。 |
| MODIFY | `web/src/features/catalog/catalog.css` | 摘要、篩選列及四欄圖卡樣式。 |
| MODIFY | `web/scripts/browser-check.mjs` | 五頁 1280px 截圖、新互動回歸及既有 locator 適配。 |
| MODIFY | `web/src/mocks/browser.ts` | 只在現有資料不足以驗證第二頁時，追加最少的模擬資料以覆蓋多頁。 |
| NEW | `web/src/components/Pagination.test.tsx` | 驗證頁面範圍、換頁、邊界及空資料。 |
| MODIFY | `web/src/routes/Console.test.tsx` | 更新五頁標題契約，驗證主題快捷切換、寫入及重載。 |
| MODIFY | `web/src/features/overview/Overview.test.tsx` | 驗證 Nodes Ready 與兩個 namespace 的核心服務表、篩選及分頁。 |
| MODIFY | `web/src/features/workloads/Workloads.test.tsx` | 驗證映像搜尋、分頁、scope 與 tab 名稱。 |
| MODIFY | `web/src/features/traffic/Traffic.test.tsx` | 驗證模擬面板順序與既有拓撲高亮流程。 |
| NEW | `web/src/features/traffic/ServiceFlows.test.tsx` | 驗證服務流向聚合、搜尋、分頁與缺失資料。 |
| MODIFY | `web/src/features/explorer/Explorer.test.tsx` | 驗證分類獨立分頁及權限先於切片。 |
| MODIFY | `web/src/features/catalog/Catalog.test.tsx` | 驗證圖卡篩選與分頁、唯讀操作和來源 list／create 的獨立權限。 |

以 [Phase 1 SPEC](../../../../phases/phase-1/spec.md) 為相容性依據。保留所有既有路由和深連結、React Query 更新與 scope 隔離、RBAC、Dark／Light／System、表格捲動、對話框與資源操作。行為增量為主題快捷切換、桌面導覽收合、讀取結果的前端搜尋和分頁，以及 Catalog 瀏覽頁的授權來源摘要與新增入口。沿用現有 API、操作 handler、SSAR 和查詢快取。測試產物置於 Git 已忽略的 `web/node_modules/.cache/` 或暫存目錄，僅清理本次所產生的暫存檔。既有 selector 優先沿用，計畫明列的標題與介面變更由既有測試同步驗證。無其他 writer 或 task 依賴。

### UI 契約

- **頁面標題**。五頁與其子路由的唯一可聚焦 h1 依序為 `Cluster Health & Telemetry`、`Workloads`、`Traffic & Service Mesh`、`Helm Catalog`、`API Resource Explorer`。側欄、頂列路徑與導覽定位仍使用 `Overview`、`Workloads`、`Traffic`、`Catalog`、`Explorer`。同步調整 Console 單測與 browser check 的 h1 對照，保留 exact name 和 heading level 斷言。行動選單保留 `Main menu`，桌面側欄收合控件使用獨立 accessible name。
- **Overview**。摘要卡標籤固定為 `Nodes Ready`，數值另顯示 `<ready> / <total>`，缺資料顯示 `—`。核心服務區依序直接呈現 `kube-system` 與 `platform-system`，各有名稱、各自的篩選及頁碼。使用既有可定位的區域名稱 `<namespace> core services`。空 namespace 就地顯示空狀態，叢集權限收回時沿用專案視圖。
- **Workloads tabs**。一律維持既有分頁純文字名稱，全部不加計數。Deployments 數量由其分頁底部顯示已篩選範圍與總數，避免為非當前 tab 增加查詢或改變 accessible name。
- **色彩**。Dark／Light 實色一律集中於 `web/src/styles/theme.css` 的 `--md-sys-color-*`。其他 CSS、React、SVG 與測試原始碼著色一律使用 token，繼承及透明可使用 `currentColor`／`transparent`。遵守 `browser-check.mjs` 的 `sourceColors`，檢查範圍包含 `src/` 的 CSS、TS、TSX 和 HTML。禁用來源掃描會拒絕的色碼、具數值的色彩函式、命名色和固定色盤的 Tailwind classes。沿用既有檢查強度，亮暗主題一般文字至少 4.5:1、大型文字與圖示至少 3:1，另檢查鍵盤焦點可見。

## 執行步驟

1. **共用外框**。以參考圖的約 240px 桌面側欄、64px 頂列、32px 內容邊距、細邊深藍面板及青色選取狀態為尺度。於窄版沿用可收合導覽，Project／帳號控件可換列。頂列使用 `Local cluster / 目前頁面`，Project 沿用原 label 及選擇行為。快捷切換依目前解析主題選擇另一主題，走既有 `preference()` 與 profile refresh，Settings 保留 System 選項。側欄叢集資訊僅顯示既有識別，省略示例中的 IP、版本及連線燈，除非已有對應資料。帳號選單沿用鍵盤導航、Escape、回焦及管理項目權限。套用 UI 契約的 h1 及導覽標籤，頁首描述依實際功能撰寫。
2. **共用分頁**。由各頁先套用既有權限、scope、排序和搜尋，再以有界頁碼切片。搜尋、篩選、頁大小和 scope 改變時回第 1 頁，重新整理後若資料縮短，頁碼限制到最後有效頁。空結果顯示既有 empty state，首頁和尾頁按鈕具正確 disabled 狀態。預設 Overview／Deployments／Explorer 6 筆、Traffic 3 條、Catalog 8 張。Explorer 各分類獨立翻頁；Catalog 提供頁大小。
3. **Overview**。依 `png_akuma_overview.png` 將摘要置於頁首與更新資訊下方。四卡對應叢集健康與版本、Nodes Ready、核心服務累計重啟、容量。容量以既有可用資料標明請求或實測用量，保留原部分覆蓋提示。重啟數標明累計，狀態沿用現有計算。依 UI 契約逐組渲染兩個 namespace。每組可依元件名／kind 及狀態篩選與分頁，保留容量細節、事件與既有更新邏輯。參考圖的 API p95、etcd quorum 百分比、核心服務逐列用量與 Logs，現有 Overview 資料及行為無對應來源，因此省略。沒有 Nodes list 權限時保留專案摘要、quota 與專案事件。
4. **Workloads**。將 scope、namespace 與 Deployments 搜尋放在連續的工具區，七個 tabs 沿用文字名稱、路由和 gate。在 `data.ts` 加上選填的 `Deployment.spec.template.spec` 結構，包含選填的 `containers`、`initContainers` 及其 `image`。使用既有 Pod spec 可共用的容器型別時維持欄位相容。取主要容器與 init container 映像作列內副資訊。搜尋以不區分大小寫比對部署名稱及映像，模板或映像缺失時仍能用部署名稱搜尋。表格呈現 health／ready、HPA、CPU／記憶體、Age 及 SRE 操作。現有 updated／available 等資料仍可在合適的表格子資訊或明細中找到。Create Deployment、列內操作、ReplicaSet／Pod 明細、事件、HPA 提示及 Secret 防洩漏行為沿用原有元件和 scope。
5. **Traffic**。沿用既有可執行條件，把 Path Simulation 放在 Flow Topology 前，保留來源類型、namespace／載入 Pods、目的地、port、逐段結果及 Allowed／Blocked／Undetermined。服務流向從未加模擬節點的拓撲中讀取 `flow` 邊，依 Service 聚合 EndpointSlice 與 backing Pod，維持一對多、缺失、未就緒與外部端點的呈現。提供服務名或 Pod 名搜尋與分頁。保留完整互動拓撲在流向列表之後，包含 Ingress、NetworkPolicy、可選節點、斷點、摘要、YAML 和模擬高亮。圖中的 req/s、p95、Cilium eBPF 和實際耗時無現有來源，省略這些讀數及宣稱。
6. **Explorer**。參照 `png_akuma_explorer.png` 重排搜尋列和分類卡。搜尋及重名標示沿用 `groups.ts`；分頁位於套用 discovery 排除與 SSAR 過濾後的分類。保留檢查中、部分失敗、retry、重名資訊、scope 標籤與既有深連結。
7. **Catalog**。依 `png_akuma_catalog.png` 將 release 摘要及來源摘要放於圖卡前。release 計數從目前 project 查詢取得，原 release 管理表保持可操作。來源頁與瀏覽摘要共用現有查詢鍵、同步狀態及輪詢，query 以來源 list 權限啟用。瀏覽頁的新增來源沿用 create gate 和既有表單／刷新流程。Chart 卡保留 icon fallback、分類、版本、來源、detail 連結及 Install。現有文字／來源／類別篩選先於分頁，桌寬四欄，窄螢幕依空間減欄。保留 detail lazy fetch、release 安裝／升級／刪除和 source CRUD。

## 驗證、風險與回復

### 單元與元件回歸

| 測試檔 | 必要案例 |
| :-- | :-- |
| `Pagination.test.tsx` | 多頁時顯示正確列範圍與總數。Prev／Next 和頁碼更新有效頁，首末頁停用對應控制。空結果無虛假範圍，資料縮短時使用最後有效頁。 |
| `Console.test.tsx` | 逐一檢查五頁 h1 與原導覽標籤、目前頁面及深連結。從 System 的已解析主題按快捷切換，檢驗 `me` 的 PUT 保留其他偏好、更新後重取 profile 與 document theme，重載後生效。維持 scope 與網路請求斷言。 |
| `Overview.test.tsx` | 在健康摘要區內斷言 `Nodes Ready` 與數值，區分各表可能相同的 ready 數。測兩個 namespace 的順序與獨立分頁，名稱／狀態更改回首頁，無叢集權限及無 metrics 的原有降級仍成立。 |
| `Workloads.test.tsx` | 驗證 tabs 的原 accessible name、namespace 與 project 隔離、名稱及主要／init 映像搜尋。部署缺模板仍顯示，從第 2 頁搜尋或切 scope 回首頁。 |
| `Traffic.test.tsx`、`ServiceFlows.test.tsx` | 驗證 Path Simulation 排在 Flow Topology 前，原路徑及節點選取仍可用。服務彙整測一對多、無 backing Pod、未就緒及外部端點，並驗證取自真實拓撲的服務／Pod 名稱篩選與分頁重設。 |
| `Explorer.test.tsx` | 以超過 6 筆的分類測獨立翻頁和搜尋回首頁，權限未核可的項目不進卡片、計數或頁碼。保留 retry、重名與直接網址回歸。 |
| `Catalog.test.tsx` | 測聯合篩選、頁大小、換頁與 project 切換。將全域無按鈕斷言改為 Install／Upgrade／Delete 等 release 寫入操作各自不可見，驗證唯讀仍可換頁。驗證來源無 list 權限時瀏覽頁與直接 Sources 路由均無來源 GET，有 list 無 create 時只顯示摘要，有兩者時可由瀏覽頁開啟原新增表單。保留 chart 詳情按需讀取與無權限來源查詢斷言。 |

### 執行與瀏覽器驗證

- 在 `web/` 執行 `npm test`、`npm run lint`、`npm run typecheck`、`npm run build -- --outDir "$(mktemp -d)"` 及 `npm run check:browser`。視環境依專案鎖檔準備依賴，Chrome 以 Playwright Chromium 或既有 `CHROMIUM_PATH` 執行。記錄命令、exit code、基線及實際案例結果。
- 既有 browser workflows 保留。更新 h1 對照及必要 locator；維持 `sourceColors` 原檢查，逐頁按既有 `contrast` 檢查亮暗模式，包括狀態、表格、圖卡、選單與新控件。新增 1280px dark 五頁含帳號選單截圖，對照五張參考圖的區塊位置、層級、表格與卡片配置，記錄因資料不同而使用的對應。1440px 和 390px 保留亮暗模式檢查，檢驗頁面無整體水平溢出、表格可獨立捲動、鍵盤焦點與選單可用。瀏覽器用既有 mock 帳號及 fixture，覆蓋超過一頁、空結果、搜尋重設、切換專案和縮短結果時的分頁回歸。
- 實際 Console 整合可在既有拋棄式安裝用 `tests/e2e/run.sh browser` 驗證管理者及 alice 的連線與權限。若有適用已安裝叢集，可執行 `tests/e2e/run.sh catalog` 測試實際 release 生命週期，依該 runner 管理測試資源。mock 結果只作為 UI 與互動驗證，實機未執行時如實記錄。日常驗收採 mock 帳號操作與暫存截圖，正式叢集的資料、磁碟及測試設定無遷移要求。
- 主要風險是全域 token 影響編輯器與對話框、條件改變時頁碼超界、來源摘要讀取超出 RBAC。以主題與操作回歸、縮短資料測試和非管理者的請求斷言覆蓋。需要回復時由 orchestrator 針對本 task 產品提交做回復，無資料遷移可逆轉。
- PLAN 階段僅完成程式碼與圖片的唯讀調查，以上測試尚未執行。

## 驗收卡草案（plan v2）

前置：在 `web/` 啟動 `npm run dev:mock` 或使用 `npm run check:browser` 啟動的模擬 Console。以 mock `admin` 登入，實際選擇測試 project。以瀏覽器 1280px 與 390px 對照同一套 UI。交付版本依實作後 Git 基線及差異填入。

1. **共用外框／Overview**：開 Overview 並切換主題、重新載入、鍵盤開關帳號選單，縮到 390px → 版面能對照參考圖，主題持續，選單操作可用且無整頁水平溢出。四卡中 `Nodes Ready` 另列 Ready／總數，兩個 namespace 可各自查詢、篩選、翻頁，事件和容量細節可到達。
2. **Workloads**：切 Scope／Namespace，搜尋已知 Deployment 映像、消除搜尋後翻頁、開部署明細與有權限的操作 → tabs 維持純文字名稱，表格列對應新範圍，條件改變回第一頁，明細和原操作可用，無權限項目仍依 gate 隱藏或拒絕。
3. **Traffic**：在 Topology 執行既有路徑模擬，搜尋 Service 或其 Pod 並開啟下方完整拓撲 → 顯示判定與逐段結果，服務流向列和詳細高亮反映對應資源。可切換到原有四個資源分頁。
4. **Explorer**：在有權限帳號翻某一分類，搜尋已知 kind，點卡片再回到首頁；另用 `dev` 重試叢集資源 → 類別分頁獨立，搜尋呈現第一頁的授權結果，明細可重整，未授權資源不出現且直接開啟仍受阻。
5. **Catalog**：更換 project，篩選並翻閱 Charts，開詳細頁並以 mock 安裝測試 release，切 Sources；另以 `dev` 瀏覽 → 計數與篩選反映實際資料，release 在所選 project 出現並可從原流程移除，來源列與新增入口依權限顯示。mock 測試寫入限該瀏覽器的模擬狀態。

## 待決事項與版本變更

- v1 初版。以 1280px 桌面圖為主要視覺對照，維持既有 1440px／390px 測試契約。流向摘要採新增的 Service 列搭配下方完整拓撲。缺少來源的遙測和示例叢集資訊以現有可驗證資訊替代或省略。
- v2（run `0148`）回應 run `0147` 的三項退回意見。補列 `workloads/data.ts` 與選填映像型別，新增兩個元件測試及六個既有測試檔的調整範圍，並明訂 h1 對照、Nodes Ready／namespace 呈現、Workloads tabs 文案與色彩檢查。目標檔案由 24 增為 33。
- 暫無待決事項。核可與指派紀錄見 [sign-off.md](../03-approval/sign-off.md)。

<!-- planning complete -->
