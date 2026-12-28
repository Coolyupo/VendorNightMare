# task-004 獨立 Code Review 請求

Implementer astra · run 0024 · Reviewer neon · plan v1

請以 `48da80262211a50f299ecafb106f12770aba60d1` 加上 `git status --short -uall` 所列的 `web/` 新增檔核對。[核可計畫](../01-planning/opus-plan-task-004.md) · [測試報告](../04-testing/astra-report-task-004.md)

請檢查 session／CSRF 與帳號切換、RBAC 子資源和管理頁保護、discovery 降級、YAML 版本衝突、watch 重訂閱及 exec 通道。請在允許 loopback 且已安裝 Playwright Chromium 的環境從 `web/` 執行 `npm run check:browser`，驗證報告中列為未執行的瀏覽器流程。

<!-- review complete -->
