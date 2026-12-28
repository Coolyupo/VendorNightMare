# Task task-002：Rust Kubernetes Aggregated API Server

- **Phase**: `phase-0-mvp`
- **Status**: `CLOSED`（2026-12-28 結案 — `APPROVED` + `neon` Round-2 `REVIEWED` + Owner 模型 `neon`（受使用者委任）run `0009` 實測驗收卡 `v2` 通過 `USER VERIFIED`；實機叢集驗證依 run `0003` 裁示延後至 `task-007`）
- **Assigned Agent**: `astra`（Planner：`opus`）
- **Reviewer Agent**: `neon`（不得參與本 task 實作）
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [opus-plan-task-002.md](../../../records/phase-0-mvp/01-planning/opus-plan-task-002.md) (`v1`；取代 [antigravity-task-002-plan.md](../../../records/phase-0-mvp/01-planning/antigravity-task-002-plan.md) `v3`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)
- **Target Files**:
  - `[MODIFY] crates/platform-apiserver/**`（僅編輯自身 crate `Cargo.toml` 與 `src/**`，不動根目錄 `Cargo.toml` — **D4**）
  - `[MODIFY] deploy/helm/platform-suite/templates/apiserver/**`（`APIService`、Service、Deployment、伺服器與使用者端 RBAC — **C5**, **C6**）
  - `[MODIFY] Cargo.lock`（僅 `platform-apiserver` 的依賴清單，不升級版本）
- **Dependencies**: `task-001`

---

## 🎯 Acceptance Criteria

- **AC1**：`kubectl get apiservice | grep akuma.io` 顯示 `v1alpha1.tenancy.api.akuma.io`、`v1alpha1.console.api.akuma.io`、`v1alpha1.iam.api.akuma.io` 皆為 `AVAILABLE=True`；kubelet `/healthz` `/readyz` 探針無須 client cert 即通過（**D1**），但 `/apis/**` 拒絕無效/缺少 front-proxy mTLS 憑證之直連請求。
- **AC2**：套用 `akuma:self-service` ClusterRole 後（**C5**），執行 `kubectl --as=alice --as-group=akuma:team-a-dev get projects` 回傳 `team-a`（含 `as=Table` 格式化輸出）且不含 `team-b`；`POST projects` 驗證呼叫者為目標 `Tenant` admin，重複名稱回 `409 Conflict`（**C2**, **C4**）。
- **AC3**：`GET`/`PUT /apis/console.api.akuma.io/v1alpha1/me` 嚴格限呼叫者讀寫自身 `UserPreference`。
- **AC4**：`POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges`（**D3**，無 `users` 名稱衝突）透過 `platform-common::password` 將 Argon2id PHC 寫入 `akuma-credentials/user-<name>`，未授權請求回標準 `403` `metav1::Status`。

---

## ⚠️ Blockers & Notes

- 規劃基線：`e5441ba`（run `0002`，2026-12-28）。
- **待 Owner 在 PLAN_REVIEW 裁示**：規劃環境連不到 K8s 1.37 叢集。Plan `v1` 提議 AC1、AC2 的實機部分在無叢集時記為「未執行」，延後到 `task-007` AC1/AC3 補驗；離線層仍須以真實 TLS 驗證全部行為。上方 AC 原文未改。
- **AC4 補充**：管理員改他人密碼以 SAR `update users.iam.akuma.io` 判斷，不使用 `create passwordchanges`，因為後者已開放給所有登入者（理由見 plan）。
