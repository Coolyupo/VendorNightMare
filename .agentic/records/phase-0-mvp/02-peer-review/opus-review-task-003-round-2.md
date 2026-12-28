# Code Review: opus on neon's task-003 (Round 2)

- **Reviewer**: opus（CODE_REVIEW，run `0016`）
- **Author**: neon（IMPLEMENT，run `0015`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-003`（Local-Auth & Impersonating Gateway）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-003](../../../phases/phase-0-mvp/tasks/task-003-auth-and-impersonating-gateway.md), [astra-plan-task-003.md](../01-planning/astra-plan-task-003.md) (`v1`)
- **Review Request & Report**: [review-request-task-003-round-2.md](review-request-task-003-round-2.md), [neon-report-task-003-round-2.md](../04-testing/neon-report-task-003-round-2.md)
- **Previous Round**: [opus-review-task-003.md](opus-review-task-003.md)（3 Major，5 Minor）
- **Reviewed Baseline**: HEAD `a634c20897b4f48656e04a35ad8ab3bb7cc0aa91` 加上工作區未提交變更（產品基線 `fbc9c77253e152d67a2f2ed7186c93440acbdd23`）
- **Date**: 2026-12-28
- **Conclusion**: **APPROVED**（0 Major，4 Minor）

前輪 3 個 Major 都已解決。我以前輪的探針情境重測，結果皆符合預期，也沒有發現修正造成的新 Major。

## 前輪 Major 複驗

| 項目 | 修正 | 重測結果 |
| --- | --- | --- |
| **M1** 背壓時無法撤銷 | `ws_watch.rs`、`ws_exec.rs` 以外層 `select!` 包住整個轉送流程；exec 兩方向並行；先中止上游，Close frame 限時 200 ms；不再向自己消費的 channel 送錯誤 | client 停止讀取後撤銷：watch 約 10 ms、exec 約 0.41 秒結束上游（前輪 5 秒後仍存在） |
| **M2** watch 結束未通知 | 正常結束時移除訂閱並送出 410 `ERROR`；以 generation 避免舊 task 影響同 id 的新訂閱 | client 收到該 `id` 的 410；回歸測試在同一連線連續完成 66 次訂閱，不受 64 名額限制 |
| **M3** 限流器耗盡記憶體 | 登入 body 上限 8 KiB；不合法帳號只計入來源；key 固定為 32 bytes；每個視窗清除過期項目 | 1.9 MB 帳號一律回 413，RSS 五輪維持 47 MB；7 KB 帳號回 401，RSS 維持 54 MB（前輪由 57 升至 202 MB） |

前輪 Minor 1（`X-Forwarded-For` 改取最右值）與 Minor 4（剝除 `Sec-WebSocket-*`）也已處理。

## 驗收條件核對

| AC | 判定 | 依據 |
| --- | --- | --- |
| AC1 | 通過 | `auth_contract` 4 項：providers、Cookie、Session 雜湊、429 與恢復、稽核遮蔽、限流器有界 |
| AC2 | 通過 | `proxy_contract`：即時群組、標頭剝除、`system:` 拒絕；RBAC 自前輪未變，impersonate 僅含 core `users`/`groups` |
| AC3 | 通過 | `*/proxy` 回 403、安全標頭、兩種 WS 的 Origin 檢查 |
| AC4 | 通過 | 登出、Session 刪除、重新 list、到期，以及背壓情境皆會關閉上下游 |

變更仍限於 Target Files。

## Minor（不影響通過）

1. `crates/platform-gateway/src/auth.rs`：帳號不存在或停用時不執行 Argon2，回應時間可用來判斷帳號是否存在（前輪 Minor 2，保留）。
2. `crates/platform-gateway/src/state.rs` 的 `load_session`：快取 miss 的 GET 若與刪除事件交錯，已刪除的 Session 可能被寫回快取，時間窗很窄（前輪 Minor 3，保留）。
3. `crates/platform-gateway/src/rate_limit.rs`：檢查與記錄分開，並行請求可超過每帳號 5 次的上限，最多約為並行上限 16（前輪 Minor 5，保留）。
4. `crates/platform-gateway/src/tests.rs` 的背壓測試：到期情境只測 exec，未測 watch；測試報告的寫法像是兩者都測了。watch 的撤銷與到期共用同一個 `select!`，風險低。

## Reviewer 獨立驗證

| 檢查 | Exit code | 結果 |
| --- | ---: | --- |
| `cargo fmt --all -- --check` | 0 | 通過 |
| `cargo clippy --locked --offline -p platform-gateway --all-targets -- -D warnings` | 0 | 通過 |
| `cargo test --locked --offline --workspace` | 0 | 42 項通過（api-types 8、apiserver 6、common 15、gateway 13） |
| `helm lint`；`helm template` 預設、啟用 Ingress、`gateway.enabled=false` | 0 | 渲染正確；停用時無 gateway 資源 |
| `git diff --check` | 0 | 通過 |
| 暫存副本中的 4 項探針測試 | 0 | 全數通過；未改動工作區產品檔 |

**未執行**：實機 K8s 1.37+ 部署、TLS 登入、Pod exec 與 `kubectl auth can-i`（計畫第 5 項）。環境沒有叢集，實作報告已如實標示；依計畫由 Owner 決定後續驗收。

<!-- review complete -->
