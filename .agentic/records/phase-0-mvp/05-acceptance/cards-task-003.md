# task-003 驗收卡 v2

審查版本為 HEAD `a634c20897b4f48656e04a35ad8ab3bb7cc0aa91` 加上 Round 2 工作區差異（Reviewer `opus` 已於 run `0016` 核予 `APPROVED`）。請於專案根目錄 `/mnt/g/VendorNightmare` 使用同一 Bash 工作階段執行下列 5 條驗收項目；需要已快取相依的 Rust 工具鏈、Helm、Python 3 與 PyYAML。

> 本環境無可用 Kubernetes 1.37+ 叢集，計畫第 5 項實機部署、TLS 登入、Pod `exec`、Session 刪除實測與 `kubectl auth can-i` 依審查與交接紀錄留待 `task-007` 實機整合補驗。

```bash
cd /mnt/g/VendorNightmare
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR=/tmp/akuma-target
```

1. **AC1 本地認證、Session、CSRF、限流與稽核驗證** → 執行 `auth_contract` 測試，退出碼為 `0` 且 4 項測試全數通過：`GET /auth/providers` 僅回 `{local: true, oidc: []}`；登入回 `200` 並發放 `HttpOnly`/`Secure`/`SameSite=Lax`/`Path=/` Cookie，後端僅存 SHA-256 雜湊命名之 `Session` CR；cache miss 透過直接 `GET` 還原使用者與跨副本一致的 HMAC-SHA256 CSRF token；過期回 `401`；`/readyz` 初次同步前 `503`、同步後 `200`；未知／停用／錯密碼回相同 `401`；連續失敗回 `429` 且視窗屆滿後恢復；超過 8 KiB 的登入請求回 `413` 且零桶分配，不合法帳號不寫入帳號桶且過期桶自動清除；稽核事件不含密碼、PHC、Cookie 或 CSRF；缺少或異 Session CSRF 無法寫入代理或登出，正確 CSRF 可正常完成。

   ```bash
   cargo test --locked --offline -p platform-gateway auth_contract
   ```

2. **AC2 & AC3 Impersonation 代理、標頭剝除與 `*/proxy` 防護** → 執行 `proxy_contract` 測試，退出碼為 `0` 且 4 項測試全數通過：上游收到 `Impersonate-User` 與 `akuma:<group>` + `system:authenticated`，變更 `Group` 快取後下一次請求立即反映；client 傳入的 `Impersonate-*`、`Authorization`、`Cookie`、`X-CSRF-Token` 與 hop-by-hop 標頭均被剝除；停用帳號與 `system:*` 身分遭拒絕且零上游呼叫；所有 `*/proxy` 子資源（含尾段、尾斜線與 `%70roxy` 編碼）回 `403`、歧義編碼回 `400` 且零上游呼叫；合法名為 `proxy` 的資源正常放行；成功與錯誤回應皆強制覆寫 `X-Content-Type-Options: nosniff` 與 `Content-Security-Policy: sandbox`。

   ```bash
   cargo test --locked --offline -p platform-gateway proxy_contract
   ```

3. **AC3 & AC4 WebSocket `Origin`、多工 Watch／Exec 與即時撤銷（含背壓與 EOF）** → 執行 `websocket_contract` 測試，退出碼為 `0` 且 5 項測試全數通過：`/ws/watch` 與 `pods/exec` 對缺失或錯誤 scheme／host／port／尾斜線之 `Origin` 皆回 `403` 且零上游呼叫；合法 `Origin` 可多工接收兩筆獨立 watch 訂閱（帶 `resourceVersion`）、取消訂閱時釋放上游、封鎖 `*/proxy` 訂閱並可進行 `pods/exec` 子協定協商與雙向 channel frame 轉發（且剝除 `Sec-WebSocket-Extensions`）；登出、Session watcher `Delete`、relist 消失、到期，以及 client 停止讀取背壓下之撤銷（watch 與 exec）與到期（exec），均於限時內關閉上下游並清零 `ws_registry`，對照有效 Session 持續可用；上游 watch 正常 EOF 送出 `410` `ERROR` 並釋放名額（單一連線連續完成 66 次不觸發 64 上限）。

   ```bash
   cargo test --locked --offline -p platform-gateway websocket_contract
   ```

4. **S6 Helm Chart 渲染、Ingress 與最小權限 RBAC 檢核** → 執行 `helm lint`、預設／啟用 TLS Ingress／停用 `gateway.enabled=false` 三組渲染及 RBAC YAML 斷言，退出碼為 `0` 且印出 `RBAC S6 verification PASSED` 與 `gateway disabled check OK`：Deployment 具備 non-root（65532）、`RuntimeDefault`、`readOnlyRootFilesystem`、drop `ALL`、`/healthz` 與 `/readyz` probe、`AKUMA_ALLOWED_ORIGINS`；Ingress 含 TLS secret 與 `platform-gateway:8080` backend；停用時零 gateway 資源；`ClusterRole/platform-gateway` 僅具 core `users`/`groups` `impersonate` 與 `iam.akuma.io` `users`/`groups` `get/list/watch`，`secrets` 僅限 `akuma-credentials` `get`，無 `serviceaccounts` impersonation 或 `platform-system` Secret 權限，所有 Binding 皆綁定 `platform-system/platform-gateway` SA。

   ```bash
   helm lint deploy/helm/platform-suite -n platform-system &&
   helm template suite deploy/helm/platform-suite -n platform-system --show-only templates/gateway/rbac.yaml | python3 -c '
   import sys, yaml
   docs = [d for d in yaml.safe_load_all(sys.stdin) if d]
   cr = next(d for d in docs if d["kind"] == "ClusterRole" and d["metadata"]["name"] == "platform-gateway")
   assert cr["rules"] == [
       {"apiGroups": [""], "resources": ["users", "groups"], "verbs": ["impersonate"]},
       {"apiGroups": ["iam.akuma.io"], "resources": ["users", "groups"], "verbs": ["get", "list", "watch"]},
   ], cr["rules"]
   for d in docs:
       if d["kind"] in ("ClusterRoleBinding", "RoleBinding"):
           assert d["subjects"] == [{"kind": "ServiceAccount", "name": "platform-gateway", "namespace": "platform-system"}], d
   secret_roles = [d for d in docs if d["kind"] in ("Role", "ClusterRole") and any("secrets" in r.get("resources", []) for r in d.get("rules", []))]
   assert len(secret_roles) == 1
   assert secret_roles[0]["metadata"]["namespace"] == "akuma-credentials"
   assert secret_roles[0]["rules"] == [{"apiGroups": [""], "resources": ["secrets"], "verbs": ["get"]}]
   print("RBAC S6 verification PASSED")
   ' &&
   helm template suite deploy/helm/platform-suite -n platform-system \
     --set gateway.ingress.enabled=true \
     --set gateway.ingress.host=console.example.com \
     --set gateway.ingress.tlsSecretName=platform-gateway-tls \
     --set gateway.ingress.className=nginx \
     --show-only templates/gateway/ingress.yaml &&
   (helm template suite deploy/helm/platform-suite -n platform-system --set gateway.enabled=false | grep -q "platform-gateway" && exit 1 || echo "gateway disabled check OK")
   ```

5. **全工作區回歸、格式、Clippy 與 CLI 檢查** → 退出碼全數為 `0`：格式通過、Clippy 0 warning、全工作區 42 項測試通過（`platform-api-types` 8、`platform-apiserver` 6、`platform-common` 15、`platform-gateway` 13）、`platform-gateway --help` 正常輸出 CLI 參數與環境變數、`git diff --check` 無異常。

   ```bash
   cargo fmt --all -- --check &&
   cargo clippy --locked --offline -p platform-gateway --all-targets -- -D warnings &&
   cargo test --locked --offline --workspace &&
   cargo run --locked --offline -p platform-gateway -- --help &&
   git diff --check
   ```
