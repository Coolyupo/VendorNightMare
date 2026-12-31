# Walkthrough & Acceptance: neon - task-105

- **Agent**: neon（Implementer，HANDOFF run 0114）
- **Date**: 2026-12-31
- **Track / Task**: Phase Track / `phase-1` `task-105`（Traffic 資源、流向圖與 Explorer 整理）
- **Delivery Git Baseline & Card Version**: Base Commit `cb7cd8a767c9e066eb9675c9e8f9b029c04ebf04` + run `0113` 審查 `APPROVED` 之工作區差異；Acceptance Card `v3`
- **相關文件**：[核可計畫 v1](../01-planning/opus-plan-task-105.md) · [Round 3 測試報告](../04-testing/neon-report-task-105-round-3.md) · [Round 3 審查結論](../02-peer-review/sol-review-task-105-round-3.md) · [驗收卡 v3](cards-task-105.md)

---

## 🚀 Accomplishments & Changes

1. **Traffic 頁面與四類資源管理（需求 22）**：
   - 建立 [resources.ts](file:///mnt/g/VendorNightmare/web/src/features/traffic/resources.ts)、[TrafficTables.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/TrafficTables.tsx)、[Traffic.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/Traffic.tsx)，在 `/traffic` 及四個資源子分頁集中管理目前專案的 `Ingress`、`Service`、`Endpoints`（以 `EndpointSlice` 為來源）、`NetworkPolicy`。
   - 五類清單（含 `Pod`）於頁面層共用一次 `useResourceList` 讀取且嚴格限定目前專案；依 RBAC 提供建立／YAML／刪除，並在 [ResourceEditor.tsx](file:///mnt/g/VendorNightmare/web/src/features/ResourceEditor.tsx) 補上 `EndpointSlice` 建立範本。
2. **純函式拓撲引擎與流向圖（需求 23–24、Spec 第 7 節契約）**：
   - 建立 [topology.ts](file:///mnt/g/VendorNightmare/web/src/features/traffic/topology.ts)、[TrafficGraph.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/TrafficGraph.tsx)、[traffic.css](file:///mnt/g/VendorNightmare/web/src/features/traffic/traffic.css)，對外暴露 `Topology`、`TopologyNode`、`TopologyEdge`、`HighlightedPath`、`buildTopology`、`connected`、`matchesSelector` 與 `<TrafficGraph />` 供 `task-106` 直接疊加模擬路徑與外部來源節點。
   - 支援四類斷點偵測（`service-missing`、`port-missing`、`no-matching-pods`、`no-ready-endpoints`）、無 Ingress Service 呈現、忽略預設 `akuma-tenant-isolation` NetworkPolicy 之空狀態判定、有向祖先／後代高亮（不誤亮共用 Pod 之其他 Service）、無 `opacity` M3 色彩淡化、尊重開啟中 dialog／menu 之全域 Esc 取消。
   - Round 2／3 強化安全防護：依 `${namespace}/${name}` 與 `targetRef.uid` 嚴格核對 EndpointSlice 參照之 Pod，跨 namespace 或舊 UID 參照不借用本地 Pod 資訊與 NetworkPolicy 且停用操作；拓撲摘要刪除已核對 Pod 時鎖定原 UID 並送出 Kubernetes `DeleteOptions.preconditions.uid` 防止誤刪同名替代 Pod。
3. **Explorer 分組搜尋與 Discovery 偏好版本去重（需求 28）**：
   - 更新 [discovery.ts](file:///mnt/g/VendorNightmare/web/src/api/discovery.ts) 先過濾可列出的非子資源，再依聚合 discovery 版本序與舊式 `preferredVersion` 去重。
   - 建立 [groups.ts](file:///mnt/g/VendorNightmare/web/src/features/explorer/groups.ts)、[Explorer.tsx](file:///mnt/g/VendorNightmare/web/src/features/explorer/Explorer.tsx)、[explorer.css](file:///mnt/g/VendorNightmare/web/src/features/explorer/explorer.css)，依 `group/name` 排除需求 28 類型（含 `extensions/ingresses`，保留同名第三方 CRD）、提供 8 大分類與搜尋、併發上限 8 的叢集資源 SSAR 過濾與失敗重試、保留搜尋字之返回連結，並對被排除或無權限直接網址（含 `/explorer/core/secrets`）即時攔截零請求。
   - 更新 [Resources.tsx](file:///mnt/g/VendorNightmare/web/src/features/Resources.tsx) 依 discovery `verbs` 隱藏不支援的操作，更新 [Console.tsx](file:///mnt/g/VendorNightmare/web/src/routes/Console.tsx) 接線 `/traffic/*` 與 `/explorer/*`。

### Modified / New Files（23 個 Target Files）

- Traffic：[resources.ts](file:///mnt/g/VendorNightmare/web/src/features/traffic/resources.ts)、[topology.ts](file:///mnt/g/VendorNightmare/web/src/features/traffic/topology.ts)、[topology.test.ts](file:///mnt/g/VendorNightmare/web/src/features/traffic/topology.test.ts)、[TrafficGraph.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/TrafficGraph.tsx)、[TrafficGraph.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/TrafficGraph.test.tsx)、[TrafficTables.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/TrafficTables.tsx)、[Traffic.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/Traffic.tsx)、[Traffic.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/Traffic.test.tsx)、[traffic.css](file:///mnt/g/VendorNightmare/web/src/features/traffic/traffic.css)
- Explorer & Discovery：[discovery.ts](file:///mnt/g/VendorNightmare/web/src/api/discovery.ts)、[discovery.test.ts](file:///mnt/g/VendorNightmare/web/src/api/discovery.test.ts)、[groups.ts](file:///mnt/g/VendorNightmare/web/src/features/explorer/groups.ts)、[Explorer.tsx](file:///mnt/g/VendorNightmare/web/src/features/explorer/Explorer.tsx)、[Explorer.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/explorer/Explorer.test.tsx)、[explorer.css](file:///mnt/g/VendorNightmare/web/src/features/explorer/explorer.css)
- Shared / Routes / Mock / Browser Check：[data.ts](file:///mnt/g/VendorNightmare/web/src/features/workloads/data.ts)、[ResourceEditor.tsx](file:///mnt/g/VendorNightmare/web/src/features/ResourceEditor.tsx)、[Resources.tsx](file:///mnt/g/VendorNightmare/web/src/features/Resources.tsx)、[Resources.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/Resources.test.tsx)、[Console.tsx](file:///mnt/g/VendorNightmare/web/src/routes/Console.tsx)、[Console.test.tsx](file:///mnt/g/VendorNightmare/web/src/routes/Console.test.tsx)、[browser.ts](file:///mnt/g/VendorNightmare/web/src/mocks/browser.ts)、[browser-check.mjs](file:///mnt/g/VendorNightmare/web/scripts/browser-check.mjs)

---

## ⚙️ 手動驗收步驟（How to Manually Verify）

所有步驟均使用本機離線測試替身與 MSW 模擬模式，不連線真實 Kubernetes 叢集。

1. **Traffic 四類資源與 RBAC（AC22）**
   - 在 `web/` 啟動 `npm run dev:mock`（或執行 `npm run check:browser` 的 `trafficWorkflow`），以 `admin`／`admin` 開啟 Traffic，依序切換 `Ingresses`、`Services`、`Endpoints`、`Network Policies` 分頁；在 `Services` 建立 `browser-svc`、透過 YAML 加上 label 並刪除。再登出改以 `alice`／`alice` 開啟 Traffic `Services`。
   - 應該看到：`admin` 在四個分頁都看得到 `team-a` 資源且 Service 建立／編輯／刪除成功；`alice` 看得到 `web` 等資料，但沒有 `Create Service` 與 `Delete` 按鈕。

2. **流向圖選取、高亮、Esc 與 Pod UID 保護（AC23）**
   - 在 `team-a` 的 `Topology` 點選 `web` Service，確認其上游 Ingress、下游 EndpointSlice 與 Pod 高亮，無關節點以虛線／柔和色階淡化（非 `opacity`），點選摘要中的 `YAML` 可開啟編輯器，關閉對話框後按 `Esc` 清除選取。
   - 在 `web/` 執行：
     ```sh
     npm test -- src/features/traffic/topology.test.ts src/features/traffic/TrafficGraph.test.tsx src/features/traffic/Traffic.test.tsx
     ```
   - 應該看到：全部測試 exit 0，包含跨 namespace 同名 Pod 與舊 UID 參照隔離、以及確認刪除期間 Pod 同名重建時送出 `DeleteOptions.preconditions.uid` 並遭 409 攔截的回歸測試。

3. **斷點、無 Ingress Service 與空專案（AC24）**
   - 檢視 `team-a` 的 `Topology`，確認出現 `missing-svc`（`Missing Service`）、`broken-ingress`（`Missing port`）、`orphan-svc`（`No matching Pods`）、`unready-svc`（`No ready endpoints`）與沒有 Ingress 的 `internal-api`。
   - 將右上 Project 切到 `team-b` → 應該看到 `No Ingresses, Services, or Endpoints are configured in team-b.` 以及連往 `Network Policies` 的連結（即使存在 `akuma-tenant-isolation`）。

4. **Explorer 分組、搜尋、排除、去重與 Widget CRUD（AC28）**
   - 開啟 Explorer，在 `Search resources` 輸入 `widget` → 僅出現一筆 `Widget`（`demo.io · v1`，已與 `v1beta1` 去重）；點入完成建立／YAML 編輯／刪除後點 `← Back to Explorer` → 搜尋框仍保留 `widget`；點 `Clear` → 依分類呈現且不含需求 28 排除之類型。以 `dev` 開啟 Explorer → 不顯示無權限之 `Node`、`StorageClass`。
   - 在 `web/` 執行：
     ```sh
     npm test -- src/api/discovery.test.ts src/features/explorer/Explorer.test.tsx src/routes/Console.test.tsx src/features/Resources.test.tsx
     ```
   - 應該看到：全部測試 exit 0，且直接開啟 `/explorer/core/secrets` 不發送任何 Secret 請求。

5. **全站品質、對比、響應式與無相依變更（AC1）**
   - 在 `web/` 依序執行：
     ```sh
     npm run lint
     npm run typecheck
     npm test
     npm run build
     npm run check:browser
     ```
   - 在 repo 根目錄執行：
     ```sh
     git diff --exit-code 691f6eea5430a9305c38e94f0cc480ca4114bc10 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/
     ```
   - 檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-dark-traffic.png`、`1440-light-traffic-selected.png`、`390-dark-traffic.png`、`1440-dark-explorer.png` → 全部指令 exit 0，M3 色碼掃描與對比達標，SVG 連線端點與節點對齊，1440px 五欄完整可見、390px 於圖容器內捲動且整頁無水平捲軸。
   - 磁碟產物：`web/dist/`、`web/node_modules/.cache/mock-dist/`、`web/node_modules/.cache/console-screenshots/` 為 gitignored 本機建置快取。

---

## ⚠️ Known Limitations

- 流向圖會列出專案內所有由 EndpointSlice 參照的 Pod，未做大量 Pod 收合（依核可計畫列為已知限制）。
- Traffic 固定為目前專案視野，路徑模擬與跨 namespace 來源節點將由後續 `task-106` 疊加實作。
- 所有瀏覽器與測試均在離線測試替身與 MSW 模擬模式執行，未連線真實 Kubernetes 叢集。

---

## 🏁 User Acceptance Record

- **Status**: Awaiting Owner acceptance（ACCEPT 階段）
- **Acceptance Card**: [cards-task-105.md](cards-task-105.md)（`v3`）
- **Sign-Off（唯一三關 checkbox 來源）**: [sign-off.md](../03-approval/sign-off.md)

實測完成後之逐條指令、實際輸出與判定將記錄於 `04-testing/evidence/task-105-owner-acceptance-round-3.md`；三關狀態由 orchestrator 維護於 `sign-off.md`。
