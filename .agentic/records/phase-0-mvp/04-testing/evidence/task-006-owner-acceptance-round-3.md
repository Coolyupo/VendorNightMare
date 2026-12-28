# Owner Acceptance Evidence: task-006 (Round 3)

- **Run ID**: `0051`（ACCEPT）
- **Date**: `2026-12-28`
- **Role / Model**: Owner 模型 `neon`（受使用者委任）
- **Track / Scope / Task**: Phase Track / `phase-0-mvp` / `task-006`（Platform Controller & Admission Policies）
- **Acceptance Card**: [cards-task-006.md](../../05-acceptance/cards-task-006.md) (`v3`)
- **Walkthrough**: [walkthrough-task-006.md](../../05-acceptance/walkthrough-task-006.md)
- **Reviewed Baseline**: HEAD `aa4637a4bf85b2851a2e7d57142250a1077d69d9`（產品基線 `50e558f543c283146311a55b2160d834e70d4b64`）加上 Round 3 工作區差異
- **Overall Verdict**: **PASS（全部 5 項通過）**

> 註：依 Owner 於 run `0043`（PLAN_REVIEW）核可裁示，本環境無可用 Kubernetes 1.37+ 叢集與離線 CEL admission 求值器，AC3（Pod Security 實機拒絕 `privileged`／`hostPath: /` Pod 與 VAP CEL 實機求值矩陣）標記為「未執行」並延後至 `task-007` 補驗。本次驗收逐條實測驗收卡 `v3` 全部 5 項離線契約、Helm／RBAC／VAP 靜態檢核與全工作區回歸測試。

---

## 逐條實測紀錄

### 驗收項 1：AC1 & P1／P5 啟動引導與憑證迴圈驗證

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target && cargo test --locked --offline -p platform-controller testing::bootstrap_
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  running 4 tests
  test testing::bootstrap_skips_when_any_user_already_exists ... ok
  test testing::bootstrap_certs_creates_ca_tls_and_injects_apiservice_ca_bundles ... ok
  test testing::bootstrap_creates_admin_secret_group_user_and_platform_system_psa ... ok
  test testing::bootstrap_recovers_after_partial_failure_and_preserves_existing_secret ... ok

  test result: ok. 4 passed; 0 failed; 0 ignored; 0 measured; 23 filtered out; finished in 1.28s
  ```
- **判定**：**PASS**（4 項全數通過，exit 0）。

---

### 驗收項 2：AC2 & P2／P3 受管 Namespace 協調與完整回收驗證

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target && cargo test --locked --offline -p platform-controller testing::namespace_
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  running 4 tests
  test testing::namespace_reassignment_revokes_old_tenant_rbac_even_when_policy_fails ... ok
  test testing::namespace_reconcile_enforces_ordering_immutable_roleref_and_nonfatal_quota ... ok
  test testing::namespace_reconciles_all_managed_objects_idempotently_and_updates_tenant_status ... ok
  test testing::namespace_cleanup_covers_all_reclaim_cases ... ok

  test result: ok. 4 passed; 0 failed; 0 ignored; 0 measured; 23 filtered out; finished in 0.01s
  ```
- **判定**：**PASS**（4 項全數通過，exit 0）。

---

### 驗收項 3：AC4 & P4／P5 User／Group／Session 清理與 Leader Election 驗證

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target &&
  cargo test --locked --offline -p platform-controller testing::identity_ &&
  cargo test --locked --offline -p platform-controller testing::leader_
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  running 3 tests
  test testing::identity_group_deduplicates_member_count_and_session_gc_handles_expiry_404_and_api_errors ... ok
  test testing::identity_user_delete_removes_sessions_and_deterministic_secret_before_releasing_finalizer ... ok
  test testing::identity_user_disable_reenable_preserves_secret_and_last_login_and_deletes_only_user_sessions ... ok

  test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 24 filtered out; finished in 0.26s

  running 3 tests
  test testing::leader_election_steps_down_when_renew_rpc_hangs_past_deadline ... ok
  test testing::leader_election_anchors_deadline_to_send_time_on_delayed_success_response ... ok
  test testing::leader_election_single_leader_failover_and_loss_on_renew_failure ... ok

  test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 24 filtered out; finished in 0.00s
  ```
- **判定**：**PASS**（`identity_` 3 項 + `leader_` 3 項共 6 項全數通過，exit 0）。

---

### 驗收項 4：P6 Helm Chart、最小權限 RBAC 與 VAP 靜態檢核

- **指令**：
  ```bash
  helm lint deploy/helm/platform-suite -n platform-system &&
  python3 crates/platform-controller/scripts/check-chart.py &&
  python3 crates/platform-apiserver/scripts/check-chart.py
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  ==> Linting deploy/helm/platform-suite
  [INFO] Chart.yaml: icon is recommended

  1 chart(s) linted, 0 chart(s) failed
  Controller Deployment, least-privilege RBAC, VAP/VAPB, and controller.enabled=false verified
  3 APIServices, self-service verbs, scoped Secret grants and disabled chart verified
  ```
- **判定**：**PASS**（`helm lint` 0 failed，兩支 `check-chart.py` 均印出 `verified`，exit 0）。

---

### 驗收項 5：P6 全工作區格式、Clippy 與回歸測試

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target &&
  cargo fmt --check &&
  cargo clippy --workspace --all-targets --locked --offline -- -D warnings &&
  cargo test --workspace --locked --offline &&
  git diff HEAD --check
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  cargo fmt --check: exit 0
  cargo clippy --workspace --all-targets --locked --offline -- -D warnings: exit 0
  cargo test --workspace --locked --offline (69 passed; 0 failed):
  - platform-api-types: 8 passed; 0 failed
  - platform-apiserver (tests/offline.rs): 6 passed; 0 failed
  - platform-common: 15 passed; 0 failed
  - platform-controller: 27 passed; 0 failed (Catalog 13 + task-006 14)
  - platform-gateway: 13 passed; 0 failed
  - doc-tests: 0 passed; 0 failed
  git diff HEAD --check: exit 0
  ```
- **判定**：**PASS**（格式、Clippy 0 warning、全工作區 69 項測試與 `git diff HEAD --check` 全數退出碼 0）。

---

## 未執行項目（已依 run `0043` 核可裁示延後）

- **AC3 實機驗證**（Pod Security 實機拒絕 `privileged`／`hostPath: /` Pod 與 `ValidatingAdmissionPolicy` CEL 實機求值矩陣）：**未執行**（本環境無可用 K8s 1.37+ 叢集，依 run `0043` 裁示延後至 `task-007` 補驗）。

---

## 結論

驗收卡 `v3` 全部 5 項皆實測通過（0 失敗），工作區無殘留暫存檔。Owner 模型 `neon`（受使用者委任）判定 `task-006` **ACCEPT 通過**，將任務檔狀態更新為 `CLOSED` 並回報 `approve`。
