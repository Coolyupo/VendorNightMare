# Owner Acceptance Evidence · task-109（Round 1）

- **Phase / Task**: `phase-1` / `task-109`（部署、`dev` 範例與 build 腳本）
- **Owner**: `neon`（run `0144`，代使用者執行 ACCEPT）
- **Date**: `2026-12-31`
- **Acceptance Card**: [cards-task-109.md](../../05-acceptance/cards-task-109.md)（`v1`）
- **Walkthrough**: [walkthrough-task-109.md](../../05-acceptance/walkthrough-task-109.md)
- **Evaluated Baseline**: `4de6f0404d99694866df132e7803dd466e4ab69e` + run `0142` 審查 `APPROVED` 之工作區差異

---

## 逐條實測紀錄與判定

### 第 1 條：Helm Ingress 預設、指定主機與完整 TLS 設定渲染（AC37）

- **執行指令**：分別以預設值、`gateway.ingress.enabled=true,gateway.ingress.host=console.example.com`，以及加上 `className=cilium`、`tlsSecretName=console-tls`、`annotations={"example.com/proxy":"enabled"}` 執行 `helm template akuma deploy/helm/platform-suite -n platform-system`，並解析渲染 YAML 驗證。
- **實際輸出**：
  ```text
  ITEM1_PASS defaultNoIngressNoDev=true enabledHostHttpsOriginAndSecureCookie=true fullIngressClassAnnotationsTls=true
  ```
- **判定**：**PASS**（預設無 Ingress 且無 `dev` 範例；指定主機自動於 `AKUMA_ALLOWED_ORIGINS` 附加 `https://console.example.com`、保留原有 localhost origin、`AKUMA_COOKIE_SECURE="true"` 且省略 `ingressClassName`；完整設定正確呈現 `cilium`、`example.com/proxy: enabled` 與 `console-tls`。）

### 第 2 條：輸入驗證、HTTP 模式與 Client Dry-Run NOTES 警告（AC38）

- **執行指令**：
  - 缺 `host`：`helm template ... --set gateway.ingress.enabled=true`
  - 衝突：`helm template ... --set gateway.ingress.enabled=true,gateway.ingress.host=console.example.com,gateway.ingress.insecureHttp=true,gateway.ingress.tlsSecretName=console-tls`
  - 明文 HTTP：`helm template ... --set gateway.ingress.enabled=true,gateway.ingress.host=console.example.com,gateway.ingress.insecureHttp=true`
  - 空暫存 `KUBECONFIG` 下執行 `helm install akuma deploy/helm/platform-suite -n platform-system --dry-run=client ...` 檢查 NOTES（暫存檔結束自動清理）。
- **實際輸出**：
  ```text
  ITEM2_PASS missingHostRc=1 conflictRc=1 insecureHttpOriginAndCookieFalse=true dryRunNotesWarning=true
  ```
- **判定**：**PASS**（缺 `host` 與 `insecureHttp`/`tlsSecretName` 衝突皆回傳非 0 並清楚指出原因；HTTP 模式附加 `http://console.example.com`、`AKUMA_COOKIE_SECURE="false"`，NOTES 印出明文傳輸測試警告且不再出現 Secure cookie 敘述。）

### 第 3 條：`dev-owner.yaml` Schema、雜湊密碼驗證與 Controller RBAC 測試替身（AC39、AC40）

- **執行指令**：
  - `python3 -B tests/e2e/offline/examples_test.py`（exit `0`）
  - `cargo test --offline --locked -p platform-controller dev_owner_example_grants_admin_only_in_dev_and_uses_platform_password_hash`（exit `0`）
- **實際輸出**：
  ```text
  PASS dev-owner schema, namespace isolation and hashed-only Secret
  PASS schema check rejects unknown fields, wrong types, enums, patterns and missing required fields
  test testing::dev_owner_example_grants_admin_only_in_dev_and_uses_platform_password_hash ... ok
  ```
- **判定**：**PASS**（範例僅含雜湊密碼、平台驗證只接受 `dev` 並拒絕錯誤密碼、只在 `dev` namespace 綁定 `admin` RoleBinding 且無 ClusterRoleBinding；第 1 條已確認預設 Helm 渲染不含 `dev`。）

### 第 4 條：假 Docker 離線驗證映像建置腳本（AC41、AC42）

- **執行指令**：`python3 -B tests/e2e/offline/build_images_test.py`（exit `0`）
- **實際輸出**：
  ```text
  PASS all three default builds from another directory, Console build arg and printed commands
  PASS overrides with string tag, repeated component and checkout path with spaces
  PASS partial selection uses fixed build order
  PASS failure stops before the third build and emits no follow-up commands
  PASS help and argument validation run no external tools
  ```
- **判定**：**PASS**（從 repo 外目錄依序建置三個預設 Artifact Registry 映像，gateway 帶 `BUILD_WEB=true`，印出三行 push 與 Helm 指令，支援覆寫與單一元件，第二個失敗即停止且不印 push，`--help` 與錯誤參數零外部工具呼叫。）

### 第 5 條：Kubernetes 1.37／1.38 版本守門與全 Phase 共通檢查（AC43、AC1–AC3）

- **執行指令與實際輸出**：

| 目錄 | 命令 | Exit Code | 實際輸出摘要 |
| --- | --- | --- | --- |
| repo 根目錄 | `helm template ... --kube-version 1.37.0` / `1.38.0` / `1.36.0` | `0` / `0` / `1` | `ITEM5_HELM_KUBE_PASS k137=0 k138=0 preflight=alpine/kubectl:1.38.0 k136_rc=1` |
| `web/` | `npm run lint` | `0` | ESLint 通過 |
| `web/` | `npm run typecheck` | `0` | `tsc --noEmit` 通過 |
| `web/` | `npm test` | `0` | 25 個測試檔、170 項測試通過（含 `watch.test.ts` 無 `crypto.randomUUID` 測試） |
| `web/` | `npm run build` | `0` | `vite build` 建置成功（1.43s） |
| `web/` | `npm run check:browser` | `0` | 10 項全 phase Chromium 模擬情境全數 PASS |
| repo 根目錄 | `cargo fmt --all -- --check` | `0` | 格式檢查通過 |
| repo 根目錄 | `cargo test --offline --locked --workspace` | `0` | 78 項測試通過（`platform-api-types` 9、`platform-apiserver` 7、`platform-common` 15、`platform-controller` 34、`platform-gateway` 13） |
| repo 根目錄 | `tests/e2e/run.sh offline` | `0` | `syntax`、`chart`、`rbac`、`rbac-live`（173 項）、`guards`（接受 1.37/1.38/1.38+、拒絕 1.36/1.39）、`client`、`examples`、`build-images` 全數 `exit 0` |
| repo 根目錄 | `python3 crates/platform-controller/scripts/check-chart.py` & `python3 crates/platform-apiserver/scripts/check-chart.py` | `0` | 兩支 chart 檢查均通過 |
| repo 根目錄 | `cargo run --offline --locked -q -p platform-api-types --bin crdgen -- --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds` & `diff -r deploy/crds deploy/helm/platform-suite/crds` | `0` | 兩處 CRD 與產生器完全一致 |
| repo 根目錄 | `git diff --exit-code e424185efe46e63d90f7ad3d6369537685ba1791 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml'` | `0` | 全 phase 無新增 npm 或 Rust 相依套件 |

- **判定**：**PASS**

---

## 🏁 總結判定

驗收卡 `v1` 共 5 條與全 phase 共通驗收條件 AC1–AC3 全數實測通過（**ALL PASS**），核可結案並將任務檔狀態更新為 `CLOSED`。
