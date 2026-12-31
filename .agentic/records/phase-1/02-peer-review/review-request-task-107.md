# 審查請求 · task-107 Catalog 後端同步與資料

- Implementer sol，run 0126，第 1 輪。Reviewer neon 依 [核可與指派紀錄](../03-approval/sign-off.md) 接手。
- 審查基線為 `b4b791c755a6ef215bf11656a993dfa22f376366` 加上本次 11 個 Target Files 的差異。用 `git diff HEAD` 核對修改，並用 `git ls-files --others --exclude-standard` 查兩份新增 CRD。
- [核可計畫 v1](../01-planning/opus-plan-task-107.md) · [任務與驗收條件](../../../phases/phase-1/tasks/task-107-catalog-backend-sync-and-metadata.md) · [測試報告](../04-testing/sol-report-task-107.md)

| 範圍 | 待審路徑 |
| --- | --- |
| API 型別與 schema 測試 | `crates/platform-api-types/src/catalog.rs`、`crates/platform-api-types/src/lib.rs` |
| 產生的 CRD | `deploy/crds/catalog.akuma.io_catalogtemplates.yaml`、`deploy/crds/catalog.akuma.io_catalogchartdetails.yaml`，及 `deploy/helm/platform-suite/crds/` 內對應兩份 |
| 同步、發布、剪枝與 fixture 測試 | `crates/platform-controller/src/reconcilers/catalog.rs` |
| RBAC、升級說明與本機開發 | `deploy/helm/platform-suite/templates/catalog/rbac.yaml`、`deploy/helm/platform-suite/templates/catalog/_usage.tpl`、`deploy/dev/dev-setup.sh`、`tests/e2e/rbac.py` |

## 審查重點

- 核對舊 CatalogTemplate 相容性、template 既有命名、獨立 CatalogChartDetail 命名及 RBAC。清單含元資料和 detailRef；README 與原始 values 只在詳情。
- 檢查版本比較的全序、每 chart 最新 10 版、使用中舊版保留與剪枝前重新查詢 release。驗證渲染仍使用完整索引。
- 檢查 404／無效索引的資料保留、壞 chart 的剪枝隔離、最新詳情的補登與更新、Syncing／Ready 狀態與實際 templateCount。
- 檢查 README 的 UTF-8 邊界、超大 values 的省略旗標、頂層檔案辨識、錯誤訊息省略來源 URL 的查詢參數，以及既有來源的 Helm 升級順序。

<!-- review complete -->
