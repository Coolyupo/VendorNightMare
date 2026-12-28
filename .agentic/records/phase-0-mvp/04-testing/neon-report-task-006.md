# task-006 實作測試報告

2026-12-28 · phase-0-mvp · Implementer neon · run 0044 · plan v1

- **接手 HEAD**：`aa4637a4bf85b2851a2e7d57142250a1077d69d9`（接手時工作區僅有與本任務無關之 `.acps-loop/config.json`）
- **產品基線（`base_commit`）**：`50e558f543c283146311a55b2160d834e70d4b64`
- **核可計畫**：[opus-plan-task-006.md](../01-planning/opus-plan-task-006.md)（`v1`）

## 變更範圍（嚴格限於 Target Files）

| 路徑 | 變更內容 |
| --- | --- |
| `crates/platform-controller/Cargo.toml` | 將 `axum` 由 `dev-dependencies` 移至 `dependencies` 供 `/healthz`與`/readyz` 使用；於 `dev-dependencies` 開啟 `tokio/test-util` 供虛擬時間 leader 測試（`Cargo.lock` 無版本或套件變動） |
| `crates/platform-controller/src/leader.rs` | `platform-system/platform-controller` Lease 選舉（15s 期限、2s 續約、10s 失聯步退、帶 `resourceVersion` 更新、以本機觀察未變更時間判斷對手過期、正常關閉排空後釋放） |
| `crates/platform-controller/src/bootstrap.rs` | `platform-system` PSA `restricted` 標籤、`akuma-ca` / `platform-apiserver-tls` / 三個 `APIService` `caBundle`（缺席略過、每小時重跑）與空叢集 `admin`/`admin` 引導（`Secret → Group → User`、保留既有 Secret、日誌不印密碼） |
| `crates/platform-controller/src/reconcilers/namespace.rs` | 受管 Namespace 協調與完整回收（排除系統 namespace 與終止中 namespace、`managed-by-tenant` 註解、PSA → NetworkPolicy → Quota/LimitRange → deployer SA/RB → 成員 RB、不可變 `roleRef` 刪除重建、無效 Quota 不阻擋授權、標籤移除且仍有 `CatalogRelease` 時保留 deployer） |
| `crates/platform-controller/src/reconcilers/tenant.rs` | `Tenant.status.managedNamespaces`（排序、排除系統 namespace）與 `Ready` / `InvalidSpec` condition；監看 Namespace 標籤與 `managed-by-tenant` 註解以同步新舊 Tenant |
| `crates/platform-controller/src/reconcilers/identity.rs` | `User` finalizer（`iam.akuma.io/cleanup`）、`phase` 同步（保留 `lastLoginTime`）、停用清 Session 留 Secret、刪除清 Session 與固定名稱 `user-<name>` Secret；`Group` 去重 `memberCount`；`Session` 到期／停用／404 刪除，非 404 API 錯誤絕不誤刪 |
| `crates/platform-controller/src/reconcilers/mod.rs` | 匯出 `namespace`、`tenant`、`identity` 與共用 predicate（`spec_or_deletion`）、quantity 驗證與 condition helper（`catalog.rs` 零修改） |
| `crates/platform-controller/src/main.rs` | 8081 `/healthz` 與 `/readyz`（待命亦 ready）、Leader Election、併行啟動 bootstrap + Namespace/Tenant/Identity/Catalog reconcilers、正常關閉期間續約至排空完成後釋放 Lease、失聯時非 0 退出 |
| `crates/platform-controller/src/testing.rs` | 記憶體內假 API server（SSA、merge patch、`resourceVersion` 樂觀鎖、不可變 `roleRef`、labelSelector、錯誤注入）與 11 項離線測試（P1–P5） |
| `crates/platform-controller/scripts/check-chart.py` | 驗證渲染後的 Controller Deployment、最小權限 RBAC、VAP/VAPB 及 `controller.enabled=false` |
| `deploy/helm/platform-suite/templates/controller/` | 移除 `_placeholder.tpl`；新增 `deployment.yaml`、`rbac.yaml`、`admission-policy.yaml`（皆受 `controller.enabled` 控制） |

## 測試結果

於專案根目錄 `/mnt/g/VendorNightmare` 執行；Rust 指令使用 `PATH="$HOME/.cargo/bin:$PATH"`、`CARGO_TARGET_DIR=/tmp/akuma-target`。

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `cargo fmt --check` | 0 | 格式檢查通過 |
| `cargo clippy --workspace --all-targets --locked --offline -- -D warnings` | 0 | 全工作區 0 warning、0 error |
| `cargo test --locked --offline -p platform-controller bootstrap_` | 0 | 4 passed, 0 failed（P1：`admin`/`admins`/`user-admin` + `verify_password`、`platform-system` `restricted`、已有使用者零寫入、中途失敗重跑保留既有 Secret、CA/TLS/APIService `caBundle` 與缺席略過） |
| `cargo test --locked --offline -p platform-controller namespace_` | 0 | 4 passed, 0 failed（P2/P3：受管物件全集與冪等、`managedNamespaces` 排序與保護系統 namespace、PSA/NetPol 失敗不授權、不可變 `roleRef` 替換、無效 Quota 不阻擋授權、成員移除/清空/關隔離/改掛新舊 Tenant/刪 Tenant/移標籤含 `CatalogRelease` 保留 deployer/終止中略過） |
| `cargo test --locked --offline -p platform-controller identity_` | 0 | 3 passed, 0 failed（P4：`User` 停用與重啟保留 Secret 與 `lastLoginTime`、只刪該帳號 Session；刪除僅刪 `user-<name>` 不碰外部 `credentialSecretRef` 且失敗留 finalizer；`Group` 去重 `memberCount`；`Session` 過期/404 刪除、500 錯誤不誤刪） |
| `cargo test --locked --offline -p platform-controller leader_` | 0 | 1 passed, 0 failed（P5：虛擬時間下雙實例單一 leader、正常釋放接手、續約逾時失聯步退、對手停更滿 15s 接管） |
| `cargo test --workspace --locked --offline` | 0 | 全工作區 66 passed, 0 failed（`platform-api-types` 8、`platform-apiserver` 6、`platform-common` 15、`platform-controller` 24（含既有 Catalog 13 項 + 新增 11 項）、`platform-gateway` 13） |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | `1 chart(s) linted, 0 chart(s) failed` |
| `python3 crates/platform-controller/scripts/check-chart.py` | 0 | `Controller Deployment, least-privilege RBAC, VAP/VAPB, and controller.enabled=false verified` |
| `python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | `3 APIServices, self-service verbs, scoped Secret grants and disabled chart verified` |
| `git diff --check` | 0 | 無空白與衝突標記異常 |

## 未執行項目（AC3 實機叢集驗證）

- **AC3（Pod Security 實機拒絕 `privileged` / `hostPath: /` Pod 與 `ValidatingAdmissionPolicy` CEL 實機求值）**：本環境無可用 Kubernetes 1.37+ 叢集，亦無離線 CEL admission 求值器，故 AC3 **未執行**。`check-chart.py` 僅驗證 VAP/VAPB 的靜態渲染欄位與運算式內容，不代表實機求值結果；依核可計畫 `v1`，實機矩陣留交 `task-007` 補驗。
