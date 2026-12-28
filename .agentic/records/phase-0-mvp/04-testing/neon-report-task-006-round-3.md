# task-006 實作測試報告（Round 3）

2026-12-28 · phase-0-mvp · Implementer neon · run 0048 · plan v1

- **接手 HEAD**：`aa4637a4bf85b2851a2e7d57142250a1077d69d9`
- **產品基線（`base_commit`）**：`50e558f543c283146311a55b2160d834e70d4b64`
- **前輪審查紀錄**：[astra-review-task-006-round-2.md](../02-peer-review/astra-review-task-006-round-2.md)（1 OPEN Major，0 Minor）

## 逐條處理方式（對應 Round 2 Review）

1. **P5 Major — Lease 成功回應延遲導致下次續約步退期限延後、可能出現雙 leader**
   - **`crates/platform-controller/src/leader.rs` & `main.rs`**：
     - `acquire()` 改為在送出勝出的 `create`／`replace` RPC **前** 擷取本機單調時間 `attempt_start = Instant::now()` 並回傳 `(Lease, Instant)`，由 `main.rs` 傳入 `spawn_renew_loop` 作為初始 `last_renewed`。
     - `spawn_renew_loop()` 每次送出續約 `api.replace(...)` 前先記錄 `attempt_start = Instant::now()`；收到成功回應時設定 `last_renewed = attempt_start`（而非回應抵達時的 `Instant::now()`）。因伺服器提交必不早於 `attempt_start`，備援副本不可能在 `attempt_start + 15s` 前接管，而原 leader 必於 `attempt_start + 10s` 前步退，徹底消除回應延遲造成的重疊寫入視窗。
   - **回歸測試**：`testing::leader_election_anchors_deadline_to_send_time_on_delayed_success_response`（於 `start_paused = true` 虛擬時間模擬 `pod-a` 第 2 秒送出首次續約寫入成功但回應延遲 7 秒於第 9 秒抵達、`pod-b` 於第 2～3 秒看到更新、第 11 秒第二次續約卡住不寫入；驗證 `pod-a` 於第 12 秒即步退且 `pod-b` 尚未接手，零重疊，並於超過第 18 秒後由 `pod-b` 順利接管）。

## 覆測結果

於專案根目錄 `/mnt/g/VendorNightmare` 執行；Rust 指令使用 `PATH="$HOME/.cargo/bin:$PATH"`、`CARGO_TARGET_DIR=/tmp/akuma-target`。

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `cargo fmt --check` | 0 | 通過 |
| `cargo clippy --workspace --all-targets --locked --offline -- -D warnings` | 0 | 全工作區 0 warning、0 error |
| `cargo test --locked --offline -p platform-controller testing::` | 0 | 14 passed, 0 failed（含新增延遲成功回應錨定送出時間回歸測試） |
| `cargo test --workspace --locked --offline` | 0 | 全工作區 69 passed, 0 failed（`platform-api-types` 8、`platform-apiserver` 6、`platform-common` 15、`platform-controller` 27（Catalog 13 + task-006 14）、`platform-gateway` 13） |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | `1 chart(s) linted, 0 chart(s) failed` |
| `python3 crates/platform-controller/scripts/check-chart.py` | 0 | `Controller Deployment, least-privilege RBAC, VAP/VAPB, and controller.enabled=false verified` |
| `python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | `3 APIServices, self-service verbs, scoped Secret grants and disabled chart verified` |
| `git diff --check` | 0 | 通過 |

## 未執行項目

- **AC3（Pod Security 實機拒絕 `privileged` / `hostPath: /` Pod 與 `ValidatingAdmissionPolicy` CEL 實機求值）**：本環境無可用 Kubernetes 1.37+ 叢集，依 Owner 於 run `0043` 核可之計畫 `v1` 維持記為未執行，留待 `task-007` 補驗。
