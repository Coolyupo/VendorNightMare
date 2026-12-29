# task-007 獨立 Code Review 請求

Implementer opus · run 0055 · Reviewer neon · plan v1

請以 `2a5913940f8f528984ceb133b8731956e175094c` 對照工作區差異與未追蹤的新檔。`.acps-loop/config.json` 的差異在接手前已存在，不屬於本次變更。[核可計畫](../01-planning/astra-plan-task-007.md) · [測試報告](../04-testing/opus-report-task-007.md) · [操作文件](../../../../tests/e2e/README.md)

離線驗證指令：`tests/e2e/run.sh offline`（約 15 秒，需要 loopback）。**實機項目全部未執行**，原因與所需環境見測試報告。

## 建議重點

1. **`templates/preflight/job.yaml`**：hook 順序、跨 namespace 的 RBAC 範圍、exit code 與重試規則、失敗後的殘留物。
2. **`tests/e2e/rbac.py`**：矩陣是否漏列權限；`chart_findings` 的整體規則是否足以抓到放寬。
3. **`tests/e2e/run.sh` 與 `live/install.mjs`**：是否有任何路徑會碰到未明確指定的叢集。
4. **`live/tenants.mjs`、`live/gateway.mjs`、`live/catalog.mjs`**：每個「拒絕」是否都能與連線失敗或其他原因區分，並有正對照。

## 需要知道的行為取捨

- **preflight 映像使用 `alpine/kubectl`**：清楚的診斷需要 shell，因此選了含 shell 的社群映像。據我所知上游 `registry.k8s.io/kubectl` 沒有 shell，但這點與 tag 是否存在都無法連線確認。
- **preflight 只在 `pre-install` 執行**，升級時不重查；這與核可計畫一致。
- **部分 RBAC 列不用 `kubectl auth can-i`**：平台的 `users` / `groups` CRD 會使 `can-i impersonate users` 問錯對象，所以改用 SubjectAccessReview。AC2 的文字寫的是 `can-i`，請確認可接受。
- **VAP 的 UPDATE 多以 server-side dry-run 測試**：仍會經過 admission，但不改動 fixture。
- **`install` 失敗後需換新叢集重來**：runner 不會自動清理半套安裝。
- `cluster-down` 只刪除 runner 自己建立的 kind 叢集，暫存目錄由使用者自行刪除。
- 本機 `core.fileMode=false`，提交時請用 `git add --chmod=+x tests/e2e/run.sh`；沒有執行權限時改用 `bash tests/e2e/run.sh`。

<!-- review complete -->
