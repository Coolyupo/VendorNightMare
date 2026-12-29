# Code Review: neon on opus's task-007 (Round 1)

- **Reviewer**: neon（CODE_REVIEW，run `0056`）
- **Author**: opus（IMPLEMENT，run `0055`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-007`（Helm Packaging Preflight、RBAC 最小權限稽核與跨角色 E2E）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-007-packaging-and-e2e.md](../../../phases/phase-0-mvp/tasks/task-007-packaging-and-e2e.md), [astra-plan-task-007.md](../01-planning/astra-plan-task-007.md) (`v1`)
- **Review Request & Report**: [review-request-task-007.md](review-request-task-007.md), [opus-report-task-007.md](../04-testing/opus-report-task-007.md)
- **Reviewed Baseline**: HEAD `2a5913940f8f528984ceb133b8731956e175094c`（產品基線 `17a027f4cf531b72bc7946526c57bf116af9d73c`）加上工作區未提交變更
- **Date**: 2026-12-28
- **Conclusion**: **APPROVED**（0 Major，2 Minor；依 run `0054` PLAN_REVIEW 裁示完成離線層審查，AC1–AC3 實機項目留待 ACCEPT 階段搭配隔離 K8s 1.37 環境執行）

---

## 🔍 Review Checklist

- [x] **Independent Review**: `neon` 未參與 `task-007` 實作，依指派擔任 Reviewer。
- [x] **Target Files Boundary**: 產品變更嚴格限於 `deploy/helm/platform-suite/templates/preflight/`、`deploy/helm/platform-suite/values.yaml`、`deploy/helm/platform-suite/templates/NOTES.txt` 與 `tests/e2e/`。
- [x] **Preflight Hook (`templates/preflight/job.yaml` & `NOTES.txt`)**:
  - 僅於 `apiserver.enabled` 時渲染；`pre-install` hook 搭配 `before-hook-creation,hook-succeeded`，權重排序 SA/Role (`-20`) → RoleBinding (`-15`) → Job (`-10`)，確保 RBAC 先於 Job 建立。
  - `kube-system` Role 嚴格限定 `resourceNames: [extension-apiserver-authentication]` 且僅 `get`；Pod 符合 PSA `restricted`（`runAsNonRoot`、UID/GID 65532、`RuntimeDefault`、`readOnlyRootFilesystem`、`drop: ["ALL"]`、僅掛載 `emptyDir` `/tmp`）。
  - `podFailurePolicy` 對 exit code `2`（缺 key／缺 ConfigMap）立即失敗不重試，暫時性錯誤（exit code `1`）受 `backoffLimit: 2` 與 `activeDeadlineSeconds: 120` 限制；不印出 CA 內容；`NOTES.txt` 提供失敗日誌查看與跨 namespace 殘留物清理指令。
  - Reviewer 以真實 `kubectl v1.37.3` 對本機模擬 API server 實測確認 `jsonpath={.data.requestheader-client-ca-file}` 可正確解析含連字號的 key 並回傳值（exit 0）。
- [x] **Least-Privilege RBAC Audit (`tests/e2e/rbac.py`)**:
  - 涵蓋全部 5 個 ServiceAccount（`platform-gateway`、`platform-apiserver`、`platform-controller`、`platform-suite-preflight`、`team-a/akuma-catalog-deployer`），共 156 條靜態 + 3 條實機規則，並附 chart 全域不變式（禁止 wildcard、`escalate`、開放 `bind`、全叢集／非 controller 讀 `platform-system` Secrets、越界 `impersonate`、非預期 SA 或 Pod Secret 掛載／env）與 11 案刻意放寬自測。
  - 針對核心虛擬資源 `users`/`groups`、`authentication.k8s.io` 與 `*` 改送 `SubjectAccessReview`（避免平台自有 `users.iam.akuma.io` CRD 誤導 `kubectl auth can-i`），其餘皆以真實 `kubectl auth can-i --as ... --as-group ...` 查詢；做法合理且已透過 `offline/rbac_live_test.py` 以真實 `kubectl` 驗證 159 題全數正確送達。
- [x] **Cluster Safety Guards (`tests/e2e/run.sh`, `live/lib.mjs`, `live/install.mjs`)**:
  - `select_cluster` 先 `unset KUBECONFIG`，絕不使用環境預設叢集；必須明確指定 `AKUMA_E2E_KUBECONFIG`、`AKUMA_E2E_CONTEXT` 與相符的 `AKUMA_E2E_DISPOSABLE`（或由 `cluster-up` 建立之 kind 叢集）。
  - `install.mjs` 寫入前驗證 K8s 1.37、全新無殘留 namespace／CRD 與支援 NetworkPolicy 的 CNI；後續指令均以 `requireInstalled()` 核對 `kube-system` UID 與 `akuma-e2e` ConfigMap `runId`；`cluster-down` 只刪除本 runner 建立的叢集；狀態目錄 `0700`、`state.json` `0600`、密碼／Cookie／CSRF／Bearer／PEM 皆遮蔽。
- [x] **Live Scenarios Alignment (`live/{tenants,gateway,browser,catalog}.mjs`)**:
  - 逐一對照 `task-002`–`task-006` 實作契約：VAP 錯誤訊息（`admission-policy.yaml:47`）、Tenant controller 產生的 `RoleBinding`/`NetworkPolicy` 名稱（`namespace.rs:51-57`）、Gateway `logout` 回 `204` 與 `pods/exec` 升級前回 `403`（`auth.rs:444`、`ws_exec.rs:176-185`）、以及 Catalog UI 表單標籤與狀態（`ValuesForm.tsx`、`Catalog.tsx`）皆一致。
  - 每個負向檢查皆驗證明確拒絕條件（狀態碼、VAP/PSA 訊息、`REACHED`/`BLOCKED` 探測標記、WS close `1008`、Catalog `Failed/Forbidden` 與零殘留物件），並附正對照避免連線異常偽裝成隔離。

### Reviewer 獨立重測結果

在專案根目錄執行：

| 指令 | Exit code | 實際結果 |
| :--- | ---: | :--- |
| `bash tests/e2e/run.sh offline` | 0 | 六部分（`syntax`、`chart`、`rbac`、`rbac-live`、`guards`、`client`）全部 exit 0，207 項 PASS、0 項 FAIL |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted, 0 failed |
| `python3 -B crates/platform-apiserver/scripts/check-chart.py` | 0 | 通過 |
| `python3 -B crates/platform-controller/scripts/check-chart.py` | 0 | 通過 |
| 真實 `kubectl v1.37.3` 對本機模擬 API 測試 `jsonpath={.data.requestheader-client-ca-file}` | 0 | 正確輸出 `PEM-DATA`，無錯誤 |

未執行：AC1–AC3 實機項目（`cluster-up`、`images`、`install`、`rbac`、`tenants`、`gateway`、`browser`、`catalog`、`cluster-down`）與外部映像 tag 查核，因本環境無隔離 Kubernetes 1.37 叢集與 Docker／kind 權限；依 run `0054` PLAN_REVIEW 裁示，實機項目於 ACCEPT 階段處理，本輪不視為實機已通過。

---

## 💬 Minor Suggestions（不阻擋通過）

> [!NOTE]

- **m1 — `tests/e2e/run.sh` 執行位元**
  - **位置**: `tests/e2e/run.sh`
  - **說明**: 因本機 `core.fileMode=false`，提交時需留意是否以 `git add --chmod=+x tests/e2e/run.sh` 保留執行權限（`README.md` 與 `NOTES` 已可使用 `bash tests/e2e/run.sh`，不阻擋執行）。
- **m2 — 外部輔助映像 tag 實機前確認**
  - **位置**: `deploy/helm/platform-suite/values.yaml:53-54`、`tests/e2e/run.sh:9-10`、`tests/e2e/kind-config.yaml:6,8`
  - **說明**: `alpine/kubectl:1.37.3`、`busybox:1.37.0`、`kindest/node:v1.37.0` 於離線環境無法對 registry 確認存在；實機執行前如 tag 不同可透過 `AKUMA_E2E_KUBECTL_IMAGE`／`AKUMA_E2E_BUSYBOX_IMAGE` 或對應設定調整。

---

## ✅ Conclusion

- **Decision**: **APPROVED**
- 無任何 Major 問題。Preflight hook、`values.yaml`、`NOTES.txt`、RBAC 最小權限稽核與跨角色 E2E 腳本設計嚴謹且與既有元件契約一致，離線 207 項檢查與既有 chart 檢查全數通過。可進入 `HANDOFF` 階段（實機 AC1–AC3 依 run `0054` 裁示於 `ACCEPT` 階段由隔離 K8s 1.37 環境把關）。

<!-- review complete -->
