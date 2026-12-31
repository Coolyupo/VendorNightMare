# Implementation Plan: opus - task-109 部署、`dev` 範例與 build 腳本

Drafted by: opus（Planner，run 0138）
Date / Version: 2026-12-31 / v1
Phase / Task: phase-1 / task-109
Git Baseline: `fc38996`（工作區只有 orchestrator 維護的 `sign-off.md` 有變更）
依據：[blueprint](../../../phases/phase-1/phase-1-blueprint.md) 需求 37–41、[spec](../../../phases/phase-1/spec.md) 第 9 節、[任務檔](../../../phases/phase-1/tasks/task-109-deployment-examples-build-and-k8s-138.md)

---

## 🎯 Goal Summary

使用者能以 Helm values 設定 Ingress 而不必重複填寫 origin，用一份範例建立只屬於 `dev` 專案的帳號，並以一個腳本建置三個 Artifact Registry image。平台明確支援 Kubernetes 1.37 與 1.38，最後確認整個 phase 的共通驗收條件。

### 可觀察的驗收條件（編號同任務檔）

- **AC37**：預設沒有 Ingress；只設 `enabled` 與 `host` → host 正確、沒有 `ingressClassName`、允許清單含 `https://<host>` 與原有 origin、cookie 為 Secure；`className`、`tlsSecretName`、annotations 都會輸出。
- **AC38**：缺 `host`，或 `insecureHttp` 與 `tlsSecretName` 並存 → 非 0 並說明原因；只設 `insecureHttp=true` → `http://<host>`、cookie 不帶 Secure、安裝說明有警告。
- **AC39**：範例檔的雜湊只接受密碼 `dev`；沒有明文密碼欄位；自訂資源符合 CRD schema。
- **AC40**：controller 測試替身在 `dev` namespace 建立綁定 ClusterRole `admin` 的 RoleBinding，沒有 ClusterRoleBinding；chart 預設不含 `dev` 使用者。
- **AC41、AC42**：以假 `docker` 驗證三個預設名稱、覆寫、單一元件、失敗與 `--help`；沒有 push、login 或 `gcloud`。
- **AC43**：chart 接受 1.37.0、1.38.0，拒絕 1.36.0；preflight 為 `alpine/kubectl:1.38.0`；e2e 安裝檢查接受 1.37、1.38，拒絕 1.36、1.39。
- **AC1–AC3**：web 五個命令、cargo 測試、offline e2e 皆 exit 0；相對 `e424185` 沒有新增相依；兩個 CRD 目錄與產生結果一致。

## 🔎 調查結論

基線實測皆 exit 0：web 的 lint、typecheck、test（25 檔 169 測試）、build、check:browser；`cargo test --offline --locked --workspace`；`tests/e2e/run.sh offline`；`crdgen --check`。相對 `e424185`，npm 與 Rust 的相依檔案沒有變更。

| 現況 | 對設計的影響 |
| :-- | :-- |
| 未填 `host` 時會套用 `console.local` | 依需求改為中止，移除此預設，`NOTES.txt` 也有一處 |
| 允許清單只取 `allowedOrigins`，Ingress 的 host 要再填一次 | 以共用 helper 計算，Deployment 與 NOTES 使用同一結果 |
| gateway 的 origin 解析遇到 `*`、路徑等無效值會**啟動失敗** | host 格式須在 render 時檢查；萬用字元 host 不可自動加入 |
| Helm 把非空字串視為真 | `--set-string insecureHttp=false` 會變成關閉 Secure，須明確比對 `true` |
| **`web/src/api/watch.ts` 使用 `crypto.randomUUID()`，瀏覽器只在 HTTPS 或 localhost 提供** | `insecureHttp` 下 Console 一訂閱即時更新就會出錯，必須一併修正 |
| `Chart.yaml` 的 `>=1.37.0-0` 實測已接受 1.37、1.38、`1.38.0-gke.100`，並拒絕 1.36 | 條件不需改。它也接受 1.39，需求只限定 e2e 檢查拒絕其他版本 |
| 刪除 User 時，controller 會同時刪除 `user-<name>` Secret | `kubectl delete -f` 可能遇到 Secret 已不存在，說明須使用 `--ignore-not-found` |
| 只要已有任何 User，bootstrap 就不建立 `admin` | 範例必須在 `admin` 存在後才套用，否則平台可能沒有管理員 |
| `helm install --dry-run=client` 不連叢集且會印出 NOTES | 可離線驗證警告；測試仍須使用空的 `KUBECONFIG` |
| repo 的檔案模式未啟用，既有腳本在 git 中皆為 100644 | 說明一律用 `bash deploy/gcp/build-images.sh`，不依賴執行權限 |
| Python 沒有 `jsonschema` 套件 | 自寫只涵蓋所需關鍵字的檢查，不新增相依 |

## 🛠️ Architecture & Target Files

Helm chart：
- `[MODIFY] deploy/helm/platform-suite/Chart.yaml`
- `[MODIFY] deploy/helm/platform-suite/values.yaml`
- `[NEW] deploy/helm/platform-suite/templates/gateway/_ingress.tpl`
- `[MODIFY] deploy/helm/platform-suite/templates/gateway/deployment.yaml`
- `[MODIFY] deploy/helm/platform-suite/templates/gateway/ingress.yaml`
- `[MODIFY] deploy/helm/platform-suite/templates/NOTES.txt`

範例與腳本：
- `[NEW] deploy/examples/dev-owner.yaml`
- `[NEW] deploy/gcp/build-images.sh`
- `[MODIFY] deploy/dev/dev-setup.sh`

測試與文件：
- `[MODIFY] tests/e2e/run.sh`
- `[MODIFY] tests/e2e/README.md`
- `[MODIFY] tests/e2e/live/install.mjs`
- `[MODIFY] tests/e2e/offline/run.sh`
- `[MODIFY] tests/e2e/offline/chart_test.py`
- `[MODIFY] tests/e2e/offline/guards_test.py`
- `[NEW] tests/e2e/offline/examples_test.py`
- `[NEW] tests/e2e/offline/build_images_test.py`
- `[MODIFY] crates/platform-controller/src/testing.rs`

`insecureHttp` 所需的前端修正：
- `[MODIFY] web/src/api/watch.ts`
- `[MODIFY] web/src/api/watch.test.ts`

不在 spec 檔案範圍內的項目：`watch.ts` 與其測試（理由見上表）、`testing.rs`（AC40 需要 controller 測試替身，只加測試）、`dev-setup.sh`（只更新支援版本的文字）。不修改 gateway 程式、RBAC、CRD 與相依套件。

## 🔗 Interface & Mock Strategy

```yaml
gateway:
  ingress:
    enabled: false
    host: ""            # enabled 時必填，只填主機名稱
    className: ""       # 留空使用叢集預設 IngressClass
    annotations: {}
    tlsSecretName: ""
    tls: []             # 既有進階設定；tlsSecretName 優先
    insecureHttp: false # 只供測試
```

```text
bash deploy/gcp/build-images.sh [--registry PATH] [--tag TAG] [--help] [COMPONENT...]
COMPONENT: controller | apiserver | gateway（預設全部）
結束碼：0 成功或 --help；1 build 失敗；2 參數錯誤
```

所有檢查使用假的 `docker`、`gcloud`、`kubectl`，或純 render。不連線 kube context，不執行真正的 build、push 或 `gcloud`。

## 📝 Detailed Step-by-Step Execution Plan

### 1. Ingress、origin 與 cookie

1. [ ] `values.yaml` 列出上述設定並逐項註解，說明 origin 會自動加入，以及 TLS 可由 `tlsSecretName` 或前端代理終止。`allowedOrigins` 的預設值不變。
2. [ ] `_ingress.tpl` 提供驗證、有效 origin 清單與是否為不安全 HTTP 三個 helper。`gateway.ingress` 為 `null` 時須等同未啟用。
3. [ ] 驗證由一定會 render 的 `deployment.yaml` 觸發，訊息須指出設定名稱與修正方式：
   - 啟用但 `host` 空白。
   - `host` 含 scheme、port、路徑、空白或大寫等，不是有效的主機名稱。
   - `insecureHttp=true` 且設定 `tlsSecretName`，不論是否啟用；同時設定 `tls` 清單也視為衝突。
4. [ ] origin 清單為既有 `allowedOrigins` 依原順序加上 Ingress origin，去除重複。只有布林或字串的 `true` 才視為 `insecureHttp`，且只在 Ingress 啟用時生效。
5. [ ] 萬用字元 host（`*.example.com`）目前可用，維持可用但不自動加入 origin，由使用者在 `allowedOrigins` 列出實際網址；NOTES 說明此事。
6. [ ] Deployment 明確輸出 `AKUMA_COOKIE_SECURE`，預設 `"true"`，只有不安全 HTTP 時為 `"false"`。`AKUMA_TRUST_PROXY_HEADERS` 行為不變。
7. [ ] `ingress.yaml` 移除 `console.local`，更新檔頭說明；`className` 空白時不輸出欄位，`tls` 清單維持可用。
8. [ ] `NOTES.txt` 列出實際生效的 origin 與正確的 `http`／`https` 網址。`insecureHttp` 時顯示明顯警告：僅供測試，密碼與 session cookie 以明文傳輸。此時不可再出現「cookie is Secure」。

### 2. 不安全 HTTP 下的即時更新

9. [ ] `watch.ts` 的訂閱 id 改為模組內遞增序號，不依賴 `crypto.randomUUID`。gateway 只要求 id 非空且在同一連線內唯一。
10. [ ] `watch.test.ts` 新增：`crypto.randomUUID` 不存在時仍可訂閱，兩個訂閱的 id 不同，取消其中一個不影響另一個。

### 3. `dev-owner.yaml`

11. [ ] 依序包含 Namespace `dev`（帶 tenant 標籤）、Tenant `dev`（`admins` 只有 User `dev`，明列 `baseline` 與網路隔離）、Secret `akuma-credentials/user-dev`、User `dev`（`credentialSecretRef` 指向該 Secret）。不建立 `akuma-credentials` namespace。
12. [ ] Secret 以既有的 `seed-password` 產生，欄位、標籤與類型與平台一致，只含 `data.password-hash`。密碼由 stdin 傳入。
13. [ ] 檔頭註解包含：
    - 用途，以及**弱密碼不可用於正式環境**的警告。
    - controller 實際產生的 RBAC：`dev` namespace 內 `akuma-tenant-admins` → ClusterRole `admin`；另有 catalog deployer 的 `edit` 綁定；沒有 ClusterRoleBinding。
    - 前提：平台已安裝且 `admin` 已建立，並說明原因；套用者需為平台管理員。
    - 套用與移除指令。移除會刪除 `dev` namespace 內的所有資源；重新套用會把密碼重設為 `dev`。

### 4. `build-images.sh`

14. [ ] 以腳本位置推得 repo 根目錄，build context 與 Dockerfile 都用絕對路徑，路徑含空白也可用。所有參數先驗證完才開始 build；未知元件、未知選項、缺少或空白的值以結束碼 2 結束。registry 去除結尾斜線，重複的元件只 build 一次。
15. [ ] 固定順序為 controller、apiserver、gateway：

    | 元件 | Dockerfile | build 參數 |
    | :-- | :-- | :-- |
    | controller | `docker/Dockerfile.controller` | — |
    | apiserver | `docker/Dockerfile.rust` | `BIN=platform-apiserver` |
    | gateway | `docker/Dockerfile.gateway` | `BUILD_WEB=true` |

16. [ ] 任一 build 失敗即停止，以結束碼 1 結束並在 stderr 指出元件與 image，不印 push 指令。
17. [ ] 全部成功後只針對本次的元件印出：每個 image 一行 `docker push`；以及可直接貼上的 `helm upgrade --install` 指令。該指令含 repository、以 `--set-string` 設定的 tag，並設 `pullPolicy=Always`，因為 `dev` tag 會重複使用，否則節點可能沿用舊 image。腳本本身不執行這些指令。

### 5. Kubernetes 1.37／1.38

18. [ ] `values.yaml` 的 preflight tag 改為 `"1.38.0"`。`Chart.yaml` 的版本條件不變，加註支援範圍與保留 `-0` 的原因（雲端供應商的版本後綴）。
19. [ ] `install.mjs` 只接受 minor 37 與 38（含 `38+` 這類後綴），訊息改為 `Kubernetes 1.37 or 1.38 is required`。
20. [ ] `tests/e2e/run.sh` 的 kubectl image 預設改為 `alpine/kubectl:1.38.0`，與 chart 出貨值一致。兩份 kind 設定維持 `kindest/node:v1.37.0`。
21. [ ] 更新 `tests/e2e/README.md`：支援版本、image 預設值、offline 新增的檢查，以及 kind 為何仍是 1.37。`run.sh`、`install.mjs`、`dev-setup.sh` 的說明文字同步；`dev-setup.sh kind-up` 仍為 1.37。

### 6. 測試

22. [ ] `chart_test.py` 新增 AC37、AC38、AC43，並涵蓋：
    - `allowedOrigins` 已含相同 origin 時不重複；`tls` 清單仍可用；`ingress: null`；萬用字元 host；`--set-string insecureHttp=false` 仍為 Secure；無效 host。
    - 預設 render 沒有名為 `dev` 的 User、Tenant、Namespace。
    - NOTES 以 `helm install --dry-run=client` 取得，子程序使用空的暫存 `KUBECONFIG`；檢查警告只在 `insecureHttp` 時出現。
23. [ ] `guards_test.py`：拒絕 1.36 與 1.39；1.37 與 1.38 都能走到 `helm install`。既有案例保留。
24. [ ] `examples_test.py`：以 `deploy/crds` 的 schema 檢查 Tenant 與 User 的型別、必填、enum、pattern、長度與未知欄位；確認 Secret 的唯一資料鍵為 `password-hash`，且沒有 `stringData` 或其他密碼欄位。以改壞的副本（未知欄位、錯誤型別）自我測試，確認檢查真的會失敗。CEL 規則無法離線執行，改以直接斷言名稱與 Secret namespace。
25. [ ] `build_images_test.py`：從專案外的目錄執行，以假 `docker`、`gcloud`、`helm` 記錄呼叫，涵蓋 AC41、AC42，另加未知元件、缺少參數值、重複元件，以及第二個 build 失敗時第三個不執行且不印 push。
26. [ ] `testing.rs`：讀取範例檔，用平台函式驗證 `dev` 通過而其他密碼不通過；將 Tenant 與 Namespace 放入測試替身並執行 reconcile → `akuma-tenant-admins` 只綁定 User `dev` 到 `admin`，沒有 members 與 viewers 綁定，`dev` 不出現在其他綁定，所有呼叫都沒有觸及 `clusterrolebindings`。
27. [ ] `offline/run.sh` 平行加入兩個新測試，語法檢查加入 `build-images.sh`。

### 7. 全 phase 最終確認

28. [ ] 執行下方全部命令，將 AC1–AC3 的 exit code 與結果寫入測試報告。發現其他 task 的問題時回報 `blocked`，不自行擴大修改範圍。

## 🧪 Verification & Rollback Plan

互不相依的部分並行，以 `wait <pid>` 逐一記錄 exit code。`check:browser` 在其他測試結束後執行，避免資源競爭造成逾時。

```bash
# 可並行的三組
( cd web && npm run lint && npm run typecheck && npm test && npm run build )
cargo fmt --all -- --check && cargo test --offline --locked --workspace && \
  cargo run --offline --locked -q -p platform-api-types --bin crdgen -- \
    --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds
tests/e2e/run.sh offline

# 之後執行
( cd web && npm run check:browser )
python3 crates/platform-controller/scripts/check-chart.py
python3 crates/platform-apiserver/scripts/check-chart.py
diff -r deploy/crds deploy/helm/platform-suite/crds
git diff --exit-code e424185efe46e63d90f7ad3d6369537685ba1791 -- \
  web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml'
```

`cargo fmt` 與兩支 `check-chart.py` 在規劃階段未執行。真正的 image build、push、實機安裝、1.38 叢集與真實 Ingress controller 不在此驗證，測試報告須註明「未執行」。

### 驗收卡草案 v1

1. 以預設值、只設 host、加上完整設定各執行一次 `helm template` → 分別符合 AC37 的結果。
2. 不填 host，以及同時設定 `insecureHttp` 與 `tlsSecretName` → 皆失敗並說明原因；只設 `insecureHttp=true` → `http` origin、cookie 不帶 Secure，且安裝說明有警告。
3. 執行 `dev-owner.yaml` 的 schema、密碼與 controller 測試 → 只有密碼 `dev` 通過，只在 `dev` namespace 綁定 `admin`。
4. 從 `/tmp` 以假 `docker` 執行 build 腳本 → 三個預設名稱與三行 push；指定單一元件只 build 一個；第二個失敗時結束碼非 0 並指出元件；`--help` 不 build。
5. 以 1.36、1.37、1.38 render chart，並執行全部共通命令 → 只有 1.36 被拒絕，preflight 為 1.38.0，其餘皆 exit 0。

**Rollback**：由 orchestrator 還原本 task 的 commit，沒有資料遷移。已套用的 `dev` 範例不屬於 Helm release，須以檔頭的指令移除。

## ⚠️ 風險與界線

- **行為改變**：原本啟用 Ingress 但未填 `host` 的安裝，升級時會中止。這是需求 37 的要求。
- **HTTPS 使用非 443 port**：自動加入的 origin 不含 port，使用者須在 `allowedOrigins` 另外列出完整網址；`values.yaml` 註明。
- **`alpine/kubectl:1.38.0`** 是否可拉取未在離線環境確認，版本取自 blueprint。
- **CPU 架構**：腳本依 Docker 預設平台建置。在 ARM 主機建置給 x86 節點使用時，須自行設定 `DOCKER_DEFAULT_PLATFORM`；`--help` 註明。
- **1.39**：chart 沒有上限，因此可 render；e2e 安裝檢查會拒絕。平台只宣告支援 1.37 與 1.38。
- 不做：部署到 GKE、push、登入、IAM、image pull secret、Gateway API、cert-manager 設定。
- 需要修改 Target Files 以外的檔案時，Implementer 應回報 `blocked`。

## ❓ Open Decisions for User

- Pending questions: None。以下為規劃時的決定，Owner 不同意時請在核可前指出：
  - 納入 `watch.ts` 的小修正，否則 `insecureHttp` 雖可登入，Console 的即時更新會失效。
  - chart 不加版本上限，只由 e2e 檢查拒絕 1.39。
  - `insecureHttp` 與既有的 `tls` 清單並存也視為衝突；spec 只列出 `tlsSecretName`。
  - build 腳本印出的 Helm 參數含 `pullPolicy=Always`。
- 指派依 brief：Implementer `sol`、Reviewer `neon`。

<!-- planning complete -->
