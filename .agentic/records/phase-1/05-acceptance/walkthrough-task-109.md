# 操作與驗收說明 · task-109 部署、dev 範例與 build 腳本

- Phase 1，Implementer sol，HANDOFF run 0143，2026-12-31。
- 驗收卡 v1 對應 `4de6f0404d99694866df132e7803dd466e4ab69e` 加上 run 0142 審查通過的差異。[驗收卡 v1](cards-task-109.md) · [獨立審查](../02-peer-review/neon-review-task-109.md)
- 交付涵蓋 Ingress、origin 與 cookie、可獨立套用的 dev-owner 範例、Artifact Registry 映像建置腳本與 Kubernetes 1.37／1.38 安裝守門。[核可計畫 v1](../01-planning/opus-plan-task-109.md) · [變更清單](../02-peer-review/review-request-task-109.md) · [測試報告](../04-testing/sol-report-task-109.md)

## 準備

從 repo 根目錄執行。使用專案既有鎖定相依、Helm、離線 E2E 工具與 Playwright Chromium。第 1、2、5 條的 Helm 檢查使用本機渲染或空 kubeconfig 的 client dry-run。第 3、4 條用 controller 與 Docker 測試替身，請透過列出的測試入口執行；映像腳本印出的推送和升級指令是輸出檢查項目。

## 驗收步驟

1. **Ingress 渲染（AC37）**。依序執行三個指令，皆應 exit 0。第一個沒有 Ingress，也不帶入 `dev` 範例。第二個 Ingress 的 host 是 `console.example.com`，`ingressClassName` 省略，gateway 的 `AKUMA_ALLOWED_ORIGINS` 含原先兩個 localhost origin 及新增的 `https://console.example.com`，`AKUMA_COOKIE_SECURE` 為 `"true"`。第三個應呈現 cilium、指定的 annotation 及 `console-tls`。[Helm values](../../../../deploy/helm/platform-suite/values.yaml)

    ```sh
    helm template akuma deploy/helm/platform-suite -n platform-system
    helm template akuma deploy/helm/platform-suite -n platform-system \
      --set gateway.ingress.enabled=true,gateway.ingress.host=console.example.com
    helm template akuma deploy/helm/platform-suite -n platform-system \
      --set gateway.ingress.enabled=true,gateway.ingress.host=console.example.com,gateway.ingress.className=cilium,gateway.ingress.tlsSecretName=console-tls \
      --set-json 'gateway.ingress.annotations={"example.com/proxy":"enabled"}'
    ```

2. **輸入驗證與 HTTP 安裝說明（AC38）**。前兩個 render 預期非 0，依序提示 `gateway.ingress.host` 必填、`insecureHttp` 與 `tlsSecretName` 衝突。第三個應 exit 0，`AKUMA_ALLOWED_ORIGINS` 新增 `http://console.example.com`，`AKUMA_COOKIE_SECURE` 為 `"false"`。接著用空 kubeconfig 執行 client dry-run，NOTES 應顯示同一 HTTP 網址及密碼和 session cookie 明文傳輸的測試警告，子 shell 結束時會清理暫存檔。第 5 條的離線測試另涵蓋 `ingress: null`、legacy TLS、wildcard、origin 去重及字串布林值，前端測試涵蓋 HTTP 情境的 watch ID。

    ```sh
    helm template akuma deploy/helm/platform-suite -n platform-system \
      --set gateway.ingress.enabled=true
    helm template akuma deploy/helm/platform-suite -n platform-system \
      --set gateway.ingress.enabled=true,gateway.ingress.host=console.example.com,gateway.ingress.insecureHttp=true,gateway.ingress.tlsSecretName=console-tls
    helm template akuma deploy/helm/platform-suite -n platform-system \
      --set gateway.ingress.enabled=true,gateway.ingress.host=console.example.com,gateway.ingress.insecureHttp=true
    (
      set -eu
      task109_kubeconfig="$(mktemp)"
      trap 'rm -f -- "$task109_kubeconfig"' EXIT
      KUBECONFIG="$task109_kubeconfig" helm install akuma deploy/helm/platform-suite \
        -n platform-system --dry-run=client \
        --set gateway.ingress.enabled=true,gateway.ingress.host=console.example.com,gateway.ingress.insecureHttp=true
    )
    ```

3. **dev 範例（AC39、AC40）**。執行下列兩個測試，皆應 exit 0。Python 測試核對 Tenant 與 User 的 CRD schema，Secret 只含 `data.password-hash`，並確認範例名稱與 namespace。Rust 測試用平台函式驗證範例密碼 `dev` 通過、錯誤密碼被拒。Controller 測試替身在 `dev` 建立 `akuma-tenant-admins`，以 RoleBinding 將 User `dev` 綁定到 ClusterRole `admin`。Deployer 的 `edit` 綁定獨立，無 ClusterRoleBinding 呼叫。第 1 條與離線 chart 測試驗證預設部署沒有 `dev` 範例。[dev-owner 範例與使用說明](../../../../deploy/examples/dev-owner.yaml)

    ```sh
    python3 -B tests/e2e/offline/examples_test.py
    cargo test --offline --locked -p platform-controller dev_owner_example_grants_admin_only_in_dev_and_uses_platform_password_hash
    ```

4. **映像建置腳本（AC41、AC42）**。執行下列測試。它從 repo 外的暫存目錄啟動腳本，記錄假的 Docker、Helm 與 gcloud 呼叫。預設依序記錄 controller、apiserver、gateway 三個 `docker build`，image 為 `asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma/platform-{controller,apiserver,gateway}:dev`，gateway 指令含 `--build-arg BUILD_WEB=true`。成功輸出三行 push 及 Helm 參數。覆寫 registry、tag 並指定單一元件時只建置該項，數字 tag 仍以字串傳給 Helm。第二個 build 模擬失敗後，應 exit 1、指出 apiserver、跳過第三個建置且不印推送指令。help 和錯誤參數情境無外部工具呼叫。測試本身應 exit 0，暫存目錄及呼叫記錄會自動清理。[映像腳本](../../../../deploy/gcp/build-images.sh)

    ```sh
    python3 -B tests/e2e/offline/build_images_test.py
    ```

5. **Kubernetes 版本與全 phase 共通檢查（AC43、AC1–AC3）**。前兩個 Helm render 應 exit 0，preflight Job 均為 `alpine/kubectl:1.38.0`。第三個應因 kubeVersion 條件 exit 非 0。接著執行其餘命令並記錄各 exit code，預期皆為 0。Offline guards 應顯示 1.37、1.38 與 1.38+ 可走到假的 Helm install，1.36 與 1.39 會先被拒絕。前端預期 170 項測試通過、Chromium 情境皆 PASS，Rust 預期 78 項通過。CRD 產生器用 `--check` 比對重產內容，兩個 CRD 目錄與 phase 前後的相依檔比對均應無輸出。

    ```sh
    helm template akuma deploy/helm/platform-suite -n platform-system --kube-version 1.37.0
    helm template akuma deploy/helm/platform-suite -n platform-system --kube-version 1.38.0
    helm template akuma deploy/helm/platform-suite -n platform-system --kube-version 1.36.0
    ```

    在 `web/` 執行，最後單獨執行瀏覽器檢查：

    ```sh
    npm run lint
    npm run typecheck
    npm test
    npm run build
    npm run check:browser
    ```

    在 repo 根目錄執行：

    ```sh
    cargo fmt --all -- --check
    cargo test --offline --locked --workspace
    tests/e2e/run.sh offline
    python3 crates/platform-controller/scripts/check-chart.py
    python3 crates/platform-apiserver/scripts/check-chart.py
    cargo run --offline --locked -q -p platform-api-types --bin crdgen -- \
      --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds
    diff -r deploy/crds deploy/helm/platform-suite/crds
    git diff --exit-code e424185efe46e63d90f7ad3d6369537685ba1791 -- \
      web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml'
    ```

    建置與 Chromium 截圖使用本機 `target/`、`web/dist/` 及 `web/node_modules/.cache/`。兩份 kind 配置在本次仍使用 `kindest/node:v1.37.0`。

## 部署注意事項與驗證範圍

- 既有安裝若啟用了 Ingress，升級前須填寫 `gateway.ingress.host`。Wildcard 或非預設 port 要在 `gateway.allowedOrigins` 明列實際網址。只在測試環境使用 `insecureHttp=true`。
- 如另行部署範例，須等平台初始 `admin` 建立後再由管理員套用。重新套用會重設範例密碼，移除 `dev` namespace 會刪除其中所有資源。範例檔提供套用和移除指令。
- 本輪的驗收範圍是本機渲染、測試替身與模擬瀏覽器。真實 Kubernetes 1.38 叢集、Ingress controller、image pull、實際 Docker build、push 和 gcloud 均未納入。

## 驗收紀錄

Owner 在 ACCEPT 階段把各條指令、實際輸出與判定寫入 `04-testing/evidence/task-109-owner-acceptance-round-1.md`。[三關狀態](../03-approval/sign-off.md)
