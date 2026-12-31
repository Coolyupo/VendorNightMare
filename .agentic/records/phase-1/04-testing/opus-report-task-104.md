# 測試報告 · task-104 Workloads 的儲存與設定

- 實作者 opus，run 0101，IMPLEMENT 第 1 輪，2026-12-31。依 [核可計畫 v1](../01-planning/sol-plan-task-104.md) 實作。
- 接手時 HEAD 為 `787fe1932a2b55d8c52b0f77fee4794c41eb8a52`，工作區乾淨。
- `git status --short` 列出的產品與測試檔為 9 個修改、5 個新增，與 brief 的 14 個 Target Files 相同。逐檔清單見 [審查請求](../02-peer-review/review-request-task-104.md)。

## 指令與結果

| 執行目錄 | 指令 | Exit code | 結果 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | 0 | ESLint 通過 |
| `web/` | `npm run typecheck` | 0 | TypeScript 通過 |
| `web/` | `npm test` | 0 | 18 個測試檔、94 個測試通過（新增 19 個） |
| `web/` | `npm run build` | 0 | 建置完成 |
| `web/` | `npm run check:browser` | 0 | 五個獨立 Chromium 情境通過，8 行 PASS |
| repo 根目錄 | `node --check web/scripts/browser-check.mjs`、`git diff --check` | 0 | 語法與差異格式通過 |
| repo 根目錄 | `git diff --exit-code 0befe29 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates deploy` | 0 | 相依、後端與部署均無差異 |

```text
PASS discovered Widget CRUD
PASS scale, logs, terminal, and editor/terminal theme changes
PASS storage and configuration tabs, links, CRUD, Secret disclosure, and dev and alice isolation
PASS alice isolation
PASS 390px layout and contrast in Dark and Light
PASS theme persistence and System changes, admin and dev navigation, keyboard focus, dev exec, and M3 color source scan
PASS 1440px layout and contrast in Dark and Light
PASS Workloads scope, HPA, ownership, pod reasons, write isolation, and 600-event polling
```

Vite 提示有 chunk 超過 500 kB，jsdom 提示未實作 `window.scrollTo()`，兩者在 task-103 已存在。

## 驗收條件對照

| 驗收條件 | 實測觀察 |
| --- | --- |
| AC1、AC17 | 五項檢查 exit 0。Chromium 中 admin 的分頁順序為 Deployments、Pods、Autoscaling、Volume Claims、Volumes、ConfigMaps、Secrets。四個新分頁的畫面文字不符合 `v1`、`apps/`、`autoscaling/` 樣式。 |
| AC44、AC46 | 切到 Volume Claims 後 `team-a` 篩選仍在。三類 namespaced 資源的建立對話框在未選 namespace 時 Continue 停用，且沒有該類的 POST。dev 沒有 Volumes 分頁，其 HTTP 讀取與 watch 路徑都在 `/namespaces/dev/`。 |
| AC47 | Bound 的 PVC 顯示 `pv-team-a`、10Gi 與 `frontend-0`。Pending 的 PV 欄為 `—`，詳情顯示該 PVC 的 ProvisioningFailed 事件。PVC→PV→PVC 往返開啟正確物件，也能開啟篩選與專案外的 PVC，且篩選保留。切換篩選或專案後 PV 集合不變。dev 的 PV 名稱沒有連結。 |
| AC48 | dev 直連 `/workloads/volumes`、`/workloads/volumes/pv-dev`、`/workloads/volume-claims/team-a/data` 都顯示 Access denied，沒有 PV 或跨 namespace 讀取。 |
| AC49 | ConfigMap 詳情顯示文字內容，二進位 key 只顯示 `Binary data, 4 bytes`。 |
| AC50 | Secret 清單的所有原始回應只有表格欄位。開啟詳情前沒有單筆 GET；三個 key 初始皆遮蔽，顯示 password 時 username 未出現，關閉再開恢復遮蔽。YAML 警告按 Cancel 沒有 GET，確認後才有一次。清單回應、請求網址、localStorage、sessionStorage 與 console 都找不到測試值及其 base64 片段。watch 沒有 Secret 路徑。 |
| AC51 | alice 沒有 Secrets 分頁、沒有 Secret 讀取，Volume Claims 與 ConfigMaps 沒有錯誤訊息；直連 `/workloads/secrets` 顯示 Access denied。admin 對四類資源各完成建立、YAML 編輯與刪除，錯誤名稱時 Delete 停用。 |
| 錯誤與邊界 | 單測涵蓋 406 不重試其他格式、完整 SecretList 或帶 object 的列被拒、分頁 token、部分 namespace 403、晚到回應、只有 list 沒有 get 的帳號、同名重建的 PVC，以及 YAML 解析錯誤與警告不回顯內容。 |

已檢視的截圖：`1440-dark-volume-claims-tab`、`1440-light-volume-claims-details`、`390-light-secrets-details`、`390-dark-volumes-details`、`1440-dark-configmaps-details`，位於 `web/node_modules/.cache/console-screenshots/`。其餘新截圖只經自動的對比與溢出檢查。

## 實作時的發現

- 瀏覽器檢查第一次抓到 Secret 值出現在 console。關閉 MSW 的請求記錄（它會印出回應內文）後，同一項斷言通過，因此 mock 改用 `quiet: true`。
- `yaml` 套件的解析錯誤與 console 警告會引用原文。Secret 編輯器改為只顯示行號，且不輸出警告。
- 共用的 `api()` 無法設定瀏覽器快取模式，而 `api/client.ts` 不在 Target Files。單筆 Secret 讀取因此以 `readSecret` 直接 `fetch` 並設 `cache: 'no-store'`，保留換帳號與 401 的處理。
- PVC 的「使用中的 Pod」除計畫所列的 `persistentVolumeClaim` 外，也包含 generic ephemeral volume 建立的 PVC。

## 範圍與限制

- 全部瀏覽器驗證使用 mock。未在真實 Kubernetes 叢集或實機 Gateway 驗證 Secret Table 投影，Rust 測試與實機 E2E 未執行。
- All namespaces 的 Secret 清單每個 namespace 各送一個請求，每 30 秒更新；namespace 很多時的負載未量測。
- Secret 的 Age 是伺服器在清單產生時的文字，隨 30 秒輪詢更新。
- Explorer 只移除 Secret；其餘已有專頁的類型依計畫留待 task-105。
