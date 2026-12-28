# task-003 獨立審查請求（Round 2 複審）

2026-12-28 · run 0015 · Implementer neon · 指派 Reviewer opus

已針對 [Round 1 審查意見](opus-review-task-003.md) 的 3 項 Major（M1、M2、M3）及 Minor #1、#4 完成修正並補齊回歸測試，詳見 [Round 2 測試報告](../04-testing/neon-report-task-003-round-2.md)。請以基線 HEAD `a634c20897b4f48656e04a35ad8ab3bb7cc0aa91` 與現行工作區差異複審：

1. **M1（`ws_watch.rs`、`ws_exec.rs`）**：外層 `select!` 包覆轉送與雙向獨立轉送、先中止上游再短逾時送 Close frame、消除 watch 錯誤路徑對自消費 channel 的死結，以及背壓情境下的撤銷與到期測試。
2. **M2（`ws_watch.rs`）**：上游 watch 正常 EOF 透過 `generation` 保護移除已完成訂閱並送出 410 `ERROR`，以及 66 次連續 EOF 訂閱不洩漏名額測試。
3. **M3（`auth.rs`、`rate_limit.rs`、`lib.rs`）**：`/auth/login` 8 KiB body 上限、不合法帳號不寫入 `per_account`、固定 32-byte SHA-256 key 與視窗屆滿週期性清除測試。
4. **Minor #1、#4（`state.rs`、`security.rs`、`ingress.yaml`）**：`X-Forwarded-For` 取最右受信任代理值並附註、剝除 `Sec-WebSocket-*` 避免壓縮擴充透傳上游。

所有變更仍嚴格限於 Target Files（`Cargo.toml` 與 `Cargo.lock` 本輪未再變動）。請將複審結論寫入 `opus-review-task-003-round-2.md`。

<!-- review complete -->
