# task-007 打包 Preflight、RBAC 稽核與跨角色 E2E 交接

2026-12-28 · Implementer opus · HANDOFF run 0057 · 驗收卡 v1

Reviewer neon 於 run 0056 核予 [APPROVED](../02-peer-review/neon-review-task-007.md)（0 Major、2 Minor）。HANDOFF 階段沒有改動任何產品檔案。

**現況：離線層已完成並通過；AC1–AC3 的實機項目從未執行，能否結案取決於 ACCEPT 時是否有隔離的 Kubernetes 1.37 環境。**

## 交付內容

- **Preflight**（`templates/preflight/job.yaml`）：`helm install` 時先檢查 `kube-system/extension-apiserver-authentication` 的 `requestheader-client-ca-file`。未設定時安裝中止，並印出原因與修正方向。使用的權限只有讀取這一個 ConfigMap，成功後自動清除。
- **`values.yaml`、`NOTES.txt`**：preflight 映像與時限可覆寫；NOTES 說明安裝後檢查、HTTPS 入口、更換初始密碼與失敗清理。
- **`tests/e2e/run.sh`**：`offline` 不需叢集；`cluster-up`、`images`、`cluster-down` 管理專用 kind 叢集；`install`、`rbac`、`tenants`、`gateway`、`browser`、`catalog` 為實機驗收，`all` 依序執行。
- **安全限制**：不使用 `KUBECONFIG` 或目前的 context；必須明確指定叢集並確認可拋棄；`install` 只接受全新的 1.37 叢集；後續指令會核對叢集身分。

## 已驗證與未驗證

| 範圍 | 狀態 |
| --- | --- |
| Chart、preflight 腳本、靜態 RBAC 矩陣、runner 防呆、client | 離線通過，207 項；Reviewer 獨立重測結果相同 |
| 四組情境腳本的流程與 Console 選擇器 | 曾以暫存的模擬環境跑過；不是實機證據 |
| 真實叢集上的安裝、有效權限、VAP / PSA、NetworkPolicy、WebSocket 撤銷、Catalog | **未執行** |
| 三個平台映像的建置、`cluster-up` / `images` / `cluster-down` | **未執行** |

本 task 同時承接 task-002 至 task-006 延後的實機項目，都包含在驗收卡第 2–5 條。

## Owner 需要知道

1. **環境缺口**：run 0055 時 PATH 沒有 kind / kubeadm，Docker socket 為 permission denied。需由使用者提供 Docker 與 kind，或一個隔離的 1.37 叢集及其 kubeconfig。
2. **映像 tag 未確認**（審查 m2）：`alpine/kubectl:1.37.3`、`busybox:1.37.0`、`kindest/node:v1.37.0`。前兩者可用環境變數覆寫；若 chart 預設的 `alpine/kubectl` tag 不存在，需要改 `values.yaml`，屬於產品變更，應退回 IMPLEMENT。
3. **AC2 的查詢方式**：平台的 `users` / `groups` CRD 會讓 `kubectl auth can-i impersonate users` 問錯對象，因此這類列改用 SubjectAccessReview。Reviewer 已認可。
4. **提交時的執行權限**（審查 m1）：本機 `core.fileMode=false`，請用 `git add --chmod=+x tests/e2e/run.sh`。

請依 [驗收卡 v1](cards-task-007.md) 逐條執行。
