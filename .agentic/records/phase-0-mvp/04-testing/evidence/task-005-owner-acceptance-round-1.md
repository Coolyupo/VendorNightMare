# Owner Acceptance Evidence: task-005 (Round 1)

- **Run ID**: `0040`（ACCEPT）
- **Date**: `2026-12-28`
- **Role / Model**: Owner 模型 `neon`（受使用者委任）
- **Track / Scope / Task**: Phase Track / `phase-0-mvp` / `task-005`（Service Catalog — Helm Charts Controller Reconciler + Console UI）
- **Acceptance Card**: [cards-task-005.md](../../05-acceptance/cards-task-005.md) (`v1`)
- **Walkthrough**: [walkthrough-task-005.md](../../05-acceptance/walkthrough-task-005.md)
- **Reviewed Baseline**: HEAD `af613610d1bda315abc8f6ac185ea2313838cbb9`（產品基線 `f8b4dc1d65e7dceec52d5c5eec948fcdf73bac73`）加上工作區變更
- **Overall Verdict**: **PASS（全部 5 項通過）**

> 註：依 Owner 於 run `0036`（PLAN_REVIEW）裁示，實機 K8s 1.37 叢集隔離與 `kubectl auth can-i` 驗證因 `task-006` 尚未合併且無測試叢集，標記為「未執行」並留待 `task-007` 補驗。驗收項 2 為模擬 Kubernetes API（搭配真實 `helm package`/`helm template` v4.3.2）結果，不冒充實機證據。

---

## 逐條實測紀錄

### 驗收項 1：來源同步（AC1）

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-/tmp/akuma-target}" && cargo test --offline --locked -p platform-controller catalog_source
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  running 5 tests
  test reconcilers::catalog::tests::catalog_source_urls_and_index_entries_are_validated ... ok
  test reconcilers::catalog::tests::catalog_source_credentials_stay_on_the_source_origin ... ok
  test reconcilers::catalog::tests::catalog_source_publishes_pinned_templates_and_is_idempotent ... ok
  test reconcilers::catalog::tests::catalog_source_failures_are_visible_and_keep_existing_templates ... ok
  test reconcilers::catalog::tests::catalog_source_archive_reader_is_bounded_and_rejects_garbage ... ok

  test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 8 filtered out; finished in 2.98s
  ```
- **判定**：**PASS**（`5 passed; 0 failed`，exit 0）。

---

### 驗收項 2：部署、升級、刪除與越界拒絕（AC2、AC3 模擬層）

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-/tmp/akuma-target}" && cargo test --offline --locked -p platform-controller catalog_release
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  running 8 tests
  test reconcilers::catalog::tests::catalog_release_manifests_use_kubernetes_yaml_semantics ... ok
  test reconcilers::catalog::tests::catalog_release_pause_skips_deployment_but_not_deletion ... ok
  test reconcilers::catalog::tests::catalog_release_cleanup_failures_keep_the_finalizer ... ok
  test reconcilers::catalog::tests::catalog_release_reports_unusable_inputs ... ok
  test reconcilers::catalog::tests::catalog_release_deploys_upgrades_and_deletes_as_the_deployer ... ok
  test reconcilers::catalog::tests::catalog_release_never_touches_objects_it_does_not_own ... ok
  test reconcilers::catalog::tests::catalog_release_rejects_cluster_scoped_and_cross_namespace_charts ... ok
  test reconcilers::catalog::tests::catalog_release_recovers_from_partial_writes_without_orphans ... ok

  test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 5 filtered out; finished in 0.56s
  ```
- **判定**：**PASS**（`8 passed; 0 failed`，`catalog_release_deploys_upgrades_and_deletes_as_the_deployer` 與 `catalog_release_rejects_cluster_scoped_and_cross_namespace_charts` 皆 `ok`，exit 0）。

---

### 驗收項 3：Console（AC4）

- **指令**：
  ```bash
  npm --prefix web test -- src/features/catalog
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  > akuma-console@1.0.0 test
  > vitest run src/features/catalog

   RUN  v5.1.2 /mnt/g/VendorNightmare/web
   ✓ src/features/catalog/Catalog.test.tsx (9 tests) 337ms
     ✓ installs a chart through the schema form 152ms
     ✓ installs a chart without a schema through YAML 49ms
     ✓ upgrades version and values, keeping values the form cannot show 31ms
     ✓ moves edits between the form and YAML 27ms
     ✓ deletes a release only after its name is confirmed 20ms
     ✓ keeps projects apart when switching 24ms
     ✓ hides actions from read-only users 10ms
     ✓ shows server refusals and failed deployments 20ms
     ✓ interprets versions and schemas 1ms

   Test Files  1 passed (1)
        Tests  9 passed (9)
     Duration  16.21s
  ```
- **判定**：**PASS**（1 檔案、9 項全數通過，exit 0）。

---

### 驗收項 4：RBAC（S4、4b）

- **指令**：
  ```bash
  helm template suite deploy/helm/platform-suite -n platform-system \
    --show-only templates/catalog/rbac.yaml | grep -B3 'impersonate"' &&
  (helm template suite deploy/helm/platform-suite -n platform-system \
    --set 'catalog.authSecretNames={user-admin}' 2>&1 | grep -q 'must not include user password' && echo PASS)
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
    - apiGroups: [""]
      resources: ["serviceaccounts"]
      resourceNames: ["akuma-catalog-deployer"]
      verbs: ["impersonate"]
  PASS
  ```
- **判定**：**PASS**（`impersonate` 僅限 `serviceaccounts` 與 `resourceNames: ["akuma-catalog-deployer"]`，且使用者密碼 Secret `user-admin` 遭拒絕授權印出 `PASS`）。

---

### 驗收項 5：整體回歸

- **指令**：
  ```bash
  export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-/tmp/akuma-target}" &&
  cargo fmt --all -- --check &&
  cargo clippy --offline --locked -p platform-controller --all-targets -- -D warnings &&
  cargo test --offline --locked --workspace &&
  helm lint deploy/helm/platform-suite -n platform-system &&
  (cd web && npm run lint && npm run typecheck && npm run build && npm test)
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  Rust workspace tests (55 passed; 0 failed):
  - platform-api-types: 8 passed; 0 failed
  - platform-apiserver (tests/offline.rs): 6 passed; 0 failed
  - platform-common: 15 passed; 0 failed
  - platform-controller: 13 passed; 0 failed
  - platform-gateway: 13 passed; 0 failed

  ==> Linting deploy/helm/platform-suite
  [INFO] Chart.yaml: icon is recommended
  1 chart(s) linted, 0 chart(s) failed

  > akuma-console@1.0.0 lint -> eslint src (exit 0)
  > akuma-console@1.0.0 typecheck -> tsc --noEmit (exit 0)
  > akuma-console@1.0.0 build -> vite build (✓ 927 modules transformed, built in 1.80s)
  > akuma-console@1.0.0 test -> vitest run
   Test Files  7 passed (7)
        Tests  23 passed (23)
  ```
- **判定**：**PASS**（格式、Clippy、Rust 55 項、Helm `0 chart(s) failed`、Web lint/typecheck/build 與 23 項 Vitest 全數退出碼 0）。

---

## 未執行項目（已依 run `0036` 裁示延後）

- 實機 Kubernetes 1.37 叢集隔離（搭配 `task-006` Tenant 與 `akuma-catalog-deployer` SA）與 `kubectl auth can-i`：**未執行**（依 Owner 於 run `0036` 裁示留待 `task-007` 補驗）。

---

## 結論

驗收卡 `v1` 全部 5 項皆實測通過（0 失敗），工作區無殘留暫存檔。Owner 模型 `neon`（受使用者委任）判定 `task-005` **ACCEPT 通過**，將任務檔狀態更新為 `CLOSED` 並回報 `approve`。
