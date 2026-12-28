# Owner Acceptance Evidence: task-003 (Round 2)

- **Run ID**: `0018`（ACCEPT）
- **Date**: `2026-12-28`
- **Role / Model**: Owner 模型 `neon`（受使用者委任）
- **Track / Scope / Task**: Phase Track / `phase-0-mvp` / `task-003`（Local-Auth & Impersonating Gateway）
- **Acceptance Card**: [cards-task-003.md](../../05-acceptance/cards-task-003.md) (`v2`)
- **Walkthrough**: [walkthrough-task-003.md](../../05-acceptance/walkthrough-task-003.md)
- **Reviewed Baseline**: HEAD `a634c20897b4f48656e04a35ad8ab3bb7cc0aa91`（產品基線 `fbc9c77253e152d67a2f2ed7186c93440acbdd23`）加上 Round 2 工作區差異
- **Overall Verdict**: **PASS（全部 5 項通過）**

> 註：依 run `0012`（PLAN_REVIEW）決議與交接紀錄，目前環境無可用 Kubernetes 1.37+ 叢集，計畫第 5 項之實機叢集部署、TLS 登入、Pod `exec`、Session 刪除實測與 `kubectl auth can-i` 標記為「未執行」，留待 `task-007` 補驗。本次驗收逐條實測驗收卡 `v2` 全部 5 項離線契約、Helm／RBAC 與工作區回歸檢查。

---

## 逐條實測紀錄

### 驗收項 1：AC1 本地認證、Session、CSRF、限流與稽核驗證

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target && cargo test --locked --offline -p platform-gateway auth_contract
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
      Finished `test` profile [unoptimized + debuginfo] target(s) in 0.41s
       Running unittests src/lib.rs (/tmp/akuma-target/debug/build/platform-gateway/d409ec6995a4481b/out/platform_gateway-d409ec6995a4481b)

  running 4 tests
  test tests::auth_contract_rate_limiter_bounds_memory_body_size_and_sweeps_expired ... ok
  test tests::auth_contract_providers_login_session_cache_miss_expiry_and_logout ... ok
  test tests::auth_contract_csrf_origin_and_content_type_guards ... ok
  test tests::auth_contract_rate_limit_concurrency_uniform_401_and_redacted_audit ... ok

  test result: ok. 4 passed; 0 failed; 0 ignored; 0 measured; 9 filtered out; finished in 1.51s

       Running unittests src/main.rs (/tmp/akuma-target/debug/build/platform-gateway/3f3f9547df100d44/out/platform_gateway-3f3f9547df100d44)

  running 0 tests

  test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
  ```
- **判定**：**PASS**（4 項 `auth_contract` 測試全數通過，退出碼 0）。

---

### 驗收項 2：AC2 & AC3 Impersonation 代理、標頭剝除與 `*/proxy` 防護

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target && cargo test --locked --offline -p platform-gateway proxy_contract
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
      Finished `test` profile [unoptimized + debuginfo] target(s) in 0.42s
       Running unittests src/lib.rs (/tmp/akuma-target/debug/build/platform-gateway/d409ec6995a4481b/out/platform_gateway-d409ec6995a4481b)

  running 4 tests
  test tests::proxy_contract_impersonation_live_group_refresh_and_header_stripping ... ok
  test tests::proxy_contract_preserves_streaming_and_enforces_security_headers_on_success_and_error ... ok
  test tests::proxy_contract_blocks_proxy_subresources_and_allows_objects_named_proxy ... ok
  test tests::proxy_contract_rejects_disabled_and_forbidden_identities_without_upstream_call ... ok

  test result: ok. 4 passed; 0 failed; 0 ignored; 0 measured; 9 filtered out; finished in 0.79s

       Running unittests src/main.rs (/tmp/akuma-target/debug/build/platform-gateway/3f3f9547df100d44/out/platform_gateway-3f3f9547df100d44)

  running 0 tests

  test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
  ```
- **判定**：**PASS**（4 項 `proxy_contract` 測試全數通過，退出碼 0）。

---

### 驗收項 3：AC3 & AC4 WebSocket `Origin`、多工 Watch／Exec 與即時撤銷（含背壓與 EOF）

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target && cargo test --locked --offline -p platform-gateway websocket_contract
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
      Finished `test` profile [unoptimized + debuginfo] target(s) in 0.39s
       Running unittests src/lib.rs (/tmp/akuma-target/debug/build/platform-gateway/d409ec6995a4481b/out/platform_gateway-d409ec6995a4481b)

  running 5 tests
  test tests::websocket_contract_origin_enforcement_for_watch_and_exec ... ok
  test tests::websocket_contract_multiplexed_watch_and_exec_bidirectional_frames ... ok
  test tests::websocket_contract_upstream_watch_normal_eof_notifies_client_and_frees_slot ... ok
  test tests::websocket_contract_revocation_on_logout_watcher_delete_relist_and_expiry ... ok
  test tests::websocket_contract_revocation_and_expiry_under_client_backpressure ... ok

  test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 8 filtered out; finished in 1.57s

       Running unittests src/main.rs (/tmp/akuma-target/debug/build/platform-gateway/3f3f9547df100d44/out/platform_gateway-3f3f9547df100d44)

  running 0 tests

  test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
  ```
- **判定**：**PASS**（5 項 `websocket_contract` 測試全數通過，退出碼 0）。

---

### 驗收項 4：S6 Helm Chart 渲染、Ingress 與最小權限 RBAC 檢核

- **指令**：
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
  另執行預設 Deployment 與 Service 渲染檢核：
  ```bash
  helm template suite deploy/helm/platform-suite -n platform-system --show-only templates/gateway/deployment.yaml --show-only templates/gateway/service.yaml
  ```
- **Exit Code**：`0`（兩組指令皆為 `0`）
- **實際輸出**：
  ```text
  ==> Linting deploy/helm/platform-suite
  [INFO] Chart.yaml: icon is recommended

  1 chart(s) linted, 0 chart(s) failed
  RBAC S6 verification PASSED
  ---
  # Source: platform-suite/templates/gateway/ingress.yaml
  apiVersion: networking.k8s.io/v1
  kind: Ingress
  metadata:
    name: platform-gateway
    namespace: platform-system
    labels:
      app.kubernetes.io/name: platform-gateway
      app.kubernetes.io/part-of: akuma-platform-suite
  spec:
    ingressClassName: nginx
    tls:
      - hosts:
          - "console.example.com"
        secretName: "platform-gateway-tls"
    rules:
      - host: "console.example.com"
        http:
          paths:
            - path: /
              pathType: Prefix
              backend:
                service:
                  name: platform-gateway
                  port:
                    number: 8080

  gateway disabled check OK
  ```
  預設 Deployment／Service 渲染確認：`serviceAccountName: platform-gateway`、`runAsNonRoot: true`、`runAsUser: 65532`、`seccompProfile.type: RuntimeDefault`、`readOnlyRootFilesystem: true`、`allowPrivilegeEscalation: false`、`capabilities.drop: ["ALL"]`、`/healthz` 與 `/readyz` probe、`AKUMA_ALLOWED_ORIGINS: "http://localhost:5173,http://localhost:8080"`、Service selector `app.kubernetes.io/name: platform-gateway`、port `8080`。
- **判定**：**PASS**。

---

### 驗收項 5：全工作區回歸、格式、Clippy 與 CLI 檢查

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target &&
  cargo fmt --all -- --check &&
  cargo clippy --locked --offline -p platform-gateway --all-targets -- -D warnings &&
  cargo test --locked --offline --workspace &&
  cargo run --locked --offline -p platform-gateway -- --help &&
  git diff --check
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
      Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.44s
      Finished `test` profile [unoptimized + debuginfo] target(s) in 0.44s
       Running unittests src/lib.rs (platform-api-types): 8 passed; 0 failed
       Running unittests src/bin/crdgen.rs (platform-api-types): 0 passed; 0 failed
       Running unittests src/lib.rs (platform-apiserver): 0 passed; 0 failed
       Running unittests src/main.rs (platform-apiserver): 0 passed; 0 failed
       Running tests/offline.rs (platform-apiserver): 6 passed; 0 failed
       Running unittests src/lib.rs (platform-common): 15 passed; 0 failed
       Running unittests src/bin/seed-password.rs (platform-common): 0 passed; 0 failed
       Running unittests src/main.rs (platform-controller): 0 passed; 0 failed
       Running unittests src/lib.rs (platform-gateway): 13 passed; 0 failed
       Running unittests src/main.rs (platform-gateway): 0 passed; 0 failed
       Doc-tests (platform_api_types / platform_apiserver / platform_common / platform_gateway): 0 passed; 0 failed
     Compiling platform-gateway v0.1.0 (/mnt/g/VendorNightmare/crates/platform-gateway)
      Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.27s
       Running `/tmp/akuma-target/debug/platform-gateway --help`
  Akuma Multi-Tenant Local-Auth & Impersonating Kubernetes Console Gateway

  Usage: platform-gateway [OPTIONS]
  ... (--listen-addr, --allowed-origins, --static-dir, --session-ttl-seconds, --cookie-name, --cookie-secure, --trust-proxy-headers, --login-rate-limit-max, --login-source-rate-limit-max, --login-rate-limit-window-seconds, --max-concurrent-logins, --max-proxy-body-bytes, -h/--help)
  ```
- **判定**：**PASS**（格式、Clippy、全工作區 42 項測試（8 + 6 + 15 + 13）、CLI `--help` 與 `git diff --check` 全數退出碼 0）。

---

## 未執行項目（已依 run `0012` 決議延後）

- 實機 Kubernetes 1.37+ 叢集部署、TLS 登入、Pod `exec`、Session 刪除實測與 `kubectl auth can-i`：**未執行**（本環境無可用實機叢集，依 run `0012` 決議延後至 `task-007` 補驗）。

---

## 結論

驗收卡 `v2` 全部 5 項皆實測通過（0 失敗），工作區無殘留暫存檔。Owner 模型 `neon`（受使用者委任）判定 `task-003` **ACCEPT 通過**，將任務檔狀態更新為 `CLOSED` 並回報 `approve`。
