# Code Review: neon on astra's task-002 (Round 1)

- **Reviewer**: neon（CODE_REVIEW，run `0005`）
- **Author**: astra（IMPLEMENT，run `0004`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-002`（Rust Kubernetes Aggregated API Server）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-002-rust-aggregated-apiserver.md](../../../phases/phase-0-mvp/tasks/task-002-rust-aggregated-apiserver.md), [opus-plan-task-002.md](../01-planning/opus-plan-task-002.md) (`v1`), [sign-off.md](../03-approval/sign-off.md)
- **Review Request & Report**: [review-request-task-002.md](review-request-task-002.md), [astra-report-task-002.md](../04-testing/astra-report-task-002.md)
- **Reviewed Baseline**: HEAD `1cfdcc8f95202b406a1723915915157899a3e2a0`（產品基線 `e5441ba4088cf2c013d23c1025ba0e6990b2afe5`）加上工作區未提交變更
- **Date**: 2026-12-28
- **Conclusion**: **REQUEST_CHANGES**（1 Major，3 Minor）

---

## 🔍 Review Checklist

- [x] **Independent Review**: `neon` 未參與 `task-002` 實作，於 `sign-off.md` 指派為 Reviewer。
- [x] **Module & Target Files Boundary**: 產品變更嚴格限於 `crates/platform-apiserver/`、`deploy/helm/platform-suite/templates/apiserver/` 與 `Cargo.lock`（僅增加 `platform-apiserver` 的依賴項目，無版本升級，根目錄 `Cargo.toml` 與共用 crate 未修改）。
- [ ] **Aggregation Layer Compatibility / Correctness**: Discovery／OpenAPI 路徑對合法的 front-proxy mTLS 連線也強制要求 `X-Remote-User`（**M1**），會導致實機 `kube-aggregator` 的 `remote_available_controller` 探測永遠回 401，使三個 `APIService` 無法進入 `AVAILABLE=True`。
- [x] **Authorization & Security Boundaries**: SAR 完整保留 `user`、`uid`、`groups`、`extra` 並於錯誤／denied 時 fail-closed；`projects` 僅比對 `akuma:<group>` 且隱藏他租戶為 404；`me` 嚴格限呼叫者本人；`passwordchanges` 先對他人路徑檢查具名 `update users.iam.akuma.io` 防止帳號探測、Argon2 於有界 `spawn_blocking` 執行且不回傳密碼；Helm RBAC 符合 S6（無 `platform-system` Secret 權限）與 PSA `restricted`。
- [x] **Offline Testing Evidence**: 已獨立重跑全部離線與 Helm 驗證（含本環境可執行的 TCP + `openssl` + `curl` 段），結果皆為 exit 0；實機 K8s 1.37 AC1/AC2 依 Owner 於 run `0003` 決議延至 `task-007`。

### Reviewer 獨立重測結果

在專案根目錄以 `PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target` 執行：

| 指令 | Exit code | 實際結果 |
| :--- | ---: | :--- |
| `cargo fmt --check` | 0 | 通過 |
| `cargo clippy --workspace --all-targets --locked --offline -- -D warnings` | 0 | 全 workspace 與 example 通過 |
| `cargo test --workspace --locked --offline` | 0 | 共 28 項通過（`platform-api-types` 8、`platform-apiserver` 5、`platform-common` 15） |
| `bash crates/platform-apiserver/scripts/offline-acceptance.sh` | 0 | 5 組 duplex 整合測試 + 13 筆真實 TCP/TLS `mock_server` + `curl` 檢查全數通過 |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted, 0 failed |
| `helm template platform-suite deploy/helm/platform-suite -n platform-system` | 0 | 渲染出 Deployment、Service、3 個 APIService、SA 與 RBAC |
| `python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | 3 APIServices、self-service verbs、scoped Secret grants 與 `apiserver.enabled=false` 比對通過 |

未執行：實機 Kubernetes 1.37 安裝、`bootstrap-certs` 實際寫入、三個 `APIService` 的實機 `AVAILABLE=True` 與 `kubectl --as` 驗證（依 Owner 決定延後至 `task-007`）。

---

## 💬 Detailed Findings

### Major Issues（阻擋通過）

> [!WARNING]

**M1 — Discovery／OpenAPI 路徑強制要求 `X-Remote-User`，會導致實機 `kube-aggregator` 可用性探測失敗（`APIService` 永遠 `AVAILABLE=False`）**

- **位置**: `crates/platform-apiserver/src/lib.rs:42-63`（全域 `.layer(...)` 呼叫 `headers.caller(...)`）與 `crates/platform-apiserver/src/authn.rs:45-80`（`first(&self.users).ok_or_else(unauthorized)?`）。
- **問題**:
  目前所有 `/apis`、`/apis/{group}`、`/apis/{group}/v1alpha1`、`/openapi/v3`、`/openapi/v3/apis/{group}/v1alpha1` 路由都套用同一層 middleware，要求 `headers.caller(...)` 同時驗證 front-proxy client cert（CN 在 `requestheader-allowed-names`）**以及**非空的 username 標頭（如 `X-Remote-User`）；缺少 `X-Remote-User` 時直接回 `401 Unauthorized`。
  然而在 Kubernetes `kube-aggregator` 的 `AvailableConditionController`（`staging/src/k8s.io/kube-aggregator/pkg/controllers/status/remote/remote_available_controller.go`）中，`kube-apiserver` 定期以 `c.proxyClient` 直接送出 `GET /apis/<group>/<version>` 檢查遠端 `APIService` 是否可用。該請求只攜帶 front-proxy mTLS client cert，**不會**注入 `X-Remote-User` 標頭，且控制器要求回應狀態碼為 `2xx`（否則回報 `FailedDiscoveryCheck: bad status from ...: 401`）。
  事實上 `discovery::groups`、`discovery::group`、`discovery::resources`、`discovery::index`、`discovery::schema` 都不使用 `Extension<Caller>`，且核可計畫已明載「Discovery 與 OpenAPI 只要求 front-proxy 認證，不做 SAR」。
- **實際影響**:
  部署到任何真實 Kubernetes 1.37 叢集時，`v1alpha1.tenancy.api.akuma.io`、`v1alpha1.console.api.akuma.io`、`v1alpha1.iam.api.akuma.io` 三個 `APIService` 都會因 `GET /apis/{group}/v1alpha1` 回傳 `401` 而停留在 `AVAILABLE=False (FailedDiscoveryCheck)`，直接無法達成 AC1，並導致叢集 discovery 報錯。
- **建議修法**:
  1. 在 `crates/platform-apiserver/src/authn.rs` 拆分兩個驗證方法：
     - `verify_proxy(&self, cn: Option<&str>) -> crate::error::Result<()>`：僅驗證已通過 mTLS 的 peer cert 存在且 CN 符合 `requestheader-allowed-names`（無憑證或 CN 不符仍回 `401`）。
     - `caller(&self, cn: Option<&str>, h: &HeaderMap) -> crate::error::Result<Caller>`：先呼叫 `verify_proxy(cn)`，再解析並強制要求非空的 username 標頭（缺 username 仍回 `401`）。
  2. 在 `crates/platform-apiserver/src/lib.rs` 將路由分成兩組：
     - Discovery／OpenAPI 路由（`/apis`、`/apis/{group}`、`/apis/{group}/v1alpha1`、`/openapi/v3`、`/openapi/v3/apis/{group}/v1alpha1`）與 fallback 套用 `verify_proxy` middleware（維持拒絕無 cert、非信任 CA、未核可 CN；允許持有合法 front-proxy cert 但無 `X-Remote-User` 的探測回 `200`）。
     - 資源路由（`/apis/{group}/v1alpha1/{resource}`、`/{name}`）套用完整 `caller` middleware（缺少 `X-Remote-User` 時仍回 `401`）。
  3. 更新 `crates/platform-apiserver/tests/offline.rs`：
     - 驗證持有合法 `proxy` cert 但**不帶 `X-Remote-User`** 時，對 `GET /apis/tenancy.api.akuma.io/v1alpha1`（及 `/apis`）回 `200`，模擬 `remote_available_controller` 探測。
     - 驗證同一條件（合法 `proxy` cert、不帶 `X-Remote-User`）存取資源端點（如 `GET /apis/tenancy.api.akuma.io/v1alpha1/projects`）仍回 `401`。

---

### Minor Suggestions（不阻擋通過）

> [!NOTE]

- **m1 — Mock `extension-apiserver-authentication` ConfigMap 建議使用大寫標頭名測試**
  - **位置**: `crates/platform-apiserver/tests/support/mod.rs:17`
  - **說明**: `kubeadm`／`kind` 產生的真實 `extension-apiserver-authentication` ConfigMap 常使用大寫開頭（`["X-Remote-User"]`、`["X-Remote-Group"]`、`["X-Remote-Extra-"]`）。`authn.rs:31` 的 `HeaderName::from_bytes` 會正規化為小寫，但測試 fixture 目前全寫小寫；改用大寫（或補一組大小寫混合測試）可鎖定此行為。
- **m2 — 補測停用帳號自助改密碼被拒（`User.spec.disabled == true`）**
  - **位置**: `crates/platform-apiserver/src/profile.rs:95-97`、`crates/platform-apiserver/tests/offline.rs`
  - **說明**: 程式碼已檢查 `user.spec.disabled` 回 `403`，但 `tests/offline.rs` 尚未覆蓋此分支；建議補一條停用帳號自助改密碼回 `403` 且不寫入 Secret 的測試。
- **m3 — `hyper-util` 改用 workspace 依賴宣告**
  - **位置**: `crates/platform-apiserver/Cargo.toml:24`
  - **說明**: 根目錄 `Cargo.toml` 已定義 `hyper-util = { version = "0.1", features = ["full"] }`，建議改為 `hyper-util.workspace = true` 與其他依賴保持一致（不影響 `Cargo.lock` 套件版本）。

---

## ✅ Conclusion

- **Decision**: **REQUEST_CHANGES**
- 請修正 **M1**（分離 Discovery／OpenAPI 與資源路由的 front-proxy 憑證／使用者標頭驗證並補齊測試），重跑驗證後送複審。Minor 項目（m1–m3）可一併處理或不影響複審通過。

<!-- review complete -->
