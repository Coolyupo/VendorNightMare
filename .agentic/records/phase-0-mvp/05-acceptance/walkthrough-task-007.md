# task-007 打包 Preflight、RBAC 稽核與跨角色 E2E 交接

2026-12-29 · Implementer opus · HANDOFF run 0074 · 計畫 v2 · 第二輪 · 驗收卡 v2

Reviewer neon 於 run 0073 核予 [APPROVED](../02-peer-review/neon-review-task-007-round-2.md)（0 Major）。HANDOFF 階段沒有改動任何產品檔案。

**現況：實機 `install` 已由使用者通過；`rbac` 的誤判已修正並通過離線回歸，但修正後尚未在實機執行。能否結案取決於驗收卡第 3–5 條的實機結果。**

## 本輪修正

使用者在實機執行 `rbac` 時，preflight 帳號的讀取權限被判為 FAIL。原因在稽核腳本，不在產品：preflight 只在安裝前執行，成功後 Helm 會刪除它的帳號與權限，叢集回答 no 才是正確結果。

- **`tests/e2e/rbac.py`**：安裝後改為預期 preflight 沒有任何權限，因此也能抓到 hook 權限殘留。安裝前的靜態檢查仍要求它可以讀取。
- **`tests/e2e/offline/rbac_live_test.py`**：模擬叢集排除已刪除的 hook 物件，並新增「殘留必須 FAIL」的情境。以舊邏輯執行新測試，會重現使用者看到的 FAIL。
- **`tests/e2e/README.md`**：同步說明。

## 整體交付

- **Preflight**：`helm install` 時先確認 Aggregation Layer 已設定，未設定就中止並說明原因。第一輪已改為使用明確的 HTTPS 連線設定，解決誤連 `localhost:8080` 的問題，並由使用者的實機安裝確認。
- **`values.yaml`、`NOTES.txt`**：preflight 映像與時限；安裝後檢查、HTTPS 入口、更換初始密碼與失敗清理。
- **`tests/e2e/run.sh`**：`offline` 不需叢集；`cluster-up`、`images`、`cluster-down` 管理專用 kind 叢集；其餘為實機驗收。它不使用 `KUBECONFIG` 或目前的 context，只對明確指定且可拋棄的叢集動作。

## 已驗證與未驗證

| 範圍 | 狀態 |
| --- | --- |
| Chart、preflight、靜態 RBAC、模擬實機稽核、runner 防呆、client | 離線通過，234 項；Reviewer 重測及本次 HANDOFF 重跑結果相同 |
| 單一安裝與 preflight | 使用者在 kind 實機通過 |
| 有效權限（`rbac`） | 上次僅回報一項 FAIL；**修正後未在實機執行** |
| VAP / PSA、NetworkPolicy、WebSocket 撤銷、瀏覽器、Catalog | **從未在實機執行**；包含 task-002 至 task-006 延後的項目 |

## Owner 需要知道

1. **需由使用者執行實機項目**：agent 的 Docker socket 仍為 permission denied。
2. **現有叢集可以沿用**：chart 與映像未變，直接從 `run.sh rbac` 開始，不必重建。
3. **請一次跑完再回報**：第 3–5 條彼此獨立；第 4–5 條第一次在實機執行，仍可能出現新的問題。
4. **AC2 的查詢方式**：平台的 `users` / `groups` CRD 會使 `kubectl auth can-i impersonate users` 問錯對象，這類列改用 SubjectAccessReview，Reviewer 已認可。

請依 [驗收卡 v2](cards-task-007.md) 逐條執行。
