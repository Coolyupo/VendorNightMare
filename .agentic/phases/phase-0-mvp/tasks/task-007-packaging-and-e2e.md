# Task task-007：Helm Packaging Preflight、RBAC 最小權限稽核與跨角色 E2E 驗證

- **Phase**: `phase-0-mvp`
- **Status**: `AWAITING_PLAN_APPROVAL`
- **Assigned Agent**: opus
- **Reviewer Agent**: neon
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [astra-plan-task-007.md](../../../records/phase-0-mvp/01-planning/astra-plan-task-007.md) (`v2`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)
- **Target Files**:
  - `tests/e2e/`（chart_test.py 回歸、runner 與操作說明）
  - `deploy/helm/platform-suite/values.yaml`（如確認 helper tag 問題，同步 preflight 預設值）
  - `deploy/helm/platform-suite/templates/preflight/`（job.yaml 的 ServiceAccount 與叢集內連線設定）
- **Dependencies**: `task-001`–`task-006` 全部完成

---

## 🎯 Acceptance Criteria

- **AC1**：於全新 K8s **1.37** 叢集（`kind` 或 `kubeadm`）執行單一 `helm install platform-suite ./deploy/helm/platform-suite -n platform-system --create-namespace`（無 `cert-manager`），Preflight 通過且所有組件與 `APIService` 進入 `Ready`/`AVAILABLE=True`。
- **AC2**：完成全平台 RBAC 最小權限稽核：確認 Gateway 與 APIServer 均無法讀取 `platform-system/akuma-ca` 私鑰（**S6**），且 Gateway 僅能 impersonate `users`/`groups`。
- **AC3**：實機 E2E 測試全數通過，包含跨租戶網路隔離實際連通性測試（`team-b` Pod 無法連線 `team-a` Pod — **S9**）、Playwright `admin`/`alice` 介面權限隔離與 Helm Catalog 完整生命週期。
