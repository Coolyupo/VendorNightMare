# Implementation Plan: opus - task-101 M3 設計基礎與導覽

Drafted by: opus（Planner，run 0078）
Date / Version: 2026-12-31 / v1
Phase / Task: phase-1 / task-101
Git Baseline: `ff089d6`（工作區只有 orchestrator 維護的 `sign-off.md` 有變更）
依據：[blueprint](../../../phases/phase-1/phase-1-blueprint.md) 需求 1–8、[spec](../../../phases/phase-1/spec.md) 第 1、2 節、[任務檔](../../../phases/phase-1/tasks/task-101-m3-foundation-and-navigation.md)

---

## 🎯 Goal Summary

全站換成單一組 M3 色彩角色與共用元件，預設 Dark；主導覽改為五項、IAM 與 Settings 移到右上角帳號選單；原生對話框全部移除；模擬模式補上 `dev` 帳號。Overview 與 Traffic 只掛佔位頁，內容由 task-102、task-105 接手。

### 可觀察的驗收條件（編號同任務檔）

- **AC1**：`lint`、`typecheck`、`test`、`build`、`check:browser` 皆 exit 0，相依套件不變。
- **AC2**（因修改 Rust）：`cargo test --offline --locked --workspace` 與 `tests/e2e/run.sh offline` 皆 exit 0。
- **AC3**：`Cargo.toml`、`package.json`、CRD 檔案均無差異。
- **AC4**：未存偏好者在登入頁與登入後皆為 Dark；Light 重新整理後保留；System 隨瀏覽器色彩偏好即時改變。
- **AC5**：Dark／Light 的登入頁、五個主頁面、帳號選單、對話框，自動計算的對比達標；元件原始碼沒有固定色碼。
- **AC6**：1440px／390px 無整頁水平捲軸；390px 可展開導覽並換頁；截圖沒有重疊、截斷或未套樣式的元件。
- **AC7**：`admin` 看到五項導覽與五項選單，每項都能開啟；`dev` 選單只有 Settings、Sign out，直接開 `/admin/users` 顯示 Access denied。
- **AC8**：只用鍵盤可開選單、進入 Settings；Esc 關閉選單後 focus 回到帳號按鈕，focus 可見。
- **AC9**：刪除時名稱錯誤無法確認，正確才刪除；全程沒有原生對話框。

## 🔎 調查結論

基線實測：lint、typecheck、test（7 檔 23 測試）、check:browser 皆 exit 0，此環境的 Chromium 可執行。

| 現況 | 對設計的影響 |
| :-- | :-- |
| `Theme` 的 enum 預設與 CRD schema 預設都是 `system`（`crates/platform-api-types/src/console.rs`）；`profile.rs` 在沒有物件時用 `unwrap_or_default()` | **不改 enum 或 CRD**，否則既有缺 `theme` 的物件會改變意義。只在 `profile.rs` 處理「尚無物件」的情況 |
| 主題只掛在 `.shell`，且 `dialog`、`button`、`table` 沒有 Dark 樣式 | 改掛 `<html data-theme>`，讓登入頁、top layer 對話框與 body 一致 |
| Monaco `defineTheme` 只收 hex；xterm 主題也要實際色值 | token 一律寫成純 hex（不用 `light-dark()`、`color-mix()`），由 JS 讀取後傳入 |
| 現有 `<dialog open>` 是非 modal：沒有 focus 限制、Esc 或背景 inert | 改用 `showModal()` |
| jsdom 31 沒有 `showModal`／`close` | 共用 Dialog 要偵測；不存在時設定／移除 `open` 屬性 |
| Monaco 預設以 Tab 縮排，鍵盤使用者走不到 Save | 啟用 0.53 既有的 `tabFocusMode: true` |
| `prompt` 共三處：`Resources.tsx` 兩處、`Catalog.tsx` 一處；固定色碼除 CSS 外只有 `ReleaseDialog.tsx` 一處 | 全部替換 |
| `tests/e2e/live/{console,browser,catalog}.mjs` 依賴頂層 Sign out 按鈕、主導覽的 IAM 連結與原生 prompt | 同步更新，否則實機 e2e 會壞 |
| 模擬模式沒有 catalog API，Catalog 頁會顯示 `Unknown resource` 錯誤 | 補最小的 catalog 資料，讓五個主頁面都能正常檢查 |

## 🛠️ Architecture & Target Files

前端基礎：
- `[MODIFY] web/index.html`
- `[MODIFY] web/src/style.css`
- `[NEW] web/src/styles/theme.css`
- `[NEW] web/src/theme.ts`
- `[NEW] web/src/theme.test.ts`
- `[NEW] web/src/components/Dialog.tsx`
- `[NEW] web/src/components/Dialog.test.tsx`
- `[NEW] web/src/components/Icon.tsx`
- `[NEW] web/src/components/TableScroll.tsx`

版面與頁面：
- `[MODIFY] web/src/layouts/Sidebar.tsx`
- `[NEW] web/src/layouts/AccountMenu.tsx`
- `[NEW] web/src/layouts/AccountMenu.test.tsx`
- `[MODIFY] web/src/routes/Console.tsx`
- `[MODIFY] web/src/routes/Console.test.tsx`
- `[MODIFY] web/src/features/Editor.tsx`
- `[MODIFY] web/src/features/Pod.tsx`
- `[MODIFY] web/src/features/Resources.tsx`
- `[MODIFY] web/src/features/Resources.test.tsx`
- `[MODIFY] web/src/features/catalog/Catalog.tsx`
- `[MODIFY] web/src/features/catalog/Catalog.test.tsx`
- `[MODIFY] web/src/features/catalog/ReleaseDialog.tsx`
- `[MODIFY] web/src/features/catalog/ValuesForm.tsx`

模擬模式與瀏覽器檢查：
- `[MODIFY] web/src/mocks/browser.ts`
- `[MODIFY] web/scripts/browser-check.mjs`

後端預設主題：
- `[MODIFY] crates/platform-apiserver/src/profile.rs`
- `[MODIFY] crates/platform-apiserver/tests/offline.rs`

實機 e2e 腳本（只同步選取方式，不在此執行實機）：
- `[MODIFY] tests/e2e/live/console.mjs`
- `[MODIFY] tests/e2e/live/browser.mjs`
- `[MODIFY] tests/e2e/live/catalog.mjs`

## 🔗 Interface & Mock Strategy

後續 task 可依賴的介面：

```ts
// theme.ts
type ThemePreference = 'dark' | 'light' | 'system';
type ResolvedTheme = 'dark' | 'light';
function useApplyTheme(preference: ThemePreference): void; // 寫入 <html data-theme>
function useResolvedTheme(): ResolvedTheme;                // Monaco、xterm 訂閱用
function color(role: string): string;                      // 讀 --md-sys-color-<role>，回傳 #rrggbb

// components/Dialog.tsx
Dialog({ title, onClose, dismissible = true, children, actions? })
ConfirmDialog({ title, children, confirmLabel, danger?, requireText?, onConfirm, onClose })
PromptDialog({ title, label, initial, validate, confirmLabel, onConfirm, onClose })
```

- `onConfirm` 可回傳 Promise：執行期間停用按鈕，失敗時對話框留著並以 `role="alert"` 顯示原因，成功才關閉。
- `requireText` 須與輸入完全相同才啟用確認鈕，不 trim、不忽略大小寫；按 Enter 送出也受同一條件限制。
- 色彩角色採 M3 標準命名，另增 `success`、`warning` 及其 container／on-container，供 task-102、task-103 使用。

## 📝 Detailed Step-by-Step Execution Plan

### 1. 主題 token 與樣式

1. [ ] `styles/theme.css` 是唯一可寫色碼的檔案。`:root, [data-theme=dark]` 與 `[data-theme=light]` 各定義完整角色與 `color-scheme`；字級、圓角、層級 token 也放這裡。主要色值如下，已計算過：文字與語意色對所有 surface 最低 4.98:1，outline 最低 3.47:1。

   | 角色 | Dark | Light |
   | :-- | :-- | :-- |
   | primary / on | `#80d5d4` / `#003737` | `#006a6a` / `#ffffff` |
   | primary-container / on | `#004f4f` / `#9cf1f0` | `#9cf1f0` / `#002020` |
   | secondary-container / on | `#324b4b` / `#cce8e7` | `#cce8e7` / `#051f1f` |
   | error / on | `#ffb4ab` / `#690005` | `#ba1a1a` / `#ffffff` |
   | error-container / on | `#93000a` / `#ffdad6` | `#ffdad6` / `#410002` |
   | success；container / on | `#7bda9e`；`#00522b` / `#97f7b7` | `#006d3b`；`#97f7b7` / `#00210e` |
   | warning；container / on | `#f5bf48`；`#5c4300` / `#ffdf9e` | `#755700`；`#ffdf9e` / `#261a00` |
   | surface / on-surface | `#0e1514` / `#dde4e3` | `#f4fbfa` / `#161d1d` |
   | on-surface-variant | `#bec9c8` | `#3f4948` |
   | outline / outline-variant | `#889392` / `#3f4948` | `#6f7979` / `#bec9c8` |
   | surface-container lowest→highest | `#090f0f #161d1d #1a2121 #252b2b #303636` | `#ffffff #eff5f4 #e9efee #e3e9e9 #dde4e3` |

   其餘標準角色（secondary、tertiary、inverse、scrim、shadow）依同一色調補齊。
2. [ ] 重寫 `style.css`：保留 `@import "tailwindcss"`，匯入 `theme.css`，其餘只用 `var(--md-sys-*)`。涵蓋 filled／outlined／text／danger 按鈕、文字欄位、select、card、table、dialog、menu、navigation、alert／status。
3. [ ] 狀態一致：hover、pressed 用同色 state layer；`:focus-visible` 為 3px 外框（與背景至少 3:1，不可被 `overflow` 裁掉）；disabled 一致淡化。支援 `prefers-reduced-motion`。
4. [ ] 字型用 `Roboto, system-ui, sans-serif` 的本機字型堆疊，不下載也不連 CDN。`Icon.tsx` 為少量內嵌 SVG，使用 `currentColor`，裝飾用者加 `aria-hidden`。

### 2. 主題行為

5. [ ] `index.html` 加上 `data-theme="dark"`，避免載入初期閃白。
6. [ ] `theme.ts`：System 以 `matchMedia('(prefers-color-scheme: dark)')` 解析並監聽變更；沒有 `matchMedia` 時視為 Dark；卸載時移除監聽。`color()` 將 `#abc` 正規化為六碼，因為 build 可能縮寫色碼。
7. [ ] `Console.tsx`：登入頁、連線中、`/me` 載入中或失敗時皆為 `dark`；取得偏好後才套用。登出時回到 Dark。Settings 選項顯示 Dark、Light、System（value 維持小寫），預設值由 `system` 改為 `dark`。
8. [ ] `profile.rs`：尚無 `UserPreference` 時，GET 回傳 `theme: dark`；首次 PUT 未帶 `theme` 時以 `dark` 建立。已有物件的讀取與取代行為不變，GET 不寫入任何物件。
9. [ ] `offline.rs` 增加案例：無物件 → `dark` 且未建立物件；首次 PUT 只帶其他欄位 → `dark`；已存的 `light`、`system` 與缺 `theme` 的既有物件 → 分別為 `light`、`system`、`system`。

### 3. 對話框

10. [ ] `Dialog` 以 `showModal()` 開啟，`aria-labelledby` 指向標題。卸載時先 `close()`，再把 focus 還給開啟者；開啟者已不存在時（例如該列已刪除）移到頁面標題。
11. [ ] Esc 由 `keydown` 處理並 `preventDefault()`，再依 `dismissible` 決定是否呼叫 `onClose`；另監聽 `close` 事件，避免瀏覽器自行關閉後 React 狀態不同步。執行中的確認對話框不可用 Esc 關閉。
12. [ ] YAML 編輯器與終端機設 `dismissible={false}`：前者避免誤按遺失編輯，後者的 Esc 必須送進 shell。兩者以 Close 按鈕關閉。
13. [ ] `Resources.tsx`：刪除改用 `ConfirmDialog requireText={name}`；Scale 改用 `PromptDialog`（保留 `/^\d+$/` 檢查）；YAML 與設定密碼改用 `Dialog`。目標物件在開啟時固定，背景更新不可改變刪除或 Scale 的對象。
14. [ ] `Catalog.tsx` 的刪除、`ReleaseDialog.tsx`、`Pod.tsx` 改用共用元件；移除 `ReleaseDialog.tsx` 的固定色碼。保留現有按鈕名稱與欄位 label。只有 placeholder 的密碼欄與 Pod 的 container select 補上可存取名稱。

### 4. 編輯器與終端機

15. [ ] `Editor.tsx`：以色彩角色 `defineTheme`（含 YAML token 顏色），主題改變時只重設主題，**不重建 editor**，以保留未儲存內容。啟用 `tabFocusMode: true`。
16. [ ] `Pod.tsx`：xterm 使用色彩角色與 `minimumContrastRatio: 4.5`。主題改變時只更新 `term.options.theme`，**不可重連 WebSocket**。終端機內按 F6 將 focus 移到 Close，並在畫面註明，因為 Tab 必須留給 shell。

### 5. 導覽與版面

17. [ ] `Sidebar.tsx`：主導覽為 Overview、Workloads、Traffic、Catalog、Explorer，現用項目加 `aria-current="page"`。寬度小於 840px 時收合，由頂部選單鈕（`aria-expanded`、`aria-controls`）展開；換頁、Esc 或點外部後收合。收合時連結不可被 Tab 選到。
18. [ ] `AccountMenu.tsx`：按鈕顯示使用者名稱，可存取名稱為 `Account: <username>`。展開後先顯示名稱，再列 `role="menu"` 的 Tenants、Users、Groups、Settings、Sign out；無 IAM 權限時只有後兩項。
    - Enter、Space、↓ 開啟並移到第一項；↑、↓、Home、End 移動；Enter 執行；Tab 關閉。
    - Esc 或選取後，focus 回到帳號按鈕；點外部只關閉選單，不搶走 focus。
19. [ ] `Console.tsx`：`/` 與 `/overview` 顯示 Overview；`/traffic` 為佔位頁。佔位頁不送出資源清單請求。既有七個網址不變，`/admin/*` 的權限判斷不變。`main.tsx` 的萬用路由已涵蓋新網址，不需修改。
20. [ ] 專案選擇器保留 label `Project`。登入表單的 label 與按鈕名稱不變。
21. [ ] `TableScroll.tsx`：寬表格只在容器內捲動，容器可用鍵盤 focus，並有與外層 region 不同的名稱。套用於 Resources 與 Catalog 的表格。長名稱與錯誤訊息要能換行。

### 6. 模擬模式

22. [ ] `mocks/browser.ts` 加入 `dev`／`dev`、User `dev`、專案 `dev` 與其中的 Pod、Deployment、Widget。`admin` 可見三個專案且 `team-a` 仍排第一；`alice` 只有 `team-a` 唯讀；`dev` 只有 `dev` 專案，但可讀寫與使用終端機。
23. [ ] 權限集中在同一個判斷函式，SSAR、SSRR、REST、watch、exec 都使用它，避免介面顯示與實際權限不一致。
24. [ ] 未存偏好時回傳 `dark`。加入最小的 `catalogtemplates`（一筆）與空的 `catalogreleases`，完整資料由 task-108 補。

### 7. 測試與 e2e 腳本

25. [ ] 單元測試：
    - `theme.test.ts`：三種偏好的解析、System 即時改變、監聽移除。
    - `Dialog.test.tsx`：錯誤名稱（含大小寫與空白差異）無法以點擊或 Enter 確認、失敗時保留並顯示原因、Esc 與 `dismissible`。
    - `AccountMenu.test.tsx`：項目順序、權限差異、鍵盤操作、Esc 還原 focus、點外部關閉。
    - `Console.test.tsx`：保留 alice 的 Access denied 與「不請求 `/users`」斷言，新增 `/` 顯示 Overview。
    - `Catalog.test.tsx`、`Resources.test.tsx`：刪除改由對話框驗證，保留「名稱錯誤時沒有寫入」的保護。
26. [ ] 更新 `browser-check.mjs`，保留既有的 CRUD、Scale、Logs、Terminal、alice 隔離檢查，並加入：
    - 每個頁面監聽 `dialog` 事件，出現任何原生對話框即失敗。
    - AC4 的主題流程，以 `emulateMedia` 切換色彩偏好。
    - AC5 的對比計算：走訪可見文字（含 placeholder）與圖示，合成祖先的半透明背景，依字級套用 4.5 或 3；disabled 元件除外。失敗時列出頁面、主題、文字與比值。計算前先確認有取樣到內容。
    - 原始碼掃描：`theme.css` 以外的 `src` 不可有 hex、`rgb()`、`hsl()`、具名色或 Tailwind 色票 class。避免誤判 `#root`、`$ref: '#/x'` 這類字串。
    - AC6：兩種寬度逐頁檢查 `scrollWidth <= clientWidth`，截圖存到 `web/node_modules/.cache/console-screenshots/`（不進 git）。
    - AC7、AC8、AC9 的 `admin`／`dev`、鍵盤與刪除流程。鍵盤流程要檢查實際 focus 樣式。
    - 互不相依的情境使用各自的 browser context 並行，最多 3 個，整體目標約一分鐘內；不以固定 sleep 等待。
27. [ ] 更新三個 live e2e 腳本：登入完成改等帳號按鈕；IAM 連結與 Sign out 先開選單再操作；`alice` 的檢查須先開啟選單才斷言沒有 IAM 項目；release 刪除改填對話框。

## 🧪 Verification & Rollback Plan

互不相依的檢查放在同一次呼叫並行，各自保留 log 與 exit code：

```bash
# web/：build 與 check:browser 的輸出目錄不同，可以並行
npm run lint & npm run typecheck & npm test & npm run build & npm run check:browser

# 根目錄：前端完成後再執行，避免與 cargo 爭用 CPU
cargo test --offline --locked --workspace & tests/e2e/run.sh offline

# 沒有新增相依、CRD 未變
git diff --exit-code ff089d6 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml' deploy/
```

實際執行時須用 `wait <pid>` 逐一取得 exit code，不可只看最後一個。截圖須由 Implementer 與 Reviewer 實際檢視。live e2e 需要叢集，本 task 不執行，只做語法檢查並在測試報告註明。

### 驗收卡草案 v1

1. 在模擬模式開啟登入頁並以未存偏好的 `admin` 登入 → 皆為 Dark 且顯示 Overview；改 Light 後重新整理 → 仍為 Light；改 System 並切換瀏覽器色彩偏好 → 畫面跟著改變。
2. 以 `admin` 檢視導覽並開啟帳號選單 → 導覽五項、選單五項且順序正確，每項可開啟；改以 `dev` 登入 → 選單只有 Settings、Sign out，直接開 `/admin/users` → Access denied。
3. 只用鍵盤開啟選單並進入 Settings，再開選單按 Esc → 全程看得到 focus，選單關閉且 focus 回到帳號按鈕。
4. 刪除一個 Widget，先輸入錯誤名稱 → 確認鈕不可用；輸入正確名稱 → 該列消失，沒有原生對話框。
5. 執行 `npm run check:browser` 並檢視截圖 → 兩種主題對比達標、沒有固定色碼；1440px 與 390px 無整頁水平捲軸，390px 可展開導覽並換頁，版面沒有重疊或截斷。

**Rollback**：不涉及 CRD 或資料遷移，由 orchestrator 還原本 task 的 commit 即可；已儲存的偏好不受影響。

## ⚠️ 風險與界線

- 已存 Light 的使用者重新整理時，在 `/me` 回應前會短暫看到 Dark。這是登入頁固定 Dark、且偏好只存在伺服器的結果，不另存一份到瀏覽器。
- 不做：Overview 與 Traffic 的內容、Workloads 分頁與視野、Explorer 分組、Catalog 卡片。資源下拉選單中的 API 版本字樣由 task-103、task-105 移除。
- 需要修改 Target Files 以外的檔案時，Implementer 應回報 `blocked`。

## ❓ Open Decisions for User

- Pending questions: None
- 指派依 brief：Implementer `sol`、Reviewer `neon`。

<!-- planning complete -->
