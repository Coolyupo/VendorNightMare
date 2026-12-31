# 測試報告 · task-103 Workloads 視野與核心分頁

- 實作者 sol，run 0094，IMPLEMENT 第 1 輪，2026-12-31。
- 接手時 HEAD 為 `69236ade5a64e8253d986cb4baf2433ed3ff9fff`，工作區乾淨。以 `77eb358b66ebbbe0bdc0165ec15de11a5a17468d` 比對相依、後端與部署。
- 使用 `git diff --name-only HEAD` 加上 `git ls-files --others --exclude-standard` 核對產品與測試檔，範圍與 brief 的 24 個 Target Files 完全相同。逐檔清單見 [審查請求](../02-peer-review/review-request-task-103.md)。

## 指令與結果

| 執行目錄 | 指令 | Exit code | 結果 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | 0 | ESLint 通過 |
| `web/` | `npm run typecheck` | 0 | TypeScript 通過 |
| `web/` | `npm test` | 0 | 17 個測試檔、75 個測試通過 |
| `web/` | `npm run build` | 0 | 建置完成 |
| `web/` | `npm run check:browser` | 0 | 四個獨立 Chromium 情境通過，含 Workloads 事件輪詢 |
| repo 根目錄 | `git diff --exit-code 77eb358 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/` | 0 | 相依、後端與部署均無差異 |
| repo 根目錄 | `node --check web/scripts/browser-check.mjs`、`git diff --check` | 0 | 語法檢查與差異格式通過 |

Vite 建置提示有 bundle chunk 超過 500 kB。jsdom 印出未實作 `window.scrollTo()` 的提示。已執行的 Chromium 操作與上述指令均通過。

## 驗收條件對照

| 驗收條件 | 實測觀察 |
| --- | --- |
| AC1、AC13 | 五個 web 指令通過。測試替身回 404／503 時仍可讀取專案 Pod、顯示用量缺漏說明；注入假的 MetricsProvider 後以當前專案取數並顯示 CPU 與記憶體。 |
| AC18 | Deployments 與 Autoscaling 均顯示 `CPU 60% / 80%`，瀏覽器驗證 `web` 的 HPA 副本數與 min–max。詳細對話框列出 `web-old`、`web-current` 與 `web-0` 至 `web-2`。單測覆蓋 controller UID、五種 HPA 指標、部分 Pod 有用量以及擴縮條件。 |
| AC19 | Chromium 看到 CrashLoopBackOff、ImagePullBackOff 與 Terminating。Pod 詳細對話框只顯示所選 Pod 的事件。單測覆蓋 init 狀態與 sidecar Ready／重啟次數。 |
| AC20 | 600 筆混合時間欄位的事件顯示最新 500 筆，逐列順序與預期相符。Warning 篩選為 125 筆，在區塊內使用滾輪時整頁位置維持。加入事件後無需重新整理，30 秒的檢查期限內出現，原事件的畫面偏移差在 2px 內。 |
| AC21、AC46 | HPA 警告按 Cancel 時沒有 PATCH，確認後可送出。Scale 後 team-a 的 `frontend` 為 2/3，team-b 同名列仍為 2/2。Restart 保留 template，錯誤的 YAML namespace 在送出前被拒，修正後只寫回 team-a。建立對話框未選 namespace 時 Continue 停用。Logs、Terminal 和 alice 的寫入按鈕隔離均由 Chromium 實測。 |
| AC44、AC45 | admin 預設 All namespaces，可依 namespace 篩選、切換分頁保留篩選及回到單一專案。記錄 dev 的 Workloads GET 與 mock WebSocket 訂閱，資源清單都在 dev namespace。單測以非 admins 群組且 SSAR 允許的替身打開全叢集視野；SSAR 失敗時無清單請求，叢集清單回 403 且權限撤銷時降級。 |
| 更新與版面 | 單測驗證跨 namespace 同名 watch 事件、410 relist、拒絕後 30 秒輪詢、空事件篩選的捲動錨點。Chromium 比對 Dark／Light 與 1440px／390px 的頁面對比與水平溢出，並驗證窄版的表格可用鍵盤橫向捲動。已檢視三個分頁及詳細對話框截圖，檔案在 `web/node_modules/.cache/console-screenshots/`。 |

```text
PASS discovered Widget CRUD
PASS 390px layout and contrast in Dark and Light
PASS theme persistence and System changes, admin and dev navigation, keyboard focus, dev exec, and M3 color source scan
PASS 1440px layout and contrast in Dark and Light
PASS scale, logs, terminal, and editor/terminal theme changes
PASS alice isolation
PASS Workloads scope, HPA, ownership, pod reasons, write isolation, and 600-event polling
```

## 範圍與限制

- 全叢集模式載入完整清單。大型叢集的效能與正式 metrics-server、實機 Gateway 和 Kubernetes 叢集未在本輪量測。
- 依核可計畫，Rust 測試與實機 E2E 未執行，本次變更僅涉及前端與前端測試。
- 視野與篩選保留於 Workloads 分頁切換，離開頁面或重整時回到預設。其餘四個分頁留待 task-104。

[核可計畫 v1](../01-planning/opus-plan-task-103.md) · [三關狀態](../03-approval/sign-off.md)
