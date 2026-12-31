# Code Review: opus on neon's task-108

Reviewer: opus（run 0134）
Author: neon（run 0133）
Track / Task: Phase Track / `phase-1` `task-108`（Catalog 介面與來源管理），round 1
Approved task / plan: [task-108](../../../phases/phase-1/tasks/task-108-catalog-ui-and-source-management.md)、[sol-plan-task-108.md](../01-planning/sol-plan-task-108.md) v1
Scope: [review-request-task-108.md](review-request-task-108.md) 與 13 個 Target Files 的實際差異（含未追蹤新檔）
Reviewed Git baseline / diff: `a00f6560025d59c0fb3f0aa19745bfbd7b45e374` 之後的工作區差異
Date: 2026-12-31

---

## 📊 ACPS Status Context
```text
phase-1 — ACPS 三關狀態

task        APPROVED REVIEWED VERIFIED DONE  名稱
task-101     ✓        ✓        ✓        ✓    M3 設計基礎與導覽
task-102     ✓        ✓        ✓        ✓    Overview 與共用的用量、event 呈現
task-103     ✓        ✓        ✓        ✓    Workloads 的視野切換與 Deployments、Pods、Autoscaling
task-104     ✓        ✓        ✓        ✓    Workloads 的儲存與設定（PVC、PV、ConfigMap、Secret）
task-105     ✓        ✓        ✓        ✓    Traffic 資源、流向圖與 Explorer 整理
task-106     ✓        ✓        ✓        ✓    Traffic 路徑模擬
task-107     ✓        ✓        ✓        ✓    Catalog 後端同步與資料
task-108     ✓        ✗        ✗        -    Catalog 介面與來源管理
task-109     ✗        ✗        ✗        -    部署、dev 範例與 build 腳本
目前沒有已審查但未使用者驗收的 task；不代表所有 task 已結案。
```

## 🔍 Review Checklist

- [x] **Independent Review**：opus 未參與實作，由 brief 指派。
- [x] **Interface & Plan Match**：欄位、`detailRef` 與狀態條件和 `catalog.rs` 一致；`versionOrder` 與 controller 的 `version_order` 規則相同。
- [x] **Module Boundary & Git Hygiene**：產品檔案變更都在 13 個 Target Files 內，沒有新增套件。
- [x] **Correctness & Security**：README 只產生 React 元素與文字節點；連結限 `http`、`https`、`#`；來源管理以 SSAR 判斷；刪除來源前重查影響並帶 UID precondition。
- [x] **Testing Evidence**：由本人重新執行，結果如下。

### 本次實際執行（`web/`）

| 命令 | Exit code | 結果 |
| :-- | :-- | :-- |
| `npm run lint` | 0 | 無錯誤 |
| `npm run typecheck` | 0 | 無錯誤 |
| `npm test` | 0 | 25 個檔案、169 項測試通過 |
| `npm run build` | 0 | 成功，僅有 chunk 大小警告 |
| `npm run check:browser` | 0 | 10 項 PASS |

另以暫存腳本補驗既有測試未直接涵蓋的兩點（Chromium、模擬模式，腳本已刪除）：

- 新增來源後，狀態 badge 依序出現 `Syncing`、`Ready`，頁面沒有重新整理。
- 將詳情改為約 208 KB、未帶 `readmeTruncated` 的 README：前端自行截斷並顯示提示，約 0.3 秒完成；頁內錨點連結可用，仍停在同一 chart。

未執行：真實叢集、真實 Helm repo 與 Rust 測試。

### 驗收條件對照

| 條件 | 判定 | 佐證 |
| :-- | :-- | :-- |
| AC1 | 符合 | 上表五個命令皆通過 |
| AC29 | 符合 | `Catalog.test.tsx` 篩選與圖示測試；browser-check 組合篩選、壞圖、無結果 |
| AC30 | 符合 | browser-check 重新整理、從詳細頁安裝、無維護者時不顯示標題 |
| AC31 | 符合 | browser-check 檢查清單回應與 XSS；`Markdown.test.tsx`；上述 208 KB 補驗 |
| AC32 | 符合 | browser-check 新增、編輯、刪除、`ftp://` 提示、`dev` 無入口；上述狀態變化補驗 |
| AC35 | 符合 | browser-check 列出 `team-a`、`team-b` 的 release，取消後來源仍在；`Catalog.test.tsx` 分頁、查核失敗與 UID 409 |
| AC36 | 符合 | browser-check 以表單與 YAML 完成安裝、升級、刪除 |

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers

None

### Minor Suggestions / Improvements

第 1 項為實測，其餘由閱讀程式碼得出，皆不阻擋。

1. `web/src/features/catalog/Markdown.tsx:292`：標題的正規表示式遇到「`# a` + 大量空白 + 文字」會急遽變慢，實測 2,000 個空白 0.65 秒、4,000 個 4.9 秒；README 上限是 128 KiB，刻意製作的內容可讓該分頁失去回應。`findClosingBracket`（:52）對大量未閉合的 `[` 也有較輕的同類問題（32K 個約 0.9 秒）。不會執行程式或外洩資料，需要已核可來源的 chart 作者刻意為之，一般 README 不受影響，因此列為 Minor，但建議優先處理：先 `trimEnd()`，再用線性掃描去除結尾的 `#`，並限制括號搜尋長度。
2. `web/src/features/catalog/ChartDetail.tsx:54`：只有請求失敗會自動重試。詳情與最新版本暫時不一致時需按 Retry，與 plan 所述的自動重試略有出入；可在不一致時也定期重抓。
3. `web/src/features/catalog/Catalog.tsx:194`：templates 尚在載入或讀取失敗時，release 也會顯示 `Source unavailable`。建議只在 templates 成功載入後才顯示。
4. `web/src/features/catalog/ChartDetail.tsx:293`：沒有 README 時仍顯示標題與說明文字。並非空標題，但若要嚴格符合「缺少的欄位不顯示」，可省略整區。
5. `web/scripts/browser-check.mjs:1286`：只等待 `Ready`，沒有斷言 `Syncing` 出現過；可補上斷言，保留本次補驗的行為。

## 🏁 Verdict

**APPROVED**

<!-- review complete -->
