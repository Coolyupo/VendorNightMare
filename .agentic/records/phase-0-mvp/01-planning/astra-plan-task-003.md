# task-003 實作計畫 v1 — 本地認證與 Kubernetes 代理

2026-12-28 · phase-0-mvp · run 0011 · Planner astra · Implementer neon · Reviewer opus · Owner neon

依據 [phase spec v3 §1、2、4、5](../../../phases/phase-0-mvp/spec.md) 與 [task-003 AC1–AC4](../../../phases/phase-0-mvp/tasks/task-003-auth-and-impersonating-gateway.md)。基線為 `fbc9c77253e152d67a2f2ed7186c93440acbdd23`，接手時僅 orchestrator 管理的 sign-off 有差異。

## 現況與 Target Files

Gateway 的 main 目前只建立 health router 隨即退出。既有 IAM 型別、密碼與身分 helper 已在共用 crate，chart 已定義 gateway 的 image、replicas、servicePort、allowedOrigins。Dockerfile.gateway 使用鎖定依賴建置。下列為實作及測試的完整寫入範圍，Cargo.lock 僅同步 gateway 引入的相依。

- `crates/platform-gateway/Cargo.toml`
- `crates/platform-gateway/src/`
- `deploy/helm/platform-suite/templates/gateway/`
- `Cargo.lock`

## 實作順序與介面

1. 啟動 Axum listener，接上 kube client、User/Group cluster watchers 與 platform-system 的 Session watcher。healthz 檢查程序，readyz 等初次快取同步。將時間、上游位址與 Kubernetes 資料存取接到可用離線 fixture 驅動的入口；正式路徑使用叢集憑證及受信任的 API server 位址。
2. 依 spec §4 提供 providers、login、session、logout。以 User.metadata.name 為主鍵，檢查 disabled 和身分格式；依既有 credentialSecretRef 契約在 akuma-credentials 讀取 Secret，使用 password::extract_password_hash 和 verify_password。在耗時驗證前以帳號及來源作有界、具過期時間的限流，並限制同步驗證的並行量。記錄登入成功、失敗、限流的結構化事件，遮蔽憑證、Cookie、CSRF 與 PHC。未知、停用及密碼不符均回相同的 401。
3. 用 OS 隨機產生至少 32 bytes 的 opaque token，以 identity::hash_session_token 命名 Session，只存 username、expiresAt；建立成功後才送 HttpOnly、Secure、SameSite=Lax、Path=/ Cookie。login 與 session 回傳現行 SessionUser 和 csrfToken，回應禁止快取。建議以標準 HMAC-SHA256、原始 session token 作 key、固定用途字串作訊息產生跨副本一致的 CSRF token。對 logout 和代理的非唯讀 HTTP 方法驗證 X-CSRF-Token，失敗回 403；login 僅接受 JSON 並拒絕不允許的瀏覽器 Origin。Session 快取 miss 直接 GET，過期、已撤銷或停用皆拒絕。logout 成功刪除 CR、通知本機連線並清 Cookie。
4. 所有代理（含 WS 訂閱）共用目的地與身分檢查。僅允許固定 local kube-apiserver 上的相對 API 路徑；依 Kubernetes 路徑結構阻擋所有 proxy 子資源與其尾段，拒絕歧義編碼；合法名為 proxy 的物件按正常資源處理。逐請求以 User/Group 快取與 group.spec.members 算出群組，用共用 identity helper 驗證後加入 akuma 群組及固定的 system:authenticated。剝除來自客戶端的 Impersonate-*、Authorization、Cookie、CSRF 及逐跳標頭，只用 gateway 自己的上游憑證。保留合法 method、query、body、狀態碼、串流；代理成功及錯誤回應覆寫 nosniff 與 CSP sandbox。
5. /ws/watch 及 pods/exec 升級前驗證 Session 及完整 Origin（scheme、host、port 精確匹配，缺失即拒絕）。watch 依 spec §4 的 id 管理 subscribe/unsubscribe、resourceVersion、事件及取消；每次訂閱重新解析身分。exec 協商 Kubernetes 支援的 WS 子協定並雙向傳送各通道。以 Session hash 登記連線，登記後重驗有效性以涵蓋握手期間撤銷；登出、watch delete 或重新 list 發現 Session 消失時，關閉同一 Session 的上下游、終止訂閱並清理登記。到期時亦中止連線。
6. 在 gateway 模板建立 Deployment、Service、可選 TLS Ingress、專用 SA 與 bindings。沿用 gateway.enabled、image、replicas、servicePort、allowedOrigins；Ingress 使用模板內可選設定並記錄啟用參數。Pod 採 non-root、seccomp RuntimeDefault、禁止提權並 drop ALL capabilities。ClusterRole 分列 users/groups 的 impersonate（core）與 User/Group 快取讀取（iam.akuma.io）；Role 限 platform-system 的 Session 取得、監看、建立、刪除，以及 akuma-credentials 的 Secrets get。以 chart render 核對各 binding 的 SA namespace。

## 驗收卡草案 v1 與測試方式

將下列四組 Rust 測試放於 gateway 的 src 下，以 mock Kubernetes API、可擷取請求的 upstream、可控時間及實際 WS 連線驅動正式 router。每個測試篩選命令須顯示至少一項執行。實作與驗收時記錄指令、斷言及 exit code。

1. AC1：執行 `cargo test --locked -p platform-gateway auth_contract` → providers 僅有 local；正確登入回 200 且 Cookie 屬性、Session 名稱與雜湊相符；session cache miss 可還原使用者；過期回 401。連續失敗得到 429、期限後恢復；擷取的 audit 包含結果且無敏感值。另一 Session 的 CSRF 及缺少 CSRF 均無法寫入或登出，正確值可用。
2. AC2、AC3：執行 `cargo test --locked -p platform-gateway proxy_contract` → 上游觀察到可信的 impersonation，變更群組後下一次請求立即反映；所有客戶端認證均被移除。禁用身分及 proxy 子資源（含尾段）無上游呼叫，後者回 403；成功與錯誤回應均有兩個安全標頭。
3. AC3、AC4：執行 `cargo test --locked -p platform-gateway websocket_contract` → 兩種升級對錯誤或缺少 Origin 均回 403；合法 Origin 可收取兩筆獨立 watch 訂閱及交換 exec frame。分別觸發 logout 與模擬管理員停用後的 Session 刪除事件，限時斷言該 Session 的 watch、exec 與上游工作結束，另一有效 Session 仍可用。
4. S6、部署：執行 `helm lint deploy/helm/platform-suite -n platform-system` 及 `helm template suite deploy/helm/platform-suite -n platform-system`，另以 Ingress 啟用與 gateway.enabled=false 各 render 一次 → 核對 Service selector、port、probe、Origin 與 Ingress backend；停用時無 gateway 資源。逐項檢查 SA 綁定的 impersonate 只含 core users/groups，Secret 讀取限 akuma-credentials，無 serviceaccounts impersonation 或 CA Secret 權限。
5. 於可用的隔離 K8s 1.37+ 測試叢集部署 CRD、gateway 與測試 User、Group、Secret，透過 TLS 登入後讀取獲授權資源、開啟 watch 與測試 Pod 的 exec，刪除對應 Session → HTTP 再查回 401，兩條既有 WS 關閉；以 kubectl auth can-i 對 gateway SA 核對上述 RBAC。實作報告附實際結果；缺少叢集時明列此項未驗證，交 Owner 決定後續驗收。

回歸執行 `cargo fmt --all -- --check`、`cargo clippy --locked -p platform-gateway --all-targets -- -D warnings`、`cargo test --locked --workspace`。回退時由 orchestrator 依本次實作差異還原上述 Targets，測試叢集刪除本次 release 與 fixture。PLAN 階段尚未執行產品測試。

<!-- planning complete -->
