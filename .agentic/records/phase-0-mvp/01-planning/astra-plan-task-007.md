# task-007 實作計畫 v1

2026-12-28 · phase-0-mvp · run 0053 · Planner astra · Implementer opus · Reviewer / Owner neon

依據 [phase spec v3](../../../phases/phase-0-mvp/spec.md)、[task-007 AC1–AC3](../../../phases/phase-0-mvp/tasks/task-007-packaging-and-e2e.md) 與前序交接。Git 基線為 `17a027f4cf531b72bc7946526c57bf116af9d73c`，接手時已有 loop config 與 sign-off 的工作區差異。

## 目標與基線

以單一 Helm 安裝驗證全新 Kubernetes 1.37 叢集上的 Phase 0 套件，補齊 Aggregation Layer preflight、有效權限稽核與跨角色端對端測試。Chart 已包含八個 CRD、三個元件 Deployment 與三個 APIService。Controller 負責自簽 CA、TLS、APIService CA bundle 與管理員 bootstrap。Preflight 目前為空模板，尚無 tests/e2e。既有 kind 設定使用 v1.37.0 且包含 worker。Gateway Dockerfile 的 BUILD_WEB 必須開啟才能驗收正式 Console。

## Target Files

- `deploy/helm/platform-suite/templates/preflight/`（pre-install Job、暫用 RBAC 與相關模板）
- `deploy/helm/platform-suite/values.yaml`（preflight 映像與執行設定）
- `deploy/helm/platform-suite/templates/NOTES.txt`（安裝後檢查、TLS 與 E2E 入口）
- `tests/e2e/`（runner、API 與 Playwright 情境、RBAC 矩陣、fixture、操作文件）

## 實作步驟

1. **Preflight（AC1、D8）**。在 apiserver.enabled 時渲染 Helm pre-install Job，用固定版本且可覆寫的 kubectl 映像。Hook 權重先建立 SA、位於 kube-system 的具名 ConfigMap GET Role 與 RoleBinding，再建立 Job；SA 位於 release namespace，名稱以 release 識別。讀取 kube-system/extension-apiserver-authentication 並檢查 requestheader-client-ca-file 非空。對 API 拒絕、物件不存在或缺 key 回非零，日誌只列診斷與修正方向。設 Job deadline、backoff 與清理策略，說明失敗日誌及跨 namespace hook 殘留物的清理方式。以符合 restricted PSA 的容器安全設定執行。ConfigMap 驗證完成後，Service ClusterIP 路徑由安裝後三個 APIService Available 和實際聚合請求驗證。
2. **安裝與環境（AC1）**。runner 明確接收專用 kubeconfig/context，先檢查伺服器為 1.37、叢集為全新測試環境、CNI 可執行 NetworkPolicy。依既有 Dockerfiles 建置及預載 controller、apiserver、含正式 SPA 的 gateway、kubectl 與 fixture 映像。使用 kind 或有 NetworkPolicy 能力的 kubeadm；以單次 `helm install platform-suite ./deploy/helm/platform-suite -n platform-system --create-namespace` 安裝。等 hook 成功、三個 Deployment Available、三個 APIService Available，再取得聚合 discovery 與 projects 回應。API/瀏覽器使用相同 HTTPS 入口（測試用 TLS 代理加 service port-forward），Origin 加入安裝 values，維持 Secure Cookie。NOTES 說明映像準備、平台入口、連線驗證與初始帳密處理。
3. **RBAC 稽核（AC2、S6）**。離線追蹤 render 後的 Role/ClusterRole 及所有 bindings，依 chart 的 Gateway、APIServer、Controller、Preflight 與 Catalog deployer SA 建立「需要允許／必須拒絕」矩陣，辨識 wildcard 或 namespace 範圍過寬。實機以 `kubectl auth can-i` 連同 SA 群組驗證有效權限。Gateway/APIServer 須拒絕 get akuma-ca 與 platform-system secrets list/watch。Gateway impersonate 僅 core users/groups，對 serviceaccounts、UID、extra 拒絕；controller 的 Catalog impersonate 限指定 deployer SA；deployer 可在本 namespace 作業，跨 namespace 與 cluster-scoped 權限拒絕。檢查掛載和 Pod spec 的 Secret 隔離，證據只記權限結果。
4. **API、授權與網路（AC3）**。用測試 Tenant、team-a/team-b、alice 與有效的本地帳密建立資料，等 controller 生成靠測試所需的 namespace 屬性、RoleBinding 及 NetworkPolicy。從 Gateway 驗證 admin 可見兩個 Project、alice 只見 team-a，核對 discovery、管理員建 Project 與越權 API 拒絕。依 [task-006 的實機矩陣](opus-plan-task-006.md) 實測 VAP 的 CREATE、UPDATE、status，保留非管理員可改一般標籤及部署合法 Pod 的正對照，由 PSA 拒絕 privileged 與 hostPath fixture。NetworkPolicy 使用同一服務的 Pod IP 和 port，先確定 endpoint Ready 且 team-a client 實可連線，再證明 team-b client 對該 endpoint 的連通持續失敗；從 team-b 驗證其自身對照 endpoint 可連線。以逾時限制每次測試，記錄兩端來源與結果。
5. **Gateway 與瀏覽器（AC3）**。沿用既有 auth 與 WS 契約，檢查 login/session、變更操作的 CSRF、proxy 子資源回 403、代理安全標頭，對兩種 WS 核對 Origin 拒絕及正常連線。使用獨立 session，先證明 watch 事件和 exec 通道可用，再分別經 logout 和停用使用者引發撤銷，確認對應連線關閉、session 後續回 401，並保留另一使用者的正對照。重用 web 的 Playwright 相依，在正式 Gateway SPA 中用分離的 admin/alice browser contexts 檢查 Project 選單、管理導航與直接訪問管理頁時的權限結果。
6. **Catalog（AC3、4b）**。以受測 controller 可達的測試 HTTP chart repo 提供有 digest 的兩版 chart 與範例 schema。等 CatalogSource 同步，透過 Console 建立與升級 release，再刪除；以 Kubernetes 狀態核對 Ready、deployedResources、升級後移除物件及 finalizer 清理。獨立驗證平台拒絕 fixture 中的 cluster-scoped 與跨 namespace 資源，記錄 release conditions 與資源未建立。先清理 release 再清理 namespace，避免移除 deployer 過早。清理僅作用於本次 fixture 與本 runner 建立的叢集。

## 驗收卡草案 v1

1. **Preflight 與單一安裝（AC1）**。執行 `tests/e2e/run.sh install`，並跑 preflight fixture 的成功、缺 key、讀取拒絕三案 → 實機 Helm install exit 0，三個 Deployment Ready、三個 APIService Available、聚合 API 有回應；缺 key 或權限時以清楚訊息失敗。負案例在隔離 fixture 執行。
2. **最小權限（AC2）**。執行 `tests/e2e/run.sh rbac` → 列出各 SA 正負對照及實機結果，Gateway/APIServer 皆無 CA 私鑰讀權，Gateway 的 impersonation 資源符合契約。
3. **租戶 API、PSA/VAP 與連通性（AC3）**。執行 `tests/e2e/run.sh tenants` → Project 可見範圍符合角色，VAP/PSA 矩陣各列符合預期，team-a 正對照可連而 team-b 到同一 endpoint 遭隔離。
4. **Gateway 和跨角色 Playwright（AC3）**。執行 `tests/e2e/run.sh gateway` 與 `tests/e2e/run.sh browser` → 狀態碼、Origin 與 WS 撤銷符合矩陣，admin/alice 的實際瀏覽器權限結果符合預期。
5. **Catalog 生命週期（AC3）**。執行 `tests/e2e/run.sh catalog` → 同步兩版、安裝、升級修剪和刪除均可觀察，範圍不符的 chart 失敗且未留下越界物件。

runner 另提供 `offline`，執行 helm lint/template（包含 apiserver 關閉時 hook 不出現）、RBAC 靜態矩陣、腳本語法與 fixture 自測。各指令記錄實際 exit code，測試報告移除密碼、Cookie、token 與 kubeconfig。完整 runner 依卡序執行並回報失敗的斷言。本次 PLAN 僅唯讀調查，未執行產品測試。

## 實機前置與回退

本環境有 Helm/kubectl，PATH 未找到 kind 或 kubeadm，Docker socket 回 permission denied，現有 context 未被指定作隔離叢集。Owner 在 PLAN_REVIEW 需確認由可執行 kind/kubeadm、映像與 Chromium 的隔離環境承接實機驗收。若仍不可用，離線交付可先驗證，AC1–AC3 的實機項目維持未通過，並回報具體阻塞。若安裝發現需要改動上游元件，保留重現證據並回報實際路徑，交 Owner 核對是否擴大 Targets。回退由 orchestrator 按本次 diff 還原 Target Files；實機測試先清理 Catalog release，再移除本次 Helm release 與測試環境。

<!-- planning complete -->
