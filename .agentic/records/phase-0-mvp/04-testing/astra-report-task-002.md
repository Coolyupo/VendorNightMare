# task-002 實作測試報告

2026-12-28 · phase-0-mvp · Implementer astra · run 0004 · plan v1

接手 HEAD 為 `1cfdcc8f95202b406a1723915915157899a3e2a0`，初始工作區乾淨。brief 的產品基線為 `e5441ba4088cf2c013d23c1025ba0e6990b2afe5`。

| 產品變更 | 內容 |
| --- | --- |
| `crates/platform-apiserver/` | serve、bootstrap-certs、TLS、requestheader、SAR、discovery、OpenAPI v3、三個資源、測試、mock server 與驗證腳本 |
| `deploy/helm/platform-suite/templates/apiserver/` | Deployment、Service、三個 APIService、ServiceAccount 與 RBAC 取代 placeholder |
| `Cargo.lock` | 差異限於 platform-apiserver 的直接依賴清單，套件版本皆沿用既有鎖定值 |

## 測試結果

在專案根目錄執行。Rust 指令使用 `PATH="$HOME/.cargo/bin:$PATH"`、`CARGO_TARGET_DIR=/tmp/akuma-target`。下表為最終版本的實測。

| 指令 | Exit code | 觀察結果 |
| --- | ---: | --- |
| `cargo fmt --check` | 0 | 格式通過 |
| `cargo clippy --workspace --all-targets --locked --offline -- -D warnings` | 0 | 全工作區與 example 通過 |
| `cargo test --workspace --locked --offline` | 0 | 共 28 項通過，api-types 8、apiserver 5、common 15 |
| `bash crates/platform-apiserver/scripts/offline-acceptance.sh` | 0 | 5 組 TLS/HTTP 測試通過。TCP/curl 分支由 socket 權限探測明確略過 |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted，0 failed |
| `helm template platform-suite deploy/helm/platform-suite -n platform-system` | 0 | 成功渲染 |
| `python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | 三個 APIService、self-service verbs、Secret 授權與關閉 apiserver 後的渲染比對通過 |
| `cargo build --example mock_server -p platform-apiserver --offline --locked` | 0 | 產出 mock_server |
| `cargo run --locked --offline -p platform-apiserver -- --help` | 0 | 顯示 serve、bootstrap-certs、8443 與 8081 |
| `git diff --check` | 0 | 通過 |

## 離線證據

- P1。未帶 client cert，兩個 probe 均為 200，帶使用者標頭存取 API 或 OpenAPI 為 401。不同 CA 的握手失敗。未核可 CN、缺少使用者標頭均為 401；核可 proxy 讀取 discovery 成功。缺少設定時 readiness 為 503，API 為 401。SAR 後端錯誤回 500。
- P2。alice 的 Table 只有 team-a，讀 team-b 為 404。未加 akuma 前綴的群組得到空清單，具備 list namespaces 的呼叫者看到兩個 namespace。watch=true 為 405，兩種 selector 為 400。
- P3。alice 建立 project 為 403，租戶 admin 為 201，重複為 409。驗證儲存的 namespace 具有租戶與 baseline 標籤，dryRun=All 保留原狀。
- P4。alice 更新 theme 後 GET 回 dark。偽造 username 或 metadata.name 均為 400，測試比對後端內容保持原狀。
- P5。自助缺少或填錯 currentPassword 為 403，正確為 201。alice 改 bob 或不存在的他人均為 403。iam-admin 對 bob 的具名 update users SAR 通過後請求為 201。以 verify_password 驗證新 Secret，檢查回應未含測試密碼。以預設 info 設定執行，`! rg -q 'new-test-value|currentPassword|newPassword' /tmp/0004-accept-final.log` 為 0。
- P6、P7。渲染結果中 apiserver 的 Secret 授權限 akuma-credentials 內 get/create/patch。格式、lint 與 workspace 測試結果見上表。

測試以 kube-rs Client 的 HTTP transport 作為 mock 邊界，讓正式 SAR、讀寫、序列化和錯誤處理路徑都參與測試。TLS 交握與 HTTP 使用正式 server，以 Tokio duplex 連線。第一次大型請求測試停在測試端寫入，調整測試緩衝區並 flush 後，重跑確認 64 KiB 超限請求回 413。

## 未執行

沙箱建立 loopback socket 回 EPERM，故未執行 TCP/curl 段。實機 K8s 1.37 安裝、bootstrap-certs 寫入、三個 APIService 的 Available 狀態與 kubectl impersonation 均未實測。依 Owner 於 run 0003 的決定，AC1、AC2 的實機部分由 task-007 補驗。
