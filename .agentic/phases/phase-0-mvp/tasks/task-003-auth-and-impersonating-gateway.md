# Task task-003：多租戶認證（Local）與 K8s Impersonation Console Gateway

- **Phase**: `phase-0-mvp`
- **Status**: `CLOSED`（2026-12-28 結案 — `APPROVED` + `opus` Round-2 `REVIEWED` + Owner 模型 `neon`（受使用者委任）run `0018` 實測驗收卡 `v2` 全部 5 項通過 `USER VERIFIED`；實機 K8s 1.37+ 叢集驗證依 run `0012` 決議延後至 `task-007`）
- **Assigned Agent**: neon（Implementer）
- **Reviewer Agent**: opus
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [astra-plan-task-003.md](../../../records/phase-0-mvp/01-planning/astra-plan-task-003.md) (`v1`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)
- **Target Files**:
  - `[MODIFY] crates/platform-gateway/**`（僅編輯自身 crate `Cargo.toml` 與 `src/**`，不動根目錄 `Cargo.toml` — **D4**）
  - `[NEW] deploy/helm/platform-suite/templates/gateway/**`（Deployment、Service、Ingress、受限 `impersonate` RBAC — **C6**, **S6**）
  - `[GENERATED] Cargo.lock`（同步 gateway crate 相依，供 Docker 的 `--locked` 建置使用）
- **Dependencies**: `task-001`（可與 `task-002`、`task-006` 並行開發）

---

## 🎯 Acceptance Criteria

- **AC1**：Phase 0 僅實作本地認證（`GET /auth/providers` 回 `{local: true, oidc: []}`）；有效帳密登入 `POST /auth/login` 發行不透明隨機 `HttpOnly` Cookie 並建立 `platform-system/Session` CR（僅存 SHA-256 雜湊 — **C3**）；連續錯誤登入觸發速率限制（`429`）並寫出結構化稽核日誌（**S5**）。
- **AC2**：每次請求即時由 `User`/`Group` informer 解析群組並以 `akuma:<group>` 前綴注入 `Impersonate-Group`（**C1**, **C3**），強制剝除 client 傳入之 `Impersonate-*` / `Authorization` / `Cookie`，硬性拒絕任何 `system:` 身分；Gateway ServiceAccount 僅具 `impersonate` `users`/`groups` 權限（不含 `serviceaccounts` — **S6**）。
- **AC3**：所有 `*/proxy` 子資源路徑一律回 `403` 拒絕，且所有代理回應皆帶 `X-Content-Type-Options: nosniff` 與 `Content-Security-Policy: sandbox`（**S2**）；`/ws/watch` 與 `pods/exec` 升級強制驗證 `Origin` 白名單（**S3**）。
- **AC4**：登出或管理員停用使用者刪除 `Session` CR 時，對應進行中之 `/ws/watch` 與 `pods/exec` WebSocket 連線立即被中斷關閉（**S7**）。
