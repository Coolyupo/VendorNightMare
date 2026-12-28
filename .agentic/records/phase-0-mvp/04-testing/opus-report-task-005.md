# task-005 實作測試報告

Implementer opus · run 0037 · 核可 plan v1 · 第一輪 · 接手 HEAD `af613610d1bda315abc8f6ac185ea2313838cbb9`

## 實作內容

- `reconcilers/catalog.rs`：`CatalogSource` 同步與 `CatalogRelease` 部署、修剪、清理。測試依核可的檔案範圍放在同一檔案內。
- `main.rs`：task-006 尚未交付，依 run 0036 的 Owner 核可建立最小啟動入口，只啟動 Catalog reconciler。
- `templates/catalog/`：`rbac.yaml` 與不會渲染的說明 `_usage.tpl`，取代原本的 placeholder。controller SA 約定為 `platform-system/platform-controller`。
- `web/src/features/catalog/`、`Console.tsx`、`Sidebar.tsx`：Catalog 頁面與 `/catalog` 導航。
- 沒有新增下載的 crate。快取沒有 flate2 / tar，因此 gzip 與 tar 讀取為自行實作，只在記憶體中進行，並設大小上限。

## 測試結果

Rust 使用 `PATH="$HOME/.cargo/bin:$PATH"` 與暫存目錄中的 `CARGO_TARGET_DIR`；npm 於 `web/` 執行。Rust 測試需要 `helm`（PATH 或 `AKUMA_HELM_BIN`），本機為 v4.3.2，與映像固定版本相同。

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `cargo test --offline --locked -p platform-controller catalog_source` | 0 | 5 passed |
| `cargo test --offline --locked -p platform-controller catalog_release` | 0 | 8 passed |
| `cargo test --offline --locked --workspace` | 0 | 55 passed（api-types 8、apiserver 6、common 15、controller 13、gateway 13） |
| `cargo clippy --offline --locked -p platform-controller --all-targets -- -D warnings` | 0 | 無警告 |
| `cargo fmt --all -- --check` | 0 | 通過 |
| `npm test` | 0 | 7 檔案、23 項通過，其中 Catalog 9 項 |
| `npm run typecheck`、`npm run lint` | 0 | 通過 |
| `npm run build` | 0 | 成功，仍有既有的大型 chunk 提示 |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted, 0 failed |
| 暫存 Python 腳本，解析 `helm template` 輸出 | 0 | 三類權限主體與範圍正確；impersonate 只限 `akuma-catalog-deployer`；`controller.enabled=false` 時不產生 controller 權限；Secret 只授權指定名稱，並拒絕 `user-*` |
| 以指向空埠的 kubeconfig 啟動 controller，3 秒後送 SIGTERM | 0 | 連線失敗時持續重試，收到訊號後 20 秒內結束 |
| `git diff --check` | 0 | 通過（不涵蓋未追蹤的新檔） |

Rust 測試使用真實的 `helm package` / `helm template` 與 loopback HTTP repo；Kubernetes API 是測試內的模擬實作，會記錄 impersonation 標頭並模擬 deployer 的 RBAC 拒絕。

## 驗收條件對照

- **AC1**：兩版本各產生唯一 template，含 digest 與 schema；重跑不重抓、不重寫；digest 錯誤與下載失敗會寫入 condition，且保留既有 template；認證不會隨跨 origin 重新導向送出。
- **AC2**：SSA、修剪、刪除都帶 deployer 身分；升級後清單收斂；第二個物件套用失敗或最後的 status 寫入失敗時，重試與刪除都不留孤兒。
- **AC3（模擬）**：ClusterRole、CRD、跨 namespace 物件均為 `Failed/Forbidden`，同 chart 的合法物件也沒有寫入；即使 deployer 權限被誤放大，仍會拒絕。
- **AC4**：schema 表單與 YAML 建立、升級、刪除、切換 Project、唯讀隱藏操作、伺服器拒絕訊息。

## 測試中發現並修正

- API server 從未連上時，SIGTERM 後行程不會結束；已加上 20 秒期限。
- schema 只有 `properties`、沒有 `type` 時被誤判為表單不支援；已修正。

## 未執行

- **驗收卡草案第 3 項（實機隔離）與 `kubectl auth can-i`**：沒有提供測試叢集，task-006 的 deployer SA / RoleBinding 也還沒交付，依 run 0036 留待 task-007。本機 kubeconfig 有一個既有叢集的 admin context，不在 brief 內，因此沒有連線。
- 真實瀏覽器操作、HTTPS repo 連線、controller 映像建置均未執行。
