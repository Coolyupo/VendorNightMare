# Owner Acceptance Evidence · task-105（Round 3）

- **Phase / Task**: `phase-1` / `task-105`（Traffic 資源、流向圖與 Explorer 整理）
- **Owner**: `neon`（run `0115`，代使用者執行 ACCEPT）
- **Date**: `2026-12-31`
- **Acceptance Card**: [cards-task-105.md](../../05-acceptance/cards-task-105.md)（`v3`）
- **Walkthrough**: [walkthrough-task-105.md](../../05-acceptance/walkthrough-task-105.md)
- **Evaluated Baseline**: `cb7cd8a767c9e066eb9675c9e8f9b029c04ebf04` + run `0113` 審查 `APPROVED` 之工作區差異

---

## 逐條實測紀錄與判定

### 第 1 條：Traffic 四類資源與權限控管（AC22）

- **執行指令／操作**：以隔離 Chromium 情境透過 Playwright 連線本機 Vite mock 伺服器（`./node_modules/.bin/vite --mode mock --host 127.0.0.1 --port 5194`），以 `admin` 依序開啟 `Ingresses`、`Services`、`Endpoints`、`Network Policies` 確認有資料，於 `Services` 完成 `accept-svc` 建立、YAML 編輯與精確名稱刪除；再另開情境以 `alice` 進入 Traffic `Services` 驗證資料可見且無 `Create Service` 與 `Delete` 按鈕。
- **實際輸出**：
  ```text
  CARD1_ADMIN_PASS fourTabsPopulated=true serviceCrud=verified
  CARD1_ALICE_PASS servicesVisible=true createBtn=0 deleteBtn=0
  ```
- **判定**：**PASS**

### 第 2 條：流向圖互動、高亮、Esc 與 Pod UID 保護（AC23）

- **執行指令／操作**：
  1. 於上述隔離 Chromium 情境在 `team-a` `Topology` 點選 `web` Service，檢查 `aria-pressed="true"`、無關淡化節點 `opacity === "1"`（非 `opacity` 淡化）、由摘要開啟並關閉 YAML 對話框、按 `Esc` 清除選取。
  2. 在 `web/` 執行 `npm test -- src/features/traffic/topology.test.ts src/features/traffic/TrafficGraph.test.tsx src/features/traffic/Traffic.test.tsx`。
- **實際輸出**：
  - 瀏覽器實測（exit `0`）：
    ```text
    CARD2_BROWSER_PASS selectedHighlight=true dimOpacity=1 yamlOpenedAndClosed=true escReset=true
    ```
  - 定向單元測試（exit `0`）：
    ```text
    ✓ src/features/traffic/topology.test.ts (6 tests) 9ms
    ✓ src/features/traffic/TrafficGraph.test.tsx (3 tests) 98ms
    ✓ src/features/traffic/Traffic.test.tsx (5 tests) 189ms

    Test Files  3 passed (3)
         Tests  14 passed (14)
    ```
- **判定**：**PASS**（包含跨 namespace 同名 Pod 與舊 UID 參照隔離，以及 Pod 刪除鎖定原 UID 送出 `DeleteOptions.preconditions.uid` 之回歸測試。）

### 第 3 條：斷點標示、無 Ingress Service 與空專案（AC24）

- **執行指令／操作**：於上述隔離 Chromium 情境檢視 `team-a` `Topology` 確認四類斷點標記與無 Ingress 的 `internal-api`，再將 Project 切至 `team-b` 檢查空狀態與 `Network Policies` 連結。
- **實際輸出**：
  ```text
  CARD3_PASS breakpoints=4_verified internalApiPresent=true teamBEmptyStateWithPolicyLink=true
  ```
- **判定**：**PASS**（`missing-svc`、`broken-ingress`、`orphan-svc`、`unready-svc` 四種斷點與 `internal-api` 皆正確顯示；`team-b` 即使有 `akuma-tenant-isolation` 仍顯示空狀態並提供連往 `Network Policies` 的連結。）

### 第 4 條：Explorer 分組、搜尋、排除、偏好版本去重與 CRD CRUD（AC28）

- **執行指令／操作**：
  1. 以 `admin` 於 Explorer 搜尋 `widget`（確認去重為單一 `Widget`），完成 `accept-widget` 建立／YAML 編輯／刪除後點返回清單驗證搜尋字保留，清除後驗證排除專屬頁資源；另以 `dev` 登入檢查無權限叢集資源（`Node`、`StorageClass`）隱藏，直連 `/explorer/core/secrets` 錄製所有 `/k8s/` 請求確認零 Secret 請求。
  2. 在 `web/` 執行 `npm test -- src/api/discovery.test.ts src/features/explorer/Explorer.test.tsx src/routes/Console.test.tsx src/features/Resources.test.tsx`。
- **實際輸出**：
  - 瀏覽器實測（exit `0`）：
    ```text
    CARD4_ADMIN_PASS widgetDedup=1 widgetCrud=verified backPreservedSearch=widget exclusionsVerified=true
    CARD4_DEV_PASS unauthorizedClusterHidden=true directSecretsRequests=0
    ```
  - 定向單元測試（exit `0`）：4 測試檔全部通過（exit `0`）。
- **判定**：**PASS**

### 第 5 條：全站品質、對比、響應式與零相依變更（AC1）

- **執行指令與實際輸出**：

| 目錄 | 命令 | Exit Code | 實際輸出摘要 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | `0` | ESLint 通過 |
| `web/` | `npm run typecheck` | `0` | `tsc --noEmit` 通過 |
| `web/` | `npm test` | `0` | 23 個測試檔、116 個測試全數通過 |
| `web/` | `npm run build` | `0` | `vite build` 建置成功（1.41s） |
| `web/` | `npm run check:browser` | `0` | 9 行 PASS（含 `PASS discovered Widget CRUD and Explorer search/exclusion/dedup`、`PASS Traffic topology, breakpoints, Service CRUD, alice read-only, dev isolation, and Explorer cluster hiding`、1440px／390px Dark／Light 對比、M3 色碼掃描與 SVG 連線驗證） |
| repo 根目錄 | `git diff --exit-code 691f6eea5430a9305c38e94f0cc480ca4114bc10 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/ tests/` | `0` | 無新增相依或後端／部署／E2E 變更 |

- **截圖目視檢視**：已實際檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-dark-traffic.png`、`1440-light-traffic-selected.png`、`390-dark-traffic.png`、`1440-dark-explorer.png`，確認五欄拓撲、高亮與無 `opacity` 淡化、SVG 連線端點對齊、四類斷點圖示與文字、390px 容器內水平捲動無整頁溢出及 Explorer 分類卡片皆清晰無重疊或截斷。
- **判定**：**PASS**

---

## 🏁 總結判定

驗收卡 `v3` 共 5 條全數實測通過（**ALL PASS**），核可結案並將任務檔狀態更新為 `CLOSED`。
