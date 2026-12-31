# Task task-107: Catalog 後端同步與資料

- **Phase**: `phase-1`
- **Status**: `CLOSED`
- **Spec Reference**: [spec.md](../spec.md)
- **Blueprint Reference**: [phase-1-blueprint.md](../phase-1-blueprint.md)
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Dependencies**: None（可獨立驗證；依序於 `task-106` 後執行）

---

## 🎯 Scope

涵蓋 blueprint 需求 **29–33、35** 的後端 CRD、RBAC 與 `platform-controller` 同步部分：

1. **CRD 元資料擴充與按需詳情分離（需求 29–31）**：
   - 在 `CatalogTemplate`（`catalog.akuma.io/v1alpha1`）以**選填欄位**向後相容地補齊卡片與詳細頁所需元資料（如 `appVersion`、發布日期、`kubeVersion`、`maintainers`、`home`、`sources` 等；保留所有既有欄位與 `icon`）。
   - 將該 chart 最新版本的 `README` 與預設 `values.yaml` 分離存放於獨立的按需詳情 CRD（確保 `CatalogTemplate` 清單回應絕不包含 README 與預設 values），並於 `deploy/helm/platform-suite/templates/catalog/rbac.yaml` 同步授予 `akuma:catalog-reader` 唯讀權限與 `platform-controller-catalog` 管理權限。
   - README 超過 128 KiB（131,072 bytes）時於後端安全截斷並標記截斷狀態。
   - 重新產生所有 CRD，確保 `deploy/crds/` 與 `deploy/helm/platform-suite/crds/` 完全無差異，且不新增任何 Rust crate。
2. **版本數量上限與使用中版本保護（需求 35）**：
   - 每個 chart 僅同步最新的 **10 個版本**（讓包含數千版本的公開 repo 可穩定載入）。
   - 任何目前正被任一 namespace 的 `CatalogRelease` 使用中的較舊版本，必須額外保留，不得因版本上限而被剪枝刪除。
3. **錯誤處理、既有資料保留與壞項目隔離（需求 32、33、35）**：
   - 來源無法連線、回傳 404、`index.yaml` 格式錯誤時，於 `CatalogSource.status` 清楚記錄失敗狀態與原因，並保留先前已同步的 chart 資料維持可用。
   - 單一 chart 項目損毀或無效時，不影響同一來源其他正常 chart 的同步與可用性，並在來源狀態中指出問題項目。
   - 維護 `CatalogSource.status` 的同步狀態、最後同步時間、chart 版本數與錯誤／警示訊息，供前端即時顯示。

---

## 🔌 Contracts

- 遵守 [spec.md](../spec.md) 第 8 節（Catalog CRD、按需詳情與同步契約）。
- 嚴格維持既有 CRD 與 API 向後相容（既有 `CatalogSource`、`CatalogTemplate`、`CatalogRelease` 物件皆持續有效），不新增 Rust crate，不擴大 `platform-gateway` 權限。

---

## ✅ Acceptance Criteria

對應 blueprint 驗收條件 **2、3（CRD 同步與零新增 Rust 相依）、31（後端清單排除 README／values 與 128 KiB 截斷）、33、34**：

- **AC2 & AC3（對應總表 2、3 後端部分）**：`cargo test --offline --locked --workspace` 與 `tests/e2e/run.sh offline` 全部結束碼 0；比對 `Cargo.toml` 與各 crate `Cargo.toml` 無新增相依；重新產生 CRD 後，`deploy/crds/` 與 `deploy/helm/platform-suite/crds/` 無任何差異。
- **AC31-Backend（對應總表 31 後端部分）**：`CatalogTemplate` 結構與輸出不含 README 與預設 values；超過 128 KiB（如 200 KiB）的 README 寫入詳情資源時被安全截斷至 ≤ 128 KiB 並標記截斷旗標。
- **AC33（對應總表 33）**：以本機假 repo 測試 controller：正常 index、404、無效 YAML、含一個壞項目 → 正常者發布全部 chart；404 與無效 YAML 顯示原因且保留先前的 chart；含壞項目者，其他 chart 仍可用且狀態指出問題項目。
- **AC34（對應總表 34）**：以本機假 repo 提供一個有 6,000 個版本的 chart → 只發布最新 10 個，同步成功；其中一個較舊版本被 release 使用時，重新同步後仍保留。
