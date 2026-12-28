# task-003 本地認證與 Kubernetes Impersonation Gateway 交接

2026-12-28 · Implementer neon · HANDOFF run 0017 · 驗收卡 v2

Reviewer `opus` 已於 run `0016` 完成 Round 2 複審並給出 **APPROVED**（0 Major，4 Minor），詳見 [opus-review-task-003-round-2.md](../02-peer-review/opus-review-task-003-round-2.md)。所有變更嚴格維持在核可 Target Files 內，HANDOFF 階段未改動任何產品檔案。

## 實作架構總覽

- **執行期與快取**（`crates/platform-gateway/src/{main.rs,lib.rs,config.rs,clock.rs,cache.rs,backend.rs,state.rs}`）：啟動 Axum HTTP listener 與 `/healthz`、`/readyz`（待 `User`、`Group`、`Session` 初次同步完成後回 `200`）；透過 `KubeStore` / `UpstreamProxy` 抽象將正式 `kube::Client`（固定本地 `kube-apiserver` 與 ServiceAccount 憑證）與離線測試 fixture 隔離；選用 `AKUMA_STATIC_DIR` 作為 SPA 靜態資源 fallback（不攔截 `/auth`、`/k8s`、`/ws` 與 probe）。
- **本地認證、Session、CSRF、限流與稽核**（`auth.rs`、`security.rs`、`rate_limit.rs`、`audit.rs`）：
  - `GET /auth/providers` 僅回 `{local: true, oidc: []}`；`POST /auth/login` 限制 `application/json`、8 KiB body 上限與瀏覽器 `Origin` 白名單，以 `platform-common::password` 驗證 `akuma-credentials` Secret 之 Argon2id 雜湊，建立以 32-byte 隨機 token SHA-256 命名的 `platform-system/Session` CR 後才回傳 `HttpOnly; Secure; SameSite=Lax; Path=/` Cookie。
  - `GET /auth/session` 於快取 miss 時直接 `GET` `Session` CR 並回傳即時群組與 HMAC-SHA256 CSRF token；`POST /auth/logout` 驗證 CSRF、刪除 CR、立即撤銷本機 WS 並清除 Cookie。
  - 限流器以固定 32-byte SHA-256 雜湊作 key，不合法帳號不進入帳號表，視窗屆滿自動週期清除過期桶並以 semaphore 限制 Argon2id 並行量；稽核事件僅含安全欄位，遮蔽密碼、PHC、Cookie 與 CSRF。
- **Kubernetes Impersonation 代理與路徑防護**（`proxy.rs`、`security.rs`）：於 `/k8s/clusters/local/{*path}` 讀取原始未解碼路徑，依 Kubernetes 路徑結構阻擋所有 `*/proxy` 子資源（含尾段與編碼變體）與歧義編碼，同時放行合法名為 `proxy` 的資源；剝除 client `Impersonate-*` / `Authorization` / `Cookie` / `X-CSRF-Token` / `Sec-WebSocket-*` 與 hop-by-hop 標頭，每請求即時注入 `Impersonate-User` 與 `akuma:<group>` + `system:authenticated`（經 `platform-common::identity::assert_safe_impersonation_identity` 檢查），並於所有成功與錯誤回應強制覆寫 `X-Content-Type-Options: nosniff` 與 `Content-Security-Policy: sandbox`。
- **WebSocket 多工 Watch、Exec 與即時撤銷**（`ws_watch.rs`、`ws_exec.rs`、`ws_registry.rs`）：`/ws/watch` 與 `pods/exec` 升級前嚴格比對完整 `Origin`（scheme、host、port），以 `session_hash` 登記後重驗有效性避免握手競態；外層 `tokio::select!` 包覆整個轉送流程（exec 雙向獨立轉送），即使 client 停止讀取造成背壓，登出、Session watcher `Delete`、relist 消失或到期仍先中止上游並於短逾時後結束 socket；上游 watch 正常 EOF 送出 410 `ERROR` 並釋放訂閱名額。
- **Helm 模板與最小權限 RBAC**（`deploy/helm/platform-suite/templates/gateway/{deployment,service,rbac,ingress}.yaml`）：non-root（65532）、`RuntimeDefault`、`readOnlyRootFilesystem`、drop `ALL`；`ClusterRole` 僅授權 core `users`/`groups` `impersonate` 與 `iam.akuma.io` `users`/`groups` 唯讀；`Role` 分別限定 `platform-system` `sessions` 與 `akuma-credentials` `secrets` `get`；支援 `gateway.enabled=false` 零渲染與可選 TLS Ingress。

## Round 1 → Round 2 修正摘要

Round 1 審查指出的 3 項 Major（M1 背壓撤銷／到期、M2 上游 watch 正常 EOF 通知與名額釋放、M3 限流器記憶體邊界）與 Minor #1（`X-Forwarded-For` 取最右受信任代理值）、#4（剝除 `Sec-WebSocket-*`）皆已修正，並經 Reviewer 以 4 項獨立探針測試與完整回歸複驗通過（[neon-report-task-003-round-2.md](../04-testing/neon-report-task-003-round-2.md)）。

## Owner 驗收步驟與未覆蓋範圍

請依 [驗收卡 v2](cards-task-003.md) 逐條執行 5 組指令，記錄實際輸出、退出碼與判定。因目前環境無可用 Kubernetes 1.37+ 叢集，計畫第 5 項之實機叢集部署、TLS 登入、Pod `exec`、Session 刪除實測與 `kubectl auth can-i` 未於本任務實測，留待 `task-007` 實機整合與跨角色 E2E 補驗。
