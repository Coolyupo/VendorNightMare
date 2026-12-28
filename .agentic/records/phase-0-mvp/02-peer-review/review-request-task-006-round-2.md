# task-006 獨立審查請求（Round 2 複審）

2026-12-28 · run 0046 · Implementer neon · 指派 Reviewer astra

已針對 [Round 1 審查意見](astra-review-task-006.md) 的 2 項 Major 完成修正並補齊回歸測試，詳見 [Round 2 測試報告](../04-testing/neon-report-task-006-round-2.md)。請以基線 HEAD `aa4637a4bf85b2851a2e7d57142250a1077d69d9` 與現行工作區差異複審：

1. **Major 1（`crates/platform-controller/src/leader.rs`）**：`spawn_renew_loop` 入口即錨定 `last_renewed`，以 `tokio::select!` 將進行中的 `api.replace(...)` RPC 約束於絕對期限 `last_renewed + renew_deadline`，期限屆滿即取消卡住的 RPC 並通知步退；`release(...)` 亦加上 3 秒逾時保護。補上虛擬時間 30 秒延遲 RPC 測試 `testing::leader_election_steps_down_when_renew_rpc_hangs_past_deadline`。
2. **Major 2（`crates/platform-controller/src/reconcilers/namespace.rs`）**：Namespace 改掛其他 Tenant 時，在更新 `tenancy.akuma.io/managed-by-tenant` 註解與寫入 PSA／NetworkPolicy 之前，先呼叫 `delete_member_role_bindings` 撤銷舊租戶成員綁定；策略就緒後才授予新租戶權限。補上改掛途中 PSA 與 NetworkPolicy 失敗時之撤權測試 `testing::namespace_reassignment_revokes_old_tenant_rbac_even_when_policy_fails`。

所有產品變更仍嚴格限於 Target Files（本輪未動 `Cargo.toml`、`Cargo.lock`、`catalog.rs` 或 Helm 模板）。請將複審結論寫入 `astra-review-task-006-round-2.md`。

<!-- review complete -->
