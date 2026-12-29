# Owner Acceptance Evidence: task-007 (Plan v2 / Round 2 / Run 0075)

- **Run ID**: `0075`（ACCEPT，Round 2）
- **Date**: `2026-12-29`
- **Role / Model**: Owner 模型 `neon`（受使用者委任）
- **Track / Scope / Task**: Phase Track / `phase-0-mvp` / `task-007`（Packaging Preflight, Least-Privilege RBAC Audit & Cross-Role E2E）
- **Acceptance Card**: [cards-task-007.md](../../05-acceptance/cards-task-007.md) (`v2`)
- **Walkthrough**: [walkthrough-task-007.md](../../05-acceptance/walkthrough-task-007.md)
- **Reviewed Baseline**: HEAD `dacfe221ecce3f9996a581902f7500ffe5462f0c`（產品基線 `b3ef3557ef9e3c4e42a6ca7b1a9e3a444af7d326`）加上 Round 2 工作區變更
- **Overall Verdict**: **BLOCKED（第 1 條離線回歸全數通過；第 3–5 條實機 E2E 因 sandbox 網路隔離無法連線宿主機 kind API server `127.0.0.1:36773`，須由使用者於 sandbox 外沿用現有叢集實測）**

---

## 實機連線環境檢查

- **指令**：
  ```bash
  ls -la /tmp/akuma-e2e-1000 && kubectl --kubeconfig /tmp/akuma-e2e-1000/kubeconfig --context kind-akuma-e2e version --request-timeout=3s
  ```
- **實際輸出**：
  ```text
  kind-cluster (10 bytes, 12:00), kubeconfig (5616 bytes, 12:00), state.json (251 bytes, 12:28)
  Client Version: v1.37.3
  The connection to the server 127.0.0.1:36773 was refused - did you specify the right host or port?
  ```
- **結論**：宿主機 kind 叢集與 `install` 狀態檔（`state.json`）均存在，但 sandbox 具獨立網路命名空間無法連至宿主機 `127.0.0.1:36773`，因此第 3–5 條無法於 sandbox 內直接執行。

---

## 逐條實測紀錄

### 驗收項 1：離線層（AC1、AC2 的離線部分）

- **指令**：
  ```bash
  bash tests/e2e/run.sh offline &&
  python3 -B crates/platform-apiserver/scripts/check-chart.py &&
  python3 -B crates/platform-controller/scripts/check-chart.py
  ```
- **Exit Code**：`0`
- **實際輸出摘要**：
  ```text
  == syntax -> PASS script syntax -> == syntax: exit 0
  == chart -> 47 PASS, 0 failed -> == chart: exit 0
  == rbac -> PASS platform-system/platform-suite-preflight: may get configmaps/extension-apiserver-authentication in kube-system (static) + chart-wide + 11 self-tests -> == rbac static: 0 failed -> == rbac: exit 0
  == rbac-live -> PASS live audit: 159 questions reach the authorizer as intended; leftover hook RBAC, a widened and an unreachable cluster fail -> == rbac-live: exit 0
  == guards -> 18 PASS, 0 failed -> == guards: exit 0
  == client -> 9 passed, 0 failed -> == client: exit 0
  == offline: exit 0
  3 APIServices, self-service verbs, scoped Secret grants and disabled chart verified
  Controller Deployment, least-privilege RBAC, VAP/VAPB, and controller.enabled=false verified
  ```
- **判定**：**PASS**（三個指令皆 exit 0，`offline` 六部分 234 PASS / 0 FAIL，確認 `static` 維持 `may get`、`live` 預期安裝後 `may not get` 且殘留 hook RBAC 會觸發 FAIL）。

---

### 驗收項 2：單一安裝（AC1，實機）
- **狀態**：已由使用者於現有 kind 叢集通過（見 `/tmp/akuma-e2e-1000/state.json` 與 run `0071` 回報）；Round 2 未改動 chart 或映像，依 [cards-task-007.md](../../05-acceptance/cards-task-007.md) 前置 A 可沿用現有叢集，無須重跑 `install`。

---

### 驗收項 3–5：最小權限、租戶／Gateway／瀏覽器與 Catalog 生命週期（實機）
- **執行狀態**：**未執行（BLOCKED）**
- **原因**：sandbox 網路命名空間無法連線宿主機 kind API server `127.0.0.1:36773`，不可推定通過。
- **判定**：**NOT PASS / BLOCKED**。

---

## 阻塞結論與使用者實機執行步驟

- 本輪僅修正 `tests/e2e/rbac.py`、`tests/e2e/offline/rbac_live_test.py` 與 `tests/e2e/README.md`，chart 與映像均未變動。
- 請使用者於 sandbox 外**直接沿用現有 kind 叢集**（無須重建或重裝），依序一次跑完第 3–5 條（若任一項失敗請保留叢集並續跑其餘項目，將全部 `FAIL` 一次回報）：
  ```bash
  cd /mnt/g/VendorNightmare
  bash tests/e2e/run.sh rbac
  bash tests/e2e/run.sh tenants
  bash tests/e2e/run.sh gateway
  bash tests/e2e/run.sh browser
  bash tests/e2e/run.sh catalog
  ```
- 若第 3–5 條全部 `exit 0` 通過，即可於續跑時告知實機全數通過以結案 `task-007`（收尾再執行 `bash tests/e2e/run.sh cluster-down`）。
