# Implementation Plan: Antigravity - task-002 / Rust Aggregated API Server

- **Drafted by**: Antigravity
- **Date / Version**: 2026-12-04 / v3（納入 Claude 審查建議 C2/C4/C5、D1/D3、S6/S8 與 4b）
- **Phase**: `phase-0-mvp`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`)
- **Task**: [task-002-rust-aggregated-apiserver.md](../../../phases/phase-0-mvp/tasks/task-002-rust-aggregated-apiserver.md)
- **Status**: `AWAITING_PLAN_APPROVAL`

---

## 🎯 Goal Summary

實作 Rust Aggregated API Server，服務 `tenancy.api.akuma.io/v1alpha1/projects`（list/get/create + `as=Table`；Phase 0 不做 watch）、`console.api.akuma.io/v1alpha1/me` 與 `iam.api.akuma.io/v1alpha1/passwordchanges`（create-only，避免與 `iam.akuma.io` `users` 撞名 — **D3**），不含 Catalog 聚合端點（**4b**），並提供完整使用者端 RBAC（**C5**）與 kubelet 探針相容 TLS 設定（**D1**）。

## 🛠️ Architecture & Files to Change

- `[MODIFY] crates/platform-apiserver/Cargo.toml`、`src/**`（不改根目錄 `Cargo.toml` — **D4**）
- `[NEW] deploy/helm/platform-suite/templates/apiserver/**`（`APIService`、Service、Deployment、`akuma:self-service`、`akuma:iam-admin` 與伺服器最小權限 RBAC — **C5/C6/S6**）

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] 實作 optional-client-cert TLS 層（**D1**）：`/healthz` `/readyz` 允許 kubelet 無 client cert 探測，`/apis/**` 強制驗證 `kube-system/extension-apiserver-authentication` front-proxy 憑證與 allowed-names。
2. [ ] 實作 Delegated `SubjectAccessReview` 中介層、`/apis` Discovery、`/openapi/v3` 與 `metav1::Status` 錯誤格式。
3. [ ] 實作 `projects`（**C2/C4**）：SAR `list namespaces` 通過則全列，否則列所屬 `Tenant` 標籤 namespace；`POST` 驗證呼叫者為目標 `Tenant.spec.admins` 並對重複名稱回 `409`；支援 `as=Table`。
4. [ ] 實作 `me`（嚴格限呼叫者自身讀寫 `UserPreference`）與 `passwordchanges`（**D3**，呼叫 `platform-common::password` 寫入 `akuma-credentials/user-<name>`，管理員或自帶正確 `currentPassword` 均可）。
5. [ ] 建立 `deploy/helm/platform-suite/templates/apiserver/`（含 `akuma:self-service` 綁定 `system:authenticated`，不存取 `platform-system/akuma-ca` 私鑰 — **S6**）。
6. [ ] 撰寫 trait-mock 單元測試並於 `kind`/`kubeadm` 1.37 叢集驗證。
