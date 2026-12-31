# 操作與驗收說明 · task-103 Workloads 視野與核心分頁

- Phase 1，Implementer sol，HANDOFF run 0096，2026-12-31。
- 驗收卡 v1 對應 `69236ade5a64e8253d986cb4baf2433ed3ff9fff` 加上 run 0095 審查通過的工作區差異。[驗收卡 v1](cards-task-103.md) · [審查結論](../02-peer-review/neon-review-task-103.md)
- 本次交付依 Pod 列表權限切換視野、提供前三個 Workloads 分頁、以列所屬 namespace 執行操作，並沿用共用 MetricsProvider 和事件元件。[核可計畫 v1](../01-planning/opus-plan-task-103.md) · [變更清單](../02-peer-review/review-request-task-103.md) · [測試報告](../04-testing/sol-report-task-103.md)

## 準備

使用已安裝專案鎖定相依及 Playwright Chromium 的工作區。在 `web/` 執行 `npm run dev:mock`，開啟 Vite 顯示的本機網址，預設為 `http://localhost:5173/`。可使用新的 Chromium 瀏覽器情境。模擬帳密為 `admin`／`admin`、`dev`／`dev`、`alice`／`alice`。下列操作與測試使用模擬資料或測試替身。

## 驗收步驟

1. **視野、篩選與權限（AC44、AC45）**。用 `admin` 登入並開啟 Workloads。Scope 預設 All namespaces，Deployments 表應有 Namespace 欄，並有 `team-a`、`team-b` 的 `frontend`。把 Namespace 篩到 `team-a`，再切到 Pods 和 Autoscaling，顯示篩選值應維持 `team-a`。將 Scope 改為 Project: team-a，Namespace 篩選與欄位應消失，內容限於 `team-a`。登出後改用 `dev`，應顯示 Project: dev 且無 Scope 選單。以第 5 條的 Chromium 情境確認 dev 的資源 GET 與 watch 路徑都在 `/namespaces/dev/`。在 `web/` 執行 `npm test -- src/features/workloads/Workloads.test.tsx -t 'grants a non-admin-group operator cluster view'`，應通過非 admins 群組帳號的權限替身測試。
2. **Deployment 與 HPA（AC18）**。重新以 `admin` 登入，保留 All namespaces，把 Namespace 篩到 `team-a`。在 Deployments 查看 `web` 的 HPA 欄，再切到 Autoscaling 的 `web-hpa` 列。兩處應顯示目前 3 個副本、下限 2、上限 5、CPU 60% / 80%。切回 Deployments 並點 `web` 名稱，ReplicaSets 應列出 `web-old` 與 `web-current`（revision 1、2），Pods 應只有 `web-0`、`web-1`、`web-2`。
3. **Pod 狀態、事件與 metrics 降級（AC19、AC13）**。切到 Pods，`web-0`、`web-1`、`web-2` 的狀態依序應為 CrashLoopBackOff、ImagePullBackOff、Terminating。點 `web-0`，Containers 應顯示容器原因，Pod events 應有 `Event for web-0`，其他 Pod 的事件應排除。在 `web/` 執行 `npm test -- src/features/workloads/Workloads.test.tsx -t 'handles metrics'`，404 與 503 兩個測試都應 exit 0。它們檢查 metrics 錯誤說明及 namespace 內的 Pod 狀態是否仍可見；也可搭配第 5 條的瀏覽器截圖確認缺省用量顯示 `—`。
4. **寫入隔離、HPA 提示與建立前置（AC21、AC46）**。回到 Deployments 並清除 Namespace 篩選。點 `team-a/web` 的 Scale，應先出現 Autoscaling for web，內文指出 HPA 可能覆寫副本數。按 Cancel 應關閉，Network 中沒有對 `/deployments/web/scale` 的 PATCH。再開啟一次，按 Continue 後輸入 4 並送出，PATCH 路徑應含 `/namespaces/team-a/deployments/web/scale`。接著只對 `team-a/frontend` Scale 至 3，Ready 應成為 2/3；`team-b/frontend` 維持 2/2。點 Create Deployment，目標 namespace 為空時 Continue 停用。按 Esc 關閉。副本數變更在當前模擬頁面的記憶體中生效，完整重整後會載入原始測試資料。
5. **事件量、輸入操作、畫面與回歸（AC1、AC20、AC21、AC44）**。執行下列指令並記錄各 exit code，預期各為 0。瀏覽器劇本注入 600 筆含五種時間欄位的事件，逐列比對最新 500 筆順序，切換 Warnings only 得到 125 筆。它也會向下捲動固定高度的事件區塊，注入一筆新事件，並確認 30 秒內出現在首列、原錨定列的偏移差在 2px 內。此外，劇本檢查 YAML 錯誤 namespace 在送出前被拒、修正後只寫回 `team-a`、Restart 保留 template、Logs 串流、Terminal 可互動，以及 alice 可看 YAML 且無 Scale、Restart rollout、Delete、Create Deployment 按鈕。應看到 `PASS Workloads scope, HPA, ownership, pod reasons, write isolation, and 600-event polling`，以及兩種寬度、兩種主題的版面與對比 PASS。檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-*` 和 `390-*` 的 `workloads`、`pods-tab`、`autoscaling-tab`、`deployment-details` 與 `pod-details`。表格應可在容器內橫向捲動，整頁無水平溢出，分頁與欄位使用一般名稱。

    在 `web/` 執行：

    ```sh
    npm run lint
    npm run typecheck
    npm test
    npm run build
    npm run check:browser
    ```

    在 repo 根目錄執行：

    ```sh
    git diff --exit-code 77eb358b66ebbbe0bdc0165ec15de11a5a17468d -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/
    node --check web/scripts/browser-check.mjs
    ```

    建置與瀏覽器檢查的本機輸出位於 `web/dist/` 與 `web/node_modules/.cache/`。本輪沒有資料遷移。操作結束可停止本次 Vite 程序並關閉隔離的瀏覽器情境。

## 範圍與限制

- 全叢集視野會載入完整清單。大型叢集的效能未量測。
- 視野與篩選保留於 Workloads 分頁切換。離開 Workloads 或重整後會重新採用預設值。
- Volume Claims、Volumes、ConfigMaps、Secrets 由 task-104 接續。正式 metrics-server、實機叢集整合和 Rust 測試未納入本輪前端驗收。

## 驗收紀錄

本輪已交接。Owner 在 ACCEPT 階段逐條操作並把實際輸出和判定寫入 `04-testing/evidence/task-103-owner-acceptance-round-1.md`。[三關狀態](../03-approval/sign-off.md)
