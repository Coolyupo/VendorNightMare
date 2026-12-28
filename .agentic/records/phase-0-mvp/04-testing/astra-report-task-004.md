# task-004 實作測試報告

Implementer astra · run 0024 · 核可 plan v1 · 第一輪

接手 HEAD 為 `48da80262211a50f299ecafb106f12770aba60d1`。沿用 run 0023 留在 `web/` 的 React 主控台、mock、lockfile 與 Playwright 腳本，補齊終端通道與 alice 直達管理頁的測試，修正既有 watch 測試的 lint 錯誤，完成交付驗證。產品變更限 `web/`。

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `npm ci --offline --cache /tmp/npm-cache` | 0 | 在只複製 package.json 與 lockfile 的乾淨暫存目錄查驗，安裝 308 個套件 |
| `npm run lint` | 0 | ESLint 全數通過 |
| `npm run typecheck` | 0 | TypeScript 無錯誤 |
| `npm test` | 0 | Vitest 6 檔案、14 項通過 |
| `npm run build` | 0 | 產出 web/dist，Monaco worker 本機打包。Vite 提示延遲載入的 Editor chunk 超過 500 kB |
| `rg -il 'mockServiceWorker\|Mock terminal\|mswjs\|cdn\.jsdelivr\.net\|unpkg\.com\|cdnjs\.cloudflare\.com' dist` | 1 | 沒有命中。另確認 dist 沒有名稱含 mock 的檔案 |
| `npm run check:browser` | 1 | Vite mock build 成功，Node 在 127.0.0.1 listen 回 EPERM，Playwright 瀏覽器步驟均未執行 |
| `git diff --check` | 0 | 通過 |

npm 指令工作目錄為 `web/`，乾淨安裝檢查除外。Node v24.16.0。Vitest 覆蓋 CSRF、Gateway 與 Kubernetes 錯誤格式、清除跨帳號快取、完整偏好合併、discovery 降級及單一 group 失敗、命名資源與子資源 RBAC、不完整規則、watch 410／403／1008、exec 通道、409 保留 YAML、帳號建立後的密碼重試，以及 alice 直達管理頁遭拒。

瀏覽器內的登入與重載、Monaco Widget CRUD、擴容、串流日誌及 xterm 互動仍待獨立重跑。依 plan v1，真實 Gateway 與 Kubernetes 叢集整合由 task-007 驗證。
