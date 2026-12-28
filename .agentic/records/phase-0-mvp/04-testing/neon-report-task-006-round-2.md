# task-006 實作測試報告（Round 2）

2026-12-28 · phase-0-mvp · Implementer neon · run 0046 · plan v1

- **接手 HEAD**：`aa4637a4bf85b2851a2e7d57142250a1077d69d9`
- **產品基線（`base_commit`）**：`50e558f543c283146311a55b2160d834e70d4b64`
- **前輪審查紀錄**：[astra-review-task-006.md](../02-peer-review/astra-review-task-006.md)（2 Major，0 Minor）

## 逐條處理方式（對應 Round 1 Review）

1. **Major 1 — Lease 續約請求卡住時，leader 超過 10 秒仍繼續工作（P5）**
   - **`crates/platform-controller/src/leader.rs`**：在 `spawn_renew_loop` 入口即同步記錄 `last_renewed = Instant::now()`，每輪計算絕對期限 `deadline = last_renewed + renew_deadline`，並以 `tokio::select!` 將進行中的 `api.replace(...)` RPC 與 `tokio::time::sleep_until(deadline)`、`stop_rx.changed()` 並行；一旦到達 `deadline` 立即取消卡住的 RPC 並通知 `lost_tx` 步退，避免超過 15 秒發生雙 leader。同時為 `release(...)` 加上 3 秒逾時上限，避免關閉階段因 API 異常卡死。
   - **回歸測試**：`testing::leader_election_steps_down_when_renew_rpc_hangs_past_deadline`（於 `start_paused = true` 虛擬時間對 `PUT /leases/platform-controller` 注入 30 秒延遲；驗證 9 秒尚未步退、到達 10 秒即取消 RPC 並觸發 `lost_rx`，早於 15 秒 `lease_duration`）。
2. **Major 2 — Namespace 改掛後，策略寫入失敗會保留舊租戶的存取權（AC2／P3）**
   - **`crates/platform-controller/src/reconcilers/namespace.rs`**：在 `reconcile_labeled_namespace` 偵測 `existing_ann != Some(tenant_name)`（改掛其他 Tenant）時，於更新 `tenancy.akuma.io/managed-by-tenant` 註解與寫入 PSA／NetworkPolicy **之前**，先行呼叫 `delete_member_role_bindings(client, &ns_name).await?` 撤銷舊租戶的三個成員 RoleBinding；撤權成功後才更新管理註解，並維持在 PSA 與 NetworkPolicy 就緒後才授予新租戶權限。
   - **回歸測試**：`testing::namespace_reassignment_revokes_old_tenant_rbac_even_when_policy_fails`（Namespace 由 `tenant-a` 改掛 `tenant-b`，於 PSA 與 NetworkPolicy 階段分別注入 500 錯誤，斷言舊租戶三個 RoleBinding 已全數撤銷且新租戶尚未獲權；恢復後重跑即成功授予 `tenant-b` 權限與 `restricted` PSA）。

## 覆測結果

於專案根目錄 `/mnt/g/VendorNightmare` 執行；Rust 指令使用 `PATH="$HOME/.cargo/bin:$PATH"`、`CARGO_TARGET_DIR=/tmp/akuma-target`。

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `cargo fmt --check` | 0 | 通過 |
| `cargo clippy --workspace --all-targets --locked --offline -- -D warnings` | 0 | 全工作區 0 warning、0 error |
| `cargo test --locked --offline -p platform-controller testing::` | 0 | 13 passed, 0 failed（原 11 項 + 新增 M1/M2 回歸測試 2 項） |
| `cargo test --workspace --locked --offline` | 0 | 全工作區 68 passed, 0 failed（`platform-api-types` 8、`platform-apiserver` 6、`platform-common` 15、`platform-controller` 26（Catalog 13 + task-006 13）、`platform-gateway` 13） |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | `1 chart(s) linted, 0 chart(s) failed` |
| `python3 crates/platform-controller/scripts/check-chart.py` | 0 | `Controller Deployment, least-privilege RBAC, VAP/VAPB, and controller.enabled=false verified` |
| `python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | `3 APIServices, self-service verbs, scoped Secret grants and disabled chart verified` |
| `git diff --check` | 0 | 通過 |

## 未執行項目

- **AC3（Pod Security 實機拒絕 `privileged` / `hostPath: /` Pod 與 `ValidatingAdmissionPolicy` CEL 實機求值）**：本環境無可用 Kubernetes 1.37+ 叢集，依核可計畫 `v1` 維持記為未執行，留待 `task-007` 補驗。
