# Owner Acceptance Evidence: task-007 (Round 1)

- **Run ID**: `0058`（ACCEPT）
- **Date**: `2026-12-28`
- **Role / Model**: Owner 模型 `neon`（受使用者委任）
- **Track / Scope / Task**: Phase Track / `phase-0-mvp` / `task-007`（Packaging Preflight, Least-Privilege RBAC Audit & Cross-Role E2E）
- **Acceptance Card**: [cards-task-007.md](../../05-acceptance/cards-task-007.md) (`v1`)
- **Walkthrough**: [walkthrough-task-007.md](../../05-acceptance/walkthrough-task-007.md)
- **Reviewed Baseline**: HEAD `2a5913940f8f528984ceb133b8731956e175094c`（產品基線 `17a027f4cf531b72bc7946526c57bf116af9d73c`）加上工作區變更
- **Overall Verdict**: **BLOCKED（第 1 條離線層通過；第 2–5 條實機 K8s 1.37 項目因環境無 Docker/kind 與隔離叢集無法執行，依規則不可推定通過）**

---

## 實機前置環境檢查

- **指令**：
  ```bash
  docker info >/dev/null 2>&1; echo "docker_exit=$?"; which kind kubeadm 2>&1 || true; env | grep '^AKUMA_E2E_' || echo "no AKUMA_E2E env vars"
  ```
- **Exit Code**：`0`（探測指令本身）
- **實際輸出**：
  ```text
  docker_exit=1
  no AKUMA_E2E env vars
  ```
- **結論**：無法存取 Docker daemon（`docker_exit=1`），`PATH` 無 `kind` 或 `kubeadm`，亦未提供隔離可拋棄的 `AKUMA_E2E_KUBECONFIG`／`AKUMA_E2E_CONTEXT`／`AKUMA_E2E_DISPOSABLE`。驗收卡第 2–5 條實機項目無法於本環境執行。

---

## 逐條實測紀錄

### 驗收項 1：離線層與 preflight 正負案例（AC1、AC2 的離線部分）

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
  == chart -> 20 PASS (helm lint, namespace guard, apiserver.enabled=false, hook resources/weights/cleanup, RBAC scope, restricted PSA, preflight configured exit 0 / missing key exit 2 / ConfigMap missing exit 2 / access denied exit 1 / API unreachable exit 1 / no CA leak / no retry on exit 2) -> == chart: 0 failed -> == chart: exit 0
  == rbac -> 5 SAs allow/deny matrix + chart-wide invariants + 11 deliberately widened self-tests -> == rbac static: 0 failed -> == rbac: exit 0
  == rbac-live -> PASS live audit: 159 questions reach the authorizer as intended; a widened and an unreachable cluster fail -> == rbac-live: exit 0
  == guards -> 18 PASS (KUBECONFIG ignored, disposable checks, K8s 1.36 / non-fresh / leftover CRDs / CNI guards, install prerequisite guards) -> == guards: 0 failed -> == guards: exit 0
  == client -> 9 passed, 0 failed -> == client: exit 0
  == offline: exit 0
  3 APIServices, self-service verbs, scoped Secret grants and disabled chart verified
  Controller Deployment, least-privilege RBAC, VAP/VAPB, and controller.enabled=false verified
  ```
- **判定**：**PASS**（三個指令皆 exit 0，`offline` 六部分全數通過且零 `FAIL`）。

---

### 驗收項 2：單一安裝（AC1，實機）

- **指令**：`bash tests/e2e/run.sh install`
- **執行狀態**：**未執行（BLOCKED）**
- **原因**：缺少 Docker socket、`kind`/`kubeadm` 或指定之隔離可拋棄 K8s 1.37 叢集，無法執行 `cluster-up`、`images` 與 `install`。
- **判定**：**NOT PASS / BLOCKED**（無法實際執行，不可推定通過）。

---

### 驗收項 3：最小權限（AC2，實機）

- **指令**：`bash tests/e2e/run.sh rbac`
- **執行狀態**：**未執行（BLOCKED）**
- **原因**：同第 2 條，無實機 K8s 1.37 叢集可供查詢有效 RBAC。
- **判定**：**NOT PASS / BLOCKED**。

---

### 驗收項 4：租戶隔離、Gateway 與跨角色瀏覽器（AC3，實機）

- **指令**：`bash tests/e2e/run.sh tenants && bash tests/e2e/run.sh gateway && bash tests/e2e/run.sh browser`
- **執行狀態**：**未執行（BLOCKED）**
- **原因**：同第 2 條，無實機 K8s 1.37 叢集。
- **判定**：**NOT PASS / BLOCKED**。

---

### 驗收項 5：Catalog 生命週期（AC3，實機）

- **指令**：`bash tests/e2e/run.sh catalog`
- **執行狀態**：**未執行（BLOCKED）**
- **原因**：同第 2 條，無實機 K8s 1.37 叢集。
- **判定**：**NOT PASS / BLOCKED**。

---

## 阻塞結論與解除條件

- 離線層（驗收項 1）已實測通過，產品與 E2E 腳本本身未發現缺陷（無須退回 Implementer）。
- 因 `task-007` 為 Phase 0 最終實機閘門（亦承接 `task-002`–`task-006` 延後之實機項目），依 run `0054` 裁示與 ACPS Loop Mode 規則，實機項目不可再次延後或由離線結果推定通過，故回報 **`blocked`** 等待使用者介入。
- **解除方式**：請使用者於 sandbox 外具 Docker + `kind`（或隔離可拋棄之 K8s 1.37 測試叢集與預載映像）的環境依 [cards-task-007.md](../../05-acceptance/cards-task-007.md) 執行第 2–5 條實機驗收，或提供可連線之隔離叢集後恢復流程。
