# Owner Acceptance Evidence · task-107（Round 1）

- **Phase / Task**: `phase-1` / `task-107`（Catalog 後端同步與資料）
- **Owner**: `neon`（run `0129`，代使用者執行 ACCEPT）
- **Date**: `2026-12-31`
- **Acceptance Card**: [cards-task-107.md](../../05-acceptance/cards-task-107.md)（`v1`）
- **Walkthrough**: [walkthrough-task-107.md](../../05-acceptance/walkthrough-task-107.md)
- **Evaluated Baseline**: `b4b791c755a6ef215bf11656a993dfa22f376366` + run `0127` 審查 `APPROVED` 之工作區差異

---

## 逐條實測紀錄與判定

### 第 1 條：Rust Workspace 測試與離線 E2E（AC2）

- **執行指令**：
  - `cargo test --offline --locked --workspace`（exit `0`）
  - `tests/e2e/run.sh offline`（exit `0`）
- **實際輸出摘要**：
  - `cargo test`：全 workspace 共 77 項測試全數通過（`platform-api-types` 9、`platform-apiserver` 7、`platform-common` 15、`platform-controller` 33、`platform-gateway` 13）。
  - `tests/e2e/run.sh offline`：`syntax`、`chart`、`rbac`（0 failed）、`rbac-live`（`PASS live audit: 173 questions reach the authorizer as intended`）、`guards`、`client` 全數通過，`offline: exit 0`。
- **判定**：**PASS**

### 第 2 條：來源同步與故障隔離（AC33）

- **執行指令**：
  - `cargo test --offline --locked -p platform-controller catalog_source_publishes_pinned_templates_and_is_idempotent -- --nocapture`（exit `0`）
  - `cargo test --offline --locked -p platform-controller catalog_source_keeps_last_good_details_and_prunes_only_healthy_charts -- --nocapture`（exit `0`）
- **實際輸出**：
  ```text
  test reconcilers::catalog::tests::catalog_source_publishes_pinned_templates_and_is_idempotent ... ok
  test reconcilers::catalog::tests::catalog_source_keeps_last_good_details_and_prunes_only_healthy_charts ... ok
  ```
- **判定**：**PASS**（正常索引發布 template 與詳情、404／無效 YAML 回報原因並保留先前資料、壞項目列於 `SyncIncomplete` 且同來源健康 chart 正常更新與剪枝。）

### 第 3 條：6,000 版索引與剪枝前重查（AC34）

- **執行指令**：
  - `cargo test --offline --locked -p platform-controller catalog_source_selects_latest_ten_from_6000_and_renders_referenced_version -- --nocapture`（exit `0`）
  - `cargo test --offline --locked -p platform-controller catalog_source_backfills_details_and_rechecks_releases_before_pruning -- --nocapture`（exit `0`）
- **實際輸出**：
  ```text
  test reconcilers::catalog::tests::catalog_source_selects_latest_ten_from_6000_and_renders_referenced_version ... ok
  test reconcilers::catalog::tests::catalog_source_backfills_details_and_rechecks_releases_before_pruning ... ok
  ```
- **判定**：**PASS**（6,000 版索引僅發布最新 10 版加 release 引用舊版且舊 release 可渲染，解除引用再同步剩 10 版，同步中新增的引用亦受保護。）

### 第 4 條：CatalogTemplate Schema 檢查與內容分離／UTF-8 截斷（AC31 後端）

- **執行指令與檢查**：
  - 實際閱讀 [catalog.akuma.io_catalogtemplates.yaml](file:///mnt/g/VendorNightmare/deploy/crds/catalog.akuma.io_catalogtemplates.yaml) 與 [catalog.akuma.io_catalogchartdetails.yaml](file:///mnt/g/VendorNightmare/deploy/crds/catalog.akuma.io_catalogchartdetails.yaml)：確認 `CatalogTemplate` 無 `readme`/`readmeTruncated`/`defaultValues` 欄位且新增元資料皆選填；`CatalogChartDetail` 含 `readme`（`maxLength: 131072`）、`readmeTruncated`、`defaultValues`（`maxLength: 524288`）、`defaultValuesOmitted`。
  - `cargo test --offline --locked -p platform-api-types catalog_metadata_is_optional_and_content_is_separate -- --nocapture`（exit `0`）
  - `cargo test --offline --locked -p platform-controller catalog_source_extracts_bounded_utf8_details -- --nocapture`（exit `0`）
- **實際輸出**：
  ```text
  test tests::catalog_metadata_is_optional_and_content_is_separate ... ok
  test reconcilers::catalog::tests::catalog_source_extracts_bounded_utf8_details ... ok
  ```
- **判定**：**PASS**

### 第 5 條：暫存目錄重新產生 CRD 與相依檔比對（AC3）

- **執行指令**：
  ```sh
  (
    set -eu
    catalog_crd_tmp="$(mktemp -d)"
    trap 'rm -rf -- "$catalog_crd_tmp"' EXIT
    cargo run --offline --locked -q -p platform-api-types --bin crdgen -- --out "$catalog_crd_tmp"
    diff -r "$catalog_crd_tmp" deploy/crds
    diff -r "$catalog_crd_tmp" deploy/helm/platform-suite/crds
    git diff --exit-code 2eee19ad4a2c62166d196a6ade48a362f9a23dac -- Cargo.toml Cargo.lock 'crates/*/Cargo.toml'
  )
  ```
- **Exit Code**：`0`（三組比對均無任何差異輸出，子 shell 結束自動清除暫存目錄。）
- **判定**：**PASS**

---

## 🏁 總結判定

驗收卡 `v1` 共 5 條全數實測通過（**ALL PASS**），核可結案並將任務檔狀態更新為 `CLOSED`。
