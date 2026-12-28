# task-003 實作測試報告（Round 2）

2026-12-28 · phase-0-mvp · Implementer neon · run 0015 · plan v1

- **接手 HEAD**：`a634c20897b4f48656e04a35ad8ab3bb7cc0aa91`
- **產品基線（`base_commit`）**：`fbc9c77253e152d67a2f2ed7186c93440acbdd23`
- **前輪審查紀錄**：[opus-review-task-003.md](../02-peer-review/opus-review-task-003.md)（3 Major，5 Minor）

## 逐條處理方式（對應 Round 1 Review）

### Major（全數修正並補回歸測試）

1. **M1 — 連線背壓時撤銷與到期無法關閉 WebSocket（`ws_watch.rs`、`ws_exec.rs`）**
   - **`crates/platform-gateway/src/ws_watch.rs`**：將整個 watch 轉送迴圈 `run_watch_pump` 包入外層 `tokio::select!`，與 `revoke_rx`、`expiry_timer` 並行，觸發時立即取消阻塞中的 `ws_tx.send(...)`；新增 RAII `SubscriptionTable` 先行 `abort_all()` 中止所有上游 watch task，再以 200 ms 逾時送出 Close frame 並釋放 socket；同步修正錯誤通知改由 `ws_tx` 直接寫出，消除對自消費 channel `event_tx.send(...).await` 的潛在自我死結。
   - **`crates/platform-gateway/src/ws_exec.rs`**：拆分為 `forward_client_to_upstream` 與 `forward_upstream_to_client` 兩個獨立方向 future，與 `revoke_rx`、`expiry_timer` 放進同一外層 `tokio::select!` 並行執行，避免雙向背壓互卡或阻擋撤銷／到期；觸發時優先以 200 ms 逾時關閉並 drop 上游 `upstream_tx`/`upstream_rx`，再以 200 ms 逾時關閉並釋放 client socket。
   - **回歸測試**：`websocket_contract_revocation_and_expiry_under_client_backpressure`（client 訂閱 watch 後不讀取且上游灌入 25×24 KiB，以及 exec 送出 16×8 KiB 不讀取回應；分別觸發 logout 撤銷與時鐘到期，皆於 2 秒內中止上游並清零 `ws_registry`）。
2. **M2 — 上游 watch 正常結束未通知 client 且洩漏訂閱名額（`ws_watch.rs`）**
   - **`crates/platform-gateway/src/ws_watch.rs`**：為每筆訂閱加入單調遞增 `generation` 並引入 `WatchTaskMsg::Ended { id, generation, notify }`；當 `run_upstream_watch` 正常遇到串流 EOF（或錯誤）結束時，回報 `Ended`，由主迴圈比對 `generation` 後自 `SubscriptionTable` 移除該筆訂閱並送出 `ERROR`（Status `code: 410`, `reason: "Expired"`）通知 client 重新 list 並訂閱。
   - **回歸測試**：`websocket_contract_upstream_watch_normal_eof_notifies_client_and_frees_slot`（驗證正常 EOF 收到 410 `ERROR`，並於同一 WS 連線連續完成 66 次 EOF 訂閱不觸發 64 名額上限）。
3. **M3 — 未登入者可藉登入限流器耗盡記憶體（`auth.rs`、`rate_limit.rs`、`lib.rs`）**
   - **`crates/platform-gateway/src/auth.rs` & `lib.rs`**：`POST /auth/login` 設定 8 KiB body 上限（路由層 `DefaultBodyLimit::max(MAX_LOGIN_BODY_BYTES)` 搭配 handler 防禦性長度檢查，超限回 `413`）；僅針對符合 `validate_local_username` 的合法帳號寫入 `per_account`，不合法帳號只計入 `per_source`。
   - **`crates/platform-gateway/src/rate_limit.rs`**：`BucketTable` 改以 `ring::digest::SHA256` 固定 32-byte 雜湊作為 key，不再保存原始字串；新增週期性 `maybe_sweep(now)` 於視窗屆滿時清除所有過期項目並縮減過剩 HashMap 容量；來源 IP 亦截斷至最多 128 字元。
   - **回歸測試**：`auth_contract_rate_limiter_bounds_memory_body_size_and_sweeps_expired`（驗證 16 KiB 請求回 413 且零桶分配、不合法長帳號不寫入 `per_account` 仍受 `per_source` 429 限制、推進視窗後過期帳號桶被清除）。

### Minor（順手處理項目）

- **Minor #1**（`state.rs`、`ingress.yaml`）：啟用 `trust_proxy_headers` 時改取 `X-Forwarded-For` 最右側非空項目（受信任邊界代理寫入值，防 client 前置偽造），並於 `ingress.yaml` 註明前提。
- **Minor #4**（`security.rs`）：`should_strip_request_header` 額外剝除 `sec-websocket-*`（含 `Sec-WebSocket-Extensions`），避免瀏覽器 `permessage-deflate` 被轉發給上游；已於 `websocket_contract_revocation_and_expiry_under_client_backpressure` 驗證。
- **Minor #2 / #3 / #5**：屬非阻擋性質，保留既有設計避免額外複雜度。

## 覆測結果

於專案根目錄 `/mnt/g/VendorNightmare` 執行；Rust 指令使用 `PATH="$HOME/.cargo/bin:$PATH"`、`CARGO_TARGET_DIR=/tmp/akuma-target`。

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `cargo fmt --all -- --check` | 0 | 通過 |
| `cargo clippy --locked --offline -p platform-gateway --all-targets -- -D warnings` | 0 | 0 warning、0 error |
| `cargo test --locked --offline -p platform-gateway auth_contract` | 0 | 4 passed, 0 failed（含 M3 記憶體／body 上限／過期清除測試） |
| `cargo test --locked --offline -p platform-gateway proxy_contract` | 0 | 4 passed, 0 failed |
| `cargo test --locked --offline -p platform-gateway websocket_contract` | 0 | 5 passed, 0 failed（含 M1 雙 WS 背壓撤銷與到期、M2 正常 EOF 通知與 66 次名額釋放、Minor #4 剝除 `Sec-WebSocket-Extensions`） |
| `cargo test --locked --offline --workspace` | 0 | 全工作區 42 passed, 0 failed（`api-types` 8、`apiserver` 6、`common` 15、`gateway` 13） |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | `1 chart(s) linted, 0 chart(s) failed` |
| `helm template`（啟用 Ingress 與 `gateway.enabled=false`） | 0 | Ingress 渲染正常、停用時零 gateway 資源 |
| `git diff --check` | 0 | 通過 |

## 未執行項目

- **計畫驗收項 5（實機 K8s 1.37+ 叢集部署、TLS 登入、Pod exec、Session 刪除實測與 `kubectl auth can-i`）**：本執行環境仍無可用 Kubernetes 叢集，維持明列未執行。
