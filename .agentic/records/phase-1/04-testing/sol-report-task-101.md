# 測試報告 · task-101 M3 設計基礎與導覽

- Implementer：sol，run 0080，IMPLEMENT 第 1 輪
- 日期：2026-12-31
- 核可計畫：[opus v1](../01-planning/opus-plan-task-101.md)
- 接手基線：`2d6b6459a610ca20cf3a0fe146466a4910bb0268`，工作區乾淨。brief 基線 `ff089d69a1e65ce09531d4fab13f64bb407421c9` 用於相依與部署檔比對。
- 以 `git diff --name-only HEAD` 與 `git ls-files --others --exclude-standard` 核對，29 個產品與測試檔案全部在核可清單內。另交付本報告及 review request。檔案清單見 [review request](../02-peer-review/review-request-task-101.md)。

## 執行結果

| 執行目錄 | 命令 | Exit code | 實測結果 |
| --- | --- | --- | --- |
| `web` | `npm run lint` | 0 | ESLint 通過 |
| `web` | `npm run typecheck` | 0 | TypeScript 通過 |
| `web` | `npm test` | 0 | 10 個測試檔、32 個測試通過 |
| `web` | `npm run build` | 0 | 正式版 bundle 建置完成 |
| `web` | `npm run check:browser` | 0 | Chromium 以三個獨立的模擬情境執行主題、版面、導航、帳號隔離與資源操作 |
| repo 根目錄 | `cargo test --offline --locked --workspace` | 0 | 70 個測試通過，含首次偏好讀取與寫入、已存主題、既有缺省欄位 |
| repo 根目錄 | `tests/e2e/run.sh offline` | 0 | syntax、chart、RBAC、RBAC live audit 的測試替身、guards 與 client 均通過 |
| repo 根目錄 | `cargo run --offline --locked -p platform-api-types --bin crdgen -- --check --helm-out deploy/helm/platform-suite/crds` | 0 | 兩處 CRD 檔案均與重新產生的內容相符 |
| repo 根目錄 | `git diff --exit-code ff089d6 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml' deploy/` | 0 | 相依、鎖檔、部署與 CRD 無差異 |
| repo 根目錄 | `node --check tests/e2e/live/console.mjs && node --check tests/e2e/live/browser.mjs && node --check tests/e2e/live/catalog.mjs` | 0 | 三個實機腳本語法通過 |
| repo 根目錄 | `git diff --check` | 0 | 差異格式檢查通過 |

## 瀏覽器驗證

- AC4：登入表單與未曾儲存偏好的使用者為 Dark，Light 重整後保留，System 會即時隨 Chromium 色彩偏好切換。登出回到 Dark。Light 登入表單的對比以測試暫時套用 Light token 量測。
- AC5、AC6：登入頁、五個主頁面、帳號選單及刪除對話框已在 Dark／Light 下量測可見文字、可見 placeholder 與圖示。1440px 和 390px 均無整頁水平溢出。檢視兩種寬度、兩種主題的截圖後修正窄表格欄寬，並確認寬表格可在獨立容器內以方向鍵橫向捲動。33 張截圖在 `web/node_modules/.cache/console-screenshots/`。介面來源通過固定色值掃描。
- AC7、AC8：確認 admin 導覽與選單順序、既有三個管理頁面、鍵盤展開選單、進入 Settings、Tab 續接頁面順序、Esc 視覺焦點與返回帳號按鈕。390px 導覽可展開，切換頁面、Esc 與點外部均可收合。dev 的專案只有 `dev` 並可開啟終端機，直接造訪 `/admin/users` 顯示 Access denied。alice 僅能讀取 `team-a`。
- AC9：Widget 名稱不符時確認鈕停用，Enter 未送出刪除。名稱正確才刪除。瀏覽器測試全程未觸發原生對話框。Catalog 單元測試也檢查錯誤名稱無寫入。
- Widget 建立與更新、Scale、Logs、Terminal 均通過。Monaco 變更主題後保留 YAML 草稿，Tab 可離開編輯器。終端機切主題後保留輸入到一半的指令，F6 可將焦點移至 Close。

```text
PASS discovered Widget CRUD
PASS 390px layout and contrast in Dark and Light
PASS theme persistence and System changes, admin and dev navigation, keyboard focus, dev exec, and M3 color source scan
PASS 1440px layout and contrast in Dark and Light
PASS scale, logs, terminal, and editor/terminal theme changes
PASS alice isolation
```

## 範圍與已知限制

- Overview 與 Traffic 是本 task 核可的佔位頁。已存 Light 偏好的工作區重整時，/me 回應前會短暫套用 Dark。
- Vite 回報 Monaco chunk 超過 500 kB。jsdom 回報未實作 `window.scrollTo()`。兩項指令均 exit 0，瀏覽器流程由 Chromium 驗證。
- 正式叢集的 live E2E 依計畫只做語法檢查。瀏覽器流程使用模擬資料，後端與離線 E2E 使用測試替身。

三關與驗收狀態見 [sign-off](../03-approval/sign-off.md)。
