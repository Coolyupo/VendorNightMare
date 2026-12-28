# Code Review: opus on neon's task-003 (Round 1)

- **Reviewer**: opus（CODE_REVIEW，run `0014`）
- **Author**: neon（IMPLEMENT，run `0013`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-003`（Local-Auth & Impersonating Gateway）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-003](../../../phases/phase-0-mvp/tasks/task-003-auth-and-impersonating-gateway.md), [astra-plan-task-003.md](../01-planning/astra-plan-task-003.md) (`v1`)
- **Review Request & Report**: [review-request-task-003.md](review-request-task-003.md), [neon-report-task-003.md](../04-testing/neon-report-task-003.md)
- **Reviewed Baseline**: HEAD `a634c20897b4f48656e04a35ad8ab3bb7cc0aa91` 加上工作區未提交變更（產品基線 `fbc9c77253e152d67a2f2ed7186c93440acbdd23`）
- **Date**: 2026-12-28
- **Conclusion**: **REQUEST_CHANGES**（3 Major，5 Minor）

認證、impersonation、路徑防護與 RBAC 的設計符合契約。退回原因是三個以探針測試重現的問題，修正範圍都很小，且都在 Target Files 內。

## 驗收條件核對

| AC | 判定 | 說明 |
| --- | --- | --- |
| AC1 | 未通過 | providers、登入、Cookie、Session 雜湊、429、稽核皆正確；但限流器可被未登入者用來耗盡記憶體（**M3**） |
| AC2 | 通過 | 每請求解析群組、標頭剝除、`system:` 拒絕；ClusterRole 的 impersonate 僅含 core `users`/`groups` |
| AC3 | 通過 | `*/proxy`（含尾段、編碼、`watch` 前綴）阻擋、安全標頭、兩種 WS 的 Origin 檢查 |
| AC4 | 未通過 | 一般情況會關閉；client 停止讀取時，撤銷與到期都不生效（**M1**） |

變更僅限 Target Files；`Cargo.lock` 只增加 gateway 的直接相依，無版本變動。

## Major

### M1：連線背壓時，撤銷與到期都無法關閉 WebSocket（AC4、S7）

- **位置**：`crates/platform-gateway/src/ws_watch.rs:147-153`、`crates/platform-gateway/src/ws_exec.rs:235-305`；收尾亦同：`ws_watch.rs:254-262`、`ws_exec.rs:309-326`
- **原因**：`select!` 選中分支後，在分支內 `await` 送出訊息。對端不讀取時，送出會一直等待，迴圈不再輪詢 `revoke_rx` 與到期計時器。
- **影響**：被停用的使用者只要讓 client 停止讀取（休眠或斷線未送 FIN 的電腦也會如此），上游 watch 與 `pods/exec` 就會繼續存在，登出卻已回 204。`revoke_session` 已先移除登記，因此也無法再次撤銷。exec 雙向都有大量資料時，同一個迴圈也可能互相等待而卡死。
- **重現**：client 訂閱後不讀取，上游送 20 筆 20 KB 事件，再呼叫 `revoke_session`；5 秒後上游 watch 仍為 1。exec 送出 8 KB frame 而不讀回應，撤銷 5 秒後上游 exec 仍為 1。既有測試的 client 都沒有積壓資料，所以沒有發現。
- **建議**：讓撤銷與到期涵蓋整個轉送流程，例如以外層 `select!` 包住整個轉送 future，觸發時直接丟棄它，並先中止上游。exec 兩個方向分開轉送。送 Close frame 要設短逾時，逾時即丟棄 socket。watch 迴圈內的 `send_watch_error(&event_tx, …)` 會等待自己消費的 channel，滿載時會自我死結，應一併改為直接寫出或 `try_send`。請補上兩種 WS 在停止讀取時的撤銷測試。

### M2：上游 watch 正常結束時，client 完全不會收到通知

- **位置**：`crates/platform-gateway/src/ws_watch.rs:356-363`（清理見 `:219-222`）
- **原因**：上游 body 正常結束時，`run_upstream_watch` 直接返回，不送訊息，也不重連。
- **影響**：kube-apiserver 會定期正常結束 watch（預設約 30～60 分鐘），Session 則為 8 小時。時間一到，`/ws/watch` 仍顯示連線，但該訂閱不再有事件，主控台會一直顯示過期資料，client 也無從得知要重新訂閱。已結束的訂閱還留在 `subscriptions`，持續占用 64 個名額。
- **重現**：訂閱後結束上游串流，client 等待 3 秒沒有收到任何訊息，上游呼叫數維持 1。
- **建議**：正常結束時送出該 `id` 的 `ERROR` 事件（例如 Status code 410 或 504，訊息說明 watch 已結束），讓 client 重新 list 並訂閱；或由 gateway 以最後的 `resourceVersion` 重連。同時移除已結束的訂閱，並補測試。

### M3：未登入者可藉登入限流器耗盡記憶體（S5）

- **位置**：`crates/platform-gateway/src/auth.rs:113`、`auth.rs:149-152`；`crates/platform-gateway/src/rate_limit.rs:61-69`
- **原因**：帳號字串在格式檢查前就作為限流 key，長度只受 Axum 預設 2 MB body 上限限制。格式不合法時，仍把整個字串存入。過期項目只在該 key 再被查詢，或表格達 10,000 筆時才清除。
- **影響**：單一來源每分鐘可留下 20 筆、約 38 MB，視窗過期後也不釋放；理論上限約 20 GB。Deployment 未設記憶體上限，可導致 gateway 或節點 OOM。計畫要求限流「有界、具過期時間」，此處只限制了筆數。
- **重現**：每輪送 20 次 1.9 MB 帳號的登入，並把時鐘推進 61 秒。五輪後 RSS 依序為 57、94、130、166、202 MB，全部回 401。
- **建議**：不合法的帳號不寫入帳號表，只計入來源；或改用固定長度雜湊作 key。登入 body 設小上限（例如 8 KB），來源 key 也限制長度，並定期清除過期項目。請補測試。

## Minor（不影響通過）

1. `crates/platform-gateway/src/state.rs:93-101`：採用 `X-Forwarded-For` 最左值。ingress-nginx 預設會覆寫此標頭；但若前方代理採附加方式，client 就能偽造來源，繞過來源限流並污染稽核。建議改取受信任代理寫入的值，或在 `ingress.yaml` 註明前提。
2. `crates/platform-gateway/src/auth.rs:182-210`：帳號不存在或停用時不執行 Argon2，回應時間可用來判斷帳號是否存在。可對固定假雜湊做一次驗證。
3. `crates/platform-gateway/src/state.rs:187-199`：快取 miss 的 GET 若與 Session 刪除事件交錯，已刪除的 Session 可能被寫回快取，直到到期或重新 list。時間窗很窄。
4. `crates/platform-gateway/src/security.rs:427-438`：exec 會把瀏覽器的 `Sec-WebSocket-Extensions` 轉給上游，但 gateway 端未支援壓縮。若上游接受該擴充，frame 將無法解析。建議剝除。
5. `crates/platform-gateway/src/rate_limit.rs:142-159`：檢查與記錄分開，並行請求可超過每帳號 5 次，最多約為並行上限 16。

## Reviewer 獨立驗證

| 檢查 | Exit code | 結果 |
| --- | ---: | --- |
| `cargo fmt --all -- --check` | 0 | 通過 |
| `cargo clippy --locked --offline -p platform-gateway --all-targets -- -D warnings` | 0 | 通過 |
| `cargo test --locked --offline --workspace` | 0 | 全數通過，其中 gateway 10 項（三組 contract 測試皆在內） |
| `helm lint`；`helm template` 預設、啟用 Ingress、`gateway.enabled=false` | 0 | 渲染正確；停用時無 gateway 資源 |
| `git diff --check` | 0 | 通過 |
| 暫存副本中的 4 項探針測試 | 非 0 | M1 兩項與 M2 一項斷言失敗；M3 一項為 RSS 量測。未改動工作區產品檔 |

**未執行**：實機 K8s 1.37+ 部署、TLS 登入、Pod exec 與 `kubectl auth can-i`（計畫第 5 項）。實作報告已如實標示未執行，由 Owner 決定後續；本次不列為 Major。M2 所述的 apiserver 逾時行為依 Kubernetes 預設值，並未在實機觀察。

<!-- review complete -->
