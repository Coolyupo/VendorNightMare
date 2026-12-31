# 操作與驗收說明 · task-107 Catalog 後端同步與資料

- Phase 1，Implementer sol，HANDOFF run 0128，2026-12-31。
- 驗收卡 v1 對應 `b4b791c755a6ef215bf11656a993dfa22f376366` 加上 run 0127 審查通過的工作區差異。[驗收卡 v1](cards-task-107.md) · [獨立審查](../02-peer-review/neon-review-task-107.md)
- 交付內容涵蓋 CatalogTemplate 元資料、按需讀取的 CatalogChartDetail、版本選取及引用保護，以及 CatalogSource 同步狀態。[核可計畫 v1](../01-planning/opus-plan-task-107.md) · [變更清單](../02-peer-review/review-request-task-107.md) · [測試報告](../04-testing/sol-report-task-107.md)

## 準備

從 repo 根目錄執行。環境需已有 Cargo 鎖定的依賴、Helm 與離線 E2E 工具。Controller 測試從 PATH 取得 Helm，也可用 `AKUMA_HELM_BIN` 指定本機執行檔。Fixture 在 loopback 提供 index 和 archive，並以測試替身模擬 Kubernetes API。

## 驗收步驟

1. **Workspace 與離線 E2E（AC2）**。執行以下兩個指令，記錄各自的 exit code。兩者應為 0。Cargo 應顯示 77 個測試通過，包含 33 個 controller 測試；離線 E2E 應以 `offline: exit 0` 結束，RBAC 測試替身應報告核對 173 項。矩陣包含一般已登入身分可讀詳情、controller 可維護詳情的檢查。

    ```sh
    cargo test --offline --locked --workspace
    tests/e2e/run.sh offline
    ```

2. **同步狀態及故障隔離（AC33）**。執行下列測試，確認兩者皆通過並核對斷言。正常索引發布 template 與詳情，重新同步起始時 `Syncing=True` 且保留既有 Ready，完成後 `Syncing=False`。404 時 reason 為 `DownloadFailed`，無效 YAML 時為 `InvalidIndex`，兩種情況的 template、詳情與上次同步時間皆保留。有壞項目的測試應出現 `SyncIncomplete`，`web` 舊資料保留，同來源的 `other` 更新到 2.0.0 並剪除舊版。[同步測試](../../../../crates/platform-controller/src/reconcilers/catalog.rs#L3012)

    ```sh
    cargo test --offline --locked -p platform-controller catalog_source_publishes_pinned_templates_and_is_idempotent
    cargo test --offline --locked -p platform-controller catalog_source_keeps_last_good_details_and_prunes_only_healthy_charts
    ```

3. **大量版本與 release 引用（AC34）**。第一個測試打亂 6,000 個版本，同步後應有 `1.0.5990` 至 `1.0.5999`，加上 `team-a` release 引用的 `1.0.0`，合計 11 個 template。舊 release 的 Helm 渲染結果仍含 `color: blue`。解除引用再同步應只剩最新 10 個。第二個測試在 archive 下載期間建立 `team-b` release，剪枝前重新查詢應保留其 template，解除引用再同步才移除該 chart 的最後一份 template 與詳情。兩個測試皆應 exit 0。[版本與引用測試](../../../../crates/platform-controller/src/reconcilers/catalog.rs#L3516)

    ```sh
    cargo test --offline --locked -p platform-controller catalog_source_selects_latest_ten_from_6000_and_renders_referenced_version
    cargo test --offline --locked -p platform-controller catalog_source_backfills_details_and_rechecks_releases_before_pruning
    ```

4. **詳情資料與 UTF-8（AC31 後端）**。檢查 CatalogTemplate 的 `spec` schema，README、`readmeTruncated` 與 `defaultValues` 欄位應只出現在 CatalogChartDetail，`valuesSchema` 繼續用於 template 表單。執行下列兩個測試，應通過舊 JSON 往返、200 KiB README 截斷到 ≤ 131,072 bytes 且標記截斷、128 KiB 邊界、預設 values 保留註解及過大時省略的斷言。第 2 條 fixture 也核對實際發布的詳情旗標與 template 輸出。[Template CRD](../../../../deploy/crds/catalog.akuma.io_catalogtemplates.yaml) · [Detail CRD](../../../../deploy/crds/catalog.akuma.io_catalogchartdetails.yaml)

    ```sh
    cargo test --offline --locked -p platform-api-types catalog_metadata_is_optional_and_content_is_separate
    cargo test --offline --locked -p platform-controller catalog_source_extracts_bounded_utf8_details
    ```

5. **CRD 產生與相依檔（AC3）**。用暫存目錄生成整組 CRD，再比對兩份部署副本。以下子 shell 的結束碼應為 0，三組 diff 都應無輸出。僅在暫存目錄產生 CRD，子 shell 結束即移除該目錄。Cargo 可能更新本機建置快取。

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

## 升級與驗證範圍

- 既有環境須先套用新版 CRD，再執行 Helm 升級。Helm 升級會略過 `crds/` 的更新。以上驗收步驟使用本機環境。
- 有引用的舊版 template 會保留，重新渲染仍需來源提供相符的 archive。最終列出 release 與刪除之間仍有核可計畫所列的競爭窗口。
- 公開遠端 repo、實機 Kubernetes 及 Console 詳情畫面未納入本輪驗收。Console 串接由 task-108 接續。

## 驗收紀錄

Owner 在 ACCEPT 階段把各條指令、實際輸出與判定寫入 `04-testing/evidence/task-107-owner-acceptance-round-1.md`。[三關狀態](../03-approval/sign-off.md)
