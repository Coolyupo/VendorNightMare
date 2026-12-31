# Task task-101: M3 設計基礎與導覽

- **Phase**: `phase-1`
- **Status**: `CLOSED`
- **Spec Reference**: [spec.md](../spec.md)
- **Blueprint Reference**: [phase-1-blueprint.md](../phase-1-blueprint.md)
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Dependencies**: None

---

## 🎯 Scope

涵蓋 blueprint 需求 **1–8** 與相關限制：

1. **全站 Material Design 3（M3）設計系統**：建立統一的 M3 色彩角色、字級、圓角、層級，以及 hover／focus／pressed／disabled 狀態，套用於全站（含登入頁、對話框、編輯器、終端機）。除主題 token 定義外，元件原始碼不得出現固定色碼。
2. **Dark／Light／System 主題與預設值**：登入頁與從未儲存過主題的使用者預設為 Dark；已儲存的偏好照舊生效，重新整理後保留；選擇 System 時隨瀏覽器色彩偏好動態切換。
3. **可及性與對比度**：Dark 與 Light 下一般文字與背景對比至少 4.5:1，大字與圖示至少 3:1；所有操作可用鍵盤完成且具明顯可見的 focus 狀態。
4. **響應式版面**：1440px 與 390px 寬度皆可正常操作，整頁無水平捲軸（寬表格於自身容器內捲動），窄螢幕主導覽可收合與展開。
5. **主導覽與預設路由**：主導覽依序為 Overview、Workloads、Traffic、Catalog、Explorer；登入後與開啟 `/` 顯示 Overview（未實作之新頁面可先掛載佔位頁，由後續 task 接替內容）。
6. **右上角帳號選單**：顯示目前使用者名稱，點開依序列出 Tenants、Users、Groups、Settings、Sign out（並自原有主導覽移除）；無 IAM 管理權限者僅見 Settings 與 Sign out；支援 Esc（關閉並將 focus 還回帳號按鈕）或點選外部關閉。
7. **既有網址相容與權限保護**：`/workloads`、`/catalog`、`/explorer`、`/settings`、`/admin/tenants`、`/admin/users`、`/admin/groups` 維持有效；無權限者直接開啟 `/admin/*` 仍顯示 Access denied。
8. **M3 對話框取代原生對話框**：全站不再使用 `window.prompt`／`window.alert`／`window.confirm`；刪除資源須輸入完整資源名稱才可確認。
9. **模擬模式基礎帳號**：在 `web/` 模擬模式中補齊 `admin`、`alice`、`dev` 三個帳號（密碼與帳號相同，`dev` 僅能使用 `dev` 專案），不新增 npm 或 Rust 相依套件、不載入外部 CDN 資源。

---

## 🔌 Contracts

- 遵守 [spec.md](../spec.md) 第 1 節（M3 主題、導覽與對話框契約）與第 2 節（模擬模式帳號契約）。
- 若調整後端未存 `UserPreference` 時的預設主題，必須維持既有已儲存之 `UserPreference`（`light`／`dark`／`system`）向後相容，並不得破壞既有 `platform-api-types`／`platform-apiserver` 測試。

---

## ✅ Acceptance Criteria

對應 blueprint 驗收條件 **1、4–9**（及修改 Rust 時之驗收條件 **2、3**）：

- **AC1（對應總表 1）**：在 `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser` 全部結束碼 0，且無新增 npm／Rust 相依套件。
- **AC4（對應總表 4）**：以沒有儲存過偏好的帳號開啟登入頁並登入 → 兩者皆為 Dark；改選 Light 並重新整理 → 仍為 Light；選 System → 隨瀏覽器的色彩偏好改變。
- **AC5（對應總表 5）**：在 Dark 與 Light 下，對登入頁、五個主頁面、帳號選單與一個對話框，自動計算可見文字與背景的對比 → 全部符合需求 3（一般文字 ≥ 4.5:1、大字與圖示 ≥ 3:1）；搜尋元件原始碼 → 除主題定義外沒有固定色碼。
- **AC6（對應總表 6）**：分別以 1440px 與 390px 寬開啟登入頁及五個主頁面 → 頁面本身沒有水平捲軸，390px 時可展開導覽並切換頁面；檢視兩種寬度的截圖 → 沒有重疊、截斷或未套用樣式的元件。
- **AC7（對應總表 7）**：以 `admin` 登入 → 顯示 Overview，主導覽依序為五項；點右上角帳號 → 出現 Tenants、Users、Groups、Settings、Sign out，每項都能開啟對應功能。以 `dev` 登入 → 選單只有 Settings 與 Sign out，直接開啟 `/admin/users` → 顯示 Access denied。
- **AC8（對應總表 8）**：只用鍵盤開啟帳號選單、移動到 Settings 並開啟，再開啟選單後按 Esc → 操作成功、focus 可見，Esc 後選單關閉且 focus 回到帳號按鈕。
- **AC9（對應總表 9）**：在模擬模式刪除一個資源並輸入錯誤名稱 → 無法確認；輸入正確名稱 → 刪除成功；全程沒有觸發瀏覽器原生對話框。
