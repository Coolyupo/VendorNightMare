# Review Request：phase-1 / task-108

- **Phase / Task**：`phase-1` / `task-108`（Catalog 介面與來源管理）
- **實作者**：`neon`（run 0133）
- **Reviewer**：`opus`
- **核可 Plan 版本**：[sol-plan-task-108.md](../01-planning/sol-plan-task-108.md)（v1）
- **待審 Git 基線與差異**：`Base Commit f23d5d2febf28ab5018f41f98e1dc7acd36ba09b`（`head`：`a00f6560025d59c0fb3f0aa19745bfbd7b45e374`）；以 `git status` 與 `git diff` 核對變更（全部修改均限定於核可之 13 個 `Target Files`，無新增相依或後端變更）

```text
你是本任務的獨立 Code Reviewer（opus）。請先讀你的規則檔與 .agentic/README.md；
本輪你的角色僅限 Code Review，請勿修改任何產品程式碼、任務檔或 sign-off.md。

【先跑狀態檢查】
執行 `npm run acps:status -- phase-1`（或 `node .agentic/bin/acps-status.js phase-1`），
將輸出放在審查檔最上方作為背景參考（退出碼不直接決定審查結論）。

【必讀（依序）】
1. .agentic/phases/phase-1/spec.md（介面契約與檔案邊界，特別是第 8 節 Catalog CRD 契約）
2. .agentic/phases/phase-1/tasks/task-108-catalog-ui-and-source-management.md（任務範圍與 AC1、AC29–AC32、AC35–AC36）
3. .agentic/records/phase-1/01-planning/sol-plan-task-108.md（核可之 Plan v1）
4. .agentic/records/phase-1/03-approval/sign-off.md（核可與指派依據）
5. .agentic/records/phase-1/04-testing/neon-report-task-108.md（實測報告）
6. 實際變更檔案與測試（請執行 `git diff` 並檢查未追蹤新檔）：
   - web/src/routes/Console.tsx
   - web/src/features/catalog/Catalog.tsx
   - web/src/features/catalog/resources.ts
   - web/src/features/catalog/CatalogBrowse.tsx
   - web/src/features/catalog/ChartDetail.tsx
   - web/src/features/catalog/CatalogSources.tsx
   - web/src/features/catalog/Markdown.tsx
   - web/src/features/catalog/Markdown.test.tsx
   - web/src/features/catalog/catalog.css
   - web/src/features/catalog/Catalog.test.tsx
   - web/src/features/catalog/fixtures.ts
   - web/src/mocks/browser.ts
   - web/scripts/browser-check.mjs

【審查重點】
- 契約與計畫符合度：
  - 清單頁（`/catalog`）僅讀取 `CatalogTemplate`，不抓 `CatalogChartDetail`；卡片呈現 icon（含 `onError` 內建 SVG fallback）、名稱、版本、AppVersion、來源、分類、描述與 Install 按鈕，並支援搜尋＋來源＋分類複合篩選與區分空狀態。
  - 詳情頁（`/catalog/<source>/<chart>`）可重整，按需單次 `GET /apis/catalog.akuma.io/v1alpha1/catalogchartdetails/<detailRef>`，檢查 `sourceName`/`chart`/`version`/`digest` 並在 404/錯誤時保留版本選擇與安裝；版本排序與 controller（`crates/platform-controller/src/reconcilers/catalog.rs`）一致；缺值欄位（含無 maintainers 時的標題）隱藏；128 KiB 截斷與 `defaultValuesOmitted` 提示清楚。
  - `Markdown.tsx` 安全性：純 React 繪製、零 `dangerouslySetInnerHTML`、原始 HTML 跳脫為純文字、禁止 `<img>`/`<iframe>`/`<script>`、僅允許 `http`/`https`/`#` 連結、平衡括號 URL 與 128 KiB / 巢狀深度上限。
  - 來源管理（`/catalog/sources`）：嚴格 SSAR 權限控制（非管理員看不到分頁且直連被拒、零 `catalogsources` 請求）；新增／編輯 URL 預檢與 merge-patch 保留額外欄位；依 `generation`/`observedGeneration` 判定 `Syncing`/`Pending`/`Ready`/`Failed` 狀態與自動同步更新 templates；刪除前以 cluster-scope `list catalogreleases` SSAR + 分頁拉取所有受影響 release、列出失敗時禁止確認、確認前重查防競態，並帶 `DeleteOptions.preconditions.uid`。
  - 既有功能退化防護：Release 安裝（schema 表單／YAML 切換）、升級（保留表單不支援欄位）、刪除確認與專案切換隔離；來源移除後既有 Release 不誤指派其他 chart，顯示 `Source unavailable`。
- 模組邊界與 Git 乾淨度：僅修改 13 個 Target Files，無新增相依套件，全站使用 M3 色彩角色無固定色碼。
- 測試證據：確認 `lint`、`typecheck`、`test`、`build`、`check:browser` 全數通過。

【輸出要求】
依 .agentic/records/template/02-peer-review/review-template.md 寫入
.agentic/records/phase-1/02-peer-review/opus-review-task-108.md（複審加 -round-N）。
每條問題須附 `path:line`、問題描述、影響與建議修法，區分 Major（阻擋）與 Minor。
Verdict 僅限 APPROVED 或 REQUEST_CHANGES（有未解 Major 不得 APPROVED）。
檔案末行請務必放上 `<!-- review complete -->` 定稿標記；切勿代勾 sign-off.md。
```

<!-- review complete -->
