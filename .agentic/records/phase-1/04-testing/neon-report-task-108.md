# Test Report: neon - task-108

- **Agent**: neon（Implementer，run 0133）
- **Date**: 2026-12-31
- **Track / Task**: Phase Track / `phase-1` `task-108`（Catalog 介面與來源管理）
- **Plan Reference**: [sol-plan-task-108.md](../01-planning/sol-plan-task-108.md)（v1）
- **Git Baseline & Diff**: Base Commit `f23d5d2febf28ab5018f41f98e1dc7acd36ba09b`（`head`：`a00f6560025d59c0fb3f0aa19745bfbd7b45e374`）；全部變更限定於核可之 13 個 `Target Files`，確認 `web/package.json`、`web/package-lock.json`、`Cargo.toml`、`Cargo.lock`、`crates/`、`deploy/`、`tests/` 均無變動。
- **Evidence Source**: Agent 本機實測（ESLint、TypeScript、Vitest + jsdom、Vite build、Playwright + MSW 模擬模式瀏覽器檢查與截圖人工檢視）

---

## 📁 Changed Files Summary（對照 `git status` / `git diff`）

| 動作 | 檔案路徑 | 變更說明 |
| :--- | :--- | :--- |
| `MODIFY` | `web/src/routes/Console.tsx` | 擴充 `/catalog/*` 子路徑路由，將 `pathname` 傳入 `<Catalog>` 並保留既有頁首／側欄與 `/catalog` active 狀態 |
| `MODIFY` | `web/src/features/catalog/Catalog.tsx` | 整合 Charts／Chart Detail／Sources 子視圖切換（依 `CatalogSource` 權限條件顯示 `Sources` 分頁）；保留 Releases 清單與既有 Install／Upgrade／Delete 流程，並在來源移除後將缺失 template 之 Release 改顯示 `Source unavailable`（不提供無關 chart 選項） |
| `MODIFY` | `web/src/features/catalog/resources.ts` | 補齊 `CatalogTemplate`（含 `detailRef`／`appVersion`／`created`／`kubeVersion`／`home`／`sources`／`maintainers`）、`CatalogChartDetail`、`CatalogSource` 型別與 API 路徑；實作與 controller 一致之 `versionOrder`／`byVersion`、`parseCatalogPath`、`safeHttpUrl`、`validateRepoUrl`、依 `generation`/`observedGeneration` 判定狀態之 `describeSourceStatus`、UTF-8 安全截斷 `truncateUtf8Bytes` 與分頁列表 `listAllPages` |
| `NEW` | `web/src/features/catalog/CatalogBrowse.tsx` | Artifact Hub 風格卡片格線（icon 載入失敗回退內建 SVG `[data-fallback-icon]`、Chart 名稱連結、版本／AppVersion／來源／分類／描述與 Install 按鈕）、搜尋＋來源＋分類三條件複合篩選與區分「無 chart」與「無符合篩選條件」空狀態（僅查詢 `CatalogTemplate`，不抓 detail 或 sources） |
| `NEW` | `web/src/features/catalog/ChartDetail.tsx` | 可重整之 `/catalog/<source>/<chart>` 詳情頁：版本切換（含發布日期與非最新版提醒）、按需單次 `GET /apis/catalog.akuma.io/v1alpha1/catalogchartdetails/<detailRef>`（檢查 `sourceName`/`chart`/`version`/`digest` 並在 404/失敗時保留版本選擇與安裝）、128 KiB 截斷與 `defaultValuesOmitted` 提示、省略空值中繼欄位（含無 maintainers 時隱藏標題） |
| `NEW` | `web/src/features/catalog/CatalogSources.tsx` | 嚴格 SSAR `useCatalogSourcePermissions`（`list`/`create`/`patch`/`delete`）、來源表格與 generation-aware 狀態 badge、syncing/pending 時 1 秒輪詢並自動更新 templates、新增／編輯 M3 對話框（送出前 URL 檢查、編輯採 merge patch 保留額外欄位）、刪除影響檢查（cluster-scope `list catalogreleases` SSAR + `listAllPages` 跨專案分頁清單 + 送出前重查比對 + `DeleteOptions.preconditions.uid`） |
| `NEW` | `web/src/features/catalog/Markdown.tsx` | 純 React 安全 Markdown 繪製器（標題＋anchor slug、清單、表格包於 `TableScroll`、程式碼區塊與行內程式碼、粗體／斜體、平衡括號 URL 解析、僅允許 `http`/`https`/`#` 連結、跳脫原始 HTML、不輸出 `<img>`/`<iframe>`/`<script>`、128 KiB UTF-8 與巢狀深度上限） |
| `NEW` | `web/src/features/catalog/Markdown.test.tsx` | 涵蓋標題 anchor、表格／清單／程式碼、XSS 與不安全 scheme 封鎖、平衡括號連結、字中雙底線不誤粗體與 UTF-8 多位元組截斷測試（4 項） |
| `NEW` | `web/src/features/catalog/catalog.css` | Catalog 卡片格線、詳情雙欄、Markdown 排版、Sources 狀態 badge 與單行操作按鈕樣式（全採 `--md-sys-*` tokens，零固定色碼） |
| `MODIFY` | `web/src/features/catalog/Catalog.test.tsx` | 保留既有 9 項 Release／Schema／RBAC 測試並補上版本排序規則、卡片篩選／icon fallback／無多餘請求、詳情按需抓取／缺 maintainers／截斷／404 退路、非管理員封鎖 Sources、來源 URL 檢查／編輯保留欄位／跨專案分頁刪除影響／失敗鎖定與 UID 409 測試（共 13 項） |
| `MODIFY` | `web/src/features/catalog/fixtures.ts` | 擴充 Vitest MSW fixtures 支援 `catalogchartdetails`、`catalogsources`、`selfsubjectaccessreviews`、cluster-scope 分頁 `catalogreleases`、`merge-patch` 與 UID precondition 409 模擬 |
| `MODIFY` | `web/src/mocks/browser.ts` | 新增 `catalogsources`／`catalogchartdetails` 資源與 RBAC（非管理員可讀 `catalogchartdetails`、不可列 `catalogsources`），補齊 `local`／`community` 來源、多版本 `Demo`、`Broken Icon App`、`Long Readme Chart`、`community/demo`、`community/plain`、跨專案 releases、JSON-Patch 處理、非同步 `Syncing → Ready/Failed` 轉換與刪除來源時連帶移除 template/detail |
| `MODIFY` | `web/scripts/browser-check.mjs` | 在 `appearance` 加入 `Catalog detail` 與 `Catalog sources` 之 1440px／390px Dark／Light 對比與無溢位檢查，並新增 `catalogWorkflow` 並行情境完整驗證 AC29–AC32、AC35–AC36 |

---

## 🧪 Testing Summary

- [x] **Lint Check**
  - Working directory & Command: `web/` — `npm run lint`
  - Exit code & Result: `0`（0 errors, 0 warnings）
- [x] **TypeScript Type Check**
  - Working directory & Command: `web/` — `npm run typecheck`
  - Exit code & Result: `0`（0 errors）
- [x] **Unit & Component Tests**
  - Working directory & Command: `web/` — `npm test`
  - Exit code & Result: `0`（25 test files passed, 169 tests passed；含 `src/features/catalog/Catalog.test.tsx` 13 tests 與 `src/features/catalog/Markdown.test.tsx` 4 tests）
- [x] **Production Build**
  - Working directory & Command: `web/` — `npm run build`
  - Exit code & Result: `0`（968 modules transformed, built in 1.39s）
- [x] **Mock Browser E2E Verification（Playwright + MSW）**
  - Working directory & Command: `web/` — `npm run check:browser`
  - Exit code & Result: `0`（1205 modules transformed, built in 1.50s；10 項檢查輸出全數 PASS，含 `Catalog cards, detail/Markdown/truncation, on-demand fetches, sources CRUD/impact, and release form/YAML lifecycle`、1440px／390px Dark／Light 佈局與對比、以及 M3 原始碼色碼掃描）
- [x] **Dependencies & Backend Guard**
  - Working directory & Command: repo root — `git diff --stat f23d5d2febf28ab5018f41f98e1dc7acd36ba09b -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/`
  - Exit code & Result: `0`（空輸出，無任何非預期檔案變更）
- [x] **Screenshot Visual Inspection**
  - 已實際檢視 `1440-dark-catalog.png`、`1440-dark-catalog-detail.png`、`1440-dark-catalog-sources.png`、`1440-light-catalog.png`、`390-dark-catalog.png`：卡片格線、搜尋與篩選列、詳情頁雙欄中繼資料／Markdown／Default values、Sources 表格與單行 `Edit`/`Delete` 按鈕於 Dark／Light 與 1440px／390px 皆清晰無溢位。檢視過程中並發現並修正兩處細節：`window.__xss` 雙底線誤觸發粗體，以及 Sources 表格 `Edit`/`Delete` 折行，修正後重跑全套驗證皆通過。

---

## ⚠️ Unrun Checks & Limitations

- 本任務僅涵蓋前端 `web/` 檔案，未改動 Rust crates、CRD、Helm 或 live e2e，因此未執行 `cargo test` 或 `tests/e2e/run.sh`。
- 單元測試與瀏覽器檢查皆於 Vitest + MSW 與 Playwright mock 模式執行，未連線真實 Kubernetes 叢集或外部 Helm repository。
- `web/dist/`、`web/node_modules/.cache/mock-dist/`、`web/node_modules/.cache/console-screenshots/` 為 gitignored 本機輸出快取。

---

## 📊 Test Logs & Output

```text
> akuma-console@1.0.0 lint
> eslint src

> akuma-console@1.0.0 typecheck
> tsc --noEmit

> akuma-console@1.0.0 test
> vitest run
 ✓ src/features/catalog/Catalog.test.tsx (13 tests) 558ms
 Test Files  25 passed (25)
      Tests  169 passed (169)
   Duration  12.79s

> akuma-console@1.0.0 build
> vite build
✓ 968 modules transformed.
✓ built in 1.39s

> akuma-console@1.0.0 check:browser
> vite build --mode mock && node scripts/browser-check.mjs
✓ 1205 modules transformed.
✓ built in 1.50s
PASS discovered Widget CRUD and Explorer search/exclusion/dedup
PASS Traffic topology, breakpoints, path simulation, Service CRUD, alice read-only, dev isolation, and Explorer cluster hiding
PASS Catalog cards, detail/Markdown/truncation, on-demand fetches, sources CRUD/impact, and release form/YAML lifecycle
PASS storage and configuration tabs, links, CRUD, Secret disclosure, and dev and alice isolation
PASS scale, logs, terminal, and editor/terminal theme changes
PASS alice isolation
PASS 390px layout and contrast in Dark and Light
PASS theme persistence and System changes, admin and dev navigation, keyboard focus, dev exec, and M3 color source scan
PASS 1440px layout and contrast in Dark and Light
PASS Workloads scope, HPA, ownership, pod reasons, write isolation, and 600-event polling
```

---

三關與驗收狀態：見對應 `03-approval/sign-off.md` 的本 task 列。
