# Code Review: neon on opus's task-005 (Round 1)

- **Reviewer**: neon（CODE_REVIEW，run `0038`）
- **Author**: opus（IMPLEMENT，run `0037`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-005`（Service Catalog — Helm Charts Controller Reconciler + Console UI）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-005-service-catalog-helm.md](../../../phases/phase-0-mvp/tasks/task-005-service-catalog-helm.md), [astra-plan-task-005.md](../01-planning/astra-plan-task-005.md) (`v1`)
- **Review Request & Report**: [review-request-task-005.md](review-request-task-005.md), [opus-report-task-005.md](../04-testing/opus-report-task-005.md)
- **Reviewed Baseline**: HEAD `af613610d1bda315abc8f6ac185ea2313838cbb9`（產品基線 `f8b4dc1d65e7dceec52d5c5eec948fcdf73bac73`）加上工作區未提交變更
- **Date**: 2026-12-28
- **Conclusion**: **APPROVED**（0 Major，2 Minor）

---

## 🔍 Review Checklist

- [x] **Independent Review**: `neon` 未參與 `task-005` 實作，依指派擔任 Reviewer。
- [x] **Target Files Boundary**: 產品變更嚴格限於核可 Target Files（`crates/platform-controller/{Cargo.toml,src/main.rs,src/reconcilers/mod.rs,src/reconcilers/catalog.rs}`、`Cargo.lock`、`web/src/features/catalog/**`、`web/src/routes/Console.tsx`、`web/src/layouts/Sidebar.tsx`、`deploy/helm/platform-suite/templates/catalog/**`），未修改 `platform-apiserver`（4b）、根目錄 `Cargo.toml`、`platform-api-types`、`platform-common` 或 `values.yaml`。
- [x] **Authorization & S4 Confused-Deputy Boundary**:
  - `deployer_client`（`catalog.rs:1174-1190`）將所有應用物件的 discovery、dry-run SSA、正式 SSA、修剪與刪除全面鎖定於 `Impersonate-User: system:serviceaccount:<ns>:akuma-catalog-deployer`。
  - `validate_targets`（`catalog.rs:1694-1840`）對整批渲染物件逐一執行 impersonated dry-run SSA，且雙重驗證 `scope == Scope::Namespaced && target_namespace == namespace`（即使 deployer 權限被誤放大仍拒收），任何物件失敗即中止，不產生部分寫入。
  - `deploy`（`catalog.rs:1319-1375`）先檢驗受管 namespace 標籤與登記 finalizer、套用前先寫入完整 `status.deployedResources` 清單，更新物件以 `catalog.akuma.io/release-uid` 與 `uid` 保護，刪除使用 UID precondition 並在 namespace 終止時自動放行不死鎖。
- [x] **Custom Archive Reader & HTTP Fetcher Safety**:
  - `Fetcher` 強制 timeout、大小上限、拒絕 `https -> http` 降級與嵌入憑證 URL、僅對來源原 origin 帶入 `Authorization`（標記 sensitive）、錯誤訊息以 `display_url` 去除 query string。
  - `gunzip`／`inflate` 與 `read_values_schema`（`catalog.rs:692-935`）全程在記憶體內執行、檢查表長與輸出上限（`MAX_UNPACKED_BYTES` / `MAX_SCHEMA_BYTES`）、驗證 gzip 尾端長度且僅讀一般檔案（忽略 symlink），經大檔與隨機位元損毀測試無 panic。
- [x] **Helm RBAC (`templates/catalog/rbac.yaml`)**:
  - `akuma:catalog-reader` 綁定 `system:authenticated`（僅 `catalogtemplates` 唯讀）；`akuma:catalog-release-editor` 透過 `aggregate-to-admin`/`aggregate-to-edit` 提供 `catalogreleases` CRUD（不含 `status`）。
  - `platform-controller-catalog` 受 `.Values.controller.enabled` 控制，無任何應用物件權限，`impersonate` 嚴格限 `resourceNames: ["akuma-catalog-deployer"]`；選用 `akuma-credentials` Secret 權限以 `resourceNames` 白名單授權並以 Helm `fail` 擋下任何 `user-*` 名稱（實測通過）。
- [x] **Console Catalog UI (AC4)**:
  - 直讀 `/apis/catalog.akuma.io/v1alpha1/catalogtemplates` 與 `/apis/catalog.akuma.io/v1alpha1/namespaces/<ns>/catalogreleases`，無聚合 API。
  - 動態表單支援基本型別／enum／巢狀 object／必填驗證並防 prototype pollution（阻擋 `__proto__`/`constructor`/`prototype`），無 schema 時自動退回 YAML 並支援表單／YAML 切換且保留表單未涵蓋欄位；升級以帶 `generation` `test` 的 JSON Patch 送出；切換 Project 重掛元件隔離狀態；`<Can>` 控制按鈕且顯示伺服器 403 與失敗 conditions；純英文 UI。

### Reviewer 獨立重測結果

在專案根目錄以 `PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target` 與 `web/` 執行：

| 指令 | Exit code | 實際結果 |
| :--- | ---: | :--- |
| `cargo fmt --all -- --check` | 0 | 通過 |
| `cargo clippy --offline --locked -p platform-controller --all-targets -- -D warnings` | 0 | 無警告 |
| `cargo test --offline --locked --workspace` | 0 | 共 55 項通過（`platform-api-types` 8、`platform-apiserver` 6、`platform-common` 15、`platform-controller` 13、`platform-gateway` 13） |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted, 0 failed |
| `helm template` 變體檢查（預設、`catalog.authSecretNames={repo-a}`、`controller.enabled=false`、`catalog.authSecretNames={user-admin}` 拒絕） | 0 | 三類 RBAC 範圍、impersonation 限制、`controller.enabled=false` 與 `user-*` 攔截全數符合預期 |
| `cd web && npm run lint && npm run typecheck && npm run build && npm test` | 0 | ESLint、tsc、build 通過；Vitest 7 檔案、23 項通過（含 Catalog 9 項） |
| `cd web && npm run check:browser` | 0 | 回歸檢查通過（Playwright Chromium 4 段全過） |

未執行：實機 Kubernetes 1.37 叢集隔離與 `kubectl auth can-i` 驗證（`task-006` 尚未合併且無測試叢集，依規劃與 Owner 決議延後至 `task-007`）。

---

## 💬 Minor Suggestions（不阻擋通過）

> [!NOTE]

- **m1 — `ValuesForm` 的文字輸入本地狀態**
  - **位置**: `web/src/features/catalog/ValuesForm.tsx:31`
  - **說明**: `Input` 以 `useState` 初始化 `text`。目前因切換 YAML 會卸載表單、切換版本會變更 `key={selected}` 而不會出現不同步，但若未來新增「重設預設值」按鈕且不卸載表單，需同步更新 `text`（或加上對應 `key`）。
- **m2 — `read_values_schema` 未讀取 USTAR `prefix` 欄位**
  - **位置**: `crates/platform-controller/src/reconcilers/catalog.rs:703`
  - **說明**: 目前只讀 tar header 前 100 bytes 的 `name`；若 chart 名稱超過 80 字元並使用 USTAR `prefix`（`head[345..500]`），會略過 `values.schema.json` 並使 Console 退回 YAML 編輯（不影響安全性與 Helm 渲染驗證）。

---

## ✅ Conclusion

- **Decision**: **APPROVED**
- 無任何 Major 問題，所有離線單元／整合測試、Helm RBAC 檢查與 Console 測試／瀏覽器回歸皆通過，授權邊界（S4、S6、4b）與生命週期清理設計嚴謹。可進入 `HANDOFF` 階段。

<!-- review complete -->
