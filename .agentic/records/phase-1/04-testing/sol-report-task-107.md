# 測試報告 · task-107 Catalog 後端同步與資料

- Implementer sol，run 0126，第 1 輪，2026-12-31。
- 接手 HEAD 為 `b4b791c755a6ef215bf11656a993dfa22f376366`，工作區乾淨。用 `2eee19ad4a2c62166d196a6ade48a362f9a23dac` 比對相依、Console 與 gateway 模板。
- `git diff --name-only HEAD` 與 `git ls-files --others --exclude-standard` 核對本輪產品與測試差異為 11 個 Target Files。另交付本報告及審查請求。[檔案清單](../02-peer-review/review-request-task-107.md)

## 實測結果

| 執行目錄 | 指令 | Exit code | 觀察 |
| --- | --- | --- | --- |
| repo 根目錄 | `cargo fmt --all -- --check` | 0 | 接手基線與交付版本均通過 |
| repo 根目錄 | `cargo clippy --offline --locked --workspace --all-targets` | 0 | 交付版本無警告 |
| repo 根目錄 | `cargo test --offline --locked --workspace` | 0 | 77 個測試通過，含 33 個 controller 測試 |
| repo 根目錄 | `tests/e2e/run.sh offline` | 0 | 語法、chart、靜態 RBAC、RBAC 測試替身、guards 與 client 通過。RBAC 測試替身共核對 173 項。 |
| repo 根目錄 | `python3 crates/platform-controller/scripts/check-chart.py` | 0 | Helm Deployment、最小權限 RBAC、VAP／VAPB、停用 controller 情境通過 |
| repo 根目錄 | `CARGO_NET_OFFLINE=true CARGO_TARGET_DIR="$PWD/target" bash deploy/dev/dev-setup.sh crdgen` | 0 | 兩處 CRD 由同一產生器更新 |
| repo 根目錄 | `cargo run --offline --locked -q -p platform-api-types --bin crdgen -- --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds` | 0 | 兩處內容均與產生結果相符 |
| repo 根目錄 | `diff -r deploy/crds deploy/helm/platform-suite/crds` | 0 | 兩處 CRD 完全一致 |
| repo 根目錄 | `git diff --exit-code 2eee19a -- Cargo.toml Cargo.lock 'crates/*/Cargo.toml' web/ deploy/helm/platform-suite/templates/gateway/` | 0 | 相依、鎖檔、Console 與 gateway 模板無差異 |
| repo 根目錄 | `bash -n deploy/dev/dev-setup.sh`、`git diff --check` | 0 | 腳本語法與差異格式通過 |

## 驗收條件證據

- **AC31 後端**。API 型別測試確認 metadata 欄位選填，舊 JSON 可原樣往返，template schema 沒有 README 或預設 values 欄位。以真實 Helm 打包的 200 KiB 多位元組 README 測試截斷；詳情內容維持有效 UTF-8 且 ≤ 131,072 bytes，標記 `readmeTruncated`。另覆蓋 128 KiB 邊界、無效 README 位元組、巢狀文件、預設 values 註解與過大省略。
- **AC33**。loopback repo 的正常索引發布 template 和 detail。404、無效 YAML 均更新失敗原因並保留先前物件及上次同步時間。部分損毀時回報 `SyncIncomplete`，狀態訊息指出壞項目，健康 chart 可發布新版及剪除舊版。相同索引重新同步只要求 index，既有 template 缺少詳情時下載一次補齊。測試檢查前後 Syncing 狀態及 Ready 在重新同步開始時仍在。
- **AC34**。打亂的 6,000 版索引同步成功，留下最新 10 版與一個 release 使用中的舊版。以完整索引重新渲染該 release 成功；解除引用再同步後剩 10 版。另以暫停 archive 請求的 fixture 複驗同步中新增的跨 namespace release，在刪除前重新查詢並保護其 template。chart 無剩餘 template 時清除詳情。
- **AC2／AC3**。workspace、離線 E2E、CRD 產生及比對全數通過。權限矩陣允許已登入身分讀取詳情並限制寫入，controller 可維護詳情。

## 範圍與限制

- 本輪使用測試替身和本機 Helm repo。未執行實際 Kubernetes 叢集測試或公開 Helm repo 同步，Console 串接由 task-108 接續。
- 既有環境需先套用更新的 CRD，再執行 Helm 升級。已保留的舊 template 仍需要來源提供對應 archive 才能重新渲染。
- 剪枝前會重新列出 release。在最後一次查詢與刪除之間新建立的引用，仍存在計畫列明的競爭窗口。

[核可計畫 v1](../01-planning/opus-plan-task-107.md) · [三關狀態](../03-approval/sign-off.md)
