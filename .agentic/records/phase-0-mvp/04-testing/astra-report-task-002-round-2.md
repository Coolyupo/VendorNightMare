# task-002 第二輪實作測試

2026-12-28，Implementer astra，run 0006。接手 HEAD 為 `1cfdcc8`，工作區已包含第一輪實作與審查紀錄。

| 第一輪意見 | 處理與證據 |
| --- | --- |
| M1 | 在 authn.rs 拆開 proxy 驗證與 caller 解析，lib.rs 的 discovery、OpenAPI、資源與 fallback 共用外層憑證檢查，資源另外要求 caller。真實 TLS 測得合法 proxy 無使用者標頭時，discovery 與 OpenAPI 回 200，projects 與 me 回 401，兩類請求均未送 SAR。原有錯誤 CA、錯誤 CN、無憑證與正常授權測試通過。 |
| m1 | ConfigMap fixture 使用混合大小寫的標頭名稱，通過 caller、群組、UID、extra 的既有整合測試。 |
| m2 | 新增停用帳號以正確舊密碼自助改密碼測試，回 403，後端物件與 Secret 均與請求前相同。 |
| m3 | 保留原 hyper-util 依賴宣告。workspace 啟用 full，本 crate 只需現有的 server-auto、tokio、service features。 |

從 repo 根目錄執行，Cargo 使用 `CARGO_TARGET_DIR=/tmp/akuma-target`。

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `cargo fmt --check` | 0 | 通過 |
| `cargo clippy --workspace --all-targets --locked --offline -- -D warnings` | 0 | 通過 |
| `cargo test --workspace --locked --offline` | 0 | 29 項通過（8 + 6 + 15） |
| `bash crates/platform-apiserver/scripts/offline-acceptance.sh` | 0 | 6 組 TLS/HTTP duplex 測試通過；沙箱禁止 loopback，腳本略過 TCP/curl |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted，0 failed |
| `python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | Helm 渲染、三個 APIService、RBAC 與停用設定檢查通過 |

實機 APIService Available 與 kubectl impersonation 依 Owner 決定留待 task-007。本輪產品差異集中於 apiserver 的 src/authn.rs、src/lib.rs、tests/offline.rs 與 tests/support/mod.rs。
