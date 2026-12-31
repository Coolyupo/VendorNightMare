# Implementation Plan: opus - task-107 Catalog 後端同步與資料

Drafted by: opus（Planner，run 0124）
Date / Version: 2026-12-31 / v1
Phase / Task: phase-1 / task-107
Git Baseline: `2eee19a`（工作區只有 orchestrator 維護的 `sign-off.md` 有變更）
依據：[blueprint](../../../phases/phase-1/phase-1-blueprint.md) 需求 29–33、35、[spec](../../../phases/phase-1/spec.md) 第 8 節、[任務檔](../../../phases/phase-1/tasks/task-107-catalog-backend-sync-and-metadata.md)

---

## 🎯 Goal Summary

讓 controller 能同步版本很多的公開 Helm repo：每個 chart 只發布最新 10 個版本，另外保留使用中的版本；補齊卡片與詳細頁的元資料，README 與預設 values 放在獨立的詳情 CRD；壞項目只影響自己，狀態能看出同步中、成功、部分失敗與失敗。

### 可觀察的驗收條件（編號同任務檔）

- **AC2、AC3**：workspace 測試與 offline e2e 皆 exit 0；兩個 CRD 目錄與產生結果一致；`Cargo.toml`、`Cargo.lock` 不變。
- **AC31-Backend**：`CatalogTemplate` 不含 README 與預設 values；200 KiB 的 README 在詳情中 ≤ 131,072 bytes，且 `readmeTruncated: true`。
- **AC33**：正常 index → 全部發布；404 與無效 YAML → 狀態有原因，既有 template 與詳情保留；含壞項目 → 其他 chart 可用，狀態指出該項目。
- **AC34**：6,000 個版本的 chart → 只發布最新 10 個且同步成功；release 使用中的舊版本在重新同步後仍在。

## 🔎 調查結論

基線實測：`cargo test --offline --locked --workspace`、`tests/e2e/run.sh offline`、`crdgen --check`（兩個目錄）皆 exit 0，兩個 CRD 目錄內容相同。

| 現況（`reconcilers/catalog.rs`） | 對設計的影響 |
| :-- | :-- |
| `parse_index` 總數超過 5,000 就回 `IndexTooLarge` | 直接擋住 AC34，上限須改為套用在篩選後的數量 |
| `render_release` 也用 `parse_index` 找 release 的版本 | **不可在 `parse_index` 內只留 10 個**，否則使用舊版本的 release 會變成 `ChartNotFound`；篩選只放在 `sync_source` |
| `RawIndex.entries` 的值必須是清單 | 一個 chart 的值型別錯誤就讓整份 index 失敗，需逐 chart 隔離 |
| 任一壞項目就完全不剪枝 | 公開 repo 若永遠有一個壞項目，舊版本會無限累積；改為只有出問題的 chart 不剪枝 |
| digest 相同的 template 不會重新下載 | 升級前已存在的 template 沒有詳情，最新版本缺少詳情時必須補下載一次 |
| `template_name` 是 release 引用的鍵 | 既有名稱的算法**一個位元都不可改變** |
| 只有 `Ready` condition，且只在同步結束時寫入 | 看不出「同步中」。controller 只在 generation 改變時觸發，開始時寫 status 不會造成迴圈 |
| 既有測試要求壞項目時 `Ready=False` | 保留此語意，以 reason 區分部分失敗 |
| `<sourceName>-<chart>` 會撞名（`a-b`+`c` 與 `a`+`b-c`） | 詳情名稱一律加 hash，並由 `detailRef` 對應 |
| `rbac.py` 的自我測試以 `rules[-1]` 取 impersonate 規則 | `platform-controller-catalog` 新增規則時，impersonate 必須維持最後一條 |
| `time` 已啟用 `parsing`；沒有 semver 相依 | 日期可直接驗證；版本比較自行實作 |

## 🛠️ Architecture & Target Files

型別與 CRD：
- `[MODIFY] crates/platform-api-types/src/catalog.rs`
- `[MODIFY] crates/platform-api-types/src/lib.rs`
- `[MODIFY] deploy/crds/catalog.akuma.io_catalogtemplates.yaml`
- `[NEW] deploy/crds/catalog.akuma.io_catalogchartdetails.yaml`
- `[MODIFY] deploy/helm/platform-suite/crds/catalog.akuma.io_catalogtemplates.yaml`
- `[NEW] deploy/helm/platform-suite/crds/catalog.akuma.io_catalogchartdetails.yaml`

Controller（測試在同一檔案）：
- `[MODIFY] crates/platform-controller/src/reconcilers/catalog.rs`

權限、說明與檢查：
- `[MODIFY] deploy/helm/platform-suite/templates/catalog/rbac.yaml`
- `[MODIFY] deploy/helm/platform-suite/templates/catalog/_usage.tpl`
- `[MODIFY] deploy/dev/dev-setup.sh`
- `[MODIFY] tests/e2e/rbac.py`

後三個檔案不在 spec 列出的檔案範圍內，理由：`_usage.tpl` 寫著舊的 5,000 版本上限與壞項目行為；`dev-setup.sh` 列舉 8 個 CRD 並等待它們就緒；`rbac.py` 是靜態權限矩陣。只做對應更新。`crdgen.rs` 由 `all_crds()` 驅動，不需修改。

## 🔗 Interface & Mock Strategy

task-108 可依賴的契約：

```ts
// CatalogTemplate.spec 新增，全部選填
appVersion?: string; created?: string /* RFC 3339 */; kubeVersion?: string;
home?: string; sources?: string[];
maintainers?: { name: string; email?: string; url?: string }[];
detailRef?: string;            // CatalogChartDetail 的 metadata.name

// CatalogChartDetail（catalog.akuma.io/v1alpha1，Cluster-scoped，plural: catalogchartdetails）
spec: {
  sourceName: string; chart: string; version: string; digest: string;
  readme?: string; readmeTruncated?: boolean;
  defaultValues?: string; defaultValuesOmitted?: boolean;   // 過大而未收錄
}
```

- `version` 是詳情實際對應的版本。最新版本下載失敗時會保留舊詳情，因此可能比清單的最新版本舊。
- 從未成功取得詳情時，`detailRef` 指向的物件回 404，前端須視為「沒有 README 與 values」。
- 前端判斷「最新版本」須使用與第 8 步相同的排序。

`CatalogSource.status` 的判讀：

| 狀態 | `Syncing` | `Ready` | reason | `lastSyncTime` |
| :-- | :-- | :-- | :-- | :-- |
| 第一次同步中 | True | 無 | — | 無 |
| 再次同步中 | True | 維持上次結果 | — | 維持 |
| 成功 | False | True | `Synced` | 更新 |
| 部分項目有問題，其餘可用 | False | False | `SyncIncomplete` | 更新 |
| 失敗 | False | False | `DownloadFailed`、`InvalidIndex` 等 | 維持 |

測試沿用檔案內的假 Kubernetes API（`COLLECTIONS` 加入 `catalogchartdetails`）與 loopback 假 Helm repo，不連任何真實叢集或外部網路。

## 📝 Detailed Step-by-Step Execution Plan

### 1. 型別與 CRD

1. [ ] `CatalogTemplateSpec` 加上契約中的選填欄位與 `Maintainer` 型別，全部 `default` 加 `skip_serializing_if`，既有欄位不動。文件註解寫明不可放入 README 與預設 values。
2. [ ] 新增 `CatalogChartDetail` 與 `catalog_chart_detail_crd()`，CEL 規則比照 template（chart、version、digest 不可為空）。printcolumn 為 Source、Chart、Version、Age，**不含 README 或 values**。加入 `lib.rs` 的 export 與 `all_crds()`。
3. [ ] `lib.rs` 測試：CRD 數量改為 9；新欄位都存在且不在 `required`；`CatalogTemplate` 沒有 `readme`、`readmeTruncated`、`defaultValues`；只含舊欄位的 JSON 仍可反序列化，再序列化後不多出欄位。
4. [ ] 以 `deploy/dev/dev-setup.sh crdgen` 產生兩個目錄，不手改 YAML。同一腳本的 `CRD_NAMES` 與說明文字更新為 9 個。

### 2. 解析 index

5. [ ] `entries` 的值改為逐 chart 解析：`null` 略過；不是清單者記為該 chart 的問題，其他 chart 照常。整份文件不是有效 YAML 或沒有 `entries` 時，維持 `InvalidIndex`。
6. [ ] 問題由字串改為結構（chart、可讀取時的 version、說明）；顯示格式維持能看出 chart 與位置。沒有名稱時以 index 的鍵代表 chart。
7. [ ] `IndexEntry` 讀取新元資料。**新欄位必須寬鬆解析**：型別不符時只忽略該欄位，不可讓原本有效的項目變成壞項目。例如未加引號的 `appVersion: 1.2` 接受為文字。寫入前的限制：

   | 欄位 | 限制 |
   | :-- | :-- |
   | `appVersion`、`kubeVersion` | 截至 128、256 字元 |
   | `created` | 可解析為 RFC 3339 才保留 |
   | `home`、`sources`、maintainer `url` | 只留 `http://`、`https://`，每個 ≤ 2,048 bytes；`sources` 最多 20 個 |
   | `maintainers` | 需有 `name`，最多 20 位；`name`、`email` 截至 256 字元 |

### 3. 選擇版本

8. [ ] 版本比較依 SemVer 優先順序，不新增 crate：
   - 接受 `v` 前綴與省略的 minor、patch；build metadata 不影響順序；預發行版低於同號正式版。
   - 數字以去除前導零後的長度與內容比較，避免日期型或超長數字溢位。
   - 無法解析者排在所有有效版本之後，以文字排序。
   - 必須是全序（Rust 的排序在比較不一致時可能 panic）；同順位維持 index 順序。
9. [ ] `sync_source` 對每個 chart 取排序後前 10 個有效版本，再加上 index 中名稱被任一 namespace 的 `CatalogRelease.spec.templateRef.name` 引用的版本。`parse_index` 仍回傳全部版本供 `render_release` 使用。
10. [ ] 移除 `parse_index` 的總數檢查，改為篩選後的發布數上限 5,000，超過時仍回 `IndexTooLarge`。index 本身仍受 32 MiB 限制。
11. [ ] 某 chart 已有 10 個有效版本時，忽略排序在第 10 個之後的壞項目，因為它們本來就不會發布。其餘壞項目，包括讀不到版本者，一律回報。

### 4. 讀取 chart 內容

12. [ ] 將 `read_values_schema` 改為一次讀完頂層的 `values.schema.json`、`README.md`（不分大小寫）、`values.yaml`；三者齊全即可提早結束。subchart 內的同名檔案不可取用。schema 的既有規則不變，仍只在記憶體處理、受解壓上限限制。
13. [ ] README 先轉為有效 UTF-8（無效位元組以替代字元取代），**再**截至 131,072 bytes 內最近的字元邊界並標記。剛好 131,072 bytes 時不截斷、不標記。
14. [ ] `values.yaml` 原文保存，含註解。超過 512 KiB 或不是 UTF-8 時不收錄並設 `defaultValuesOmitted: true`；不可截斷，因為截斷的 YAML 會誤導使用者。

### 5. 發布與剪枝

15. [ ] 詳情名稱為 `<chart slug>-<16 碼 hash>`，hash 涵蓋 sourceName 與 chart（含長度前綴），總長 ≤ 63 且符合 DNS label。每個 template 都寫入 `detailRef`。`template_name` 的輸出不變，並以固定的期望值測試鎖住。
16. [ ] 下載時機：template 尚未以該 digest 驗證；或該版本是 chart 的最新版本，而詳情不存在或 digest 不同。一次下載同時供 schema 與詳情使用。兩者都是最新時不下載、不寫入。
17. [ ] 詳情與 template 一樣使用 server-side apply 與指向來源的 ownerReference，刪除來源時由垃圾回收清除。單一 chart 的下載或寫入失敗記為該 chart 的問題，其他 chart 繼續。
18. [ ] 剪枝：
    - 只處理**沒有問題**的 chart；有問題的 chart，其 template 與詳情全部保留。
    - 刪除前重新列出 `CatalogRelease`。下載可能很久，期間新建立的 release 也要受保護。列出失敗時不刪除任何物件。
    - 詳情只在該 chart 已沒有任何 template 時刪除。
19. [ ] index 層級的失敗（連線、404、無效 YAML、憑證）在任何寫入或刪除之前返回，template 與詳情都不變。

### 6. 來源狀態

20. [ ] 同步開始時寫入 `Syncing=True`，結束時在同一次 patch 寫入 `Syncing=False` 與結果，依上方判讀表。開始時不可清除既有的 `Ready`、`lastSyncTime` 與 `templateCount`。
21. [ ] `SyncIncomplete` 訊息列出問題數與前 10 項，含 chart、版本或位置、原因，並維持長度上限。訊息不可包含 URL 查詢字串或憑證。`templateCount` 為實際存在的數量，包含受保護的舊版本。

### 7. 權限與說明

22. [ ] `rbac.yaml`：`akuma:catalog-reader` 對 `catalogchartdetails` 只有 `get`、`list`、`watch`；`platform-controller-catalog` 比照 template 為 `get`、`list`、`watch`、`create`、`patch`、`delete`。impersonate 規則維持最後一條。gateway 權限不動。
23. [ ] `rbac.py` 矩陣加入：controller 可管理詳情；一般已登入身分（以 gateway 帳號代表）可讀，但不可建立、修改、刪除。
24. [ ] `_usage.tpl` 更新限制與壞項目行為，並註明 `helm upgrade` 不會更新 `crds/`，升級前須先套用 `deploy/crds/`。

### 8. 測試

25. [ ] 純函式：
    - 版本排序：`1.0.10` 高於 `1.0.9`、預發行版、`v` 前綴、缺少 patch、超長數字、無效版本，以及打亂輸入後結果相同。
    - 元資料：型別錯誤的欄位不影響項目、`javascript:` 連結被移除、未加引號的 `appVersion`。
    - chart 內容：200 KiB 的多位元組 README 截斷後仍為有效 UTF-8；剛好 128 KiB；無效 UTF-8；subchart 的 README 不被取用；過大的 values。
    - 名稱：`a-b`+`c` 與 `a`+`b-c` 不同；長名稱 ≤ 63；`template_name` 的固定值。
26. [ ] AC33 情境：正常 index 發布全部 chart 與詳情，template 的序列化結果不含 README 與 values 內容；接著依序改為 404、無效 YAML → reason 與訊息正確，template 與詳情完全不變；再改為含一個壞項目與一個值型別錯誤的 chart → 其他 chart 發布新版本並正常剪枝，壞 chart 的既有版本保留，訊息指出問題項目。
27. [ ] AC34 情境：先只有一個舊版本並由 `team-a` 的 release 使用；index 改為打亂順序的 6,000 個版本 → `Ready=True`，template 為最新 10 個加上該舊版本；該 release 仍可部署；移除 release 後再同步 → 只剩 10 個。所有版本共用同一個 archive 與 digest，不需打包 6,000 次。
28. [ ] 狀態與冪等：
    - 以記錄到的請求確認先寫 `Syncing=True`，且既有 `Ready` 仍在。
    - 第二次同步只讀 `index.yaml`，不寫 template 與詳情。
    - 既有 template 沒有詳情時補下載一次；最新版本更新後詳情跟著更新；chart 從 index 消失後詳情被刪除。
    - 同步期間（第一次與第二次列出 release 之間）新建立的 release，其 template 不被刪除。
29. [ ] 既有測試保留原本的斷言。只允許因函式改名、回傳型別改變而調整呼叫方式。

## 🧪 Verification & Rollback Plan

cargo 命令共用建置鎖，在同一組內依序執行；其他檢查並行，以 `wait <pid>` 逐一記錄 exit code：

```bash
# 第一組（依序）
cargo fmt --all -- --check
cargo clippy --offline --locked --workspace --all-targets
cargo test --offline --locked --workspace
cargo run --offline --locked -q -p platform-api-types --bin crdgen -- \
  --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds

# 可與第一組並行
tests/e2e/run.sh offline
python3 crates/platform-controller/scripts/check-chart.py
bash -n deploy/dev/dev-setup.sh
diff -r deploy/crds deploy/helm/platform-suite/crds
git diff --exit-code 2eee19a -- Cargo.toml Cargo.lock 'crates/*/Cargo.toml' web/ deploy/helm/platform-suite/templates/gateway/
```

`cargo fmt` 與 `clippy` 在規劃階段未執行；若基線本來就有問題，報告須分開註明。真實叢集與公開 repo 不在此驗證，測試報告須註明「未執行」。

### 驗收卡草案 v1

1. 執行 `cargo test --offline --locked --workspace` 與 `tests/e2e/run.sh offline` → 皆 exit 0。
2. 執行 AC33 的測試並查看斷言 → 404 與無效 YAML 有原因且資料保留；壞項目被指出，其他 chart 可用。
3. 執行 AC34 的測試並查看斷言 → 6,000 個版本只發布 10 個；使用中的舊版本保留且仍可部署。
4. 查看 `catalogtemplates` CRD 與 200 KiB README 的測試 → template 沒有 README 與 values 欄位；詳情的 README ≤ 131,072 bytes 並標記截斷。
5. 重新產生 CRD 並比較兩個目錄，再比較 `Cargo.toml` 與 `Cargo.lock` → 都沒有差異。

**Rollback**：由 orchestrator 還原本 task 的 commit。CRD 只新增選填欄位與新種類，既有物件持續有效。已部署的叢集還原後，多出的詳情物件不影響舊版 controller，可刪除該 CRD 清除。舊版 controller 遇到超過 5,000 個版本的來源會再次顯示 `IndexTooLarge`，但不刪除資料。

## ⚠️ 風險與界線

- **升級順序**：Helm 不會在升級時更新 `crds/`。未先套用新 CRD 時，讀取詳情會失敗，來源顯示失敗與原因，既有 template 保留。這是刻意的明確失敗，不做靜默略過。
- **首次同步**：大型公開 repo 仍需下載每個 chart 最多 10 個 archive，維持並行 4 個，可能需要一段時間；期間狀態為同步中，已完成的 chart 會陸續出現。
- **既有來源的剪枝**：升級後第一次成功同步，會刪除超過 10 個且未被使用的舊 template。這是需求 35 的預期結果。
- **仍依賴來源**：release 保留的是 template；重新部署仍需來源提供該版本的 archive，與現況相同。
- 新 release 恰好在最後一次列出與刪除之間建立時，仍可能引用到剛被刪除的 template，並顯示 `TemplateNotFound`。此時間窗很短，與現況相同。
- 不做：Console 畫面、模擬模式與來源管理（task-108）、OCI repo、HTTP proxy。
- 需要修改 Target Files 以外的檔案時，Implementer 應回報 `blocked`。

## ❓ Open Decisions for User

- Pending questions: None。以下為規劃時的決定，Owner 不同意時請在核可前指出：
  - 「最新」以 SemVer 排序，包含預發行版，不使用 `created`。
  - 部分失敗維持 `Ready=False`，以 `SyncIncomplete` 區分，因為既有測試保護此行為。
  - 第 10 個有效版本之後的壞項目不回報，避免公開 repo 的陳年項目讓來源永遠顯示異常。
  - 契約多出 `detailRef`（spec 允許）與 `defaultValuesOmitted`（spec 未列，用來避免把過大的 values 顯示成沒有）。
- 指派依 brief：Implementer `sol`、Reviewer `neon`。

<!-- planning complete -->
