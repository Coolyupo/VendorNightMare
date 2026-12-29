# Code Review: neon on opus's task-007 (Plan v2 / Round 2 / Run 0073)

- **Reviewer**: neon（CODE_REVIEW，run `0073`）
- **Author**: opus（IMPLEMENT，run `0072`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-007`（Helm Packaging Preflight、RBAC 最小權限稽核與跨角色 E2E）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-007-packaging-and-e2e.md](../../../phases/phase-0-mvp/tasks/task-007-packaging-and-e2e.md), [astra-plan-task-007.md](../01-planning/astra-plan-task-007.md) (`v2`)
- **Review Request & Report**: [review-request-task-007-round-2.md](review-request-task-007-round-2.md), [opus-report-task-007-round-2.md](../04-testing/opus-report-task-007-round-2.md)
- **Previous Rejection**: [task-007-owner-acceptance-round-1.md](../04-testing/evidence/task-007-owner-acceptance-round-1.md)（ACCEPT 第 1 輪退回：驗收項 3 `run.sh rbac` 誤預期已由 Helm 刪除的 preflight hook 仍具讀取權限）
- **Reviewed Baseline**: HEAD `dacfe221ecce3f9996a581902f7500ffe5462f0c`（產品基線 `b3ef3557ef9e3c4e42a6ca7b1a9e3a444af7d326`）加上工作區未提交變更
- **Date**: 2026-12-29
- **Conclusion**: **APPROVED**（0 Major；第一輪 ACCEPT 退回項目已完整修正且離線回歸通過）

---

## 🔍 Round 2 修正審查

逐項檢查本輪針對第一輪 ACCEPT 退回的變更（`tests/e2e/rbac.py`、`tests/e2e/offline/rbac_live_test.py`、`tests/e2e/README.md`）：

- [x] **Target Files Boundary**: 僅修改核可範圍內檔案；第一輪已審查通過的 `deploy/helm/platform-suite/templates/preflight/job.yaml` 與 `tests/e2e/offline/chart_test.py` 未再更動。
- [x] **區分 `static` 與 `live` 矩陣（`tests/e2e/rbac.py:130-138, 365`）**:
  - 新增 `live_rows()`，保留同一份來源矩陣 `rows()`，僅將 `PREFLIGHT` 帳號的預期結果轉為 `False`（`allowed and account != PREFLIGHT`），其餘帳號與 `LIVE_ONLY` 規則完全不變。
  - `static()` 仍使用 `rows()`，持續驗證渲染出的 pre-install hook 具備且僅具備 `kube-system/extension-apiserver-authentication` 的 `get` 權限；`live()` 改用 `list(live_rows())`，驗證安裝完成後被 Helm `hook-succeeded` 清除的 `platform-suite-preflight` 不再保留任何權限。
  - 確認 `deploy/helm/platform-suite/` 中僅 `templates/preflight/job.yaml` 帶有 `helm.sh/hook`，且四個物件均設 `hook-delete-policy: before-hook-creation,hook-succeeded`；其餘 `tests/e2e/live/*.mjs` 無依賴殘留 hook 物件（`install.mjs` 原本即檢查其已移除）。
- [x] **離線模擬叢集濾除 hook 並驗證殘留情境（`tests/e2e/offline/rbac_live_test.py:15-18, 28, 135, 141-148`）**:
  - 由 `rbac.render()` 拆出帶有 `helm.sh/hook` annotation 的物件作為 `hooks`，模擬已安裝叢集時僅載入非 hook 物件 `docs`，並以 `rbac.live_rows()` 建立 discovery 與 159 題對照集。
  - 新增殘留 hook RBAC 測試：將 `hooks` 放回 `docs` 後重新執行 `rbac.py live`，嚴格斷言 `returncode == 1` 且輸出僅含預期單一 FAIL（`FAIL platform-system/platform-suite-preflight: may not get configmaps/extension-apiserver-authentication in kube-system: the cluster says yes`），不會以其他錯誤充數。
- [x] **文件同步（`tests/e2e/README.md:62`）**: 於 `rbac` 指令說明補上確認已移除之 preflight hook 無殘留權限。

---

## 🧪 Reviewer 獨立重測結果

在專案根目錄執行：

| 指令 | Exit code | 實際結果 |
| :--- | ---: | :--- |
| `bash tests/e2e/run.sh offline` | 0 | 六部分（`syntax`、`chart`、`rbac`、`rbac-live`、`guards`、`client`）全數 exit 0；234 PASS / 0 FAIL。`rbac static` 仍驗證 `platform-suite-preflight: may get configmaps/extension-apiserver-authentication in kube-system`；`rbac-live` 驗證 159 題完整送達、殘留 hook RBAC 與過寬／失聯叢集皆 FAIL |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted, 0 failed |
| `python3 -B crates/platform-apiserver/scripts/check-chart.py` | 0 | 通過 |
| `python3 -B crates/platform-controller/scripts/check-chart.py` | 0 | 通過 |
| `git diff --check` | 0 | 無空白格式問題 |

未執行：修正後的實機 `rbac`，以及 `tenants`、`gateway`、`browser`、`catalog`（環境無法存取 Docker socket；先前實機 `install` 已於第一輪 ACCEPT 由使用者驗證通過，後續實機項目將於 `ACCEPT` 階段延續驗證）。

---

## ✅ Conclusion

- **Decision**: **APPROVED**
- 本輪精準修正 `rbac.py` live 模式與 `rbac_live_test.py` 模擬邏輯，無 Major 問題，離線回歸 234 PASS / 0 FAIL，可進入 `HANDOFF` 與實機 `ACCEPT`。

<!-- review complete -->
