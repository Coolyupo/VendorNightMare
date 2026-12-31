# Walkthrough & Acceptance: neon - task-108

- **Agent**: neon（Implementer，HANDOFF run 0135）
- **Date**: 2026-12-31
- **Track / Task**: Phase Track / `phase-1` `task-108`（Catalog 介面與來源管理）
- **Delivery Git Baseline & Card Version**: Base Commit `f23d5d2febf28ab5018f41f98e1dc7acd36ba09b`（`head`：`a00f6560025d59c0fb3f0aa19745bfbd7b45e374`）+ run `0134` 審查 `APPROVED` 之工作區差異；Acceptance Card `v1`
- **相關文件**：[核可計畫 v1](../01-planning/sol-plan-task-108.md) · [測試報告](../04-testing/neon-report-task-108.md) · [審查結論](../02-peer-review/opus-review-task-108.md) · [驗收卡 v1](cards-task-108.md)

---

## 🚀 Accomplishments & Changes

1. **Catalog 子路由、資料層與卡片瀏覽（需求 29、31）**：
   - 更新 [Console.tsx](file:///mnt/g/VendorNightmare/web/src/routes/Console.tsx)、[Catalog.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/Catalog.tsx)、[resources.ts](file:///mnt/g/VendorNightmare/web/src/features/catalog/resources.ts)，支援 `/catalog`、`/catalog/<source>/<chart>` 與 `/catalog/sources` 三類路由，並以與 controller（`version_order`）一致之 SemVer 排序規則按 `(sourceName, chart)` 分組。
   - 建立 [CatalogBrowse.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/CatalogBrowse.tsx) 與 [catalog.css](file:///mnt/g/VendorNightmare/web/src/features/catalog/catalog.css)：以 Artifact Hub 風格卡片呈現 icon（缺少或載入失敗時回退內建 SVG `[data-fallback-icon]`）、名稱連結、最新版本、AppVersion、來源、分類、簡介與 Install 捷徑；支援名稱／簡介搜尋、來源、分類三條件複合篩選與區分空狀態；清單頁僅讀取 `CatalogTemplate`，不抓 `CatalogChartDetail` 或 `CatalogSource`。
2. **Chart 詳情頁與純 React 安全 Markdown（需求 30、31）**：
   - 建立 [ChartDetail.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/ChartDetail.tsx)：可重整之獨立網址、版本切換（含發布日期與非最新版說明）、按需單次 `GET /apis/catalog.akuma.io/v1alpha1/catalogchartdetails/<detailRef>` 並核對 `sourceName`/`chart`/`version`/`digest`（遇 404／錯誤保留版本選取與安裝）、呈現 128 KiB 截斷與 `defaultValuesOmitted` 提示、省略缺值中繼欄位（含無 maintainers 時隱藏標題）。
   - 建立 [Markdown.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/Markdown.tsx) 與 [Markdown.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/Markdown.test.tsx)：純 React 節點繪製標題（附唯一 anchor slug）、段落、清單、pipe 表格（包於 `TableScroll`）、程式碼區塊／行內程式碼、粗體／斜體（避免字中雙底線誤粗體）與平衡括號連結；跳脫原始 HTML、不渲染 `<img>`/`<iframe>`/`<script>`、連結限 `http:`/`https:`/`#`、套用 128 KiB UTF-8 與深度上限。
3. **RBAC 來源管理與刪除影響檢查（需求 32、34、35）**：
   - 建立 [CatalogSources.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/CatalogSources.tsx)：以嚴格 `SelfSubjectAccessReview` 控制 `Sources` 分頁可見度與 CRUD 權限（非管理員直連被拒且零 `catalogsources` 請求）；送出前檢查精確 `http://`/`https://` URL，編輯採 merge patch 保留既有額外 `spec` 欄位；依 `metadata.generation`／`observedGeneration` 顯示 `Syncing`/`Pending`/`Ready`/`Failed` 狀態並於同步完成自動刷新 templates；刪除前透過 cluster-scope `list catalogreleases` SSAR 與分頁列表完整揭露跨 namespace 受影響 release、查核失敗時停用刪除、送出前重查比對防競態並帶 `DeleteOptions.preconditions.uid`。
   - 來源刪除後，既有 `CatalogRelease` 保留於清單並在原 template 缺失時顯示 `Source unavailable`（不再誤配其他無關 chart）。
4. **測試與模擬器（需求 36、AC1）**：
   - 擴充 [Catalog.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/Catalog.test.tsx)、[fixtures.ts](file:///mnt/g/VendorNightmare/web/src/features/catalog/fixtures.ts)、[browser.ts](file:///mnt/g/VendorNightmare/web/src/mocks/browser.ts)、[browser-check.mjs](file:///mnt/g/VendorNightmare/web/scripts/browser-check.mjs)，保留既有 Release 表單／YAML 安裝、升級、刪除與專案隔離回歸測試，並補齊卡片篩選、按需詳情、XSS／截斷、來源生命週期、跨專案刪除影響與 1440px／390px Dark／Light 瀏覽器驗證。

### Modified / New Files（13 個 Target Files）

- Routes & Catalog Core：[Console.tsx](file:///mnt/g/VendorNightmare/web/src/routes/Console.tsx)、[Catalog.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/Catalog.tsx)、[resources.ts](file:///mnt/g/VendorNightmare/web/src/features/catalog/resources.ts)、[catalog.css](file:///mnt/g/VendorNightmare/web/src/features/catalog/catalog.css)
- Browse / Detail / Markdown / Sources：[CatalogBrowse.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/CatalogBrowse.tsx)、[ChartDetail.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/ChartDetail.tsx)、[Markdown.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/Markdown.tsx)、[CatalogSources.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/CatalogSources.tsx)
- Tests / Mocks / Browser Check：[Markdown.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/Markdown.test.tsx)、[Catalog.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/catalog/Catalog.test.tsx)、[fixtures.ts](file:///mnt/g/VendorNightmare/web/src/features/catalog/fixtures.ts)、[browser.ts](file:///mnt/g/VendorNightmare/web/src/mocks/browser.ts)、[browser-check.mjs](file:///mnt/g/VendorNightmare/web/scripts/browser-check.mjs)

---

## ⚙️ 手動驗收步驟（How to Manually Verify）

所有步驟均使用本機離線測試替身與 MSW 模擬模式，不連線真實 Kubernetes 叢集或外部 Helm repo。

1. **卡片瀏覽、複合篩選與清單按需隔離（AC29、AC31）**
   - 在 `web/` 執行 `npm run dev:mock`（或執行 `npm run check:browser` 的 `catalogWorkflow`），以 `admin`／`admin` 開啟 `/catalog`。
   - 確認 `local/demo`（1.1.0）與 `community/demo`（3.0.0）各為獨立卡片、`Broken Icon App` 自動顯示內建 SVG fallback 圖示；輸入搜尋字並搭配 Source／Category 下拉篩選，測試無符合結果與 `Clear filters`。
   - 在瀏覽器 DevTools Network 確認載入與篩選 `/catalog` 期間沒有任何 `/catalogchartdetails/` 請求，且 `catalogtemplates` 回應不含 README／defaultValues。

2. **詳情頁、重整、版本切換、安全 Markdown 與 128 KiB 截斷（AC30、AC31）**
   - 點入 `/catalog/local/demo` 並直接按瀏覽器重新整理；切換版本選單至 `1.0.0` 觀察舊版 README 提醒；檢視 README 表格、程式碼區塊、安全連結、頁內 `#usage` 錨點與無害純文字呈現的 `<script>`／`javascript:`。
   - 開啟 `/catalog/local/long-readme` 確認顯示 128 KiB 截斷提示；開啟 `/catalog/local/broken-icon-app` 確認未顯示 `Maintainers` 標題。
   - 在 `web/` 執行：
     ```sh
     npm test -- src/features/catalog/Markdown.test.tsx src/features/catalog/Catalog.test.tsx
     ```
   - 應該看到：全部測試 exit 0（共 17 項測試通過）。

3. **來源管理 CRUD、同步狀態與權限隔離（AC32）**
   - 以 `admin` 切至 `Sources` 分頁（`/catalog/sources`），點 `Add source` 輸入 `ftp://example.com` 確認送出前顯示錯誤且無網路寫入；改填有效名稱與 `https://...` URL 建立來源，觀察狀態由 `Syncing` 轉 `Ready` 後切回 `Charts` 直接看到新卡片；測試編輯失敗 URL（例如 mock 中的 404／無效 index）顯示錯誤訊息且不清空既有卡片。
   - 登出改以 `dev` 或 `alice` 開啟 `/catalog` → 導覽不出現 `Sources` 分頁；直接前往 `/catalog/sources` → 顯示 `Access denied` 且無 `catalogsources` 請求。

4. **來源刪除跨專案影響揭露、取消與既有 Release 保護（AC35）**
   - 以 `admin` 於 `/catalog/sources` 對 `local` 點選 `Delete`，確認對話框同時列出 `team-a/demo-release` 與 `team-b/demo-staging`，並清楚說明已部署 Kubernetes 資源保留但無法繼續從此來源升級。
   - 先點 `Cancel` 確認來源與卡片維持不變；再次開啟 `Delete` 輸入 `local` 確認刪除 → `local` 來源與其卡片移除，切回 `Charts` 檢視 `Releases` 可見 `demo-release` 仍在清單並標示 `Source unavailable`。

5. **既有 Release 回歸、全站品質與零相依變更（AC36、AC1）**
   - 在 `web/` 依序執行：
     ```sh
     npm run lint
     npm run typecheck
     npm test
     npm run build
     npm run check:browser
     ```
   - 在 repo 根目錄執行：
     ```sh
     git diff --exit-code f23d5d2febf28ab5018f41f98e1dc7acd36ba09b -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/
     ```
   - 檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-dark-catalog.png`、`1440-dark-catalog-detail.png`、`1440-dark-catalog-sources.png`、`1440-light-catalog.png`、`390-dark-catalog.png` → 全部指令 exit 0，佈局、對比與 M3 色碼掃描均通過。
   - 磁碟產物：`web/dist/`、`web/node_modules/.cache/mock-dist/`、`web/node_modules/.cache/console-screenshots/` 為 gitignored 本機建置快取。

---

## ⚠️ Known Limitations

- 所有測試與瀏覽器驗收均於離線測試替身與 MSW 模擬模式執行，未連線真實 Kubernetes 叢集或外部 Helm repository。
- 審查紀錄（[opus-review-task-108.md](../02-peer-review/opus-review-task-108.md)）中列出的 5 項非阻擋 Minor 建議（例如極端惡意空白標題之 regex 效能最佳化、詳情版本短暫不一致時自動重抓、templates 載入中暫不顯示 `Source unavailable` 等）留待後續迭代視需求排程處理，本輪 HANDOFF 依規則不更動產品程式碼。

---

## 🏁 User Acceptance Record

- **Status**: Awaiting Owner acceptance（ACCEPT 階段）
- **Acceptance Card**: [cards-task-108.md](cards-task-108.md)（`v1`）
- **Sign-Off（唯一三關 checkbox 來源）**: [sign-off.md](../03-approval/sign-off.md)

實測完成後之逐條指令、實際輸出與判定將記錄於 `04-testing/evidence/task-108-owner-acceptance-round-1.md`；三關狀態由 orchestrator 維護於 `sign-off.md`。
