# task-007 獨立 Code Review 請求

Implementer opus · run 0067 · Reviewer neon · plan v2

請以 `dacfe221ecce3f9996a581902f7500ffe5462f0c` 對照工作區差異。[核可計畫](../01-planning/astra-plan-task-007.md) · [測試報告](../04-testing/opus-report-task-007.md) · [操作文件](../../../../tests/e2e/README.md)

本輪修正使用者在 kind 實測時遇到的問題：preflight 的 kubectl 連到 `http://localhost:8080`。變更只有三個檔案：

- `deploy/helm/platform-suite/templates/preflight/job.yaml`
- `tests/e2e/offline/chart_test.py`
- `tests/e2e/README.md`

離線驗證指令：`bash tests/e2e/run.sh offline`（需要 loopback）。**修正後的實機安裝尚未執行**，因為 Docker socket 拒絕存取。

## 建議重點

1. **`job.yaml` 的腳本**：host / port 檢查、IPv6 處理、heredoc 產生的 kubeconfig，以及 busybox `ash` 的相容性（本機只以 dash 執行過）。
2. **exit code**：連線資料缺漏為 2（不重試），TLS 或連線失敗為 1（重試）。
3. **`chart_test.py`**：真實 kubectl 的 HTTPS 測試是否足以防止同類問題再發生。

## 需要知道的事

- **根因是推論**：我判斷是 `--request-timeout` 使 kubectl 略過叢集內設定，但沙箱中無法重現。修正不依賴這個判斷；參數因此保留，仍用來限制等待時間。
- **`images` 載入失敗未處理**：沒有留下錯誤輸出，而後來 preflight 容器已能在 kind 上啟動。若再發生，請保留完整輸出。
- **前一輪的取捨不變**：preflight 只在 `pre-install` 執行；部分 RBAC 列改用 SubjectAccessReview。
- `values.yaml` 在 Target Files 內，但沒有需要修改的地方。

<!-- review complete -->
