# Task task-006：Platform Controller、Pod Security、`admin`/`admin` 引導與 Admission Policies

- **Phase**: `phase-0-mvp`
- **Status**: `AWAITING_PLAN_APPROVAL`
- **Assigned Agent**: 待使用者指派（建議：Antigravity 或 Codex）
- **Reviewer Agent**: 待使用者指派（不得參與本 task 實作）
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [antigravity-task-006-plan.md](../../../records/phase-0-mvp/01-planning/antigravity-task-006-plan.md) (`v3`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)
- **Target Files**:
  - `[MODIFY] crates/platform-controller/**`（實作 Tenant / User / Group / Session GC Reconcilers、首次啟動 `admin`/`admin` 引導、Leader Election + CA bootstrapper 執行 — **D7**）
  - `[NEW] deploy/helm/platform-suite/templates/controller/**`（Controller Deployment、ServiceAccount、RBAC、`ValidatingAdmissionPolicy` & `ValidatingAdmissionPolicyBinding` — **C6**, **D2**）
- **Dependencies**: `task-001`（可與 `task-002`、`task-003` 並行開發）

---

## 🎯 Acceptance Criteria

- **AC1**：首次啟動且叢集無任何 `User` CR 時，Controller 自動建立 `User/admin`（密碼 `admin` 經 `platform-common::password` 寫入 `akuma-credentials/user-admin`）與 `Group/admins`（含 `admin`）— **C3**；並確保 `platform-system` Namespace 具備 `pod-security.kubernetes.io/enforce: restricted` 標籤（**M2**）。
- **AC2**：帶有 `tenancy.akuma.io/tenant=<t>` 標籤的 Namespace 由 `Tenant` Reconciler 自動協調：`RoleBinding`（`admins→admin`、`members→edit`、`viewers→view`，群組帶 `akuma:` 前綴）、`pod-security.kubernetes.io/enforce: baseline`（**S1**）、`akuma-catalog-deployer` SA + `edit` RoleBinding（**S4**）、`ResourceQuota`、`LimitRange` 與基準 `NetworkPolicy`（**S9**），並更新 `Tenant.status.managedNamespaces`。
- **AC3**：實機驗證 Pod Security（租戶嘗試於受管 namespace 建立 `privileged` / `hostPath: /` Pod 遭拒 — **S1**）與 `ValidatingAdmissionPolicy`（非平台管理員無法移除/篡改受管 namespace 的 `tenancy.akuma.io/tenant` 與 `pod-security.kubernetes.io/*` 標籤 — **D2**）。
- **AC4**：停用或刪除 `User` CR 時，Controller 自動清理該使用者的全部 `Session` CR 與孤立憑證 `Secret`（**C3**）。
