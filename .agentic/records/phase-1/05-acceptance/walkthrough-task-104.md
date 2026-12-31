# 操作與驗收說明 · task-104 Workloads 的儲存與設定

- Phase 1，Implementer opus，HANDOFF run 0103，2026-12-31。
- 驗收卡 v1 對應 `787fe1932a2b55d8c52b0f77fee4794c41eb8a52` 加上 run 0102 審查通過的工作區差異。[驗收卡 v1](cards-task-104.md) · [審查結論](../02-peer-review/neon-review-task-104.md)
- 本次交付補齊 Volume Claims、Volumes、ConfigMaps、Secrets 四個分頁，包含 PVC 與 PV 互連、Secret 防洩漏與四類資源的建立、編輯、刪除。[核可計畫 v1](../01-planning/sol-plan-task-104.md) · [變更清單](../02-peer-review/review-request-task-104.md) · [測試報告](../04-testing/opus-report-task-104.md)

## 準備

使用已安裝相依與 Playwright Chromium 的工作區。在 `web/` 執行 `npm run dev:mock`，開啟 Vite 顯示的本機網址，預設為 `http://localhost:5173/`。帳密為 `admin`／`admin`、`dev`／`dev`、`alice`／`alice`。資料存在頁面記憶體，完整重整會還原。

模擬資料在 `team-a`、`team-b`、`dev` 各有同名的 PVC `data`（Bound）與 `waiting`（Pending）、ConfigMap `settings`、Secret `credentials`，以及叢集層級的 PV `pv-team-a`、`pv-team-b`、`pv-dev`。

## 驗收步驟

1. **分頁、欄位與視野（AC17、AC44）**。以 `admin` 開啟 Workloads，把 Namespace 篩到 `team-a`，逐一開啟分頁並核對欄位：

    | 分頁 | 欄位 |
    | --- | --- |
    | Volume Claims | Name、Namespace、Status、Volume、Capacity、Access modes、StorageClass、Used by、Age、Actions |
    | Volumes | Name、Status、Capacity、Access modes、Reclaim policy、StorageClass、Claim、Age、Actions |
    | ConfigMaps | Name、Namespace、Keys、Age、Actions |
    | Secrets | Name、Namespace、Type、Keys、Age、Actions |

    篩選值應維持 `team-a`。Volumes 應列出全部三個 PV；把 Scope 改為 Project: team-a 後仍是三個，其他分頁則不再有 Namespace 欄。

2. **PVC、PV 與權限（AC47、AC48）**。
    - 以 `admin` 回到 All namespaces 並篩選 `team-a`。`data` 應顯示 Bound、`pv-team-a`、10Gi、`frontend-0`；`waiting` 的 Volume 為 `—`，容量標示 `5Gi requested`。
    - 點 `waiting`，事件應為 `StorageClass missing was not found in team-a`。
    - 點 `pv-team-a` 開啟 PV，再點 `team-a/data` 回到 PVC。從 Volumes 點 `team-b/data` 應開啟 `team-b` 的 PVC，關閉後篩選仍是 `team-a`。
    - 改以 `dev` 登入。應沒有 Scope 選單與 Volumes 分頁，`pv-dev` 不是連結。直接開啟 `/workloads/volumes`、`/workloads/volumes/pv-dev`、`/workloads/volume-claims/team-a/data`，都應顯示 Access denied。Network 中沒有 `persistentvolumes` 的 GET，資源讀取都在 `/namespaces/dev/`。
3. **ConfigMap 與 Secret（AC49–AC51）**。以 `admin` 登入並開啟 Network 與 Console。
    - ConfigMap `settings`：`app.conf` 顯示文字，`logo.bin` 顯示 `Binary data, 4 bytes`。
    - 開啟 Secrets 分頁：每個 `/secrets?includeObject=None` 回應是 Table，`object` 為 `null`，沒有值。此時應沒有 `/secrets/credentials` 請求。
    - 點 `team-a` 的 `credentials`：三個 key 都顯示 Value hidden。按 password 的 Show，應只出現 `mock-password-team-a`；`key.bin` 揭露後只顯示 `Binary data, 5 bytes`。關閉再開，應全部恢復遮蔽。
    - 按該列的 YAML：先出現 `Show YAML for credentials`。按 Cancel 不應新增 `/secrets/credentials` 請求，再次開啟並按 Show YAML 才讀取並顯示編輯器。
    - 檢查網址、localStorage、sessionStorage 與 Console，不應有 `mock-password` 或其 base64。`mock.user` 與 `mock.token` 是模擬登入的工作階段，不是 Secret 值。
    - 改以 `alice` 登入：沒有 Secrets 與 Volumes 分頁，Volume Claims 和 ConfigMaps 沒有錯誤訊息，直連 `/workloads/secrets` 顯示 Access denied。
4. **建立、編輯、刪除（AC46、AC51）**。以 `admin` 在 All namespaces 依序操作四類資源。
    - PVC、ConfigMap、Secret 按 Create 後，未選 Target namespace 時 Continue 應停用；選 `team-b` 後繼續。PV 直接進入編輯器。
    - 在 YAML 填入 `metadata.name: card-check`（PVC、PV 的模擬環境接受空的 `spec`），按 Save，新列應出現。
    - 按該列的 YAML 加上 `metadata.labels`，按 Save，再開啟應看到變更。Secret 會先出現警告。
    - 按 Delete，輸入不完整名稱時 Delete 應停用，輸入 `card-check` 後刪除，該列應消失。其他 namespace 的資料不變。
5. **自動檢查與畫面（AC1）**。在 `web/` 執行：

    ```sh
    npm run lint
    npm run typecheck
    npm test
    npm run build
    npm run check:browser
    ```

    在 repo 根目錄執行：

    ```sh
    git diff --exit-code 0befe292815850abe9bc78d6efee477872733fe3 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/
    node --check web/scripts/browser-check.mjs
    ```

    預期全部 exit 0，單測為 18 檔 94 個通過。瀏覽器檢查應包含 `PASS storage and configuration tabs, links, CRUD, Secret disclosure, and dev and alice isolation`；該情境會自動執行第 1 至 4 條的主要操作。檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-*` 與 `390-*` 的 `volume-claims`、`volumes`、`configmaps`、`secrets` 之 `-tab` 與 `-details` 截圖，寬表格應在容器內捲動。

操作結束後停止 Vite 程序並關閉瀏覽器情境。本輪沒有資料遷移。

## 範圍與限制

- 驗證皆使用模擬資料或測試替身。真實 Kubernetes 叢集的 Secret Table 投影、實機 Gateway 與 Rust 測試未執行。
- All namespaces 的 Secret 清單對每個 namespace 各送一個請求，每 30 秒更新；namespace 很多時的負載未量測。
- Explorer 本次只移除 Secret，其餘已有專頁的類型由 task-105 接續。

## 驗收紀錄

本輪已交接。Owner 在 ACCEPT 階段逐條操作，並把實際輸出和判定寫入 `04-testing/evidence/task-104-owner-acceptance-round-1.md`。[三關狀態](../03-approval/sign-off.md)
