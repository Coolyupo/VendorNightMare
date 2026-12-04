# Task task-002：Rust Kubernetes Aggregated API Server

- **Phase**: `phase-0-mvp`
- **Status**: `AWAITING_PLAN_APPROVAL`
- **Assigned Agent**: 待使用者指派（建議：Claude 或 Codex）
- **Reviewer Agent**: 待使用者指派（不得參與本 task 實作）
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [antigravity-task-002-plan.md](../../../records/phase-0-mvp/01-planning/antigravity-task-002-plan.md) (`v3`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)
- **Target Files**:
  - `[MODIFY] crates/platform-apiserver/**`（僅編輯自身 crate `Cargo.toml` 與 `src/**`，不動根目錄 `Cargo.toml` — **D4**）
  - `[NEW] deploy/helm/platform-suite/templates/apiserver/**`（`APIService`、Service、Deployment、伺服器與使用者端 RBAC — **C5**, **C6**）
- **Dependencies**: `task-001`

---

## 🎯 Acceptance Criteria

- **AC1**：`kubectl get apiservice | grep akuma.io` 顯示 `v1alpha1.tenancy.api.akuma.io`、`v1alpha1.console.api.akuma.io`、`v1alpha1.iam.api.akuma.io` 皆為 `AVAILABLE=True`；kubelet `/healthz` `/readyz` 探針無須 client cert 即通過（**D1**），但 `/apis/**` 拒絕無效/缺少 front-proxy mTLS 憑證之直連請求。
- **AC2**：套用 `akuma:self-service` ClusterRole 後（**C5**），執行 `kubectl --as=alice --as-group=akuma:team-a-dev get projects` 回傳 `team-a`（含 `as=Table` 格式化輸出）且不含 `team-b`；`POST projects` 驗證呼叫者為目標 `Tenant` admin，重複名稱回 `409 Conflict`（**C2**, **C4**）。
- **AC3**：`GET`/`PUT /apis/console.api.akuma.io/v1alpha1/me` 嚴格限呼叫者讀寫自身 `UserPreference`。
- **AC4**：`POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges`（**D3**，無 `users` 名稱衝突）透過 `platform-common::password` 將 Argon2id PHC 寫入 `akuma-credentials/user-<name>`，未授權請求回標準 `403` `metav1::Status`。
