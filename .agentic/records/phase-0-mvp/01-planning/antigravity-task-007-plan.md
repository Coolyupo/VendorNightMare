# Implementation Plan: Antigravity - task-007 / Helm Packaging Preflight, RBAC Audit & Cross-Role E2E

- **Drafted by**: Antigravity
- **Date / Version**: 2026-12-04 / v3（自原 task-005 拆出打包與 E2E，納入 Claude 審查建議 D8、S6、S9）
- **Phase**: `phase-0-mvp`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`)
- **Task**: [task-007-packaging-and-e2e.md](../../../phases/phase-0-mvp/tasks/task-007-packaging-and-e2e.md)
- **Status**: `AWAITING_PLAN_APPROVAL`

---

## 🎯 Goal Summary

完成整個 `phase-0-mvp` Helm Chart 的安裝前檢查（Preflight 驗證 Aggregation Layer 就緒 — **D8**）、全組件最小權限 RBAC 稽核（**S6**），並建立於全新 `kind`/`kubeadm` K8s 1.37 叢集運行的跨角色 API + Playwright E2E 測試套件（含真實 NetworkPolicy 連通性測試 — **S9**）。

## 🛠️ Architecture & Files to Change

- `[NEW] deploy/helm/platform-suite/templates/preflight/**`
- `[MODIFY] deploy/helm/platform-suite/values.yaml`、`templates/NOTES.txt`
- `[NEW] tests/e2e/**`

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] 建立 Helm `pre-install` Preflight hook 檢查 `kube-system/extension-apiserver-authentication` 包含 `requestheader-client-ca-file`（**D8**）。
2. [ ] 執行全組件 ServiceAccount RBAC 稽核：以 `kubectl auth can-i` 確認 Gateway/APIServer 均無法讀取 `platform-system/akuma-ca` 私鑰且 Gateway 僅能 impersonate `users`/`groups`（**S6**）。
3. [ ] 撰寫 `tests/e2e/`（API + Playwright）：驗證 `admin` 全域管理、`alice` 隔離、PSA 攔截特權 Pod、`team-b`→`team-a` NetworkPolicy 實機阻斷（**S9**）、`*/proxy` 阻擋、WebSocket 登出即斷線與 Helm Catalog 完整生命週期。
4. [ ] 於全新 `kind`/`kubeadm` 1.37 叢集以單一 `helm install` 跑完完整 E2E 並產出測試報告與最終驗收卡。
