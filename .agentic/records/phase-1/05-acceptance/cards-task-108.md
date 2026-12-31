# 驗收卡 v1 · task-108 Catalog 介面與來源管理

- 交付版本為 `a00f6560025d59c0fb3f0aa19745bfbd7b45e374` 加上 run `0134` 審查 `APPROVED` 之工作區差異（13 個 Target Files，無新增相依與後端變更；卡片版本 `v1`）。
- 前置：在 `web/` 執行各測試命令，或啟動 `npm run dev:mock` 以瀏覽器開啟本機網址（帳號與密碼相同：`admin`、`dev`、`alice`）。完整操作與檢查細節見 [walkthrough-task-108.md](walkthrough-task-108.md)。

請逐條確認：

1. **Catalog 卡片瀏覽、複合篩選、壞圖回退與清單按需隔離（AC29、AC31）**：在模擬模式（`npm run dev:mock` 或 `npm run check:browser`）以 `admin` 開啟 `/catalog`，測試名稱／簡介搜尋與 Source、Category 複合篩選與無結果清空，同時觀察網路請求與 `Catalog.test.tsx` → 同一來源同 chart 的多版本只顯示一張卡（例如 `local/demo` 顯示最新 `1.1.0`，`community/demo` 獨立一張卡）、`Broken Icon App` 圖示載入失敗回退為內建 SVG 圖示、組合無結果時顯示明確提示並可一鍵清除、清單回應與請求均不觸發任何 `catalogchartdetails` 讀取。
2. **Chart 詳情頁、重新整理、版本切換、安全 Markdown 與 128 KiB 截斷（AC30、AC31）**：進入 `/catalog/local/demo` 並直接重新整理頁面、切換版本至 `1.0.0` 後檢視版本提醒，再進入 `/catalog/local/long-readme` 與 `/catalog/local/broken-icon-app`，並執行 `npm test -- src/features/catalog/Markdown.test.tsx src/features/catalog/Catalog.test.tsx` → 重新整理仍顯示同一 chart、缺 maintainers 的 chart 隱藏 Maintainers 標題、README 依 `detailRef` 按需單次載入且呈現標題／表格／程式碼／白名單外連／頁內錨點、`script`/`img`/`javascript:` 不執行且不可點擊、`long-readme` 顯示 128 KiB 截斷提示，所有測試 exit 0。
3. **來源管理 CRUD、非同步同步狀態、URL 驗證與非管理員權限隔離（AC32）**：以 `admin` 進入 `/catalog/sources`，先以非法 URL（`ftp://...`）送出確認攔截，再新增有效來源觀察狀態由 `Syncing` 轉 `Ready` 且無需重整即可於 Charts 看到新卡片，並測試編輯觸發失敗來源仍保留舊卡片；改以 `dev`／`alice` 登入開啟 `/catalog` 並直接前往 `/catalog/sources` → `admin` 流程全部符合預期（非法 URL 無 POST／PATCH 請求、失敗顯示原因並保留已發布卡片）；`dev` 與 `alice` 看不到 `Sources` 分頁，直連 `/catalog/sources` 顯示 `Access denied` 且不發送任何 `catalogsources` 請求。
4. **來源刪除跨專案影響揭露、取消保護與既有 Release 保留（AC35）**：以 `admin` 對有跨專案 release（`team-a/demo-release`、`team-b/demo-staging`）的 `local` 來源點選 `Delete`，先按 `Cancel`，再輸入名稱確認刪除，並核對 `Catalog.test.tsx` 中的分頁／查核失敗阻擋／UID 409 測試 → 刪除對話框完整列出跨 namespace 受影響 release 並說明已部署 Kubernetes 資源保留但後續無法從此來源升級；取消不發送 DELETE 且保留來源；確認後刪除來源與其 templates/details，原有 release 仍留於清單並顯示 `Source unavailable`（不再提供無關 chart 選項）。
5. **既有 Release 生命週期回歸、全站品質與零相依變更（AC36、AC1）**：從詳情頁與清單頁分別執行 schema 表單與 YAML 安裝、升級（保留表單不支援欄位）與名稱確認刪除，並於 `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser`，以及於 repo 根目錄執行 `git diff --exit-code f23d5d2febf28ab5018f41f98e1dc7acd36ba09b -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/` → 全部命令 exit 0，1440px／390px Dark／Light 佈局無水平溢位、對比與 M3 色碼掃描皆通過。

Owner 實測後以條次記錄操作、實際輸出與判定，彙整至 `04-testing/evidence/task-108-owner-acceptance-round-1.md`。
