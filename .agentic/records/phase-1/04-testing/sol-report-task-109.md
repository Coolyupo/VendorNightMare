# 測試報告 · task-109 部署、dev 範例與 build 腳本

- Implementer sol，run 0141，第 1 輪，2026-12-31。
- 接手 HEAD 為 `4de6f0404d99694866df132e7803dd466e4ab69e`，工作區乾淨。以 `git diff --name-only HEAD` 及 `git ls-files --others --exclude-standard` 核對，實作及測試只涉及 20 個核可檔案。[變更清單](../02-peer-review/review-request-task-109.md)

## 指令與實測結果

| 目錄 | 命令 | Exit code | 結果 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | 0 | ESLint 通過 |
| `web/` | `npm run typecheck` | 0 | TypeScript 通過 |
| `web/` | `npm test` | 0 | 25 個測試檔、170 項測試通過，含沒有 `crypto.randomUUID` 的獨立 watch 訂閱與取消 |
| `web/` | `npm run build` | 0 | 正式版建置通過 |
| `web/` | `npm run check:browser` | 0 | 全 phase Chromium 模擬情境通過，含 1440px／390px 對比與版面、Workloads、Traffic、Explorer、Catalog 及各角色隔離 |
| repo 根目錄 | `cargo fmt --all -- --check` | 0 | Rust 格式檢查通過 |
| repo 根目錄 | `cargo test --offline --locked --workspace` | 0 | 78 項測試通過，含 34 項 controller 測試 |
| repo 根目錄 | `tests/e2e/run.sh offline` | 0 | syntax、chart、RBAC、RBAC 測試替身、guards、client、examples、build-images 皆 exit 0 |
| repo 根目錄 | `cargo run --offline --locked -q -p platform-api-types --bin crdgen -- --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds` | 0 | 兩處 CRD 都符合產生結果 |
| repo 根目錄 | `diff -r deploy/crds deploy/helm/platform-suite/crds` | 0 | 兩處 CRD 內容一致 |
| repo 根目錄 | `git diff --exit-code e424185efe46e63d90f7ad3d6369537685ba1791 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml'` | 0 | 整個 phase 的相依與鎖檔無差異 |
| repo 根目錄 | `python3 crates/platform-controller/scripts/check-chart.py`、`python3 crates/platform-apiserver/scripts/check-chart.py` | 各 0 | Deployment、APIServices、RBAC、VAP／VAPB、元件停用檢查通過 |
| repo 根目錄 | `git diff --check` | 0 | 差異格式檢查通過 |

jsdom 回報未實作 `window.scrollTo()`，Vite 提示有 chunk 超過 500 kB，兩項指令均 exit 0。Rust 首次執行 exit 101，原因是新增的測試少比對既有 deployer subject 的空字串 `apiGroup`。修正測試預期後覆跑 workspace，exit 0。

## 驗收條件證據

- **AC37、AC38**。預設與 `ingress: null` 無 Ingress。指定主機後產生 HTTPS origin、保留既有 origin、預設 IngressClass 和 Secure cookie。className、annotations、TLS Secret 及既有 `tls` 資料可渲染。缺 host、非法 host 與 HTTP/TLS 衝突的 render 均失敗。萬用字元 host 維持可用，origin 清單只保留明確設定的網址。布林與字串 `true` 在啟用 Ingress 時才產生 HTTP origin 與非 Secure cookie，字串 `false` 維持 Secure。以空的暫存 KUBECONFIG 執行 Helm client dry-run，確認 NOTES 的各模式網址與 HTTP 測試警告。
- **AC39、AC40**。離線 schema 測試讀取 Tenant 與 User 的 CRD，檢查型別、必填值、enum、pattern、未知欄位與 Secret 資料鍵。平台雜湊驗證只接受範例密碼。Controller fixture 只在 `dev` namespace 將 `dev` 使用者綁定到 `admin`，deployer 使用獨立的 `edit` RoleBinding，測試中無 clusterrolebindings 呼叫。預設 Helm render 未建立範例資源。
- **AC41、AC42**。假 Docker 確認從專案外目錄建置三個預設 image，保留順序，gateway 包含 `BUILD_WEB=true`。另驗證覆寫 registry、數字字串 tag、含空白的 checkout 路徑、指定部分元件、重複元件、參數錯誤和 help。第二個 build 失敗會停止並指出 apiserver，無任何後續 push 指令。假工具只收到 `docker build`。
- **AC43**。Helm 渲染接受 1.37.0、1.38.0、1.38.0-gke.100，拒絕 1.36.0。preflight 預設為 `alpine/kubectl:1.38.0`。假的安裝環境接受 1.37、1.38、1.38+ 並拒絕 1.36、1.39。兩份 kind 配置皆保留 `kindest/node:v1.37.0`。

## 範圍與限制

- 本輪未向實機 Kubernetes context 發出請求，未驗證實際 Ingress controller、1.38 叢集、image pull、真實 image build 或 push。未執行 `gcloud`。
- 舊安裝若已啟用 Ingress 但未填 host，需先補上 host 才能升級。萬用字元 host 或非預設 port 需在 `gateway.allowedOrigins` 設定實際 origin。Chart 版本條件維持原下限，E2E 安裝守門限制為 1.37／1.38。
- `dev-owner.yaml` 須於平台初始管理員建立後獨立套用。重新套用會重設範例密碼，移除範例 namespace 會連帶移除其中資源。

[核可計畫 v1](../01-planning/opus-plan-task-109.md) · [三關狀態](../03-approval/sign-off.md)
