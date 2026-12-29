# Owner Acceptance Evidence: task-007 (Plan v2 / Run 0071)

- **Run ID**: `0071`（ACCEPT，接續 run `0070` 與使用者實機回報）
- **Date**: `2026-12-29`
- **Role / Model**: Owner 模型 `neon`（受使用者委任）
- **Track / Scope / Task**: Phase Track / `phase-0-mvp` / `task-007`（Packaging Preflight, Least-Privilege RBAC Audit & Cross-Role E2E）
- **Acceptance Card**: [cards-task-007.md](../../05-acceptance/cards-task-007.md) (`v1`，對應 plan `v2`)
- **Walkthrough**: [walkthrough-task-007.md](../../05-acceptance/walkthrough-task-007.md)
- **Reviewed Baseline**: HEAD `dacfe221ecce3f9996a581902f7500ffe5462f0c`（產品基線 `b3ef3557ef9e3c4e42a6ca7b1a9e3a444af7d326`）加上 Plan `v2` 工作區變更
- **Overall Verdict**: **REJECT（驗收項 3 實機失敗：`tests/e2e/rbac.py` 於 `live` 模式錯誤預期已被 Helm 清除的 `pre-install` hook `platform-suite-preflight` 仍具備 `kube-system` ConfigMap 讀取權限）**

---

## 驗收結果摘要

### 驗收項 1：離線層與 preflight 正負案例（AC1、AC2 的離線部分）
- 於 run `0070` 實測通過（`bash tests/e2e/run.sh offline` 234 PASS / 0 FAIL，含真實 `kubectl v1.37.3` HTTPS 回歸，及兩支 `check-chart.py` 皆 exit 0）。
- **判定**：**PASS**。

### 驗收項 2：單一安裝（AC1，實機）
- 依使用者於 run `0071` 之實機驗證回饋，已通過 `install` 並進入驗收項 3（`rbac`）。

### 驗收項 3：最小權限（AC2，實機）— **FAIL**
- **使用者實機觀察結果**：
  ```text
  FAIL platform-system/platform-suite-preflight: may get configmaps/extension-apiserver-authentication in kube-system: the cluster says no
  ```
- **根因查核**：
  1. `deploy/helm/platform-suite/templates/preflight/job.yaml:8` 對 `platform-suite-preflight` 的 `ServiceAccount`、`Role`、`RoleBinding` 與 `Job` 設定了 `helm.sh/hook: pre-install` 與 `helm.sh/hook-delete-policy: before-hook-creation,hook-succeeded`。
  2. `helm install` 成功後，Helm 會自動刪除這組暫時性的 preflight hook 物件（`install` 階段亦已驗證其確實被清除）。
  3. 但 `tests/e2e/rbac.py:55` 與 `rbac.py:345`（`matrix = [*rows(), *LIVE_ONLY]`）在 `live` 模式仍沿用 `static` 模式的 `(PREFLIGHT, True, "get", CORE, "configmaps", "extension-apiserver-authentication", "kube-system")`，導致實機叢集正確回傳 `no` 時被誤判為 `FAIL`。
  4. `tests/e2e/offline/rbac_live_test.py:15` 直接拿 `rbac.render()`（未濾除 `helm.sh/hook: pre-install` 物件）當作實機授權狀態，因此離線自測未發現此不一致。
- **判定**：**FAIL（退回 IMPLEMENT 修正）**。

### 驗收項 4–5（實機）
- 尚待驗收項 3 修正後於實機接續執行。

---

## 修正要求

1. **`tests/e2e/rbac.py`**：區分 `static`（安裝前 hook 渲染結果：`PREFLIGHT` 允許 `get configmaps/extension-apiserver-authentication`）與 `live`（安裝完成後 hook 已清除：`PREFLIGHT` 該列應預期 `False`／`may not get`，以同時確認暫用 preflight RBAC 沒有殘留於實機叢集）。
2. **`tests/e2e/offline/rbac_live_test.py`**：模擬安裝後實機狀態時濾除 `helm.sh/hook: pre-install` 物件，並驗證若 preflight `RoleBinding` 意外殘留於實機，會被 `rbac.py live` 抓出為 `FAIL`。
3. 執行 `bash tests/e2e/run.sh offline` 與相關檢查確認通過。
