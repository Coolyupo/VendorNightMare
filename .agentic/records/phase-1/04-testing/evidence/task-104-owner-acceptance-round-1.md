# Owner Acceptance Evidence · task-104（Round 1）

- **Phase / Task**: `phase-1` / `task-104`（Workloads 的儲存與設定：PVC、PV、ConfigMap、Secret）
- **Owner**: `neon`（run `0104`，代使用者執行 ACCEPT）
- **Date**: `2026-12-31`
- **Acceptance Card**: [cards-task-104.md](../../05-acceptance/cards-task-104.md)（`v1`）
- **Walkthrough**: [walkthrough-task-104.md](../../05-acceptance/walkthrough-task-104.md)
- **Evaluated Baseline**: `787fe1932a2b55d8c52b0f77fee4794c41eb8a52` + run `0102` 審查通過工作區差異

---

## 逐條實測紀錄與判定

### 第 1 條：七分頁順序、欄位、篩選保留與 Volumes 不受範圍影響（AC17、AC44）

- **執行指令／操作**：以隔離 Chromium 情境透過 Playwright 連線本機 Vite mock 伺服器（`./node_modules/.bin/vite --mode mock --host 127.0.0.1 --port 5195`），以 `admin` 開啟 Workloads 檢查七分頁順序，篩選 `team-a` 後依序檢視 Volume Claims、Volumes、ConfigMaps、Secrets 欄位與無 API 版本／群組字樣，並切至 `Project: team-a` 確認三個 PV 數量不變。
- **實際輸出**：
  ```text
  CARD1_PASS tabs=["Deployments","Pods","Autoscaling","Volume Claims","Volumes","ConfigMaps","Secrets"] pvCountCluster=3 pvCountProject=3
  ```
- **判定**：**PASS**（七分頁順序與四新分頁欄位完全符合規格、無 API 版本或群組字樣；Namespace 篩選 `team-a` 跨分頁保留；Volumes 無 Namespace 欄且於全叢集與專案視野均列出全部 3 個 PV。）

### 第 2 條：Pending PVC 事件、PVC↔PV 互連與 `dev` 權限隔離（AC47、AC48）

- **執行指令／操作**：於隔離 Chromium 情境以 `admin` 檢視 `team-a` 之 `data`（Bound）與 `waiting`（Pending）列、點開 `waiting` 檢查事件、點 `pv-team-a` 開啟 PV 並點 `team-a/data` 返回 PVC；再另開情境以 `dev` 檢視 Volume Claims、確認 `pv-dev` 非連結且無 Volumes 分頁，直連 `/workloads/volumes`、`/workloads/volumes/pv-dev`、`/workloads/volume-claims/team-a/data` 並錄製所有資源 GET 請求。
- **實際輸出**：
  ```text
  CARD2_ADMIN_PASS boundAndPending=verified pendingEvent=verified pvcToPvToPvc=verified
  CARD2_DEV_PASS pvPlainText=true deniedRoutes=3 forbiddenRequests=0
  ```
- **判定**：**PASS**（`waiting` 之 PV 欄為 `—` 且詳情顯示 `ProvisioningFailed` / `StorageClass missing was not found in team-a`；PVC↔PV 往返連結開啟正確物件；`dev` 端 `pv-dev` 為純文字、三個無權限路徑皆顯示 `Access denied` 且零 PV 或跨 namespace 請求。）

### 第 3 條：ConfigMap 二進位、Secret 投影／逐項揭露／防洩漏與 `alice` 隔離（AC49–AC51）

- **執行指令／操作**：以 `admin` 開啟 ConfigMap `settings` 檢查文字與二進位大小；進入 Secrets 分頁攔截全部 `/secrets` 清單回應確認 Table 投影且 `row.object === null` 且無單筆 GET；點開 `team-a/credentials` 檢查三 key 預設遮蔽、單獨揭露 `password`（`mock-password-team-a`）與 `key.bin`（`Binary data, 5 bytes`）、關閉重開恢復遮蔽；點 YAML 驗證警告取消零 GET、確認發送單筆 GET；稽核 `localStorage`、`sessionStorage`、URL 與 `console` 零明文與 base64 洩漏；另開情境以 `alice` 驗證無 Secrets／Volumes 分頁、Volume Claims 與 ConfigMaps 零錯誤且直連 `/workloads/secrets` 顯示 `Access denied`。
- **實際輸出**：
  ```text
  CARD3_ADMIN_PASS cmBinary=verified listTableClean=3 maskedOnReopen=true yamlCancelZeroGet=true zeroLeaks=true
  CARD3_ALICE_PASS noSecretsTab=true noAlerts=true directSecretsAccessDenied=true
  ```
- **判定**：**PASS**

### 第 4 條：四類資源建立、YAML 編輯、刪除與前置防呆（AC46、AC51）

- **執行指令／操作**：以 `admin` 在 `All namespaces` 對 PVC、PV、ConfigMap、Secret 各完成一次建立（namespaced 資源驗證未選 Target namespace 時 Continue 停用）、YAML 編輯（Secret 經 M3 警告確認）與刪除（不完整名稱 Delete 停用、輸入 `card-check` 後刪除並確認清單消失）。
- **實際輸出**：
  ```text
  CARD4_PASS crudCompletedForAll4Types=PVC,PV,ConfigMap,Secret nsGuardAndDeleteGuard=verified
  ```
- **判定**：**PASS**（四類資源共 12 項操作全部成功並即時更新清單。）

### 第 5 條：前端自動化檢查、相依比對與 1440px／390px 截圖檢視（AC1）

- **執行指令與實際輸出**：

| 目錄 | 命令 | Exit Code | 實際輸出摘要 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | `0` | ESLint 通過 |
| `web/` | `npm run typecheck` | `0` | `tsc --noEmit` 通過 |
| `web/` | `npm test` | `0` | 18 個測試檔、94 個測試全數通過 |
| `web/` | `npm run build` | `0` | `vite build` 建置成功（1.33s） |
| `web/` | `npm run check:browser` | `0` | 8 行 PASS（含 `PASS storage and configuration tabs, links, CRUD, Secret disclosure, and dev and alice isolation`、1440px／390px Dark／Light 對比、M3 色碼掃描與無整頁水平溢出） |
| repo 根目錄 | `git diff --exit-code 0befe292815850abe9bc78d6efee477872733fe3 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/` | `0` | 無新增相依或後端／部署變更 |
| repo 根目錄 | `node --check web/scripts/browser-check.mjs` | `0` | 語法檢查通過 |

- **截圖目視檢視**：已實際檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-dark-volume-claims-tab.png`、`1440-light-volumes-tab.png`、`1440-dark-configmaps-details.png`、`390-light-secrets-details.png`，確認七分頁排列清晰、Secret 預設遮蔽與獨立 Show 按鈕完整、寬表格於自身容器內水平捲動且整頁無溢出。
- **判定**：**PASS**

---

## 🏁 總結判定

驗收卡 `v1` 共 5 條全數實測通過（**ALL PASS**），核可結案並將任務檔狀態更新為 `CLOSED`。
