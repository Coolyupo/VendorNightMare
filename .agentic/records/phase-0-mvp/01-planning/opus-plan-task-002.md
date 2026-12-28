# Implementation Plan: opus - task-002 / Rust Kubernetes Aggregated API Server

- **Drafted by**: opus（Planner，run `0002`）
- **Date / Version**: 2026-12-28 / v1
- **Phase / Task**: `phase-0-mvp` / `task-002`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`，§1、§2、§3、§5)
- **Task**: [task-002-rust-aggregated-apiserver.md](../../../phases/phase-0-mvp/tasks/task-002-rust-aggregated-apiserver.md)
- **Git Baseline**: `e5441ba`（分支 `feature-loop-poc`，追蹤檔案無未提交變更）
- **取代**: [antigravity-task-002-plan.md](antigravity-task-002-plan.md) (`v3`，僅保留作歷史；其設計方向沿用，差異見「規劃時發現的問題」)
- **角色**: Implementer `astra` · Reviewer `neon` · Owner `neon`

---

## 🎯 Goal Summary

把 `platform-apiserver` 骨架做成可註冊到 Kubernetes Aggregation Layer 的 API Server，提供三個端點：

| 端點 | 動作 |
| :--- | :--- |
| `tenancy.api.akuma.io/v1alpha1/projects` | list、get、create，支援 `as=Table`；不支援 watch |
| `console.api.akuma.io/v1alpha1/me` | get、update，只限呼叫者本人 |
| `iam.api.akuma.io/v1alpha1/passwordchanges` | create |

另附 Helm 模板（`APIService`、Service、Deployment、RBAC）。不做 Catalog 聚合端點、watch、OIDC。

## 🔎 規劃時發現的問題與決定

這幾項是舊 plan 或 spec 沒寫清楚、照做會出錯的地方。Owner 核可本 plan 即核可這些決定。

1. **不能用 `create passwordchanges` 判斷管理員。** Spec §3 說具備此權限者可改任何人的密碼，但 C5 又把同一權限給了 `system:authenticated`，兩者並用會讓任何登入者都能重設 `admin` 的密碼。
   → 管理員路徑改以 SAR `update` `users.iam.akuma.io`（`name=<目標使用者>`）判斷。`akuma:iam-admin` 與 cluster-admin 都有此權限，一般使用者沒有。
2. **`GET .../me` 在 kube-apiserver 會被視為 `list`。** 路徑沒有資源名稱時，RequestInfo 會把 GET 解析成 `list`。只給 `get`/`update` 時 alice 會收到 403。
   → `akuma:self-service` 對 `me` 給 `get`、`list`、`update`。
3. **Serving cert 由 `task-006` 的 controller 簽發，但它還沒實作。** 本 task 單獨安裝時沒有憑證，也沒有 `caBundle`。
   → 增加子命令 `platform-apiserver bootstrap-certs`，由操作者用自己的 kubeconfig 執行，直接呼叫 `platform-common::tls` 既有函式。叢集內的 ServiceAccount 不取得 `akuma-ca` 權限（S6）。`task-006` 完成後兩者產生相同的物件，可重複執行。
4. **`Cargo.lock` 必須列入 Target Files。** 本 crate 新增依賴（全部來自既有 `[workspace.dependencies]`）會改動 lockfile，而 `docker/Dockerfile.rust` 用 `--locked` 建置。根目錄 `Cargo.toml` 不動（D4）。
5. **目前環境連不到實機叢集。** 規劃時 `kubectl version` 對 `192.168.3.111:6443` 回 `network is unreachable`，docker socket 無權限，`dl.k8s.io` 與 `github.com` 也被擋，無法在本機起 kube-apiserver。該 context 又是使用者的實機叢集，不應在未經同意下安裝 chart。
   → 驗收分兩層：離線層必做且可獨立判定；實機層提供完整指令，沒有叢集時記為「未執行」，併入 `task-007` AC1/AC3 補驗。**這會把 AC1、AC2 的實機部分延後，請 Owner 在 PLAN_REVIEW 明確裁示。**

## ✅ 可觀察的驗收條件

離線層（真實 TLS 與 HTTP、記憶體內的假 Kubernetes 後端）：

- **P1（AC1）**：無 client cert 時 `/healthz`、`/readyz` 回 200，`/apis/**`、`/openapi/**` 回 401 `Status`；由其他 CA 簽發的 client cert 連線失敗；CN 不在 allowed-names 時回 401；正確的 front-proxy cert 回 200。只帶 `X-Remote-User` 而沒有憑證時不得通過。
- **P2（AC2）**：alice（`akuma:team-a-dev`）list 得到 `team-a`、沒有 `team-b`；`as=Table` 回 `meta.k8s.io/v1` `Table`；get `team-b` 回 404；`?watch=true` 回 405。
- **P3（AC2）**：alice POST 到 `team-a` 回 403；Tenant admin POST 回 201，namespace 帶正確標籤；同名再 POST 回 409。
- **P4（AC3）**：`PUT me` 只寫入與呼叫者同名的 `UserPreference`；body 宣稱其他使用者時回 400，且不寫入任何資料。
- **P5（AC4）**：自助改密碼時 `currentPassword` 正確回 201，錯誤或缺少回 403；alice 改 bob 回 403；iam-admin 改 bob 回 201。寫入的 Secret 為 `akuma-credentials/user-<name>`，內容可由 `verify_password` 驗證。回應與日誌都不含明文密碼。
- **P6（C5/S6）**：`helm lint`、`helm template` 通過；render 結果中 apiserver 對 `platform-system` 的 Secret 沒有任何權限，`akuma:self-service` 的 verbs 與上述一致。
- **P7**：fmt、clippy、全 workspace 測試通過。

實機層（K8s 1.37，需使用者可用的叢集）：三個 `APIService` 皆 `AVAILABLE=True`；`kubectl --as=alice --as-group=akuma:team-a-dev get projects` 只列出 `team-a`。

## 🛠️ Architecture & Target Files

- `[MODIFY] crates/platform-apiserver/**`
- `[MODIFY] deploy/helm/platform-suite/templates/apiserver/**`（`_placeholder.tpl` 改為實際模板）
- `[MODIFY] Cargo.lock`（只允許 `platform-apiserver` 的依賴清單變動，不升級任何版本）

不改 `platform-common`、`platform-api-types`、`values.yaml`、`docker/**`、`deploy/dev/**` 與根目錄 `Cargo.toml`。缺功能時在本 crate 內補；確實需要改共用檔時回報 `blocked`。

Crate 結構（lib + main，讓測試與 example 共用同一份 router）：

| 檔案 | 職責 |
| :--- | :--- |
| `src/lib.rs`、`src/main.rs` | 模組匯出；CLI：`serve`（預設）與 `bootstrap-certs` |
| `src/error.rs` | `ApiError` → `metav1::Status`（400/401/403/404/405/409/422/500） |
| `src/authn.rs` | 解析 requestheader ConfigMap、檢查 CN、由標頭取得 `UserInfo` |
| `src/server.rs` | TLS listener、憑證與 CA 熱重載、health listener |
| `src/authz.rs` | `AuthzEvaluator` trait 與 SAR 實作 |
| `src/store.rs` | `StoreBackend` trait 與 kube 實作 |
| `src/discovery.rs`、`src/openapi.rs`、`src/table.rs` | Discovery、OpenAPI v3、Table |
| `src/handlers/{projects,me,passwordchanges}.rs` | 三個端點 |
| `tests/**` | 整合測試與共用的記憶體後端 |
| `examples/mock_server.rs`、`scripts/offline-acceptance.sh` | 離線驗收：以假後端起真實 TLS 服務並用 `curl` 逐條檢查 |

假後端只存在於 `tests/` 與 `examples/`，不進正式 binary。

## 🔗 Interface & Mock Strategy

**TLS 與身分（D1）**

- 8443 使用 optional client cert：`WebPkiClientVerifier` 加 `allow_unauthenticated()`，信任根只取自 `kube-system/extension-apiserver-authentication` 的 `requestheader-client-ca-file`。
- `/apis/**` 與 `/openapi/**` 由中介層要求已驗證的 peer cert，且 CN 符合 `requestheader-allowed-names`（空清單表示不限制 CN）。通過後才讀取 user、uid、group、extra 標頭；標頭名稱以 ConfigMap 為準。沒有使用者名稱時回 401。
- ConfigMap 缺少或 CA 無效時一律拒絕，`/readyz` 回 503。
- 每 60 秒重讀 ConfigMap、每 30 秒重讀掛載的憑證檔。重載失敗時保留上一份有效設定並記錄警告。
- 每條連線的 TLS handshake 在獨立 task 執行，10 秒逾時，避免慢速連線卡住 accept。
- 另在 8081（`values.yaml` 既有的 `healthPort`）提供純 HTTP health，kubelet probe 使用這個 port。8443 也保留 `/healthz`、`/readyz`。

**授權**

- 每個資源請求先做一次 SAR（帶 user、uid、groups、extra）。SAR 出錯時回 500，不得放行。
- Discovery 與 OpenAPI 只要求 front-proxy 認證，不做 SAR。

**`projects`（C2/C4）**

- SAR `list namespaces`（全叢集）允許 → 回傳全部 namespace；否則只回傳標籤對應的 Tenant 中，admins、members 或 viewers 含呼叫者的 namespace。
- 比對規則：`User` 比對使用者名稱；`Group <g>` 只比對 `akuma:<g>`，不可比對未加前綴的 `<g>`。
- 看不到的 project 一律回 404，不透露是否存在。
- POST：呼叫者須在目標 `Tenant.spec.admins`，或 SAR `create namespaces` 允許。非管理員指定不存在的 Tenant 時同樣回 403；叢集管理員則回 422。
- 建立的 namespace 帶 `tenancy.akuma.io/tenant` 與 `pod-security.kubernetes.io/enforce=<podSecurityLevel>`，避免 controller 協調前出現空窗。`displayName` 存在註解 `tenancy.akuma.io/display-name`。
- 名稱須為 DNS label，並拒絕 `kube-` 開頭（422）。
- `watch=true` 回 405；`labelSelector`、`fieldSelector` 回 400，不可默默忽略。

**`me`**

- 使用者名稱須通過 `validate_local_username`，否則回 403。
- PUT 只採用 `preference`。`username` 或 `metadata.name` 有值且不是呼叫者時回 400。
- 寫入採 get 後 create 或 replace（帶 `resourceVersion`），衝突時重試一次。

**`passwordchanges`（D3）**

- 先檢查目標 `User` 存在；為避免探測帳號，非管理員對他人一律回 403，不論帳號是否存在。
- 自助路徑須附正確的 `currentPassword`，且帳號未停用。
- Argon2 在 `spawn_blocking` 執行，同時最多 4 個。新密碼不可為空，上限 1024 bytes；body 上限 64 KiB。
- 以 `build_credential_secret` 產生 Secret 後用 server-side apply 寫入。成功回 201 與 `Status: Success`，不回傳輸入內容。

**寫入端點共通**：`dryRun=All` 時執行全部檢查但不寫入；其他 `dryRun` 值回 400。

**Discovery / OpenAPI**：提供 `/apis`、`/apis/{group}`、`/apis/{group}/v1alpha1` 傳統格式（kube-apiserver 會自行轉成聚合 discovery），以及 `/openapi/v3` 索引與各 group 文件。`/openapi/v2` 回 404。

**給後續 task 的固定名稱**

| 項目 | 值 | 使用者 |
| :--- | :--- | :--- |
| Service / Deployment / ServiceAccount | `platform-system/platform-apiserver` | `task-006`、`task-007` |
| Serving cert Secret | `platform-system/platform-apiserver-tls` | `task-006` 簽發與續簽 |
| DNS SAN | `platform-apiserver.platform-system.svc`、加 `.cluster.local` | `task-006` |
| `APIService` | `v1alpha1.{tenancy,console,iam}.api.akuma.io` | `task-006` 注入 `caBundle` |

`task-006` 的 `ValidatingAdmissionPolicy` 必須允許 `system:serviceaccount:platform-system:platform-apiserver` 建立帶 tenant 標籤的 namespace。

**Mock**：`AuthzEvaluator` 與 `StoreBackend` 使用泛型與原生 async trait（沿用 `SecretStore` 的寫法，不加 `async-trait`）。TLS 整合測試用 `tokio::io::duplex`，不佔 port，在禁止開 socket 的 sandbox 也能執行。Mock 結果不得寫成實機結果。

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] 記錄基線；在 crate `Cargo.toml` 加入所需的 workspace 依賴，以 `--offline` 更新 `Cargo.lock` 並確認沒有版本升級。
2. [ ] 完成 `error`、`authn`、`authz`、`store` 與單元測試。
3. [ ] 完成 `server`：optional client cert、CN 檢查、熱重載、handshake 逾時與 health listener。
4. [ ] 完成 discovery、OpenAPI、Table。
5. [ ] 完成 `projects`、`me`、`passwordchanges`，每個拒絕路徑都要有測試，並斷言後端沒有被寫入。
6. [ ] 完成 `main.rs` 的 `serve` 與 `bootstrap-certs`。後者依序呼叫 `ensure_default_ca`、`ensure_serving_cert_secret`，再對三個 `APIService` 呼叫 `inject_apiservice_ca_bundle`。
7. [ ] 撰寫 Helm 模板，全部受 `.Values.apiserver.enabled` 控制：
   - Deployment 符合 PSA `restricted`（非 root、唯讀根檔案系統、drop ALL、`RuntimeDefault` seccomp），掛載 `platform-apiserver-tls`，probe 指向 8081。
   - 三個 `APIService` 不寫 `caBundle`（避免升級時覆蓋注入值），也不得設定 `insecureSkipTLSVerify`。
   - 伺服器 RBAC：`subjectaccessreviews` create；`namespaces` get/list/create；`tenants` get/list；`users` get；`userpreferences` get/create/update；`akuma-credentials` 內 `secrets` get/create/patch；`kube-system` 的 `extension-apiserver-authentication-reader` RoleBinding。
   - 使用者 RBAC：`akuma:self-service` 綁定 `system:authenticated`；`akuma:iam-admin` 不預設綁定任何人。
8. [ ] 完成 `examples/mock_server.rs` 與 `scripts/offline-acceptance.sh`。腳本自行產生暫存憑證（放 `mktemp -d`，結束時清除）、起服務、逐條 `curl` 並印出預期與實際結果，任何一條不符就以非 0 結束。
9. [ ] 執行下方全部檢查，寫測試報告與 review request。

## 🧪 Verification & Rollback Plan

規劃時已確認：在 sandbox 內，`cargo test --workspace --locked --offline` 可離線執行。若找不到 `cargo`，先把 `$HOME/.cargo/bin` 加進 `PATH`。

```bash
export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR="${TMPDIR:-/tmp}/akuma-target"
cargo fmt --check
cargo clippy --workspace --all-targets --locked --offline -- -D warnings
cargo test --workspace --locked --offline
bash crates/platform-apiserver/scripts/offline-acceptance.sh
helm lint deploy/helm/platform-suite -n platform-system
helm template platform-suite deploy/helm/platform-suite -n platform-system
```

**實機層**（只在使用者同意使用的叢集執行，映像須先建置並載入）：

```bash
helm install platform-suite deploy/helm/platform-suite -n platform-system --create-namespace
cargo run -p platform-apiserver -- bootstrap-certs
kubectl apply -f deploy/dev/seed-alice.yaml
kubectl get apiservice | grep api.akuma.io
kubectl --as=alice --as-group=akuma:team-a-dev get projects
```

**Acceptance Card Draft**（離線層，Owner 可逐條執行）：

1. 執行 `offline-acceptance.sh` 的 TLS 段 → 無憑證時 `/healthz` 為 200、`/apis/...` 為 401；front-proxy 憑證為 200；其他 CA 的憑證連線失敗。
2. 執行 projects 段 → alice 的 Table 只有 `team-a`；alice POST 為 403；Tenant admin POST 為 201，重複為 409。
3. 執行 me 與 passwordchanges 段 → alice 只能改自己的偏好；改 bob 密碼為 403；自己的 `currentPassword` 正確為 201、錯誤為 403。
4. 執行 `helm template` → 有三個 `APIService`，apiserver 沒有任何 `platform-system` Secret 權限。
5. 執行 fmt、clippy、workspace 測試 → 全部 exit 0。

**Rollback**：變更只在上述三個路徑，還原該次提交即可。實機層以 `helm uninstall platform-suite -n platform-system` 移除；`akuma-credentials` 因 `resource-policy: keep` 會保留，由 `bootstrap-certs` 建立的兩個 Secret 需手動刪除。

## ⚠️ Known Limitations

- 叢集 audit policy 若對 `passwordchanges` 使用 `Request` 或 `RequestResponse` 等級，會記下明文密碼；建議設為 `Metadata`。
- 能寫入 `iam.akuma.io` Group 的人可以把自己加進 `admins`，所以 `akuma:iam-admin` 實質等同叢集管理員，須在模板註解寫明。
- `task-006` 完成前，serving cert 不會自動續簽，需重跑 `bootstrap-certs`。
- 手寫的 RoleBinding 不影響 `projects` 可見性（spec C4）。

## ❓ Open Decisions for Owner

- 是否同意把 AC1、AC2 的實機部分在無叢集時延後到 `task-007`（見上方問題 5）。
- 是否同意管理員改密碼的判斷改用 `update users.iam.akuma.io`（見上方問題 1）。

核可與指派統一登記於 `../03-approval/sign-off.md`；未獲核可與指派前不得修改產品程式碼。

<!-- planning complete -->
