# Implementation Plan: Antigravity - task-006 / Platform Controller, Pod Security, `admin`/`admin` Bootstrap & Admission Policies

- **Drafted by**: Antigravity
- **Date / Version**: 2026-12-04 / v3（自原 task-001 拆出以縮短關鍵路徑，納入 Claude 審查建議 C1/C2/C3、S1/S4/S9、D2/D7 與使用者 `admin`/`admin` 裁決）
- **Phase**: `phase-0-mvp`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`)
- **Task**: [task-006-platform-controller.md](../../../phases/phase-0-mvp/tasks/task-006-platform-controller.md)
- **Status**: `AWAITING_PLAN_APPROVAL`

---

## 🎯 Goal Summary

實作 `platform-controller` 核心協調迴圈：Leader Election + 自建 CA bootstrapper 執行（**D7**）、首次啟動 `admin`/`admin` 自動引導（**C3**）、`Tenant` Reconciler（含 Pod Security `baseline` — **S1**、`akuma-catalog-deployer` SA — **S4**、`RoleBinding`/`ResourceQuota`/`LimitRange`/`NetworkPolicy` — **C2/S9**）、`User`/`Group` 與 `Session` GC Reconciler（**C3**），以及原生 `ValidatingAdmissionPolicy`（**D2**，免除額外 Webhook 伺服器維護風險）。

## 🛠️ Architecture & Files to Change

- `[MODIFY] crates/platform-controller/Cargo.toml`、`src/**`
- `[NEW] deploy/helm/platform-suite/templates/controller/**`（Deployment、ServiceAccount、RBAC、`ValidatingAdmissionPolicy` & Binding — **C6/D2**）

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] 實作 Controller Leader Election（`Lease`）並於取得 Leader 後執行 `platform-common::tls` CA bootstrapper 與憑證續簽任務（**D7**）。
2. [ ] 實作首次啟動引導：若叢集無任何 `User` CR，建立 `User/admin`（密碼 `admin` 存於 `akuma-credentials/user-admin`）與 `Group/admins`（**C3**）。
3. [ ] 實作 `Tenant` Reconciler：以 `tenancy.akuma.io/tenant=<t>` 標籤為單一來源（**C2**），協調 `RoleBinding`（`admins→admin`、`members→edit`、`viewers→view`，群組帶 `akuma:` 前綴）、`pod-security.kubernetes.io/enforce: baseline`（**S1**）、`akuma-catalog-deployer` SA + `edit` Binding（**S4**）、`ResourceQuota`、`LimitRange` 與 `NetworkPolicy`。
4. [ ] 實作 `User` / `Group` / `Session` GC Reconciler：使用者停用或刪除時刪除所有相關 `Session` CR 與孤立憑證 `Secret`（**C3**）。
5. [ ] 撰寫 `ValidatingAdmissionPolicy`（鎖定受管 namespace 的 `tenancy.akuma.io/tenant` 與 `pod-security.kubernetes.io/*` 標籤不被非管理員修改 — **D2/S1**）及 `deploy/helm/platform-suite/templates/controller/`。
6. [ ] 撰寫 mock 單元測試並於 `kind`/`kubeadm` 1.37 叢集實機驗證 PSA 阻擋 `privileged`/`hostPath` Pod 與 VAP 標籤保護。
