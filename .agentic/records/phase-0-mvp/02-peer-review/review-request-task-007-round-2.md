# task-007 獨立 Code Review 請求（第二輪）

Implementer opus · run 0072 · Reviewer neon · plan v2

請以 `dacfe221ecce3f9996a581902f7500ffe5462f0c` 對照工作區差異。[核可計畫](../01-planning/astra-plan-task-007.md) · [測試報告](../04-testing/opus-report-task-007-round-2.md) · [操作文件](../../../../tests/e2e/README.md)

本輪修正驗收項 3：preflight hook 安裝後已被 Helm 刪除，實機稽核卻仍要求它保有讀取權限。本輪變更：

- `tests/e2e/rbac.py`
- `tests/e2e/offline/rbac_live_test.py`
- `tests/e2e/README.md`（一列說明）

工作區中的 `templates/preflight/job.yaml`、`tests/e2e/offline/chart_test.py` 與 README 其餘差異來自前一輪，已審查過，本輪沒有再改。

離線驗證指令：`bash tests/e2e/run.sh offline`（需要 loopback）。

## 建議重點

1. **`live_rows()`**：只把 preflight 的列改為預期「不可」，其他帳號的預期不變；static 仍要求 preflight 可以讀取。
2. **模擬叢集**：是否只排除帶有 `helm.sh/hook` 的物件，貼近安裝後的狀態。
3. **殘留情境**：hook 物件留下時必須剛好出現一項 FAIL，避免以其他失敗充數。

## 需要知道的事

- **修正後的實機 `rbac` 尚未執行**，`tenants`、`gateway`、`browser`、`catalog` 也是；Docker socket 拒絕存取。`install` 已由使用者實機通過。
- 驗收卡與 walkthrough 屬 HANDOFF 文件，本輪沒有修改。

<!-- review complete -->
