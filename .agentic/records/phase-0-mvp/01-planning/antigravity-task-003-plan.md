# Implementation Plan: Antigravity - task-003 / Local-Auth & Impersonating Console Gateway

- **Drafted by**: Antigravity
- **Date / Version**: 2026-12-04 / v3（納入使用者 2026-12-04 裁決「Phase 0 僅本地帳號」與 Claude 審查建議 C1/C3/C6、S2/S3/S5/S6/S7）
- **Phase**: `phase-0-mvp`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`)
- **Task**: [task-003-auth-and-impersonating-gateway.md](../../../phases/phase-0-mvp/tasks/task-003-auth-and-impersonating-gateway.md)
- **Status**: `AWAITING_PLAN_APPROVAL`

---

## 🎯 Goal Summary

實作 Rust (`axum`) Console Gateway：僅支援 Phase 0 本地認證（`/auth/providers` 回 `{local: true, oidc: []}`，保留 `oidc:` 前綴）、不透明 Cookie + `platform-system/Session` CR（僅存 SHA-256 雜湊）、逐請求即時解析 `akuma:<group>` 群組、登入速率限制與結構化稽核日誌（**S5**）、阻擋所有 `*/proxy` 並加 `nosniff` + `CSP: sandbox`（**S2**）、WebSocket `Origin` 白名單（**S3**），以及 Session 刪除即時中斷活躍 WebSocket（**S7**）。

## 🛠️ Architecture & Files to Change

- `[MODIFY] crates/platform-gateway/Cargo.toml`、`src/**`（不改根目錄 `Cargo.toml` — **D4**）
- `[NEW] deploy/helm/platform-suite/templates/gateway/**`（Deployment、Service、Ingress、受限 `impersonate` `users`/`groups` RBAC — **C6/S6**）

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] 實作 `POST /auth/login`（使用 `platform-common::password` 驗證 `akuma-credentials/user-<name>`）、登入限流（`429`）與結構化稽核日誌（**S5**）、`GET /auth/providers`（`oidc: []`）、`POST /auth/logout`、`GET /auth/session`。
2. [ ] 實作 `Session` CR informer 快取（cache miss 時直接 GET `kube-apiserver` — **C3**）與 CSRF 防護，並訂閱 `Session` 刪除事件即時關閉該使用者的開放 `/ws/watch` 與 `pods/exec` 連線（**S7**）。
3. [ ] 實作 `/k8s/clusters/local/*` 代理：拒絕所有 `*/proxy`（**S2**）、加上 `X-Content-Type-Options: nosniff` 與 `Content-Security-Policy: sandbox`（**S2**）、剝除所有 `Impersonate-*`/`Authorization`/`Cookie`、硬性拒絕 `system:`（**C1**）、逐請求從 `User`/`Group` informer 解析 `akuma:<group>` 群組（**C3**）。
4. [ ] 實作 `pods/exec` WebSocket 與 `/ws/watch` 多工代理，強制驗證 `Origin` 白名單（**S3**）。
5. [ ] 建立 `deploy/helm/platform-suite/templates/gateway/`（Gateway SA 僅能讀取 `akuma-credentials` Secrets 與 impersonate `users`/`groups`，無法讀取 `platform-system/akuma-ca` — **S6**）。
6. [ ] 撰寫 mock-upstream 安全測試（涵蓋 S2/S3/S5/S7/C1）並於 `kind`/`kubeadm` 1.37 叢集驗證。
