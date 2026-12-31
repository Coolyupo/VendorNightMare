# Test Report: opus - task-M001

- **Agent**: opus（Implementer，run `0150`）
- **Date**: 2026-12-31
- **Track / Task**: Maintenance / `task-M001`，依 [plan v2](../01-planning/sol-plan.md)
- **Git Baseline & Diff**: Base Commit `19364de`（brief head），分支 `feature-loop-poc`。開工時工作區乾淨，`web/` 下的差異全部來自本次實作，尚未提交。
- **Evidence Source**: Agent 實測。環境為 WSL2、Node v24.16.0、Playwright Chromium，瀏覽器檢查使用 mock build，未連接叢集。

## 📁 Changed Files Summary

共 33 檔（29 MODIFY、4 NEW），與 plan v2 的 Target Files 完全一致。

| 動作 | 檔案路徑 | 變更說明 |
| :--- | :--- | :--- |
| MODIFY | `web/scripts/browser-check.mjs` | h1 對照與 locator 適配，新增 1280px 五頁參考流程（截圖、分頁、篩選、主題、收合、新增來源） |
| MODIFY | `web/src/components/Icon.tsx` | 介面控制圖示、`size` prop 與 `IconName` 型別 |
| MODIFY | `web/src/features/catalog/Catalog.test.tsx` | 分頁與篩選重設、來源 list／create 權限分離 |
| MODIFY | `web/src/features/catalog/Catalog.tsx` | Release／來源摘要、Charts／Sources 切換、新增來源入口 |
| MODIFY | `web/src/features/catalog/CatalogBrowse.tsx` | 篩選列、圖卡、每頁 8／16／32 |
| MODIFY | `web/src/features/catalog/CatalogSources.tsx` | 共用 `useCatalogSources` 與 `AddCatalogSource` |
| MODIFY | `web/src/features/catalog/catalog.css` | 摘要、篩選列與圖卡樣式 |
| MODIFY | `web/src/features/explorer/Explorer.test.tsx` | 分類獨立分頁、未授權資源不計數 |
| MODIFY | `web/src/features/explorer/Explorer.tsx` | 逐分類分頁（每頁 6）、計數與 scope 標籤 |
| MODIFY | `web/src/features/explorer/explorer.css` | 搜尋面板與分類卡 |
| MODIFY | `web/src/features/overview/Overview.test.tsx` | 兩個 namespace 的順序、獨立篩選與分頁 |
| MODIFY | `web/src/features/overview/Overview.tsx` | 四張摘要卡、逐 namespace 核心服務面板 |
| MODIFY | `web/src/features/overview/overview.css` | 摘要卡與表格工具列 |
| MODIFY | `web/src/features/traffic/Traffic.test.tsx` | 模擬 → 服務流向 → 完整拓撲的順序斷言 |
| MODIFY | `web/src/features/traffic/Traffic.tsx` | 區塊重排 |
| MODIFY | `web/src/features/traffic/TrafficSimulation.tsx` | 表單控制列與判定標示 |
| MODIFY | `web/src/features/traffic/traffic.css` | 流向列、模擬表單與拓撲樣式 |
| MODIFY | `web/src/features/workloads/DeploymentsTab.tsx` | 映像副資訊、搜尋、分頁 |
| MODIFY | `web/src/features/workloads/Workloads.test.tsx` | 名稱／主要與 init 映像搜尋、回第 1 頁 |
| MODIFY | `web/src/features/workloads/Workloads.tsx` | Scope／Namespace／搜尋工具列與 tabs |
| MODIFY | `web/src/features/workloads/data.ts` | 選填 Pod template 型別與 `deploymentImages` |
| MODIFY | `web/src/features/workloads/workloads.css` | 工具列、tabs、表格與窄版 |
| MODIFY | `web/src/layouts/AccountMenu.tsx` | 頭像與選單圖示 |
| MODIFY | `web/src/layouts/Sidebar.tsx` | 品牌列、桌面收合、叢集識別 |
| MODIFY | `web/src/mocks/browser.ts` | 補足第二頁所需的模擬資料 |
| MODIFY | `web/src/routes/Console.test.tsx` | 五頁 h1、主題快捷切換與重載 |
| MODIFY | `web/src/routes/Console.tsx` | 頁首標題與描述、頂列路徑、主題切換、Project 移位 |
| MODIFY | `web/src/style.css` | 共用外框、按鈕、表格、分頁與響應式規則 |
| MODIFY | `web/src/styles/theme.css` | 亮暗兩套色彩 token |
| NEW | `web/src/components/Pagination.test.tsx` | 範圍、邊界、重設、縮短與空清單 |
| NEW | `web/src/components/Pagination.tsx` | 共用 `usePagination` 與 `Pagination` |
| NEW | `web/src/features/traffic/ServiceFlows.test.tsx` | 聚合、未就緒／外部／缺失後端、搜尋 |
| NEW | `web/src/features/traffic/ServiceFlows.tsx` | 由拓撲聚合 Service → EndpointSlice → Pod |

`git diff` 不含 4 個未追蹤的新檔，核對時請直接開啟。

## 🧪 Testing Summary

工作目錄均為 `web/`。

| 檢查 | 命令 | Exit | 結果 |
| :-- | :-- | :-- | :-- |
| 型別 | `npx tsc --noEmit` | 0 | 無錯誤 |
| Lint | `npm run lint` | 0 | 無錯誤 |
| 單元／元件 | `npx vitest run` | 0 | 27 檔，189／189 通過（基線 25 檔，170／170） |
| Production build | `npm run build -- --outDir "$(mktemp -d)"` | 0 | 成功，有 chunk 超過 500 kB 的提示。暫存輸出已刪除 |
| 瀏覽器（mock） | `npm run check:browser` | 0 | 11 項全部 PASS（基線亦全部 PASS） |

瀏覽器檢查包含 1280px 參考頁流程、1440px 與 390px 亮暗對比度、色彩來源掃描及鍵盤焦點。Mock 結果只證明 UI 與互動，不等於實機整合或使用者驗收。

### 過程中的失敗與處理

- 三項 Console h1 測試因標題契約變更而失敗，已依 plan 更新斷言。
- 1440px 檢查發現 `dev` 帳號會在 Overview 描述看到「core services」字樣，已改寫描述，檢查本身未放寬。
- 新增的 Explorer 測試定位器寫錯（連結名稱的片段間沒有空格），已修正測試。

## 🖼️ 參考圖對照

已目視比對 1280px dark 五頁截圖與五張參考圖。之後的版面微調只重看了 Overview、Workloads（1280px dark）、Traffic（390px dark）與 Catalog（1440px light）。截圖位於 Git 忽略的 `web/node_modules/.cache/console-screenshots/`。

因沒有資料來源而省略：

- Overview：API p95、etcd quorum、核心服務逐列 CPU／記憶體與 Logs。
- Traffic：req/s、p95、Cilium eBPF 與實際延遲。
- 外框：叢集 IP、版本與連線燈。

與參考圖的配置差異：

- Create Deployment 位於 Deployments 卡片標題列。
- Overview 的更新時間與 Refresh 位於摘要卡上方。Plan 步驟 3 寫的是摘要在「頁首與更新資訊下方」，兩者相符。
- Workloads tabs 不顯示計數（plan 契約）。
- 使用系統字型，未新增字型依賴。

## ⚠️ Unrun Checks & Limitations

- **未執行**：`tests/e2e/run.sh browser` 與 `tests/e2e/run.sh catalog`。兩者需要已安裝的叢集，本次未準備。實際 IAM、RBAC 與 Helm release 生命週期未在實機驗證。
- 只以 Chromium 檢查，未測 Firefox 與 Safari。
- 未在基線執行 production build，因此未比較 chunk 大小提示是否原本就有。
- 核心服務狀態篩選、分頁與搜尋都在前端處理，不減少 API 讀取量。
- 390px 下 Project 與帳號控件會換列，頂列因此較高。完整拓撲需在自身區域橫向捲動。

## 📊 Test Logs & Output

```text
Test Files  27 passed (27)
     Tests  189 passed (189)

PASS discovered Widget CRUD and Explorer search/exclusion/dedup
PASS Traffic topology, breakpoints, path simulation, Service CRUD, alice read-only, dev isolation, and Explorer cluster hiding
PASS 1280px reference pages, sidebar and theme shortcuts, pagination and filter resets
PASS Catalog cards, detail/Markdown/truncation, on-demand fetches, sources CRUD/impact, and release form/YAML lifecycle
PASS scale, logs, terminal, and editor/terminal theme changes
PASS alice isolation
PASS storage and configuration tabs, links, CRUD, Secret disclosure, and dev and alice isolation
PASS 390px layout and contrast in Dark and Light
PASS theme persistence and System changes, admin and dev navigation, keyboard focus, dev exec, and M3 color source scan
PASS 1440px layout and contrast in Dark and Light
PASS Workloads scope, HPA, ownership, pod reasons, write isolation, and 600-event polling
```

---

三關與驗收狀態：見 [sign-off.md](../03-approval/sign-off.md)。
