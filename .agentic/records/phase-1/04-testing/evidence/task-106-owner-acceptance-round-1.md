# Owner Acceptance Evidence · task-106（Round 1）

- **Phase / Task**: `phase-1` / `task-106`（Traffic 路徑模擬）
- **Owner**: `neon`（run `0122`，代使用者執行 ACCEPT）
- **Date**: `2026-12-31`
- **Acceptance Card**: [cards-task-106.md](../../05-acceptance/cards-task-106.md)（`v1`）
- **Walkthrough**: [walkthrough-task-106.md](../../05-acceptance/walkthrough-task-106.md)
- **Evaluated Baseline**: `804ecf93ccf13238b7913f394a0e7f30f6b7d2a5` + run `0120` 審查 `APPROVED` 之工作區差異

---

## 逐條實測紀錄與判定

### 第 1 條：NetworkPolicy 判定語意（AC25）

- **執行指令**：在 `web/` 執行 `npm test -- src/features/traffic --reporter=verbose`
- **Exit Code**：`0`
- **實際輸出摘要**：
  ```text
  ✓ src/features/traffic/simulation.test.ts (36 tests)
    - NetworkPolicy semantics: 22/22 passed (no-policy allow, default-deny destination/source with policy name, policyTypes defaults, union across policies/rules/peers, pod-only peer namespace scoping, podSelector+namespaceSelector intersection, exact/Service-vs-Pod/endPort range/named/sidecar/UDP/SCTP ports, self-traffic)
    - Route to the backend: 9/9 passed (service/port/named-port/resource backend/missing Service/missing port/ExternalName/no endpoint/EndpointSlice port mapping/multi-backend divergence)
  Test Files  4 passed (4)
       Tests  59 passed (59)
  ```
- **判定**：**PASS**

### 第 2 條：四種無法判定與改選 Controller Pod 提示（AC26）

- **執行指令**：檢視上述 `npm test -- src/features/traffic --reporter=verbose` 之 `Undetermined results` 測試組（exit `0`）。
- **實際輸出**：
  ```text
  ✓ src/features/traffic/simulation.test.ts > Undetermined results > reports missing permissions, and separates them from an empty list 0ms
  ✓ src/features/traffic/simulation.test.ts > Undetermined results > needs namespace labels only when a selector can depend on them 0ms
  ✓ src/features/traffic/simulation.test.ts > Undetermined results > does not decide for Pods that use hostNetwork 0ms
  ✓ src/features/traffic/simulation.test.ts > Undetermined results > does not decide when only an ipBlock could allow the traffic 0ms
  ✓ src/features/traffic/simulation.test.ts > Undetermined results > suggests the controller Pod when an Ingress source depends on it 0ms
  ```
- **判定**：**PASS**（四種 `Undetermined` 情境與 Ingress 改選 controller Pod 提示全部通過。）

### 第 3 條：受阻路徑、流向圖標示、清除與固定免責說明（AC27）

- **執行指令／操作**：以隔離 Chromium 情境透過 Playwright 連線本機 Vite mock 伺服器（`./node_modules/.bin/vite --mode mock --host 127.0.0.1 --port 5193`），以 `admin` 開啟 `team-a` Traffic → `Topology`，`Source type` 選 `Ingress rule`、`Source rule` 選 `web-ingress` 按 `Simulate`，檢查五段判定、policy 名稱、流向圖路徑高亮節點／邊數，再按 `Clear simulation` 檢查結果與圖標示消失且免責說明始終可見。
- **實際輸出**：
  ```text
  CARD3_PASS verdicts=["Allowed","Allowed","Allowed","Undetermined","Blocked"] highlightedNodes=6 highlightedEdges=5 cleared=true disclaimerAlwaysVisible=true
  ```
- **判定**：**PASS**

### 第 4 條：跨 Namespace 來源與權限隔離（AC25）

- **執行指令／操作**：於上述隔離 Chromium 情境以 `admin` 選 `Pod` 來源 `team-b/frontend-0` 至 `internal-api` 按 `Simulate`；再另開情境以 `dev` 在 `Source namespace` 輸入 `team-b` 按 `Load Pods` 並錄製所有含 `team-b` 的 GET 請求。
- **實際輸出**：
  ```text
  CARD4_ADMIN_PASS crossNsSource=team-b/frontend-0 sourceEgressBlockedBy=team-b/akuma-tenant-isolation
  CARD4_DEV_PASS permissionDeniedMessage=verified teamBGetRequests=0
  ```
- **判定**：**PASS**（`admin` 看到 `Source egress` 為 `Blocked` 並列出 `team-b/akuma-tenant-isolation`；`dev` 顯示 `You do not have permission to list Pods in team-b.` 且零 `team-b` GET 請求。）

### 第 5 條：全站品質與 390px／1440px 截圖檢視（AC1）

- **執行指令與實際輸出**：

| 目錄 | 命令 | Exit Code | 實際輸出摘要 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | `0` | ESLint 通過 |
| `web/` | `npm run typecheck` | `0` | `tsc --noEmit` 通過 |
| `web/` | `npm test` | `0` | 24 個測試檔、161 個測試全數通過 |
| `web/` | `npm run build` | `0` | `vite build` 建置成功（1.38s） |
| `web/` | `npm run check:browser` | `0` | 9 行 PASS（含 `PASS Traffic topology, breakpoints, path simulation, Service CRUD, alice read-only, dev isolation, and Explorer cluster hiding`、1440px／390px Dark／Light 對比與無整頁水平捲軸） |
| repo 根目錄 | `git diff --exit-code 0f00f810978939c0188d9a797ddfe2a0e5c3d348 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/` | `0` | 無新增相依或後端／部署變更 |

- **截圖目視檢視**：已實際檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-dark-traffic-simulation.png`、`1440-light-traffic-simulation.png`、`390-dark-traffic-simulation.png`、`390-light-traffic-simulation.png`，流向圖路徑高亮、五段結果徽標、阻擋 policy 名稱、controller 提示與固定免責說明皆清晰可讀，兩種寬度無重疊、截斷或整頁水平捲軸。
- **判定**：**PASS**

---

## 🏁 總結判定

驗收卡 `v1` 共 5 條全數實測通過（**ALL PASS**），核可結案並將任務檔狀態更新為 `CLOSED`。
