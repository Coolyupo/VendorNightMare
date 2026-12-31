# 審查請求 · task-106 Traffic 路徑模擬

- Implementer opus，run 0119，第 1 輪。Reviewer 為 neon。
- 審查版本為 `804ecf93ccf13238b7913f394a0e7f30f6b7d2a5` 加上工作區差異。用 `git diff HEAD` 查已追蹤檔案，用 `git ls-files --others --exclude-standard` 查新增檔案。
- [核可計畫 v1](../01-planning/sol-plan-task-106.md) · [任務與驗收條件](../../../phases/phase-1/tasks/task-106-traffic-path-simulation.md) · [測試報告](../04-testing/opus-report-task-106.md)

| 範圍 | 待審路徑 |
| --- | --- |
| 判定引擎 | `web/src/features/traffic/simulation.ts`（新增）、`web/src/features/traffic/simulation.test.ts`（新增） |
| 型別 | `web/src/features/traffic/resources.ts`、`web/src/features/workloads/data.ts` |
| 圖與路徑對應 | `web/src/features/traffic/topology.ts`、`web/src/features/traffic/topology.test.ts`、`web/src/features/traffic/TrafficGraph.tsx` |
| 介面與讀取權限 | `web/src/features/traffic/TrafficSimulation.tsx`（新增）、`web/src/features/traffic/Traffic.tsx`、`web/src/features/traffic/Traffic.test.tsx`、`web/src/features/traffic/traffic.css` |
| 模擬資料與瀏覽器檢查 | `web/src/mocks/browser.ts`、`web/scripts/browser-check.mjs` |

## 審查重點

- **三態判定**：`simulation.ts` 的 `Match` 以字串表示「無法得知」的原因。請確認未知不會變成放行或阻擋，且已證實的放行不會被其他未知 peer 否決。
- **port 對應**：policy 使用 EndpointSlice 的實際 port，不是 Service port；具名 port 只在目的 Pod 解析。
- **Pod 身分**：`resolvePodReference` 從 `buildTopology` 抽出，由圖與引擎共用。請確認抽出後 task-105 的 namespace／UID 核對行為不變。
- **跨 namespace 讀取**：`useGuardedList` 與 `useNamespace` 都在權限明確允許後才請求。來源 namespace 的 policy 只在開始模擬後讀取，標籤只在 selector 需要時讀取。
- **具名 namespace 的權限查詢**同時帶 `namespace` 與 `name`，因為 API server 以該 namespace 授權這個請求。
- **圖上的來源節點**標有 `simulated`，沒有資源操作，清除模擬後即移除。
- **判定上的選擇**列於測試報告，尤其是 Ingress 來源與 hostNetwork 的處理。

未驗證的項目列於測試報告的「範圍與限制」。

<!-- review complete -->
