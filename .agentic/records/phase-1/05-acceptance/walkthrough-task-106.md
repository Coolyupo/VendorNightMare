# Walkthrough · task-106 Traffic 路徑模擬

- Implementer opus，HANDOFF run 0121，2026-12-31。
- 交付版本：`804ecf93ccf13238b7913f394a0e7f30f6b7d2a5` 加上審查通過的工作區差異。驗收卡為 [v1](cards-task-106.md)。
- [核可計畫 v1](../01-planning/sol-plan-task-106.md) · [測試報告](../04-testing/opus-report-task-106.md) · [審查結論](../02-peer-review/neon-review-task-106.md)
- 本階段只撰寫這兩份文件，沒有修改產品檔案，也沒有重跑測試。測試結果以測試報告與審查紀錄為準。

## 交付內容

Traffic 的 `Topology` 分頁新增 `Path simulation`。使用者選擇來源（Pod 或 Ingress 規則）、目的 Service 與 port，畫面分五段說明流量能否通過：Ingress 規則、Service、Endpoint、來源 egress、目的 ingress。每段是 `Allowed`、`Blocked` 或 `Undetermined`，附原因與相關的 NetworkPolicy。

| 範圍 | 檔案（`web/` 下） |
| --- | --- |
| 判定引擎 | `src/features/traffic/simulation.ts`、`simulation.test.ts`（新增） |
| 模擬面板與讀取權限 | `src/features/traffic/TrafficSimulation.tsx`（新增）、`Traffic.tsx`、`Traffic.test.tsx`、`traffic.css` |
| 流向圖標示 | `src/features/traffic/topology.ts`、`topology.test.ts`、`TrafficGraph.tsx` |
| 型別 | `src/features/traffic/resources.ts`、`src/features/workloads/data.ts` |
| 模擬資料與瀏覽器檢查 | `src/mocks/browser.ts`、`scripts/browser-check.mjs` |

沒有新增相依，也沒有修改後端或部署檔。

## 驗收步驟

### 1、2. 判定邏輯

在 `web/` 執行：

```sh
npm test -- src/features/traffic --reporter=verbose
```

應該看到 exit 0，並逐條列出 `NetworkPolicy semantics`、`Undetermined results`、`Route to the backend` 與 `Path simulation` 的案例。四種無法判定的情況對應以下測試：

| 情況 | 測試名稱 |
| --- | --- |
| 缺少權限 | `reports missing permissions, and separates them from an empty list` |
| hostNetwork | `does not decide for Pods that use hostNetwork` |
| 只有 ipBlock 可能放行 | `does not decide when only an ipBlock could allow the traffic` |
| Ingress 取決於 controller | `suggests the controller Pod when an Ingress source depends on it` |

### 3. 受阻路徑與流向圖

1. 執行 `npm run dev:mock`，以 `admin`／`admin` 登入，Project 選 `team-a`，開啟 Traffic 的 `Topology`。
2. `Source type` 選 `Ingress rule`，`Source rule` 選 `web-ingress`。目的 Service 會自動帶入 `web`，port 也會帶入。
3. 按 `Simulate`。應該看到驗收卡第 3 條列出的五段結果，圖上標示 Ingress、Service、EndpointSlice、`web-2` 與兩條 policy。
4. 點選圖上的 `internal-api`，標示改為該節點的關聯；按 Esc 後恢復模擬路徑。
5. 按 `Clear simulation`，結果與標示消失，固定說明仍在。
6. 另外可以選 `broken-ingress` 的 `/missing` 規則並模擬。`Service` 段應為 `Blocked`，說明 `Service missing-svc does not exist.`。

### 4. 跨 namespace 來源與權限

1. 以 `admin` 在 `team-a` 將 `Source type` 選為 `Pod`，`Source namespace` 選 `team-b`，`Source Pod` 選 `frontend-0`，`Destination Service` 選 `internal-api`，按 `Simulate`。
2. 應該看到 `Source egress` 為 `Blocked`，其餘四段為 `Allowed`。圖上出現標有 `Simulation` 的暫時來源節點；`team-a` 的同名 policy 不會被標示。
3. 改選 `platform-system` 的 `platform-gateway-0` 並再次模擬，五段應該都是 `Allowed`。
4. 登出後以 `dev`／`dev` 登入。先開啟瀏覽器開發工具的 Network，再到 Traffic 的 `Source namespace` 輸入 `team-b`，按 `Load Pods`。
5. 應該看到無權限說明，且沒有任何讀取 `team-b` 資源的 GET。權限查詢（`selfsubjectaccessreviews`，POST）會出現，屬於預期行為。

### 5. 整體品質

在 `web/` 依序執行：

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run check:browser
```

應該都是 exit 0。截圖在 `web/node_modules/.cache/console-screenshots/`，檔名為 `1440-dark-`、`1440-light-`、`390-dark-`、`390-light-` 加上 `traffic-simulation.png`。

這些指令會更新 `web/dist/`、`web/node_modules/.cache/mock-dist/` 與上述截圖目錄，都不進 git。

## 使用時要知道的判定

- 來源是 Ingress 規則時，整體結果不會是 `Allowed`，因為 controller Pod 的 egress 無法得知。要得到確定結果，請改選 controller Pod 當來源。
- 對端 Pod 使用 hostNetwork 時不會判為 `Blocked`。
- 多個後端結果不同時，整體為 `Undetermined`，可以在 `Backend` 逐一切換查看。
- 路徑中斷後，後面的段落為 `Undetermined`，原因寫明未評估。

## 已知限制

- 全部驗證使用模擬資料，沒有和真實叢集或 CNI 的行為比對。Rust 測試與實機 E2E 未執行。
- 結果由設定推算，不含 CiliumNetworkPolicy。
- 只計入 ready 的 endpoint。所有 endpoint 都在終止中時，實際上仍可能轉送流量。
- 多後端的判定由單元測試驗證，沒有在瀏覽器中操作過。
- 沒有 Ingress、Service 與 Endpoints 的專案顯示原有的空狀態，不顯示模擬面板。

## 驗收狀態

等待 Owner 實測。三關狀態以 [sign-off.md](../03-approval/sign-off.md) 為準。
