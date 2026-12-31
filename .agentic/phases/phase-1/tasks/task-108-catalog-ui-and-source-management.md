# Task task-108: Catalog 介面與來源管理

- **Phase**: `phase-1`
- **Status**: `CLOSED`
- **Spec Reference**: [spec.md](../spec.md)
- **Blueprint Reference**: [phase-1-blueprint.md](../phase-1-blueprint.md)
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Dependencies**: `task-101`, `task-107`

---

## 🎯 Scope

涵蓋 blueprint 需求 **29–34、36** 的前端 Catalog 介面與管理員來源管理：

1. **Artifact Hub 風格卡片瀏覽（需求 29）**：
   - 每個來源的每個 chart 以一張卡片顯示：圖示（缺圖或載入失敗顯示預設圖示）、名稱、最新版本、app version、來源、簡介。
   - 支援關鍵字搜尋（名稱與簡介），並可與來源篩選、類別篩選同時作用；無符合結果時顯示說明。
2. **Chart 詳細頁（需求 30、31）**：
   - 點開 chart 進入獨立網址的詳細頁，可直接開啟與重新整理。
   - 顯示 README、可選版本清單與發布日期、app version、Kubernetes 版本需求、維護者、首頁與原始碼連結、預設 values 以及 Install；缺少的欄位不顯示，不留空標題。
   - README 與預設 values 僅在開啟詳細頁時按需讀取，不可包含在 chart 清單回應中；超過 128 KiB 截斷時於畫面明確註明。
   - 內建安全 Markdown 渲染（不新增 npm 套件）：支援標題、段落、清單、表格、程式碼、強調與連結；HTML 與 script 一律不執行，連結僅允許 `http`、`https` 與頁內錨點（`#`）。
3. **管理員 Catalog 來源管理（需求 32、33、34）**：
   - 有權限的管理員可在來源管理中新增 Helm repo（名稱、顯示名稱、URL）、編輯與刪除；無權限者（如 `dev`、`alice`）看不到來源管理入口。
   - 清單顯示每個來源的狀態、最後同步時間、chart 版本數與錯誤原因；新增來源後自動同步並於畫面即時反映狀態與新 chart，不需重新整理頁面。
   - URL 非 `http://` 或 `https://` 時於送出前即提示錯誤。
   - 刪除來源前，M3 確認對話框須列出仍在使用其 chart 的所有 `CatalogRelease`（namespace 與名稱），並說明已部署資源不會被刪除、但日後無法從該來源升級。
4. **既有 Release 生命週期（需求 36）**：
   - 保留既有 release 清單、安裝、升級、刪除、依 `values.schema.json` 動態產生表單與 YAML 編輯功能。

---

## 🔌 Contracts

- 對接 `task-107` 定義於 [spec.md](../spec.md) 第 8 節的 `CatalogTemplate` 擴充欄位、按需詳情 CRD 與 `CatalogSource.status` 契約。
- 沿用 `task-101` 的 M3 設計系統、響應式規範與 M3 對話框；擴充 `web/src/mocks/browser.ts` 與 `web/scripts/browser-check.mjs` 完整涵蓋 Catalog 卡片、詳細頁、安全 Markdown、來源管理與 release 操作（不新增 npm 套件、不載入外部 CDN 靜態資源；chart 自帶圖示網址除外）。

---

## ✅ Acceptance Criteria

對應 blueprint 驗收條件 **29–32、35、36**（並維持驗收條件 **1** 通過）：

- **AC29（對應總表 29）**：開啟 Catalog → chart 以卡片顯示需求 29 的內容；圖示網址失效的 chart 顯示預設圖示；搜尋、來源與類別篩選可同時作用；搜尋不存在的字 → 顯示無結果說明。
- **AC30（對應總表 30）**：開啟 chart 詳細頁並重新整理 → 同一 chart 仍顯示需求 30 的內容；沒有維護者資料的 chart 不出現該標題；從此頁可完成安裝。
- **AC31（對應總表 31）**：開啟 chart 清單並檢查回應 → 不含 README 與預設 values；以含 `<script>`、`onerror` 屬性、`javascript:` 連結的 README 開啟詳細頁 → 沒有任何程式執行，也沒有可點擊的 `javascript:` 連結；200 KiB 的 README → 截斷並註明。
- **AC32（對應總表 32）**：以 `admin` 新增來源 → 不重新整理頁面即看到狀態由同步中變為成功，且其 chart 出現；編輯與刪除皆成功；輸入 `ftp://example.com` → 送出前提示錯誤；以 `dev` 開啟 → 沒有來源管理。
- **AC35（對應總表 35）**：刪除一個仍被 release 使用的來源 → 對話框列出該 release 的 namespace 與名稱，並有需求 34 的說明；取消後來源仍在。
- **AC36（對應總表 36）**：在模擬模式完成 release 的安裝、升級與刪除，並分別使用表單與 YAML → 皆成功。
