# Test Report: neon - task-105

- **Agent**: neon（Implementer，run 0108）
- **Date**: 2026-12-31
- **Track / Task**: Phase Track / `phase-1` `task-105`（Traffic 資源、流向圖與 Explorer 整理）
- **Plan Reference**: [opus-plan-task-105.md](../01-planning/opus-plan-task-105.md)（v1）
- **Git Baseline & Diff**: Base Commit `cb7cd8a767c9e066eb9675c9e8f9b029c04ebf04`（`head`）；全部變更限定於核可之 23 個 `Target Files`，確認 `web/package.json`、`web/package-lock.json`、`Cargo.toml`、`Cargo.lock`、`crates/`、`deploy/`、`tests/` 均無變動。
- **Evidence Source**: Agent 本機實測（ESLint、TypeScript、Vitest + jsdom、Vite build、Playwright + MSW 模擬模式瀏覽器檢查與截圖人工檢視）

---

## 📁 Changed Files Summary（對照 `git status` / `git diff`）

| 動作 | 檔案路徑 | 變更說明 |
| :--- | :--- | :--- |
| `NEW` | `web/src/features/traffic/resources.ts` | Traffic 四類資源定義（`Ingress`、`Service`、`EndpointSlice`、`NetworkPolicy`）與 `TrafficSnapshot` 型別 |
| `NEW` | `web/src/features/traffic/topology.ts` | 純函式 `buildTopology`、`connected`（有向祖先／後代高亮）、`matchesSelector`、`policyDirections` 與四類斷點偵測（供 `task-106` 沿用契約） |
| `NEW` | `web/src/features/traffic/topology.test.ts` | 完整鏈路、四類斷點、具名 port、`ExternalName`、無 selector、未設 `ready`、selector 運算子、共用 Pod 高亮範圍與未讀取保護單元測試（5 項） |
| `NEW` | `web/src/features/traffic/TrafficGraph.tsx` | 五欄由左至右流向圖（HTML 按鈕＋`ResizeObserver` SVG 連線）、`highlightedPath` 疊加、無 `opacity` M3 色彩淡化、Pod 標示 policy 名稱與選取時顯示 policy 連線、跨元件 Esc 取消（尊重開啟中的 dialog／menu） |
| `NEW` | `web/src/features/traffic/TrafficGraph.test.tsx` | 選取／取消、Esc 優先權、`highlightedPath` 疊加與外部注入來源節點測試（3 項） |
| `NEW` | `web/src/features/traffic/TrafficTables.tsx` | Ingresses、Services、Endpoints（EndpointSlice）、Network Policies 四類資源表格與依權限顯示之建立／YAML／刪除操作 |
| `NEW` | `web/src/features/traffic/Traffic.tsx` | Traffic 頁面與五分頁路由（`/traffic` 與四資源分頁）、單次共用專案內 `useResourceList`、空狀態（含 `akuma-tenant-isolation` 判定）、部分讀取失敗說明與選取節點摘要面板 |
| `NEW` | `web/src/features/traffic/Traffic.test.tsx` | 專案隔離請求、預設 policy 空狀態、部分 403 與空狀態區別、唯讀權限隱藏寫入按鈕測試（3 項） |
| `NEW` | `web/src/features/traffic/traffic.css` | Traffic 流向圖、M3 色彩淡化／高亮／斷點 badge 與水平捲動樣式（僅採 `--md-sys-*` tokens） |
| `NEW` | `web/src/features/explorer/groups.ts` | 依 `group/name` 排除需求 28 類型（含 `extensions/ingresses`、保留同名第三方 CRD）、8 大分類、搜尋比對與 `/explorer/<group-or-core>/<resource>` 路徑解析 |
| `NEW` | `web/src/features/explorer/Explorer.tsx` | 可搜尋分組清單、併發上限 8 之叢集資源 SSAR 檢查與失敗重試、保留搜尋文字之返回連結，以及直接網址即時攔截被排除／無權限資源（零 Secrets 請求） |
| `NEW` | `web/src/features/explorer/explorer.css` | Explorer 搜尋列、分組卡片與返回連結 M3 樣式 |
| `NEW` | `web/src/features/explorer/Explorer.test.tsx` | 分組、搜尋、需求 28 排除、同名第三方 `Service` CRD 保留、無權限叢集資源隱藏、失敗重試與直連 `/explorer/core/secrets` 零請求測試（3 項） |
| `MODIFY` | `web/src/api/discovery.ts` | 先過濾可列出的非子資源，再依 API server 偏好順序（聚合 discovery 版本序與舊式 `preferredVersion`）按 `group/name` 去重 |
| `NEW` | `web/src/api/discovery.test.ts` | 聚合與舊式 discovery 偏好版本去重（含非字母序與偏好缺資源回退）測試（2 項） |
| `MODIFY` | `web/src/features/workloads/data.ts` | `ObjectMeta` 補上選填 `labels` 欄位 |
| `MODIFY` | `web/src/features/ResourceEditor.tsx` | 為 `EndpointSlice` 建立提供 `addressType`／`endpoints`／`ports` 範本 |
| `MODIFY` | `web/src/features/Resources.tsx` | 依 discovery `verbs` 隱藏不支援的 Create／YAML／Delete／Save 操作 |
| `MODIFY` | `web/src/features/Resources.test.tsx` | 補齊 `verbs` 隱藏不支援操作測試並為既有 `user` fixture 補上 `delete` verb |
| `MODIFY` | `web/src/routes/Console.tsx` | 接上 `/traffic/*` 與 `/explorer/*`，移除舊資源下拉選單與 Secrets 特例，維持 IAM 管理頁行為 |
| `MODIFY` | `web/src/routes/Console.test.tsx` | 新增 `/traffic/services` 與 `/explorer/core/secrets` 子路徑測試，保留既有權限保護測試 |
| `MODIFY` | `web/src/mocks/browser.ts` | 新增 Traffic 四類資源與 `StorageClass`、`demo.io` 多版本（`v1` 偏好＋`v1beta1`）、`team-a`（完整＋斷點＋無 Ingress Service＋雙 policy）／`dev`（完整鏈路）／`team-b`（空專案僅預設 policy）fixtures 與 RBAC 規則 |
| `MODIFY` | `web/scripts/browser-check.mjs` | 更新 Explorer 步驟改用新分組清單、新增 `trafficWorkflow` 驗證 AC22–AC24／AC28 與 SVG 連線幾何檢查，並納入 Traffic 圖／選取狀態／四表格與 Explorer 的 Dark／Light、1440px／390px 對比與溢位檢查 |

---

## 🧪 Testing Summary

- [x] **Lint Check**
  - Working directory & Command: `web/` — `npm run lint`
  - Exit code & Result: `0`（0 errors, 0 warnings）
- [x] **TypeScript Type Check**
  - Working directory & Command: `web/` — `npm run typecheck`
  - Exit code & Result: `0`（0 errors）
- [x] **Unit & Component Tests**
  - Working directory & Command: `web/` — `npm test`
  - Exit code & Result: `0`（23 test files passed, 113 tests passed）
- [x] **Production Build**
  - Working directory & Command: `web/` — `npm run build`
  - Exit code & Result: `0`（built in 1.43s）
- [x] **Mock Browser E2E Verification（Playwright + MSW）**
  - Working directory & Command: `web/` — `npm run check:browser`
  - Exit code & Result: `0`（6 個並行情境全數 PASS：1440px／390px Dark／Light 對比與無水平捲軸、M3 原始碼色碼掃描、Traffic 流向圖連線幾何與無 opacity 淡化、斷點與空專案、Service CRUD、`alice` 唯讀、`dev` 專案隔離與叢集資源隱藏、Explorer 搜尋／分組／排除／去重／Widget CRUD、既有 Workloads 與 Storage 測試皆通過）
- [x] **Dependencies & Backend Guard**
  - Working directory & Command: repo root — `git diff --exit-code 691f6eea5430a9305c38e94f0cc480ca4114bc10 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/`
  - Exit code & Result: `0`
- [x] **Screenshot Visual Inspection**
  - 已實際檢視 `1440-dark-traffic.png`、`1440-dark-traffic-selected.png`、`1440-light-traffic-selected.png`、`390-dark-traffic.png`、`1440-dark-explorer.png`：五欄流向圖於 1440px 完整呈現、連線準確附著節點邊緣、port 標籤清晰不重疊、390px 於圖容器內捲動且整頁無水平捲軸。

---

## ⚠️ Unrun Checks & Limitations

- 本任務僅涵蓋前端 `web/` 檔案，未改動 Rust crates、CRD、Helm 或 live e2e，因此未重跑 `cargo test` 或 `tests/e2e/run.sh`。
- 瀏覽器檢查與單元測試均於 MSW 模擬模式與離線測試替身執行，未連線真實 Kubernetes 叢集。
- `web/dist/`、`web/node_modules/.cache/mock-dist/`、`web/node_modules/.cache/console-screenshots/` 為 gitignored 本機輸出快取。

---

## 📊 Test Logs & Output

```text
> akuma-console@1.0.0 lint
> eslint src

> akuma-console@1.0.0 typecheck
> tsc --noEmit

> akuma-console@1.0.0 test
> vitest run
 Test Files  23 passed (23)
      Tests  113 passed (113)

> akuma-console@1.0.0 build
> vite build
✓ 961 modules transformed.
✓ built in 1.43s

> akuma-console@1.0.0 check:browser
> vite build --mode mock && node scripts/browser-check.mjs
✓ 1198 modules transformed.
✓ built in 1.51s
PASS discovered Widget CRUD and Explorer search/exclusion/dedup
PASS Traffic topology, breakpoints, Service CRUD, alice read-only, dev isolation, and Explorer cluster hiding
PASS storage and configuration tabs, links, CRUD, Secret disclosure, and dev and alice isolation
PASS scale, logs, terminal, and editor/terminal theme changes
PASS alice isolation
PASS 390px layout and contrast in Dark and Light
PASS theme persistence and System changes, admin and dev navigation, keyboard focus, dev exec, and M3 color source scan
PASS 1440px layout and contrast in Dark and Light
PASS Workloads scope, HPA, ownership, pod reasons, write isolation, and 600-event polling
```

---

三關與驗收狀態：見對應 `03-approval/sign-off.md` 的本 task 列。
