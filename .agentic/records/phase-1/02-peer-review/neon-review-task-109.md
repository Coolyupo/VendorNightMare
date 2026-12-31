# Code Review: neon on sol's task-109

> Plan 僅由使用者審閱核可；Agent 之間的 Peer Review 專注於實作與測試完成後的**獨立 Code Review**。

Reviewer: neon
Author: sol
Track / Task: Phase Track / `phase-1` `task-109`（部署、`dev` 範例與 build 腳本）
Approved task / plan: [task-109-deployment-examples-build-and-k8s-138.md](../../../phases/phase-1/tasks/task-109-deployment-examples-build-and-k8s-138.md) / [opus-plan-task-109.md](../01-planning/opus-plan-task-109.md)（v1）
Scope: [review-request-task-109.md](review-request-task-109.md)；實際變更 20 個產品與測試檔案（15 個修改、5 個新增），全部位於核可 Target Files 清單內。
Reviewed Git baseline / diff: Base Commit `4de6f0404d99694866df132e7803dd466e4ab69e`（全 phase 相依比對基線 `e424185efe46e63d90f7ad3d6369537685ba1791`），完整檢視 `git diff HEAD`、5 個新增檔案與全 phase 驗證輸出。
Date: 2026-12-31

---

## 🔍 Review Checklist

- [x] **Independent Review**: Reviewer（neon）未參與 task-109 實作，依指派執行獨立審查。
- [x] **Interface & Plan Match**: 實際變更符合 [spec.md](../../../phases/phase-1/spec.md) 第 9 節與 opus plan v1，涵蓋 `gateway.ingress` 完整設定與驗證、`deploy/examples/dev-owner.yaml`、`deploy/gcp/build-images.sh`、Kubernetes 1.37／1.38 支援、`watch.ts` 非 HTTPS 訂閱相容性，以及全 phase 共通驗收條件 AC1–AC3 最終確認。
- [x] **Module Boundary & Git Hygiene**: `git diff --name-only HEAD` 與 `git ls-files --others --exclude-standard` 核對 20 個檔案與核可 `target_files` 完全一致；相對 phase 基線 `e424185efe46e63d90f7ad3d6369537685ba1791`，`web/package.json`、`web/package-lock.json`、`Cargo.toml`、`Cargo.lock` 與各 crate `Cargo.toml` 皆無差異，`deploy/crds` 與 `deploy/helm/platform-suite/crds` 完全一致。
- [x] **Correctness & Security**:
  - **Helm `gateway.ingress` 與 Origin／Cookie**：`_ingress.tpl` 在 `deployment.yaml` 強制驗證，確實拒絕 `enabled=true` 缺 `host`、無效／非小寫 DNS host，以及 `insecureHttp=true` 與 `tlsSecretName` 或既有 `tls` 清單並存；正確處理 `gateway.ingress: null`、`--set-string insecureHttp=false`、既有 `allowedOrigins` 去重保序與萬用字元 host 不自動加 origin；`AKUMA_COOKIE_SECURE` 僅於啟用 Ingress 且 `insecureHttp=true` 時為 `"false"`，與 `platform-gateway` `config.rs` 一致；`NOTES.txt` 同步印出實際 origin 與明文傳輸警告。
  - **HTTP Watch 相容**：`web/src/api/watch.ts` 以模組序號取代 `crypto.randomUUID()`，避免 `insecureHttp=true` 時於非 secure context 失效，並由 `watch.test.ts` 覆蓋。
  - **`dev-owner.yaml` 安全性與隔離**：僅含 `data.password-hash`（Argon2id），無明文密碼欄位；檔頭完整說明弱密碼警告、須在初始 `admin` 建立後套用、實際產生的 RBAC 與移除指令；`examples_test.py` 驗證 CRD 結構 schema（含負向自測），`testing.rs` 驗證 `verify_password("dev", &hash)` 通過、錯誤密碼失敗，且 controller 僅在 `dev` namespace 建立 `akuma-tenant-admins`（ClusterRole `admin`）與獨立 deployer `edit` RoleBinding，零 `clusterrolebindings` 呼叫；預設 Helm template 不建立 `dev`。
  - **`build-images.sh`**：推算絕對 `repo_root`（支援外部工作目錄與含空白路徑），驗證參數後依固定順序建置三個對應 Dockerfile（gateway 帶 `BUILD_WEB=true`），預設 Artifact Registry 名稱完全符合需求 40；失敗即以 exit 1 中止並指明元件與 image，不呼叫 `docker push`/`docker login`/`gcloud`，成功後印出對應 `docker push` 與含 `--set-string` 及 `pullPolicy=Always` 的 Helm 指令。
  - **Kubernetes 1.37／1.38**：`preflight` 與 `AKUMA_E2E_KUBECTL_IMAGE` 預設更新為 `alpine/kubectl:1.38.0`；`Chart.yaml` 接受 1.37／1.38／`1.38.0-gke.100` 並拒絕 1.36；`install.mjs` 接受 1.37／1.38（含 `38+`）並拒絕 1.36／1.39；兩份 `kind-config.yaml` 維持 `kindest/node:v1.37.0`；文件同步更新。
- [x] **Testing Evidence**: 已親自重跑全 phase 前後端與離線 E2E 完整檢查，全部 exit 0。

## 🧪 Independent Verification Run

| 目錄 | 命令 | Exit Code | 結果 |
| --- | --- | --- | --- |
| `web/` | `npm run lint && npm run typecheck && npm test && npm run build && npm run check:browser` | 0 | ESLint、TypeScript、25 檔 170 測試、production build 與全 phase Chromium 瀏覽器驗證（10 項 PASS）全數通過 |
| repo 根目錄 | `cargo fmt --all -- --check && cargo test --offline --locked --workspace` | 0 | 格式與 78 項 workspace 測試（含 `dev_owner_example_grants_admin_only_in_dev_and_uses_platform_password_hash`）通過 |
| repo 根目錄 | `cargo run --offline --locked -q -p platform-api-types --bin crdgen -- --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds && diff -r deploy/crds deploy/helm/platform-suite/crds` | 0 | 兩處 CRD 與產生器完全一致 |
| repo 根目錄 | `tests/e2e/run.sh offline` | 0 | syntax、chart、rbac、rbac-live（173 項）、guards（1.36/1.39 拒、1.37/1.38/1.38+ 過）、client、examples、build-images 全數通過 |
| repo 根目錄 | `python3 crates/platform-controller/scripts/check-chart.py && python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | controller 與 apiserver chart 驗證通過 |
| repo 根目錄 | `git diff --exit-code e424185efe46e63d90f7ad3d6369537685ba1791 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml' && git diff --check` | 0 | 全 phase 無新增相依套件，diff 格式通過 |

> 註：依核可計畫與全域限制，未連線實機 kube context，未執行真實 `docker build`／`docker push`／`gcloud` 或 1.38 實機叢集與 Ingress controller 測試。

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers

None

### Minor Suggestions / Improvements

None

## 🏁 Verdict

**APPROVED**

本次變更完整達成 AC37–AC43 與全 phase 共通驗收條件 AC1–AC3，無 Major 問題，可以進入 HANDOFF 階段。

<!-- review complete -->
