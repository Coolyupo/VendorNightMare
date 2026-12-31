# 驗收卡 v1 · task-106 Traffic 路徑模擬

- 交付版本：`804ecf93ccf13238b7913f394a0e7f30f6b7d2a5` 加上 [neon 審查](../02-peer-review/neon-review-task-106.md)判定 `APPROVED` 的工作區差異（13 個 Target Files）。
- 前置：在 `web/` 執行 `npm run dev:mock` 並以瀏覽器開啟。帳號與密碼相同：`admin`、`dev`。全部使用模擬資料，不需要叢集。詳細步驟見 [walkthrough](walkthrough-task-106.md)。

請逐條確認：

1. **NetworkPolicy 判定（AC25）**：在 `web/` 執行 `npm test -- src/features/traffic --reporter=verbose` → exit 0。`NetworkPolicy semantics` 與 `Route to the backend` 兩組全部通過，涵蓋允許與阻擋、policy 名稱與方向、selector 聯集與交集、`port`／`endPort`／具名 port／協定，以及 Service port 對應到 endpoint port。
2. **四種無法判定（AC26）**：查看第 1 條輸出的 `Undetermined results` 組 → 缺少權限、hostNetwork、只有 ipBlock 可能放行、Ingress 取決於 controller 四種案例都通過；Ingress 案例另外檢查改選 controller Pod 的提示。
3. **受阻路徑與流向圖（AC27）**：以 `admin` 開啟 `team-a` 的 Traffic → `Topology`，`Source type` 選 `Ingress rule`，`Source rule` 選 `web-ingress`，按 `Simulate` → 五段依序為 `Allowed`、`Allowed`、`Allowed`、`Undetermined`、`Blocked`，最後一段列出 `team-a/akuma-tenant-isolation, team-a/allow-web-ingress`，圖上標示同一條路徑。按 `Clear simulation` 後結果與標示都消失，「不是真實流量、不含 CiliumNetworkPolicy」的說明始終可見。
4. **跨 namespace 來源與權限（AC25）**：以 `admin` 選 `team-b` 的 `frontend-0`，目的地選 `internal-api`，按 `Simulate`；再以 `dev` 在 `Source namespace` 輸入 `team-b`，按 `Load Pods` → `admin` 看到 `Source egress` 為 `Blocked`，並列出 `team-b/akuma-tenant-isolation`；`dev` 看到 `You do not have permission to list Pods in team-b.`，且沒有送出任何讀取 `team-b` 資源的 GET。
5. **整體品質（AC1）**：在 `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser`，再查看 390px 與 1440px 的 `traffic-simulation` 截圖 → 五個指令都是 exit 0，瀏覽器檢查包含 `PASS Traffic topology, breakpoints, path simulation, …`，畫面沒有重疊、截斷或整頁水平捲動。

Owner 將每條的操作、實際輸出與判定記錄於 `04-testing/evidence/task-106-owner-acceptance-round-1.md`。
