# Owner Acceptance Evidence: task-002 (Round 2)

- **Run ID**: `0009`（ACCEPT）
- **Date**: `2026-12-28`
- **Role / Model**: Owner 模型 `neon`（受使用者委任）
- **Track / Scope / Task**: Phase Track / `phase-0-mvp` / `task-002`（Rust Kubernetes Aggregated API Server）
- **Acceptance Card**: [cards-task-002.md](../../05-acceptance/cards-task-002.md) (`v2`)
- **Walkthrough**: [walkthrough-task-002.md](../../05-acceptance/walkthrough-task-002.md)
- **Reviewed Baseline**: HEAD `1cfdcc8f95202b406a1723915915157899a3e2a0`（產品基線 `e5441ba4088cf2c013d23c1025ba0e6990b2afe5`）加上工作區第二輪變更
- **Overall Verdict**: **PASS（全部通過）**

> 註：依 Owner 於 run `0003`（PLAN_REVIEW）裁示，實機 K8s 1.37 安裝、`bootstrap-certs` 寫入、三個 `APIService` 實機 `AVAILABLE=True` 與 `kubectl --as` 驗證於本無叢集環境標記為「未執行」，延後至 `task-007` 補驗；本次驗收逐條實測驗收卡 `v2` 全部 3 項離線真實 TLS／Helm／Workspace 驗證項目。

---

## 逐條實測紀錄

### 驗收項 1：TLS 與 API 行為驗證

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target && bash crates/platform-apiserver/scripts/offline-acceptance.sh
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
      Finished `test` profile [unoptimized + debuginfo] target(s) in 0.67s
       Running tests/offline.rs (/tmp/akuma-target/debug/build/platform-apiserver/5ae164086c5ecdd0/out/offline-5ae164086c5ecdd0)

  running 6 tests
  PUT /apis/console.api.akuma.io/v1alpha1/me as sar-error: expected 500, received 500
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice: expected 403, received 403
  test disabled_self_service_preserves_credentials ... ok
  GET /apis/console.api.akuma.io/v1alpha1/me as denied: expected 403, received 403
  test unconfigured_proxy_and_authorization_errors ... ok
  GET /apis/tenancy.api.akuma.io/v1alpha1/projects as alice: expected 200, received 200
  PUT /apis/console.api.akuma.io/v1alpha1/me as alice: expected 400, received 400
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects as root: expected 422, received 422
  GET /apis/tenancy.api.akuma.io/v1alpha1/projects/team-b as alice: expected 404, received 404
  PUT /apis/console.api.akuma.io/v1alpha1/me as alice: expected 400, received 400
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects as alice: expected 403, received 403
  GET /apis/tenancy.api.akuma.io/v1alpha1/projects?watch=true as alice: expected 405, received 405
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects as team-a-admin: expected 422, received 422
  PUT /apis/console.api.akuma.io/v1alpha1/me as alice: expected 200, received 200
  GET /apis/tenancy.api.akuma.io/v1alpha1/projects?labelSelector=a as alice: expected 400, received 400
  GET /apis/console.api.akuma.io/v1alpha1/me as system:anonymous: expected 403, received 403
  GET /apis/console.api.akuma.io/v1alpha1/me as alice: expected 200, received 200
  PUT /apis/console.api.akuma.io/v1alpha1/me?dryRun=invalid as alice: expected 400, received 400
  GET /apis/tenancy.api.akuma.io/v1alpha1/projects?fieldSelector=a as alice: expected 400, received 400
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice: expected 403, received 403
  PUT /apis/console.api.akuma.io/v1alpha1/me?dryRun=All as alice: expected 200, received 200
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects as alice: expected 403, received 403
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice: expected 403, received 403
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice: expected 403, received 403
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects?dryRun=All as team-a-admin: expected 201, received 201
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects as team-a-admin: expected 201, received 201
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects as team-a-admin: expected 409, received 409
  test projects ... ok
  GET /openapi/v3/apis/tenancy.api.akuma.io/v1alpha1 as alice: expected 200, received 200
  GET /apis/tenancy.api.akuma.io/v1alpha1 as alice: expected 200, received 200
  GET /openapi/v3/apis/console.api.akuma.io/v1alpha1 as alice: expected 200, received 200
  GET /apis/console.api.akuma.io/v1alpha1 as alice: expected 200, received 200
  GET /openapi/v3/apis/iam.api.akuma.io/v1alpha1 as alice: expected 200, received 200
  GET /apis/iam.api.akuma.io/v1alpha1 as alice: expected 200, received 200
  test tls_and_discovery ... ok
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice: expected 403, received 403
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges?dryRun=All as alice: expected 201, received 201
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice: expected 422, received 422
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice: expected 422, received 422
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice: expected 413, received 413
  test resource_validation_and_dry_run ... ok
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice: expected 201, received 201
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as iam-admin: expected 201, received 201
  test profiles_and_credentials ... ok

  test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.92s

      Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.31s
  GET /healthz as alice expected 200 received 200
  GET /readyz as alice expected 200 received 200
  GET /apis as alice expected 401 received 401
  GET /apis as alice expected 200 received 200
  GET /apis/tenancy.api.akuma.io/v1alpha1/projects as alice expected 200 received 200
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects as alice expected 403 received 403
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects as team-a-admin expected 201 received 201
  POST /apis/tenancy.api.akuma.io/v1alpha1/projects as team-a-admin expected 409 received 409
  PUT /apis/console.api.akuma.io/v1alpha1/me as alice expected 400 received 400
  PUT /apis/console.api.akuma.io/v1alpha1/me as alice expected 200 received 200
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice expected 403 received 403
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice expected 403 received 403
  POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges as alice expected 201 received 201
  ```
- **判定**：**PASS**（6 組 duplex 整合測試與 13 筆真實本機 TCP/TLS `mock_server` + `curl` 檢查全數通過，暫存憑證目錄由腳本 `trap cleanup EXIT` 自動清除）。

---

### 驗收項 2：Helm 渲染與授權檢查

- **指令**：
  ```bash
  helm lint deploy/helm/platform-suite -n platform-system && python3 crates/platform-apiserver/scripts/check-chart.py
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  ==> Linting deploy/helm/platform-suite
  [INFO] Chart.yaml: icon is recommended

  1 chart(s) linted, 0 chart(s) failed
  3 APIServices, self-service verbs, scoped Secret grants and disabled chart verified
  ```
- **判定**：**PASS**（`helm lint` 0 failed，且三個 `APIService`、`akuma:self-service` verbs、僅限 `akuma-credentials` 的 Secret 授權及 `apiserver.enabled=false` 渲染結果均通過驗證）。

---

### 驗收項 3：Workspace 格式、Clippy 與全套測試

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target && cargo fmt --check && cargo clippy --workspace --all-targets --locked --offline -- -D warnings && cargo test --workspace --locked --offline
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
      Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.54s
      Finished `test` profile [unoptimized + debuginfo] target(s) in 0.40s
       Running unittests src/lib.rs (/tmp/akuma-target/debug/build/platform-api-types/71c569a6c2b9e41b/out/platform_api_types-71c569a6c2b9e41b)
  test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.01s
       Running unittests src/bin/crdgen.rs (...)
  test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
       Running unittests src/lib.rs (platform-apiserver)
  test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
       Running unittests src/main.rs (platform-apiserver)
  test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
       Running tests/offline.rs (platform-apiserver)
  test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 1.81s
       Running unittests src/lib.rs (platform-common)
  test result: ok. 15 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.75s
       Running unittests src/bin/seed-password.rs (...) / platform-controller / platform-gateway / doc-tests
  test result: ok. 0 passed; 0 failed
  ```
- **判定**：**PASS**（`cargo fmt --check`、`cargo clippy --workspace --all-targets --locked --offline -- -D warnings` 退出碼 0，全 workspace 共 29 項測試通過：`platform-api-types` 8 + `platform-apiserver` 6 + `platform-common` 15）。

---

## 未執行項目（已依 run `0003` 決議延後）

- 實機 Kubernetes 1.37 安裝、`platform-apiserver bootstrap-certs` 寫入叢集、三個 `APIService` 的實機 `AVAILABLE=True` 與 `kubectl --as=alice --as-group=akuma:team-a-dev get projects`：**未執行**（目前環境無可用實機叢集，依 Owner 於 run `0003` 裁示延後至 `task-007` 補驗）。

---

## 結論

驗收卡 `v2` 全部 3 項皆實測通過（0 失敗），無殘留暫存檔於工作區。Owner 模型 `neon`（受使用者委任）判定 `task-002` **ACCEPT 通過**，勾選 `USER VERIFIED` 並標記 `**DONE**` / `CLOSED`。
