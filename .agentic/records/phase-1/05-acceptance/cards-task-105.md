# 驗收卡 v3 · task-105 Traffic 資源、流向圖與 Explorer 整理

- 交付版本為 `cb7cd8a767c9e066eb9675c9e8f9b029c04ebf04` 加上 run `0113` 審查 `APPROVED` 之工作區差異（23 個 Target Files，無新增相依與後端變更；卡片版本 `v3`）。
- 前置：在 `web/` 執行各測試命令，或啟動 `npm run dev:mock` 以瀏覽器開啟本機網址（帳號與密碼相同：`admin`、`dev`、`alice`）。完整操作與檢查細節見 [walkthrough-task-105.md](walkthrough-task-105.md)。

請逐條確認：

1. **Traffic 四類資源與權限控管（AC22）**：在模擬模式（`npm run dev:mock` 或 `npm run check:browser`）以 `admin` 開啟 Traffic 的 `Ingresses`、`Services`、`Endpoints`、`Network Policies` 四個分頁，並於 `Services` 建立、編輯 YAML、刪除一個 Service；改以 `alice` 開啟 Traffic → `admin` 四個分頁皆有資料且 Service 建立／編輯／刪除皆成功；`alice` 可瀏覽資料，畫面不出現 `Create Service` 與 `Delete` 按鈕。
2. **流向圖互動、高亮、Esc 與 Pod 身分保護（AC23）**：在 `team-a` 的 `Topology` 點選 `web` Service，開啟摘要中的 YAML 再依序關閉與按 Esc，並執行 `npm test -- src/features/traffic/topology.test.ts src/features/traffic/TrafficGraph.test.tsx src/features/traffic/Traffic.test.tsx` → `web` 對應的 Ingress、EndpointSlice、Pod 與 NetworkPolicy 高亮、無關節點以非 `opacity` M3 色彩淡化、開啟 YAML 正常且按 Esc 恢復選取；所有單元測試 exit 0，涵蓋跨 namespace 同名 Pod 與舊 UID 參照隔離，以及 Pod 刪除鎖定原 UID 並送出 `DeleteOptions.preconditions.uid`。
3. **斷點標示、無 Ingress Service 與空專案（AC24）**：檢視 `team-a` 的 `Topology`，再將 Project 切至 `team-b` → `team-a` 清楚以圖示加文字標出 `missing-svc`（`Missing Service`）、`broken-ingress`（`Missing port`）、`orphan-svc`（`No matching Pods`）與 `unready-svc`（`No ready endpoints`），且無 Ingress 的 `internal-api` 正常顯示於圖中；`team-b` 雖有 `akuma-tenant-isolation` NetworkPolicy，仍顯示空狀態並附連往 `Network Policies` 的連結。
4. **Explorer 分組、搜尋、排除、偏好版本去重與 CRD CRUD（AC28）**：開啟 Explorer 搜尋 `widget`，進入 `Widget` 完成建立／YAML 編輯／刪除並點返回清單，清除搜尋後檢視分類，並執行 `npm test -- src/api/discovery.test.ts src/features/explorer/Explorer.test.tsx src/routes/Console.test.tsx src/features/Resources.test.tsx` → 搜尋 `widget` 僅剩一筆 `Widget`（由 `v1`/`v1beta1` 去重）、返回保留搜尋字、清除後依類別分組且不含 Pod／Deployment／HPA／PVC／PV／ConfigMap／Secret／Ingress／Service／Endpoints／EndpointSlice／NetworkPolicy／Tenant／User／Group；`dev` 看不到無權限的叢集層級資源（`Node`、`StorageClass`），直接開啟 `/explorer/core/secrets` 不發送任何 Secret 請求；`Widget` CRUD 與全部單元測試 exit 0。
5. **全站品質、對比、響應式與零相依變更（AC1）**：在 `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser`，並於 repo 根目錄執行 `git diff --exit-code 691f6eea5430a9305c38e94f0cc480ca4114bc10 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/`，檢視 1440px 與 390px Dark／Light 截圖 → 全部指令 exit 0，M3 色碼掃描與兩種主題對比達標、SVG 連線端點與節點相接、兩種寬度皆無整頁水平捲軸且無重疊或截斷。

Owner 實測後以條次記錄操作、實際輸出與判定，彙整至 `04-testing/evidence/task-105-owner-acceptance-round-3.md`。
