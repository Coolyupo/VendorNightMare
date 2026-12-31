# Task task-109: 部署、`dev` 範例與 build 腳本

- **Phase**: `phase-1`
- **Status**: `CLOSED`
- **Spec Reference**: [spec.md](../spec.md)
- **Blueprint Reference**: [phase-1-blueprint.md](../phase-1-blueprint.md)
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Dependencies**: `task-101`–`task-108`（並執行全 phase 最終共通驗收確認）

---

## 🎯 Scope

涵蓋 blueprint 需求 **37–41** 以及全 phase 共通驗收條件 **1–3** 的最終確認：

1. **Helm Chart `gateway.ingress` 與 Origin／Cookie 設定（需求 37、38）**：
   - 在 `deploy/helm/platform-suite/values.yaml` 完整列出並註解 `gateway.ingress`：`enabled`（預設 `false`）、`host`、`className`、`annotations`、`tlsSecretName`、`insecureHttp`（預設 `false`），並維持既有 `gateway.ingress.tls` 相容。
   - `className` 留空時不輸出 `ingressClassName`（使用叢集預設 IngressClass）。
   - `enabled=true` 且未填 `host`，或 `insecureHttp=true` 與 `tlsSecretName` 同時設定時，Helm template 須以非 0 中止並說明原因。
   - 啟用 Ingress 時自動將 `https://<host>`（僅明確 `insecureHttp=true` 時改為 `http://<host>`）加入 gateway `AKUMA_ALLOWED_ORIGINS`，不覆蓋既有 `gateway.allowedOrigins`。
   - session cookie 預設保持 `Secure`；僅於 `insecureHttp=true` 時關閉 Secure 屬性，且於 `NOTES.txt` 印出僅供測試之警告。
2. **`deploy/examples/dev-owner.yaml`（需求 39）**：
   - 可直接 `kubectl apply` 的範例檔案，建立 namespace `dev`、tenant `dev`、使用者 `dev`（密碼 `dev` 以平台雜湊格式儲存，無明文密碼欄位）。
   - `dev` 為該 tenant 的 `admin`，經由 controller 僅在 `dev` namespace 產生綁定內建 ClusterRole `admin` 的 RoleBinding，不產生任何 ClusterRoleBinding，亦無其他 namespace 或叢集層級權限。
   - 檔案標註用途、實際產生的 RBAC、套用與移除方式，並警告弱密碼不可用於正式環境；Helm 安裝不得自動建立此帳號。
3. **`deploy/gcp/build-images.sh`（需求 40）**：
   - 一次建置三個平台映像，預設名稱為：
     - `asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma/platform-controller:dev`
     - `asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma/platform-apiserver:dev`
     - `asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma/platform-gateway:dev`
   - 支援參數覆寫 registry 路徑與 tag、指定建置單一或部分元件，並提供 `--help`。
   - gateway image 必須包含 Console（`BUILD_WEB=true`）；可從任意工作目錄執行；任一建置失敗即以非 0 結束並指明失敗元件。
   - 不登入、不 push、不呼叫 `gcloud`；成功後印出對應 `docker push` 指令與使用這些 image 的 Helm 參數。
4. **Kubernetes 1.37／1.38 支援與文件同步（需求 41）**：
   - Helm chart 可安裝於 Kubernetes 1.37 與 1.38（拒絕 1.36），`preflight` 預設 image 為 `alpine/kubectl:1.38.0`。
   - `tests/e2e` 的實機安裝版本檢查接受 1.37 與 1.38 並拒絕其他版本（含離線測試驗證拒絕 1.36 與 1.39）。
   - 本機 kind 設定維持 `kindest/node:v1.37.0`；同步更新相關文件。
5. **全 Phase 共通驗收最終確認**：確認整個 `phase-1` 完成後滿足共通驗收條件 1、2、3。

---

## 🔌 Contracts

- 遵守 [spec.md](../spec.md) 第 9 節（部署、範例帳號、建置腳本與 K8s 1.37／1.38 契約）與全域限制（不連線真實 kube context，不執行 `docker push` 或 `gcloud`，全數採離線與測試替身驗證）。

---

## ✅ Acceptance Criteria

對應 blueprint 驗收條件 **37–43**，以及全 phase 完成後的共通驗收條件 **1–3**：

- **AC37（對應總表 37）**：以預設值執行 `helm template` → 沒有 Ingress；設定 `enabled=true`、`host=console.example.com` → Ingress host 相符、沒有 `ingressClassName`，gateway 允許清單含 `https://console.example.com` 與原有 origin，cookie 保持 Secure；加上 `className=cilium`、`tlsSecretName` 與 annotations → 皆出現在結果中。
- **AC38（對應總表 38）**：啟用 Ingress 但不填 host，以及同時設定 `insecureHttp=true` 與 `tlsSecretName` → 兩者皆以非 0 結束並說明原因；只設定 `insecureHttp=true` → origin 為 `http://<host>`、cookie Secure 關閉，且安裝說明含警告。
- **AC39（對應總表 39）**：解析 `deploy/examples/dev-owner.yaml` 並以平台密碼驗證邏輯檢查 → 密碼 `dev` 通過、其他密碼不通過，檔案內容無明文密碼欄位，且所有自訂資源符合 CRD schema。
- **AC40（對應總表 40）**：以該範例的 tenant 執行 controller 測試替身 → 在 `dev` namespace 產生將使用者 `dev` 綁定到 ClusterRole `admin` 的 RoleBinding，無任何 ClusterRoleBinding；以預設值執行 `helm template` → 沒有 `dev` 使用者。
- **AC41（對應總表 41）**：以假的 `docker` 指令從專案外目錄執行 `deploy/gcp/build-images.sh` → 恰好 build 需求 40 的三個名稱，gateway 帶有包含 Console 的 build 參數，沒有呼叫 `push`、`login` 或 `gcloud`，並印出三行 `docker push` 指令。
- **AC42（對應總表 42）**：以假 `docker` 指定其他 registry、tag 與單一元件 → 只 build 該元件且名稱正確；讓第二個 build 失敗 → 結束碼非 0 並指出元件名稱；執行 `--help` → 顯示用法且不 build。
- **AC43（對應總表 43）**：以 `--kube-version 1.37.0` 與 `1.38.0` 執行 `helm template` → 皆成功，preflight image 為 `alpine/kubectl:1.38.0`；以 `1.36.0` 執行 → 失敗；e2e 安裝檢查的離線測試 → 接受 1.37 與 1.38，拒絕 1.36 與 1.39。
- **AC1–AC3（全 Phase 最終確認）**：
  1. `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser` 皆結束碼 0。
  2. `cargo test --offline --locked --workspace` 與 `tests/e2e/run.sh offline` 皆結束碼 0。
  3. 比對 phase 前後（相對於 `e424185efe46e63d90f7ad3d6369537685ba1791`）的 `web/package.json`、`Cargo.toml` 與各 crate `Cargo.toml` 無新增相依；重新產生 CRD 後 `deploy/crds` 與 `deploy/helm/platform-suite/crds` 無差異。
