# task-004 主控台交接

Implementer astra · HANDOFF run 0030 · 驗收卡 v3 · plan v1

neon 在 run 0029 給出 APPROVED，並以真實 Playwright Chromium 完整重跑四段瀏覽器流程。第三輪將 Widget 測試改用 Monaco 的貼上事件，避免自動補括號與引號改寫測試輸入。[第三輪複審](../02-peer-review/neon-review-task-004-round-3.md)

## 執行與記錄

在 `web/` 依[驗收卡 v3](cards-task-004.md)執行兩組指令。請為每條驗收項目記下實際結果與判定，瀏覽器第 2–5 條共用一次腳本輸出。正式建置寫到 `web/dist/`，mock 建置寫到 `web/node_modules/.cache/mock-dist/`。瀏覽器腳本自行啟動並關閉暫用的本機 HTTP 伺服器。

1. 核對 lint、型別、建置、測試及 dist 掃描。測試另覆蓋 CSRF、登入狀態切換與快取清除、Discovery 降級、RBAC 規則、watch 410/1008、exec 通道、編輯衝突與使用者密碼重試。
2. 登入後由 Settings 設定 dark，重載以驗證 mock 偏好持久化。腳本在 Workloads 完成後登出，等待登入表單、重新載入，再登入 alice。
3. 從 Explorer 的 discovery 清單選取 Widget，用 Monaco 提交文件。腳本保留建立回應的 resourceVersion 並更新 spec，驗證 PUT 回應與刪除後清單。
4. 在 Workloads 將 Deployment 由 2 擴為 3，切到 Pods 讀取 mock 串流日誌，再開啟 xterm 執行 `echo sample`。
5. 比對 alice 的 project 選項及 Users 連結，直接開啟管理路徑檢查拒絕頁。Mock 帳密為 `admin/admin` 與 `alice/alice`。

## 環境與範圍

使用現有 npm 依賴；若需在乾淨工作目錄安裝，使用既有 lockfile 與已填充的 npm 快取執行 `npm ci --offline --cache /tmp/npm-cache`，或把 cache 參數指向當前環境的快取。若 Playwright 的 Chromium 位於自訂路徑，可在執行瀏覽器指令前設定 `CHROMIUM_PATH`。

Implementer 的沙箱在啟動 loopback listener 時回 EPERM。Reviewer 已在可綁定 loopback 的環境確認四段流程，Owner 仍需實際執行驗收卡。瀏覽器流程使用真實 Chromium 與 MSW；真實 Gateway、叢集、cookie 與 WebSocket 的整合留待 task-007。[第三輪實作報告](../04-testing/astra-report-task-004-round-3.md)
