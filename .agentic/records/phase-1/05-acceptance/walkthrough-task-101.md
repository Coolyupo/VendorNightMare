# 操作與驗收說明 · task-101 M3 設計基礎與導覽

- Phase 1，Implementer sol，HANDOFF run 0082，2026-12-31
- 驗收卡 v1 對應 `2d6b6459a610ca20cf3a0fe146466a4910bb0268` 加上 run 0081 審查通過的差異。[驗收卡 v1](cards-task-101.md) · [審查結論](../02-peer-review/neon-review-task-101.md)
- 交付內容涵蓋 M3 主題與共用對話框、響應式導覽與帳號選單、Monaco 和 xterm 主題整合，以及模擬帳號權限和新偏好的後端預設值。[核可計畫 v1](../01-planning/opus-plan-task-101.md) · [變更清單](../02-peer-review/review-request-task-101.md) · [測試報告](../04-testing/sol-report-task-101.md)

## 準備

在已有鎖定相依與 Playwright Chromium 的工作區，從 `web/` 執行 `npm run dev:mock`。開啟 Vite 輸出的本機網址，預設為 `http://localhost:5173/`，使用全新的 Chromium 瀏覽器情境。帳號與密碼分別為 `admin`／`admin`、`dev`／`dev`、`alice`／`alice`。模擬服務與離線測試替身足以執行本卡所有步驟。

## 驗收步驟

1. **主題偏好（AC4）**。開啟登入頁，再以 `admin` 登入。兩個畫面皆應為 Dark，登入後應顯示 Overview。從右上角帳號選單進入 Settings，把 Theme 選為 Light，等畫面切換後重新整理。畫面與下拉選項應恢復為 Light，可在該本機網址的開發者工具 Storage 中確認 `mock.preference.admin` 的 `theme` 為 `light`。再選 System，在 Chromium DevTools 的 Rendering 面板依序模擬 `prefers-color-scheme` 的 dark 與 light，兩次都應立即改變配色，下拉選項維持 System。
2. **導覽與帳號隔離（AC7）**。以 `admin` 開啟 `/`，應顯示 Overview。依序點選 Overview、Workloads、Traffic、Catalog、Explorer，確認標題與目的頁相符。點右上角顯示 `admin` 的帳號按鈕，確認選單順序為 Tenants、Users、Groups、Settings、Sign out，逐項操作。前四項依序對應 `/admin/tenants`、`/admin/users`、`/admin/groups`、`/settings`，Sign out 應回到登入頁。以 `dev` 登入後，Project 下拉選單只有 `dev`，帳號選單只顯示 Settings 與 Sign out。直接開啟 `/admin/users` 應顯示 Access denied。驗證完可從帳號選單登出，再以 `admin` 登入進行後續步驟。
3. **帳號選單鍵盤操作（AC8）**。以桌面寬度在 `admin` 工作區使用 Tab，直到右上帳號按鈕出現可見的焦點框。按 Enter 展開並將焦點移至 Tenants，按 End 再按向上鍵應聚焦 Settings。按 Enter，應開啟 Settings 且焦點回到帳號按鈕；按空白鍵重新展開後按 Esc，選單應關閉並把焦點還給帳號按鈕。
4. **刪除確認（AC9）**。以 `admin` 開啟 Explorer，Project 選 `team-a`，Resource 選 `widgets.demo.io · v1`。點 `sample` 資料列的 Delete，頁內應出現 `Delete sample` 對話框。輸入大小寫不同的 `Sample`，Delete 應停用。按 Enter 對話框仍開著，未送出 DELETE 請求。改填 `sample` 後 Delete 應可用。點擊後在同一個模擬頁面等待對話框關閉及該列消失。Mock 資源變更保存在當前頁面記憶體內，完整重整會重新載入初始測試資料。
5. **對比、響應式版面與離線檢查（AC1–AC3、AC5、AC6）**。執行下列指令並記錄實際 exit code，預期各為 0。Chromium 輸出應包含 1440px 與 390px 的 Dark／Light 版面和對比 PASS，以及 M3 色碼掃描 PASS。一般文字門檻為 4.5:1，大字與圖示門檻為 3:1。檢視兩種寬度下的登入、五個主頁面、帳號選單與刪除對話框。文字與控制項應清楚，寬表格可在容器內水平捲動，整頁維持在視窗寬度內。切到 390px，點左上品牌列的 Main menu，再選 Workloads，頁面應切換且導覽收合。比較相依及 CRD 的指令均應 exit 0。

    在 `web/` 執行：

    ```sh
    npm run lint
    npm run typecheck
    npm test
    npm run build
    npm run check:browser
    ```

    在 repo 根目錄執行：

    ```sh
    cargo test --offline --locked --workspace
    tests/e2e/run.sh offline
    cargo run --offline --locked -p platform-api-types --bin crdgen -- --check --helm-out deploy/helm/platform-suite/crds
    git diff --exit-code ff089d69a1e65ce09531d4fab13f64bb407421c9 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml' deploy/
    ```

    Chromium 截圖位於 `web/node_modules/.cache/console-screenshots/`。前端正式版輸出位於 `web/dist/`，模擬版輸出位於 `web/node_modules/.cache/mock-dist/`。這些是本機建置產物。操作結束可停止本次 Vite 程序並關閉隔離的瀏覽器情境。

## 範圍與已知限制

- Overview、Traffic 是本次核可的佔位頁，資料內容分別由 task-102、task-105 接續。
- 已儲存 Light 的使用者重整後會先看到 Dark，收到 `/me` 後才套用偏好。登入畫面正式行為固定為 Dark，Chromium 腳本暫時套用 Light token 量測對比。
- 後端偏好使用既有的 `UserPreference`。測試替身驗證首次 GET 回傳 Dark 且不建立物件、首次 PUT 省略主題時以 Dark 建立，以及既有物件保有原來的主題語意。對真實叢集的 live E2E 腳本在本 task 範圍內完成語法檢查。

## 驗收紀錄

本輪已交接給 Owner，等候 ACCEPT 階段逐卡實測。每條記下執行指令或操作、實際輸出及判定，彙整至 `04-testing/evidence/task-101-owner-acceptance-round-1.md`。[三關狀態](../03-approval/sign-off.md)
