# 驗收卡 v1 · task-101 M3 設計基礎與導覽

- 交付版本為 `2d6b6459a610ca20cf3a0fe146466a4910bb0268` 加上 run 0081 審查通過的工作區差異。
- 在 `web/` 執行 `npm run dev:mock`，用全新的 Chromium 瀏覽器情境開啟 Vite 顯示的本機網址。模擬帳號的密碼與帳號相同。完整步驟及指令見 [walkthrough](walkthrough-task-101.md)。

1. 開啟登入頁並以 `admin` 登入，依序驗證 Light 重整與 System 即時切換 → 登入頁與首次登入後皆為 Dark，登入後顯示 Overview。Light 重整後仍生效，System 隨 Chromium 偏好切換。
2. 依序開啟主導覽及 `admin` 帳號選單的各項功能，再登出並以 `dev` 登入後直接造訪 `/admin/users` → 主導覽依序為 Overview、Workloads、Traffic、Catalog、Explorer，admin 選單依序為 Tenants、Users、Groups、Settings、Sign out。dev 只看到 `dev` 專案，選單只有 Settings 與 Sign out，管理網址顯示 Access denied。
3. 只用鍵盤展開帳號選單、移到 Settings 並開啟，再次展開選單並按 Esc → 操作期間有可見焦點，Settings 可以開啟，Esc 關閉選單並把焦點移回帳號按鈕。
4. 在模擬的 `team-a` 專案刪除 Widget `sample`，依序輸入 `Sample` 並按 Enter，再輸入 `sample` 並按 Delete → 第一個輸入時按鈕停用且資料列保留，正確確認後資料列從當前模擬清單消失。全程使用頁內對話框。
5. 執行 walkthrough 列出的前端、Rust、離線 E2E 與相依／CRD 檢查，並檢視 Chromium 截圖 → 各指令 exit 0，兩種主題對比達標，元件色彩掃描通過，相依及 CRD 比對無差異。1440px 與 390px 均無整頁水平捲軸，窄版可展開導覽並換頁，寬表格在容器內捲動。

Owner 實測後以條次記錄操作、觀察結果與判定。例如「第 4 條通過，輸入 `Sample` 時 Delete 停用，輸入 `sample` 後資料列消失」。
