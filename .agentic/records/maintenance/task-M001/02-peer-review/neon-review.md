# Code Review: neon on opus's task-M001

> Plan 僅由使用者審閱核可；Agent 之間的 Peer Review 專注於實作與測試完成後的**獨立 Code Review**。

Reviewer: neon (run `0151`, Round 1)
Author: opus (run `0150`)
Track / Task: Maintenance / `task-M001`
Approved task / plan: [task-M001-console-ui-hotfix.md](../../../../maintenance/tasks/task-M001-console-ui-hotfix.md)、[sol-plan.md v2](../01-planning/sol-plan.md)
Scope: [review-request.md](review-request.md) 與工作區 33 個變更檔案（29 MODIFY、4 NEW）
Reviewed Git baseline / diff: Base Commit `19364def75e7c28f2db491e89485e05122edc4d3`，審查 `git diff 19364de -- web/` 與 4 個未追蹤新檔（`Pagination.tsx`、`Pagination.test.tsx`、`ServiceFlows.tsx`、`ServiceFlows.test.tsx`）
Date: 2026-12-31

---

## 📊 ACPS Status Context
```text
task-M001 — ACPS 三關狀態

task        APPROVED REVIEWED VERIFIED DONE  名稱
task-M001    ✓        ✗        ✗        -    hotfix：幫我參照/mnt/g/VendorNightmare/tests/…
目前沒有已審查但未使用者驗收的 task；不代表所有 task 已結案。
```

## 🔍 Review Checklist

- [x] **Independent Review**: Reviewer (`neon`) 未參與實作，由 `sign-off.md` ASSIGN（run `0145`）指派。
- [x] **Interface & Plan Match**: 五頁 `h1` 與導覽原名、`Nodes Ready` 摘要卡、`kube-system`/`platform-system` 獨立核心服務表、Workloads 純文字 tabs、Traffic 區塊順序、Explorer 權限先於分頁、Catalog 來源 RBAC 與色彩 token 皆符合 plan v2 契約。
- [x] **Module Boundary & Git Hygiene**: 實際變更 33 個產品／測試檔與 plan v2 `Target Files` 完全一致（0 缺漏、0 額外修改），未改動其他範圍。
- [x] **Correctness & Security**: 權限過濾、跨專案隔離、主題偏好合併保留、無未驗證來源遙測與無硬編碼顏色均已核對。
- [x] **Testing Evidence**: Reviewer 實測複跑型別檢查、lint、單元測試與 mock 瀏覽器檢查全數通過，並目視核對 1280px dark 五頁含帳號選單、1440px light 與 390px 截圖；實機叢集 e2e 未執行之限制已如實記載。

## 🧪 Independent Verification Run

Reviewer 於 `web/` 親自執行以下驗證：

| 檢查 | 命令 | Exit | 實際結果 |
| :-- | :-- | :-- | :-- |
| TypeScript | `npx tsc --noEmit` | 0 | 無錯誤 |
| ESLint | `npm run lint` | 0 | 無錯誤 |
| 單元／元件測試 | `npx vitest run` | 0 | 27 檔、189/189 通過 |
| 瀏覽器檢查（mock） | `npm run check:browser` | 0 | 11/11 場景全部 PASS（含 `sourceColors`、1440/1280/390px 亮暗對比度、無水平溢出、鍵盤焦點、1280px 參考頁互動回歸） |

並目視比對 `tests/custom_errors/phase-1-ui-design-hotfix/` 五張參考圖與 `web/node_modules/.cache/console-screenshots/` 產出的 `1280-dark-reference-{overview,workloads,traffic,catalog,explorer,account-menu}.png`、`1440-light-overview.png`、`390-dark-overview.png` 與 `390-light-catalog.png`，確認版面結構、視覺層級與窄版捲動均符合預期。

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers
> [!WARNING]
> None.

逐項核對要點確認無阻擋缺失：
- **UI 契約**：五頁 `h1`（`Cluster Health & Telemetry`、`Workloads`、`Traffic & Service Mesh`、`Helm Catalog`、`API Resource Explorer`）與側欄原導覽名稱一致；`Nodes Ready` 獨立顯示 `<ready> / <total>`；`kube-system` 與 `platform-system` 依序分開篩選與分頁；Workloads 七個 tabs 維持純文字；色彩集中於 `web/src/styles/theme.css` 並通過 `sourceColors` 與亮暗對比度掃描。
- **權限與隔離**：`Catalog.tsx`／`CatalogSources.tsx` 中 `useCatalogSources` 以 `permissions.canList` 控制查詢啟用、`AddCatalogSource` 以 `permissions.canCreate` 控制入口，無權限者在瀏覽頁與 `/catalog/sources` 皆不發送 `catalogsources` GET；`Explorer.tsx` 在排除與 SSAR 過濾後的 `visibleResources` 上計算分類計數與分頁；`Catalog` 維持 `key={namespace}` 切換專案重置狀態。
- **分頁與工具列狀態**：`usePagination` 於搜尋／篩選／頁大小／scope 變更時重置回第 1 頁、清單縮短時不越界；`Workloads.tsx` 透過 portal 將 Namespace／Deployments 搜尋／tabs 放入穩定容器，切換 Scope 不中斷 `#workloads-scope` 鍵盤焦點。
- **主題切換與服務流向**：`Console.tsx` 快捷切換透過 `useResolvedTheme()` 與 `preference()` 合併寫入，不覆蓋 `defaultNamespace` 等其他偏好；`ServiceFlows.tsx` 僅讀取未疊加模擬節點的 `discovered` 拓撲，正確呈現一對多、未就緒、外部與缺失後端。
- **誠實呈現**：參考圖中缺乏 API 來源的遙測（API p95、etcd quorum、核心服務逐列用量與 Logs、req/s、Cilium eBPF 延遲、叢集 IP／連線燈）皆依 plan 省略，未杜撰讀數；mock 與實機 e2e 未執行狀態亦在測試報告清楚區分。

### Minor Suggestions / Improvements
> [!NOTE]
> 以下皆為非阻擋之可改進觀察，不影響本輪通過：

1. **`web/src/components/Pagination.tsx:22-24`（清單縮短後再回長時的頁碼）**：
   - 問題：`usePagination` 在清單縮短時以 `Math.min(state.page, pageCount)` 即時夾緊回傳頁碼，但未同步更新 `state.page`。
   - 影響：在 30 秒輪詢下，若使用者位於第 3 頁、清單短暫縮為 2 頁後又回復為 3 頁且期間未點擊換頁，畫面會自動跳回第 3 頁；屬極少見邊界現象，不會造成越界或錯誤。
   - 建議：維持現狀即可，若未來有需要可於 `state.page > pageCount` 時同步寫回 clamped page。
2. **`web/src/features/catalog/catalog.css:76-81`（Catalog 工具列負邊距對齊）**：
   - 問題：`@media (width >= 1200px)` 以 `margin: -60px 0 24px auto` 將 `.catalog-toolbar` 上拉與頁首同行；目前英文單行副標下於 1280px 實測無重疊且對齊良好，但若日後副標變長換行，可能較貼近工具列。
   - 建議：維持現狀即可（已有 `.page-header + .catalog` 防止錯誤訊息出現時重疊）；後續若新增更長描述或語系，可改由頁首 slot 承接動作區。

## 🏁 Verdict

**APPROVED**

本次變更完整達成 plan v2 與 AC1～AC5 驗收條件，33 個檔案嚴格落在核可 Target Files 內，獨立複跑型別、lint、189 項單元測試與 11 項 mock 瀏覽器檢查全數通過，無未解 Major 問題，可進入下一階段交接驗收卡。本審查不取代實機使用者驗收（實機 `tests/e2e/run.sh browser`／`catalog` 仍未執行）。

<!-- review complete -->
