# Test Report: neon - task-105（Round 2）

- **Agent**: neon（Implementer，run 0110，Round 2）
- **Date**: 2026-12-31
- **Track / Task**: Phase Track / `phase-1` `task-105`（Traffic 資源、流向圖與 Explorer 整理）
- **Plan Reference**: [opus-plan-task-105.md](../01-planning/opus-plan-task-105.md)（v1）
- **Prior Review Reference**: [sol-review-task-105.md](../02-peer-review/sol-review-task-105.md)（run 0109，REQUEST_CHANGES）
- **Git Baseline & Diff**: Base Commit `cb7cd8a767c9e066eb9675c9e8f9b029c04ebf04`；所有變更均在核可之 23 個 `Target Files` 內，相依與後端檔案無異動。
- **Evidence Source**: Agent 本機實測（ESLint、TypeScript、Vitest + jsdom、Vite build、Playwright + MSW 模擬模式瀏覽器檢查）

---

## 🔧 退回意見逐條處理（對照 Round 1 Review）

| 審查項目 | 處理方式與對應變更 |
| :--- | :--- |
| **Major #1**：EndpointSlice 的 Pod 參照未依 namespace 與 UID 核對，會錯連同名 Pod、套用錯誤 IP／狀態／NetworkPolicy，並可能開啟或刪除錯誤的 Pod。 | 1. [topology.ts](file:///mnt/g/VendorNightmare/web/src/features/traffic/topology.ts)：改以 `${namespace}/${name}` 索引已讀取之 Pod；解析 `EndpointSlice.endpoints[].targetRef` 時嚴格核對 `refNamespace === sliceNamespace` 且若 `targetRef.uid` 存在則比對 `pod.metadata.uid === targetRef.uid`；在 `TopologyNode` 記錄 `resolved` 與 `uid`。<br>2. 跨 namespace 或 UID 不符的參照產生獨立不碰撞之節點 ID（`pod/<ns>/<name>` 或 `pod/<name>@<uid>`）、標記 `resolved: false`、僅保留 EndpointSlice 自身位址與參照資訊，絕不借用本地同名 Pod 的 IP／狀態，亦不套用任何本地 NetworkPolicy。<br>3. NetworkPolicy 綁定僅作用於 `resolved === true` 且與 policy 同 namespace 的已核對 Pod。<br>4. [Traffic.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/Traffic.tsx)：`resolveSelectedResource` 對 Pod 節點要求 `node.resolved === true` 並同時比對 `name`、`namespace` 與 `uid`；未通過核對的 Pod 摘要明確註明身分無法核對並停用 YAML／Delete 等操作。<br>5. [TrafficTables.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/TrafficTables.tsx)：Endpoints 表格若 `targetRef.namespace` 與 slice 不同則顯示 `<namespace>/<name>`。<br>6. [browser.ts](file:///mnt/g/VendorNightmare/web/src/mocks/browser.ts)：模擬資料之 EndpointSlice `targetRef` 補上對應 `uid`，確保瀏覽器情境覆蓋 UID 核對路徑。<br>7. [topology.test.ts](file:///mnt/g/VendorNightmare/web/src/features/traffic/topology.test.ts) 與 [Traffic.test.tsx](file:///mnt/g/VendorNightmare/web/src/features/traffic/Traffic.test.tsx)：補上跨 namespace 同名 Pod（`team-b/web` vs `team-a/web`）與同 namespace 舊 UID（`uid-old` vs `uid-live`）回歸測試，驗證無錯配 IP／狀態／policy 且管理者亦無法對未核對節點執行 YAML 或 Delete。 |

---

## 📁 Round 2 Modified Files Summary（對照 Round 1 增量）

| 動作 | 檔案路徑 | Round 2 變更說明 |
| :--- | :--- | :--- |
| `MODIFY` | `web/src/features/traffic/topology.ts` | 改以 namespace + name 索引 Pod、驗證 `targetRef.uid`、隔離跨 namespace／舊 UID 節點 ID 與 `resolved` 旗標、限制 NetworkPolicy 僅套用於同 namespace 已核對 Pod |
| `MODIFY` | `web/src/features/traffic/Traffic.tsx` | Pod 資源操作改依 `node.resolved`、`namespace`、`name`、`uid` 解析，未核對時顯示說明並停用 YAML／Delete |
| `MODIFY` | `web/src/features/traffic/TrafficTables.tsx` | Endpoints 表跨 namespace `targetRef` 顯示 `<namespace>/<name>` |
| `MODIFY` | `web/src/features/traffic/topology.test.ts` | 新增跨 namespace 同名 Pod 與同 namespace 舊 UID 回歸測試 |
| `MODIFY` | `web/src/features/traffic/Traffic.test.tsx` | 新增 UI 回歸測試驗證未核對 Pod 摘要停用 YAML／Delete、已核對 Pod 正常提供操作 |
| `MODIFY` | `web/src/mocks/browser.ts` | EndpointSlice `targetRef` 補上對應 Pod `uid` |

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
  - Exit code & Result: `0`（23 test files passed, 115 tests passed；含本次新增之 2 項回歸測試）
- [x] **Production Build**
  - Working directory & Command: `web/` — `npm run build`
  - Exit code & Result: `0`（built in 1.42s）
- [x] **Mock Browser E2E Verification（Playwright + MSW）**
  - Working directory & Command: `web/` — `npm run check:browser`
  - Exit code & Result: `0`（6 個並行情境全數 PASS）
- [x] **Dependencies & Backend Guard**
  - Working directory & Command: repo root — `git diff --exit-code 691f6eea5430a9305c38e94f0cc480ca4114bc10 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/`
  - Exit code & Result: `0`

---

## ⚠️ Unrun Checks & Limitations

- 未改動 Rust、CRD、Helm 或 live e2e，未執行 `cargo test` 或實機叢集檢查；所有驗證皆以離線測試替身與 MSW 模擬瀏覽器執行。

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
      Tests  115 passed (115)

> akuma-console@1.0.0 build
> vite build
✓ 961 modules transformed.
✓ built in 1.42s

> akuma-console@1.0.0 check:browser
> vite build --mode mock && node scripts/browser-check.mjs
✓ 1198 modules transformed.
✓ built in 1.48s
PASS discovered Widget CRUD and Explorer search/exclusion/dedup
PASS Traffic topology, breakpoints, Service CRUD, alice read-only, dev isolation, and Explorer cluster hiding
PASS scale, logs, terminal, and editor/terminal theme changes
PASS storage and configuration tabs, links, CRUD, Secret disclosure, and dev and alice isolation
PASS alice isolation
PASS 390px layout and contrast in Dark and Light
PASS theme persistence and System changes, admin and dev navigation, keyboard focus, dev exec, and M3 color source scan
PASS 1440px layout and contrast in Dark and Light
PASS Workloads scope, HPA, ownership, pod reasons, write isolation, and 600-event polling
```

---

三關與驗收狀態：見對應 `03-approval/sign-off.md` 的本 task 列。
