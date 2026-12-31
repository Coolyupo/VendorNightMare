# Code Review: neon on sol's task-107

> Plan 僅由使用者審閱核可；Agent 之間的 Peer Review 專注於實作與測試完成後的**獨立 Code Review**。

Reviewer: neon
Author: sol
Track / Task: Phase Track / `phase-1` `task-107`（Catalog 後端同步與資料）
Approved task / plan: [task-107-catalog-backend-sync-and-metadata.md](../../../phases/phase-1/tasks/task-107-catalog-backend-sync-and-metadata.md) / [opus-plan-task-107.md](../01-planning/opus-plan-task-107.md)（v1）
Scope: [review-request-task-107.md](review-request-task-107.md)；實際變更 11 個產品與測試檔案（9 個修改、2 個新增 CRD），全部位於核可 Target Files 清單內。
Reviewed Git baseline / diff: Base Commit `b4b791c755a6ef215bf11656a993dfa22f376366`（相依與 gateway 比對基線 `2eee19ad4a2c62166d196a6ade48a362f9a23dac`），完整檢視 `git diff HEAD` 與新增的 `CatalogChartDetail` CRD。
Date: 2026-12-31

---

## 🔍 Review Checklist

- [x] **Independent Review**: Reviewer（neon）未參與 task-107 實作，依指派執行獨立審查。
- [x] **Interface & Plan Match**: 實際變更符合 [spec.md](../../../phases/phase-1/spec.md) 第 8 節與 opus plan v1；`CatalogTemplateSpec` 以選填欄位擴充元資料並排除 README／預設 values，獨立 Cluster-scoped `CatalogChartDetail` 承載最新版本按需詳情，`CatalogSource.status` 提供 `Syncing`／`Ready` 與 `SyncIncomplete` 狀態判讀契約供 `task-108` 消費。
- [x] **Module Boundary & Git Hygiene**: `git diff --name-only HEAD` 與 `git ls-files --others --exclude-standard` 核對 11 個檔案與核可 `target_files` 完全一致；`Cargo.toml`、`Cargo.lock`、各 crate `Cargo.toml`、`web/` 與 `deploy/helm/platform-suite/templates/gateway/` 皆無差異，`deploy/crds/` 與 `deploy/helm/platform-suite/crds/` 完全一致。
- [x] **Correctness & Security**:
  - **CRD 向後相容與分離**：`CatalogTemplateSpec` 新增欄位皆為 `default` 且 `skip_serializing_if`，舊版 JSON 可無損往返；`CatalogChartDetail` 具 CEL 非空驗證、無內容 printcolumn、`maxLength` 上限（131,072 / 524,288）。
  - **版本排序與 10 版上限**：`version_order` 實作嚴格全序（支援 `v` 前綴、缺省 minor/patch、大整數比較、預發行優先序與 build metadata 忽略）；`select_versions` 僅在 `sync_source` 篩選每 chart 最新 10 版並保留被任一 namespace `CatalogRelease` 引用的舊版，`parse_index` 仍保留完整清單供 `render_release` 使用；上限 5,000 改套用於篩選後版本數。
  - **檔案擷取與安全邊界**：`read_chart_content` 僅讀頂層一般檔案（忽略 subchart 與目錄），`MAX_README_BYTES + 4` 搭配 `from_utf8_lossy` 與 `floor_char_boundary` 確保截斷於合法 UTF-8 字元邊界且 ≤ 131,072 bytes；`values.yaml` 過大或非 UTF-8 時設 `defaultValuesOmitted: true` 而不截斷。
  - **錯誤隔離、資料保留與資訊隱蔽**：404／無效 YAML 等 index 層失敗於任何寫入或剪枝前返回，保留既有 template／detail 與 `lastSyncTime`；壞 chart 隔離至 `damaged` 集合保留既有物件，不阻礙同來源其他 chart 發布與剪枝；剪枝前重新查詢 `CatalogRelease` 並以 UID precondition 刪除，僅在該 chart 無剩餘 template 時才刪除詳情；錯誤訊息（`diagnostic_label`、`write_failure`、`Fetcher`）不洩漏 URL 查詢參數或憑證。
  - **RBAC 最小權限**：`akuma:catalog-reader` 僅獲 `catalogchartdetails` 唯讀權限，`platform-controller-catalog` 維持 impersonate 規則在最後一條；gateway 權限未擴大。
- [x] **Testing Evidence**: 已親自重跑 `cargo fmt`、`cargo clippy`、`cargo test`、`crdgen --check`、`tests/e2e/run.sh offline`、`check-chart.py`、`bash -n` 與 CRD 目錄比對，全數 exit 0。

## 🧪 Independent Verification Run

| 目錄 | 命令 | Exit Code | 結果 |
| --- | --- | --- | --- |
| repo 根目錄 | `cargo fmt --all -- --check` | 0 | 格式檢查通過 |
| repo 根目錄 | `cargo clippy --offline --locked --workspace --all-targets` | 0 | 全 workspace 無警告 |
| repo 根目錄 | `cargo test --offline --locked --workspace` | 0 | 77 測試通過（含 `platform-api-types` 9 項與 `platform-controller` 33 項，完整覆蓋 AC31 後端、AC33、AC34、同步中新增 release 保護與補登詳情） |
| repo 根目錄 | `cargo run --offline --locked -q -p platform-api-types --bin crdgen -- --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds` | 0 | 兩處 CRD 與產生器完全一致 |
| repo 根目錄 | `tests/e2e/run.sh offline` | 0 | syntax、chart、rbac（173 項 live audit 測試替身）、guards、client 全數通過 |
| repo 根目錄 | `python3 crates/platform-controller/scripts/check-chart.py && bash -n deploy/dev/dev-setup.sh && diff -r deploy/crds deploy/helm/platform-suite/crds` | 0 | Chart 檢查、腳本語法與雙目錄 CRD 一致 |
| repo 根目錄 | `git diff --exit-code 2eee19ad4a2c62166d196a6ade48a362f9a23dac -- Cargo.toml Cargo.lock 'crates/*/Cargo.toml' web/ deploy/helm/platform-suite/templates/gateway/ && git diff --check` | 0 | 無新增相依或跨界變更，diff 格式通過 |

> 註：依核可計畫，本次驗證使用本機測試替身與 loopback Helm repo，未連線真實 Kubernetes 叢集或公開遠端 repo。

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers

None

### Minor Suggestions / Improvements

None

## 🏁 Verdict

**APPROVED**

本次變更完整達成 AC2、AC3、AC31-Backend、AC33、AC34 與 Catalog 後端同步契約，無 Major 問題，可以進入 HANDOFF 階段。

<!-- review complete -->
