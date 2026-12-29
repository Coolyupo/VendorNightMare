# task-007 實作測試報告

Implementer opus · run 0067 · 核可 plan v2 · 第一輪 · 接手 HEAD `dacfe221ecce3f9996a581902f7500ffe5462f0c`

**結論：使用者回報的 preflight 連線失敗已修正，離線回歸通過；修正後的實機 `install` 及其餘 AC1–AC3 實機項目尚未執行，目前不能視為通過。**

## 問題與根因

使用者在 kind v1.37.0 執行 `run.sh install`，preflight 的 kubectl 連到 `http://localhost:8080` 而失敗（`tests/custom_error/task-007-user-verify-error.txt`）。

- **已確定**：前一輪的腳本沒有指定連線設定，全靠 kubectl 自動偵測叢集內設定。
- **推論，未能重現**：kubectl 只在設定等於預設值時才改用叢集內設定，而腳本帶了 `--request-timeout=20s`，使這個條件不成立。錯誤網址中的 `/api?timeout=20s` 與此相符。重現需要在 `/var/run/secrets` 放置檔案，沙箱不允許（`unshare: Operation not permitted`）。
- 前一輪沒有抓到，是因為離線測試只用假的 kubectl，沒有涵蓋它如何決定連線位址。

不論實際原因是參數、環境變數或映像內設定，明確的 kubeconfig 都不再依賴自動偵測；若是憑證沒有掛載，現在會直接指出缺少哪一項。

## 本輪修改

依退回意見逐條處理：

| 要求 | 處理 |
| --- | --- |
| Target Files 納入 `templates/preflight/` | 已由 plan v2 完成；本輪只改 `preflight/job.yaml`、`tests/e2e/offline/chart_test.py`、`tests/e2e/README.md` |
| 明示 token 掛載與 `fsGroup` | SA 與 PodSpec 設 `automountServiceAccountToken: true`；Pod 加 `fsGroup: 65532` |
| 清除 `KUBECONFIG`、檢查連線資料 | 檢查 host、port、`ca.crt`、`token`；缺漏、空白、不可讀或格式不符時一次列出全部問題，exit 2，不呼叫 kubectl |
| IPv6 中括號 | 裸 IPv6 補上，已有的沿用 |
| `/tmp/kubeconfig` 與 `tokenFile` | 權限 0600，只寫 token 的路徑；token 不進 argv、設定檔或日誌 |
| 回歸測試 | 見下節 |

`values.yaml` 沒有修改：使用者的紀錄顯示 `alpine/kubectl:1.37.3` 的容器已在 kind v1.37.0 上執行，這兩個 tag 可用。`images` 先前的載入失敗沒有留下輸出，因此無法判斷原因，本輪沒有更動。

## 測試結果

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `bash tests/e2e/run.sh offline` | 0 | 234 個 PASS、0 個 FAIL（前一輪 207），六部分皆 exit 0 |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 通過 |
| `python3 -B crates/platform-apiserver/scripts/check-chart.py` | 0 | 通過 |
| `python3 -B crates/platform-controller/scripts/check-chart.py` | 0 | 通過 |
| `cargo test --offline --locked --workspace` | 0 | 69 passed |
| `npm --prefix web test` | 0 | 7 檔案、23 項通過 |
| `git diff --check` | 0 | 通過 |

新增的 27 項都在 `chart_test.py`：

- **假 kubectl**：外部 `KUBECONFIG` 被清除、設定檔內容與權限、token 不外洩、IPv4 / IPv6 / 已加括號的 IPv6 / DNS 名稱，以及 15 種缺漏或格式錯誤的輸入，皆 exit 2 且沒有呼叫 kubectl。
- **真實 kubectl v1.37.3 對本機 HTTPS API**：能讀到 key，每個請求都帶掛載的 token；缺 key 為 exit 2；憑證由其他 CA 簽發時 exit 1，且沒有送出任何請求；連不上時 exit 1，且沒有退回 8080。

腳本在本機以 dash 執行；映像內的 shell 未實測。

## 未執行

- **修正後的實機 `images`、`install`，以及 `rbac`、`tenants`、`gateway`、`browser`、`catalog`**：`kind` 已可用，但 Docker socket 仍為 permission denied。
- 上次失敗的叢集已不是全新叢集，重跑前需先 `cluster-down`，再 `cluster-up`、`images`、`install`。

---

以下保留前一輪紀錄；其中「映像 tag 未確認」已由上述使用者紀錄部分釐清，`busybox:1.37.0` 仍未確認。

## 前一輪（run 0055，plan v1）實作內容

- `templates/preflight/job.yaml`：`pre-install` hook，由 SA、`kube-system` 具名 ConfigMap GET Role、RoleBinding、Job 組成，取代原本的 placeholder。只在 `apiserver.enabled` 時渲染。
- `values.yaml`：新增 `preflight` 區塊（映像、deadline、backoff）。
- `templates/NOTES.txt`：安裝後檢查、HTTPS 入口、初始密碼、preflight 失敗時的查看與清理指令。
- `tests/e2e/`：`run.sh`、實機情境（`live/`）、RBAC 稽核（`rbac.py`）、離線自測（`offline/`）、fixture chart 與操作文件。

## 前一輪離線測試結果

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `tests/e2e/run.sh offline` | 0 | 207 個 PASS、0 個 FAIL，六部分皆 exit 0（明細見下） |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted, 0 failed |
| `python3 -B crates/platform-apiserver/scripts/check-chart.py` | 0 | 通過 |
| `python3 -B crates/platform-controller/scripts/check-chart.py` | 0 | 通過 |
| `cargo test --offline --locked --workspace` | 0 | 69 passed |
| `npm --prefix web test` | 0 | 7 檔案、23 項通過 |
| `git diff --check` | 0 | 通過（不涵蓋未追蹤的新檔；新檔另以 grep 檢查，無行尾空白） |

`offline` 的組成：

- **chart**：lint、`apiserver.enabled=false` 時沒有 hook、hook 權重與清理策略、Role 範圍、restricted PSA 設定。Job 內的腳本以假的 `kubectl` 執行：成功 exit 0；缺 key、ConfigMap 不存在 exit 2（不重試）；拒絕讀取、API 連不上 exit 1。各案都有診斷訊息，且不印出 CA。
- **rbac**：以 render 結果評估五個 SA 的允許／拒絕矩陣，再加上 wildcard、escalate、bind、impersonate、Secret 掛載的整體規則。另將 chart 故意改壞 11 種，全部都被抓到。
- **rbac-live**：以真實 `kubectl` 對模擬 API server 執行實機稽核程式，確認 159 個問題都正確送達；權限過寬或叢集連不上時會失敗。
- **guards**：未指定叢集、未確認可拋棄、版本不符、非全新、CNI 不支援時都拒絕執行，且不使用 `KUBECONFIG`。
- **client**、**syntax**：TLS 代理、Session 與 WebSocket client、遮蔽、fixture chart 打包、腳本語法。

## 前一輪臨時驗證（未納入 repo，不算實機證據）

用暫存的模擬 gateway / `kubectl` 跑過完整的 `gateway`（20 項）、`tenants`（42 項）、`browser`（11 項）、`catalog`（6 項），皆 exit 0。`browser` 與 `catalog` 使用正式版 Console 建置和真實 Chromium。這只證明腳本流程與畫面選擇器可用；授權、隔離與 controller 的行為是模擬的。

## 前一輪測試中發現並修正

平台的 `users.iam.akuma.io` CRD 會讓 `kubectl auth can-i impersonate users` 改問 CRD，使 Gateway 得到錯誤的 `no`。core users/groups、uids、userextras 與全權限 `*` 這幾列改以 SubjectAccessReview 查詢，其餘仍用 `can-i`。

## 前一輪驗收條件對照

| AC | 離線 | 實機 |
| --- | --- | --- |
| AC1 單一安裝與 preflight | preflight 正負案例、安裝指令與前置檢查通過 | **未執行** |
| AC2 最小權限 | 靜態矩陣通過 | **未執行** `run.sh rbac` |
| AC3 跨角色 E2E | 只驗證腳本流程 | **未執行** `tenants`、`gateway`、`browser`、`catalog` |

## 前一輪未執行與原因

- **所有實機項目**：沒有隔離的 Kubernetes 1.37 叢集，PATH 沒有 kind / kubeadm，Docker socket 為 permission denied。本機 kubeconfig 有一個既有叢集的 admin context，未獲指定供測試，因此沒有連線。
- **`cluster-up`、`images`、`cluster-down` 的實際執行，以及三個平台映像的建置**：同上。
- **映像 tag 未確認存在**：`alpine/kubectl:1.37.3`、`busybox:1.37.0`、`kindest/node:v1.37.0`。對 registry 的連線與網路搜尋都被拒絕。若 tag 不存在，可用 `AKUMA_E2E_KUBECTL_IMAGE`、`AKUMA_E2E_BUSYBOX_IMAGE` 覆寫；chart 預設值則需更正 `values.yaml`，kind 節點映像需更正 `kind-config.yaml`。

依 run 0054 的裁示，AC1–AC3 實機項目不可再延後，ACCEPT 前需要使用者提供隔離叢集，或可用的 Docker 與 kind。
