# task-007 實作計畫 v2

2026-12-29 · phase-0-mvp · run 0065（依 run 0064 審查意見更新 v1） · Planner astra · Implementer opus · Reviewer / Owner neon

依據 [phase spec v3](../../../phases/phase-0-mvp/spec.md)、[task-007 AC1–AC3](../../../phases/phase-0-mvp/tasks/task-007-packaging-and-e2e.md) 與前序交接。Git 基線為 `17a027f4cf531b72bc7946526c57bf116af9d73c`，接手時已有 loop config 與 sign-off 的工作區差異。

## v2 與 v1 的差異

v1 規劃定位 `images` 載入失敗。v2 依 run 0064 退回意見，優先修正已重現的 `install` 問題，新增 preflight 模板為 Target，並加入真實 kubectl HTTPS 回歸。使用者的 kind v1.37.0 紀錄顯示 Job 已啟動，但 kubectl 把 discovery 請求送往 `http://localhost:8080`，導致 pre-install hook 失敗。現行腳本直接呼叫 kubectl，未指定連線設定。紀錄提供了 endpoint 錯置的證據，單靠這份輸出無法辨別是掛載或環境變數缺失，還是映像內的設定造成。 [手動驗收錯誤輸出](../../../../tests/custom_error/task-007-user-verify-error.txt)

## v2 修正步驟

1. 在 `deploy/helm/platform-suite/templates/preflight/job.yaml` 的 hook ServiceAccount 與 Job PodSpec 明示 `automountServiceAccountToken: true`。Pod securityContext 加 `fsGroup: 65532`，與現有非 root UID/GID 及 `/tmp` emptyDir 配合。既有具名 ConfigMap GET 權限和 hook 生命周期沿用。
2. 腳本先 `unset KUBECONFIG`。檢查 `KUBERNETES_SERVICE_HOST`、`KUBERNETES_SERVICE_PORT` 與 `/var/run/secrets/kubernetes.io/serviceaccount/{ca.crt,token}`。欄位缺漏、CA 或 token 不可讀或空白時，報出缺失項目並 exit 2，發出診斷後直接結束。將裸 IPv6 host 加一層中括號，已包住的 host 沿用中括號，IPv4 與 DNS 名稱直接組成 HTTPS URL。檢查 host、port 形狀再寫入設定檔。
3. 以 `umask 077` 在既有可寫的 emptyDir 建立 `/tmp/kubeconfig`。寫入明確的 HTTPS server、以掛載的 `ca.crt` 路徑填 `certificate-authority`、以 token 路徑填 `tokenFile`，並設定 cluster、user 與 current context。執行 `kubectl --kubeconfig=/tmp/kubeconfig` 讀原 ConfigMap key。argv、設定檔與日誌只用 token 的檔案路徑。TLS 或連線失敗沿用 exit 1，既有 NotFound、Forbidden 與缺 key 的診斷和重試條件一併回歸。
4. 在 `tests/e2e/offline/chart_test.py` 對 render 出來的 Pod 與腳本補測。延用私有暫存目錄佈置憑證、token 和 kubeconfig，僅替換測試路徑。以 stub 驗證 automount、fsGroup、外部 `KUBECONFIG` 已清除、IPv4、裸 IPv6、已加括號的 IPv6、CA 與 tokenFile 路徑及缺漏輸入時完全未呼叫 kubectl。檢查 argv 和輸出沒有合成 token，保留現有 ConfigMap 正負案例。
5. 同一測試檔另以本機 kubectl 1.37 對暫存的 loopback HTTPS 模擬 API 驗證完整請求。本環境已確認 kubectl v1.37.3。用測試 CA 簽發匹配 loopback 位址的憑證，提供最小 discovery 與 ConfigMap 回應，核對請求使用 tokenFile 的合成 bearer token、命中正確的 namespace 與資源，並以不信任 CA 的負例確認 TLS 驗證有效。驗證以 fixture 內部斷言記錄結果。如果執行環境禁止綁定 loopback，記錄這項實際阻塞並在可執行環境補跑。
6. 執行 `bash tests/e2e/run.sh offline`，接著於隔離 kind 1.37 新叢集重跑 `images` 與 `install`，保留 Job 結果、元件與 APIService 就緒證據，續跑原驗收。若又遇到獨立的映像問題，記錄失敗的 build、pull 或 load 步驟、映像和退出碼。確認 helper tag 問題後才同步 runner 預設、README 與 chart values。原映像問題的診斷保留在 v1 歷史。

## 原始交付目標與基線

以單一 Helm 安裝驗證全新 Kubernetes 1.37 叢集上的 Phase 0 套件，補齊 Aggregation Layer preflight、有效權限稽核與跨角色端對端測試。Chart 已包含八個 CRD、三個元件 Deployment 與三個 APIService。Controller 負責自簽 CA、TLS、APIService CA bundle 與管理員 bootstrap。原交付已建立 preflight 模板及 tests/e2e。既有 kind 設定使用 v1.37.0 且包含 worker。Gateway Dockerfile 的 BUILD_WEB 必須開啟才能驗收正式 Console。

## Target Files

- `tests/e2e/`（chart_test.py 回歸、runner 與操作說明）
- `deploy/helm/platform-suite/values.yaml`（如確認 helper tag 問題，同步 preflight 預設值）
- `deploy/helm/platform-suite/templates/preflight/`（job.yaml 的 ServiceAccount 與叢集內連線設定）

## 原始交付的實作步驟

1. **Preflight（AC1、D8）**。在 apiserver.enabled 時渲染 Helm pre-install Job，用固定版本且可覆寫的 kubectl 映像。Hook 權重先建立 SA、位於 kube-system 的具名 ConfigMap GET Role 與 RoleBinding，再建立 Job；SA 位於 release namespace，名稱以 release 識別。讀取 kube-system/extension-apiserver-authentication 並檢查 requestheader-client-ca-file 非空。對 API 拒絕、物件不存在或缺 key 回非零，日誌只列診斷與修正方向。設 Job deadline、backoff 與清理策略，說明失敗日誌及跨 namespace hook 殘留物的清理方式。以符合 restricted PSA 的容器安全設定執行。ConfigMap 驗證完成後，Service ClusterIP 路徑由安裝後三個 APIService Available 和實際聚合請求驗證。
2. **安裝與環境（AC1）**。runner 明確接收專用 kubeconfig/context，先檢查伺服器為 1.37、叢集為全新測試環境、CNI 可執行 NetworkPolicy。依既有 Dockerfiles 建置及預載 controller、apiserver、含正式 SPA 的 gateway、kubectl 與 fixture 映像。使用 kind 或有 NetworkPolicy 能力的 kubeadm；以單次 `helm install platform-suite ./deploy/helm/platform-suite -n platform-system --create-namespace` 安裝。等 hook 成功、三個 Deployment Available、三個 APIService Available，再取得聚合 discovery 與 projects 回應。API/瀏覽器使用相同 HTTPS 入口（測試用 TLS 代理加 service port-forward），Origin 加入安裝 values，維持 Secure Cookie。NOTES 說明映像準備、平台入口、連線驗證與初始帳密處理。
3. **RBAC 稽核（AC2、S6）**。離線追蹤 render 後的 Role/ClusterRole 及所有 bindings，依 chart 的 Gateway、APIServer、Controller、Preflight 與 Catalog deployer SA 建立「需要允許／必須拒絕」矩陣，辨識 wildcard 或 namespace 範圍過寬。實機以 `kubectl auth can-i` 連同 SA 群組驗證有效權限。Gateway/APIServer 須拒絕 get akuma-ca 與 platform-system secrets list/watch。Gateway impersonate 僅 core users/groups，對 serviceaccounts、UID、extra 拒絕；controller 的 Catalog impersonate 限指定 deployer SA；deployer 可在本 namespace 作業，跨 namespace 與 cluster-scoped 權限拒絕。檢查掛載和 Pod spec 的 Secret 隔離，證據只記權限結果。
4. **API、授權與網路（AC3）**。用測試 Tenant、team-a/team-b、alice 與有效的本地帳密建立資料，等 controller 生成靠測試所需的 namespace 屬性、RoleBinding 及 NetworkPolicy。從 Gateway 驗證 admin 可見兩個 Project、alice 只見 team-a，核對 discovery、管理員建 Project 與越權 API 拒絕。依 [task-006 的實機矩陣](opus-plan-task-006.md) 實測 VAP 的 CREATE、UPDATE、status，保留非管理員可改一般標籤及部署合法 Pod 的正對照，由 PSA 拒絕 privileged 與 hostPath fixture。NetworkPolicy 使用同一服務的 Pod IP 和 port，先確定 endpoint Ready 且 team-a client 實可連線，再證明 team-b client 對該 endpoint 的連通持續失敗；從 team-b 驗證其自身對照 endpoint 可連線。以逾時限制每次測試，記錄兩端來源與結果。
5. **Gateway 與瀏覽器（AC3）**。沿用既有 auth 與 WS 契約，檢查 login/session、變更操作的 CSRF、proxy 子資源回 403、代理安全標頭，對兩種 WS 核對 Origin 拒絕及正常連線。使用獨立 session，先證明 watch 事件和 exec 通道可用，再分別經 logout 和停用使用者引發撤銷，確認對應連線關閉、session 後續回 401，並保留另一使用者的正對照。重用 web 的 Playwright 相依，在正式 Gateway SPA 中用分離的 admin/alice browser contexts 檢查 Project 選單、管理導航與直接訪問管理頁時的權限結果。
6. **Catalog（AC3、4b）**。以受測 controller 可達的測試 HTTP chart repo 提供有 digest 的兩版 chart 與範例 schema。等 CatalogSource 同步，透過 Console 建立與升級 release，再刪除；以 Kubernetes 狀態核對 Ready、deployedResources、升級後移除物件及 finalizer 清理。獨立驗證平台拒絕 fixture 中的 cluster-scoped 與跨 namespace 資源，記錄 release conditions 與資源未建立。先清理 release 再清理 namespace，避免移除 deployer 過早。清理僅作用於本次 fixture 與本 runner 建立的叢集。

## 驗收卡草案 v2

1. **Preflight 與單一安裝（AC1）**。先執行 `bash tests/e2e/run.sh offline`，觀察 IPv4/IPv6、KUBECONFIG 覆蓋、缺少連線資料與真實 kubectl HTTPS 測試均通過。再執行 `bash tests/e2e/run.sh images`，確認載入成功且五個映像在各節點可用，再執行 `tests/e2e/run.sh install`，並跑 preflight fixture 的成功、缺 key、讀取拒絕三案 → 實機 Helm install exit 0，三個 Deployment Ready、三個 APIService Available、聚合 API 有回應；缺 key 或權限時以清楚訊息失敗。負案例在隔離 fixture 執行。
2. **最小權限（AC2）**。執行 `tests/e2e/run.sh rbac` → 列出各 SA 正負對照及實機結果，Gateway/APIServer 皆無 CA 私鑰讀權，Gateway 的 impersonation 資源符合契約。
3. **租戶 API、PSA/VAP 與連通性（AC3）**。執行 `tests/e2e/run.sh tenants` → Project 可見範圍符合角色，VAP/PSA 矩陣各列符合預期，team-a 正對照可連而 team-b 到同一 endpoint 遭隔離。
4. **Gateway 和跨角色 Playwright（AC3）**。執行 `tests/e2e/run.sh gateway` 與 `tests/e2e/run.sh browser` → 狀態碼、Origin 與 WS 撤銷符合矩陣，admin/alice 的實際瀏覽器權限結果符合預期。
5. **Catalog 生命週期（AC3）**。執行 `tests/e2e/run.sh catalog` → 同步兩版、安裝、升級修剪和刪除均可觀察，範圍不符的 chart 失敗且未留下越界物件。

runner 另提供 `offline`，執行 helm lint/template（包含 apiserver 關閉時 hook 不出現）、RBAC 靜態矩陣、腳本語法與 fixture 自測。各指令記錄實際 exit code，測試報告移除密碼、Cookie、token 與 kubeconfig。完整 runner 依卡序執行並回報失敗的斷言。本次 PLAN 僅唯讀調查，未執行產品測試。

## 實機前置與回退

前次 Planner 調查時 Docker socket 回 permission denied。本階段已確認本機 kubectl 版本，kind 實機測試留待後續階段。Owner 在 PLAN_REVIEW 需確認由可執行 kind/kubeadm、映像與 Chromium 的隔離環境承接實機驗收。若仍不可用，離線交付可先驗證，AC1–AC3 的實機項目維持未通過，並回報具體阻塞。若安裝發現需要改動上游元件，保留重現證據並回報實際路徑，交 Owner 核對是否擴大 Targets。回退由 orchestrator 按本次 diff 還原 Target Files；實機測試先清理 Catalog release，再移除本次 Helm release 與測試環境。

<!-- planning complete -->
