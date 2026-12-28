# task-003 獨立審查請求

2026-12-28 · run 0013 · Implementer neon · 指派 Reviewer opus

請以接手 HEAD `a634c20897b4f48656e04a35ad8ab3bb7cc0aa91` 核對工作區變更（含 `git status --short -uall` 列出之新增檔案），並對照 [phase spec v3](../../../phases/phase-0-mvp/spec.md)、[任務檔](../../../phases/phase-0-mvp/tasks/task-003-auth-and-impersonating-gateway.md)、[plan v1](../01-planning/astra-plan-task-003.md) 與 [測試報告](../04-testing/neon-report-task-003.md)。

## 重點審查項目

1. **本地認證與 Session 安全（AC1、C3、S5）**：`/auth/providers`、`/auth/login`、`/auth/session`、`/auth/logout`；32 bytes OS 隨機 opaque token 與 SHA-256 `Session` CR 命名；`HttpOnly`/`Secure`/`SameSite=Lax`/`Path=/` Cookie 僅於 CR 建立成功後發出；HMAC-SHA256 CSRF 驗證；有界限流、並行限制、統一 401 與稽核事件遮蔽。
2. **Impersonation 與標頭／路徑防護（AC2、AC3、C1、S2）**：每請求即時自快取解析 `akuma:<group>` 與 `system:authenticated`；剝除 client `Impersonate-*` / `Authorization` / `Cookie` / `X-CSRF-Token` 與 hop-by-hop 標頭；原始未解碼路徑上阻擋所有 `*/proxy` 子資源（含尾段與編碼變體）及歧義編碼，同時放行合法名為 `proxy` 的資源；代理成功與錯誤回應皆強制覆寫 `X-Content-Type-Options: nosniff` 與 `Content-Security-Policy: sandbox`。
3. **WebSocket Origin 與即時撤銷（AC3、AC4、S3、S7）**：`/ws/watch` 與 `pods/exec` 精確 Origin（scheme/host/port）檢核、登記後重驗握手防競態、exec 子協定協商與雙向轉發、logout / Session watcher Delete / relist 消失 / 到期即時關閉上下游與清理登記。
4. **Helm 部署與最小權限 RBAC（S6）**：`deploy/helm/platform-suite/templates/gateway/` 中僅 impersonate core `users`/`groups`（不含 `serviceaccounts`）、Secret 僅限 `akuma-credentials` `get`、`gateway.enabled=false` 零渲染與可選 TLS Ingress。
5. **未執行說明**：環境無 K8s 1.37+ 叢集，計畫第 5 項實機叢集測試未執行，已明列於測試報告。

請獨立重跑測試與 Helm 檢查，並將結論寫入本目錄 `opus-review-task-003.md`。

<!-- review complete -->
