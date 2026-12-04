# Task task-007：Helm Packaging Preflight、RBAC 最小權限稽核與跨角色 E2E 驗證

- **Phase**: `phase-0-mvp`
- **Status**: `AWAITING_PLAN_APPROVAL`
- **Assigned Agent**: 待使用者指派
- **Reviewer Agent**: 待使用者指派（不得參與本 task 實作）
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [antigravity-task-007-plan.md](../../../records/phase-0-mvp/01-planning/antigravity-task-007-plan.md) (`v3`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)
- **Target Files**:
  - `[NEW] deploy/helm/platform-suite/templates/preflight/**`（檢查 `kube-system/extension-apiserver-authentication` 含 `requestheader-client-ca-file` 之 Helm pre-install hook — **D8**）
  - `[MODIFY] deploy/helm/platform-suite/values.yaml`、`NOTES.txt`（收尾參數與最小權限 RBAC 盤點）
  - `[NEW] tests/e2e/**`（跨角色 API + Playwright E2E，涵蓋 `admin` vs `alice`、PSA、NetworkPolicy 實機連通性阻擋 `team-b`→`team-a` — **S9**、`*/proxy` 阻擋、WebSocket 撤銷與 Helm Service Catalog）
- **Dependencies**: `task-001`–`task-006` 全部完成

---

## 🎯 Acceptance Criteria

- **AC1**：於全新 K8s **1.37** 叢集（`kind` 或 `kubeadm`）執行單一 `helm install platform-suite ./deploy/helm/platform-suite -n platform-system --create-namespace`（無 `cert-manager`），Preflight 通過且所有組件與 `APIService` 進入 `Ready`/`AVAILABLE=True`。
- **AC2**：完成全平台 RBAC 最小權限稽核：確認 Gateway 與 APIServer 均無法讀取 `platform-system/akuma-ca` 私鑰（**S6**），且 Gateway 僅能 impersonate `users`/`groups`。
- **AC3**：實機 E2E 測試全數通過，包含跨租戶網路隔離實際連通性測試（`team-b` Pod 無法連線 `team-a` Pod — **S9**）、Playwright `admin`/`alice` 介面權限隔離與 Helm Catalog 完整生命週期。
