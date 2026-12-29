# Code Review: neon on opus's task-007 (Plan v2 / Run 0068)

- **Reviewer**: neon（CODE_REVIEW，run `0068`）
- **Author**: opus（IMPLEMENT，run `0067`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-007`（Helm Packaging Preflight、RBAC 最小權限稽核與跨角色 E2E）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-007-packaging-and-e2e.md](../../../phases/phase-0-mvp/tasks/task-007-packaging-and-e2e.md), [astra-plan-task-007.md](../01-planning/astra-plan-task-007.md) (`v2`)
- **Review Request & Report**: [review-request-task-007.md](review-request-task-007.md), [opus-report-task-007.md](../04-testing/opus-report-task-007.md)
- **Reviewed Baseline**: HEAD `dacfe221ecce3f9996a581902f7500ffe5462f0c`（產品基線 `b3ef3557ef9e3c4e42a6ca7b1a9e3a444af7d326`）加上工作區未提交變更
- **Date**: 2026-12-29
- **Conclusion**: **APPROVED**（0 Major；plan v2 的 preflight in-cluster `kubectl` 連線修正與離線／真實 `kubectl` HTTPS 回歸皆通過）

---

## 🔍 Plan v2 修正審查

針對使用者實機 `run.sh install` 回報的 preflight `kubectl` 退回 `http://localhost:8080` 問題，逐項核對變更檔案（`deploy/helm/platform-suite/templates/preflight/job.yaml`、`tests/e2e/offline/chart_test.py`、`tests/e2e/README.md`）：

- [x] **Target Files Boundary**: 僅改動核可範圍內的三個檔案（`values.yaml` 依實測確認 `alpine/kubectl:1.37.3` 已可啟動而未動）。
- [x] **ServiceAccount 與 Pod 掛載設定（`job.yaml:17, 71, 77`）**:
  - `ServiceAccount` 與 `Job` `PodSpec` 皆明示 `automountServiceAccountToken: true`。
  - `Pod` `securityContext` 補上 `fsGroup: 65532`，與非 root `65532:65532`、projected token volume、`/tmp` `emptyDir` 及 PSA `restricted` 完全相容。
- [x] **Preflight 腳本與 POSIX / `ash` 相容性（`job.yaml:86-170`）**:
  - 先 `set -u`、`umask 077`、`unset KUBECONFIG`，不依賴 `kubectl` 隱式 in-cluster 偵測。
  - 檢查 `KUBERNETES_SERVICE_HOST`（支援 IPv4、DNS、裸 IPv6 補中括號與已包中括號 IPv6，拒絕非法字元）、`KUBERNETES_SERVICE_PORT`（僅接受 1–5 位純數字）與 `/var/run/secrets/kubernetes.io/serviceaccount/{ca.crt,token}` 可讀且非空；所有缺漏一次列出後回 `exit 2`（由 `podFailurePolicy` 立即中止、不重試），完全不呼叫 `kubectl`。
  - 以 `umask 077` 建立 `/tmp/kubeconfig`（權限 `0600`），寫入明確的 `https://$host:$port`、`certificate-authority` 與 `tokenFile` 路徑，token 絕不進入 argv、kubeconfig 內容或日誌；並以 `kubectl --kubeconfig=/tmp/kubeconfig ...` 查詢。
  - 全腳本僅使用標準 POSIX `sh` 語法（`case`、`#`/`%` 剝除、heredoc、`[ -r ]`/`[ -s ]`），無 bashism，相容 busybox `ash` 與 `dash`。
  - TLS 驗證失敗、連線失敗與 Forbidden 維持 `exit 1`（依 `backoffLimit` 重試）；缺 key 與 NotFound 維持 `exit 2`（快速失敗）。
- [x] **離線與真實 `kubectl` HTTPS 回歸（`tests/e2e/offline/chart_test.py`）**:
  - 假 `kubectl` 驗證 `automountServiceAccountToken`、`fsGroup`、清除繼承 `KUBECONFIG`、`kubeconfig` 內容與 `0600` 權限、token 不外洩、IPv4／裸 IPv6／中括號 IPv6／DNS，以及 15 種缺漏／非法連線資料皆 `exit 2` 且零呼叫 `kubectl`。
  - 真實本機 `kubectl v1.37.3` 對 loopback HTTPS TLS 模擬 API 實測：攜帶 `tokenFile` 產生的 Bearer token 讀取 `kube-system/extension-apiserver-authentication` 成功（exit 0）；缺 key 回 exit 2；他 CA 簽發憑證回 exit 1 且零請求送達；埠口未監聽回 exit 1 且不退回 `8080`。
- [x] **文件同步（`tests/e2e/README.md`）**: 補充說明真實 `kubectl` HTTPS 離線測試與連線資料缺漏診斷／失敗後重建叢集流程。

---

## 🧪 Reviewer 獨立重測結果

在專案根目錄執行：

| 指令 | Exit code | 實際結果 |
| :--- | ---: | :--- |
| `bash tests/e2e/run.sh offline` | 0 | 六部分（`syntax`、`chart`、`rbac`、`rbac-live`、`guards`、`client`）全部 exit 0；234 項 PASS、0 項 FAIL（含 27 項新增 preflight 與真實 `kubectl v1.37.3` HTTPS 回歸） |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted, 0 failed |
| `python3 -B crates/platform-apiserver/scripts/check-chart.py` | 0 | 通過 |
| `python3 -B crates/platform-controller/scripts/check-chart.py` | 0 | 通過 |

未執行：修正後的實機 `images`、`install` 與 `rbac`／`tenants`／`gateway`／`browser`／`catalog`（Docker socket 權限受限，尚需於隔離 K8s 1.37 叢集在 ACCEPT／實機驗收階段執行）。

---

## ✅ Conclusion

- **Decision**: **APPROVED**
- Plan v2 的所有修正項目與回歸測試皆完整到位，無 Major 問題，離線 234 項（含真實 `kubectl v1.37.3` HTTPS TLS 測試）與兩支既有 chart 檢查全數通過。可進入 `HANDOFF` 並於具備隔離 K8s 1.37 叢集的環境執行實機驗收。

<!-- review complete -->
