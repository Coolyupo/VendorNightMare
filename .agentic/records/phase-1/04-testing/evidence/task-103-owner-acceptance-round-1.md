# Owner Acceptance Evidence · task-103（Round 1）

- **Phase / Task**: `phase-1` / `task-103`（Workloads 的視野切換與 Deployments、Pods、Autoscaling）
- **Owner**: `neon`（run `0097`，代使用者執行 ACCEPT）
- **Date**: `2026-12-31`
- **Acceptance Card**: [cards-task-103.md](../../05-acceptance/cards-task-103.md)（`v1`）
- **Walkthrough**: [walkthrough-task-103.md](../../05-acceptance/walkthrough-task-103.md)
- **Evaluated Baseline**: `69236ade5a64e8253d986cb4baf2433ed3ff9fff` + run `0095` 審查通過工作區差異

---

## 逐條實測紀錄與判定

### 第 1 條：視野切換、跨分頁篩選保留、`dev` 隔離與非 `admins` 群組管理者（AC44、AC45）

- **執行指令／操作**：
  1. 以隔離 Chromium 情境透過 Playwright 連線本機 Vite mock 伺服器（`./node_modules/.bin/vite --mode mock --host 127.0.0.1 --port 5196`），以 `admin` 開啟 Workloads 檢查預設 `All namespaces` 與 Namespace 欄，篩選 `team-a` 後依序切到 Pods 與 Autoscaling 確認篩選保留，切至 `Project: team-a` 確認 Namespace 欄與篩選器消失；登出後以 `dev` 登入檢查 `Project: dev`、無 Scope 選單並錄製所有 workload GET 路徑。
  2. 在 `web/` 執行 `npm test -- src/features/workloads/Workloads.test.tsx -t 'grants a non-admin-group operator cluster view'`。
- **實際輸出**：
  - 瀏覽器實測（exit `0`）：
    ```text
    CARD1_BROWSER_PASS adminDefault=cluster filterPreserved=team-a projectScopeHiddenNs=true devHasScopeSelect=false devBadPaths=0 devPathsCount=9
    ```
  - 定向單元測試（exit `0`）：
    ```text
    ✓ src/features/workloads/Workloads.test.tsx (7 tests | 6 skipped) 145ms
      ✓ grants a non-admin-group operator cluster view and retains filters across tabs 144ms
    ```
- **判定**：**PASS**

### 第 2 條：Deployment `web` 與 Autoscaling `web-hpa` 數值一致與所有權詳細資料（AC18）

- **執行指令／操作**：於上述隔離 Chromium 情境以 `admin` 在 `All namespaces` 篩選 `team-a`，比對 Deployments 中 `web` 的 HPA 欄與 Autoscaling 的 `web-hpa` 列，再點擊 `web` 開啟詳細對話框檢查 ReplicaSets 與 Pods。
- **實際輸出**：
  ```text
  CARD2_PASS webDeployHpa=matched webHpaRow=matched details=web-old,web-current,web-0..2_only
  ```
- **判定**：**PASS**（兩頁均顯示目前 3 個副本、範圍 2–5、CPU 60% / 80%；詳細對話框僅列出 `web-old`、`web-current` 與 `web-0` 至 `web-2`，不含 `frontend-0`。）

### 第 3 條：Pod 真實狀態原因、Pod 專屬事件與 Metrics 404／503 降級（AC19、AC13）

- **執行指令／操作**：
  1. 於上述隔離 Chromium 情境檢視 Pods 分頁之 `web-0`、`web-1`、`web-2` 狀態，點擊 `web-0` 檢查容器原因與 Pod 事件隔離。
  2. 在 `web/` 執行 `npm test -- src/features/workloads/Workloads.test.tsx -t 'handles metrics'`。
- **實際輸出**：
  - 瀏覽器實測（exit `0`）：
    ```text
    CARD3_BROWSER_PASS statuses=CrashLoopBackOff,ImagePullBackOff,Terminating podEventsScoped=true
    ```
  - 定向單元測試（exit `0`）：
    ```text
    ✓ src/features/workloads/Workloads.test.tsx (7 tests | 5 skipped) 89ms
      ✓ handles metrics 404 without suppressing namespace-scoped pod data 64ms
      ✓ handles metrics 503 without suppressing namespace-scoped pod data 24ms
    ```
- **判定**：**PASS**（三列依序呈現 `CrashLoopBackOff`、`ImagePullBackOff`、`Terminating`，`web-0` 詳細資料含容器原因與 `Event for web-0` 且不含其他 Pod 事件；404／503 兩項測試皆通過，用量顯示 `—` 與說明且清單仍可用。）

### 第 4 條：HPA Scale 覆寫警告、跨 Namespace 同名寫入隔離與建立前置（AC21、AC46）

- **執行指令／操作**：於上述隔離 Chromium 情境在 `All namespaces` 清除 Namespace 篩選，對 `team-a/web` 按 Scale 後先按 Cancel（確認無 PATCH）、再按 Continue 填入 `4` 送出（確認 PATCH 路徑）；接著對 `team-a/frontend` 執行 Scale 至 `3` 並比對 `team-b/frontend`；最後點 `Create Deployment` 檢查未選 namespace 時 Continue 停用。
- **實際輸出**：
  ```text
  CARD4_PASS hpaCancelZeroPatch=true webPatch=/k8s/clusters/local/apis/apps/v1/namespaces/team-a/deployments/web/scale teamAFrontend=2/3 teamBFrontend=2/2 createDisabledWhenNsEmpty=true
  ```
- **判定**：**PASS**（HPA 警告先於輸入出現且取消無 PATCH；確認後 PATCH 正確送往 `/namespaces/team-a/deployments/web/scale`；`team-a/frontend` 變為 `2/3` 而 `team-b/frontend` 維持 `2/2`；建立對話框未選 namespace 時 `Continue` 停用。）

### 第 5 條：前端品質檢查、600 筆事件輪詢、相依比對與 1440px／390px 截圖檢視（AC1、AC20、AC21、AC44）

- **執行指令與實際輸出**：

| 目錄 | 命令 | Exit Code | 實際輸出摘要 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | `0` | ESLint 通過 |
| `web/` | `npm run typecheck` | `0` | `tsc --noEmit` 通過 |
| `web/` | `npm test` | `0` | 17 個測試檔、75 個測試全數通過 |
| `web/` | `npm run build` | `0` | `vite build` 建置成功（1.34s） |
| `web/` | `npm run check:browser` | `0` | 7 項 PASS（含 `PASS Workloads scope, HPA, ownership, pod reasons, write isolation, and 600-event polling`、1440px／390px Dark／Light 對比與無整頁水平捲軸、M3 色碼掃描、YAML／Restart／Logs／Terminal 與 `alice` 隔離） |
| repo 根目錄 | `git diff --exit-code 77eb358b66ebbbe0bdc0165ec15de11a5a17468d -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/` | `0` | 無新增相依或後端／部署變更 |
| repo 根目錄 | `node --check web/scripts/browser-check.mjs` | `0` | 語法檢查通過 |

- **截圖目視檢視**：已實際檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-dark-workloads.png`、`1440-dark-pods-tab.png`、`1440-light-autoscaling-tab.png`、`1440-dark-deployment-details.png`、`1440-light-pod-details.png`、`390-light-workloads.png`，確認三個分頁與詳細對話框版面清晰、無 API 版本或群組字樣、寬表格於容器內橫向捲動且整頁無溢出。
- **判定**：**PASS**

---

## 🏁 總結判定

驗收卡 `v1` 共 5 條全數實測通過（**ALL PASS**），核可結案並將任務檔狀態更新為 `CLOSED`。
