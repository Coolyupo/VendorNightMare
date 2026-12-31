# Owner Acceptance Evidence · task-108（Round 1）

- **Phase / Task**: `phase-1` / `task-108`（Catalog 介面與來源管理）
- **Owner**: `neon`（run `0136`，代使用者執行 ACCEPT）
- **Date**: `2026-12-31`
- **Acceptance Card**: [cards-task-108.md](../../05-acceptance/cards-task-108.md)（`v1`）
- **Walkthrough**: [walkthrough-task-108.md](../../05-acceptance/walkthrough-task-108.md)
- **Evaluated Baseline**: `a00f6560025d59c0fb3f0aa19745bfbd7b45e374` + run `0134` 審查 `APPROVED` 之工作區差異

---

## 逐條實測紀錄與判定

### 第 1 條：Catalog 卡片瀏覽、複合篩選、壞圖回退與清單按需隔離（AC29、AC31）

- **執行指令／操作**：以隔離 Chromium 情境透過 Playwright 連線本機 Vite mock 伺服器（`./node_modules/.bin/vite --mode mock --host 127.0.0.1 --port 5192`），以 `admin` 開啟 `/catalog`，驗證 `local/demo`（1.1.0）與 `community/demo`（3.0.0）各為獨立卡片、`Broken Icon App` 呈現 `[data-fallback-icon]`、搜尋＋Source 複合篩選與無結果 `Clear filters`，並攔截所有 `catalogtemplates` 回應與 `catalogchartdetails` 請求。
- **實際輸出**：
  ```text
  CARD1_PASS cards=5 fallbackIcon=verified detailGetsDuringBrowse=0 templateListClean=true
  ```
- **判定**：**PASS**

### 第 2 條：Chart 詳情頁、重新整理、版本切換、安全 Markdown 與 128 KiB 截斷（AC30、AC31）

- **執行指令／操作**：
  1. 於上述隔離 Chromium 情境進入 `/catalog/local/demo` 並直接重新整理，切換版本至 `1.0.0` 檢查版本提醒，確認 `javascript:` 連結數為 0 且 `window.__xss` 未執行；前往 `/catalog/local/long-readme` 確認 128 KiB 截斷提示；前往 `/catalog/local/broken-icon-app` 確認隱藏 `Maintainers` 標題。
  2. 在 `web/` 執行 `npm test -- src/features/catalog/Markdown.test.tsx src/features/catalog/Catalog.test.tsx`。
- **實際輸出**：
  - 瀏覽器實測（exit `0`）：
    ```text
    CARD2_BROWSER_PASS reloadPreserved=true jsLinks=0 xssRan=false truncatedNotice=verified omittedMaintainers=verified
    ```
  - 定向單元測試（exit `0`）：
    ```text
    ✓ src/features/catalog/Markdown.test.tsx (4 tests) 84ms
    ✓ src/features/catalog/Catalog.test.tsx (13 tests) 522ms

    Test Files  2 passed (2)
         Tests  17 passed (17)
    ```
- **判定**：**PASS**

### 第 3 條：來源管理 CRUD、非同步同步狀態、URL 驗證與非管理員權限隔離（AC32）

- **執行指令／操作**：以 `admin` 進入 `/catalog/sources`，輸入非法 `ftp://example.com` 確認送出前顯示錯誤且零 POST；改填有效 URL 新增來源並於不重整頁面下待狀態轉為 `Ready` 後切回 Charts 看到新卡片；另以獨立情境登入 `dev` 與 `alice`，確認導覽無 `Sources` 分頁、直連 `/catalog/sources` 顯示 `Access denied` 且零 `/k8s/.../catalogsources` 請求（失敗編輯保留舊卡片亦同步由 `Catalog.test.tsx` 與 `check:browser` 驗證）。
- **實際輸出**：
  ```text
  CARD3_ADMIN_PASS badUrlBlocked=true liveSyncReadyAndCardVisible=true
  CARD3_NONADMIN_PASS devAndAliceHiddenTabAndAccessDeniedZeroRequests=true
  ```
- **判定**：**PASS**

### 第 4 條：來源刪除跨專案影響揭露、取消保護與既有 Release 保留（AC35）

- **執行指令／操作**：以 `admin` 在 `/catalog/sources` 對 `local` 點選 `Delete`，驗證對話框列出 `team-a/demo-release` 與 `team-b/demo-staging`；先點 `Cancel` 確認零 DELETE 且來源保留；再次開啟輸入 `local` 確認刪除後切回 Charts，驗證 `demo-release` 仍留於 `Releases` 且標示 `Source unavailable`（分頁、查核失敗阻擋與 UID 409 由第 2 條之 `Catalog.test.tsx` 覆蓋並通過）。
- **實際輸出**：
  ```text
  CARD4_PASS crossNsReleasesListed=true cancelKeptSource=true confirmDeletedAndReleaseKeptUnavailable=true
  ```
- **判定**：**PASS**

### 第 5 條：既有 Release 生命週期回歸、全站品質與零相依變更（AC36、AC1）

- **執行指令與實際輸出**：

| 目錄 | 命令 | Exit Code | 實際輸出摘要 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | `0` | ESLint 通過 |
| `web/` | `npm run typecheck` | `0` | `tsc --noEmit` 通過 |
| `web/` | `npm test` | `0` | 25 個測試檔、169 個測試全數通過 |
| `web/` | `npm run build` | `0` | `vite build` 建置成功（1.38s） |
| `web/` | `npm run check:browser` | `0` | 10 行 PASS（含 `PASS Catalog cards, detail/Markdown/truncation, on-demand fetches, sources CRUD/impact, and release form/YAML lifecycle`、1440px／390px Dark／Light 對比、M3 色碼掃描與無整頁水平捲軸） |
| repo 根目錄 | `git diff --exit-code f23d5d2febf28ab5018f41f98e1dc7acd36ba09b -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/` | `0` | 無新增相依或後端／部署／E2E 變更 |

- **截圖目視檢視**：已實際檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-dark-catalog.png`、`1440-dark-catalog-detail.png`、`1440-dark-catalog-sources.png`、`390-dark-catalog.png`，確認卡片格線、詳情頁雙欄中繼資料與安全 Markdown（`<script>` 與 `<img>` 皆為純文字）、Sources 狀態與按鈕排版、以及 390px 響應式佈局皆清晰無重疊或溢出。
- **判定**：**PASS**

---

## 🏁 總結判定

驗收卡 `v1` 共 5 條全數實測通過（**ALL PASS**），核可結案並將任務檔狀態更新為 `CLOSED`。
