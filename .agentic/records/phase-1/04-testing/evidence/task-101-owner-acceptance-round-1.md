# Owner Acceptance Evidence · task-101（Round 1）

- **Phase / Task**: `phase-1` / `task-101`（M3 設計基礎與導覽）
- **Owner**: `neon`（run `0083`，代使用者執行 ACCEPT）
- **Date**: `2026-12-31`
- **Acceptance Card**: [cards-task-101.md](../../05-acceptance/cards-task-101.md)（`v1`）
- **Walkthrough**: [walkthrough-task-101.md](../../05-acceptance/walkthrough-task-101.md)
- **Evaluated Baseline**: `2d6b6459a610ca20cf3a0fe146466a4910bb0268` + run `0081` 審查通過工作區差異

---

## 逐條實測紀錄與判定

### 第 1 條：主題偏好（Dark 預設、Light 重整保留、System 即時切換）

- **執行指令／操作**：以隔離 Chromium 情境透過 Playwright 連線本機 Vite mock 伺服器（`./node_modules/.bin/vite --mode mock --host 127.0.0.1 --port 5198`），依序開啟登入頁、以 `admin`/`admin` 登入、至 Settings 切換為 `Light` 後重新整理、再切換為 `System` 並透過 `emulateMedia({ colorScheme: 'dark' | 'light' })` 切換瀏覽器偏好。
- **實際輸出**：
  ```text
  CARD1_PASS loginTheme=dark postLoginTheme=dark reloadTheme=light storedPref={"theme":"light"} sysDark=dark sysLight=light sysSelect=system
  ```
- **判定**：**PASS**（登入頁與未存偏好登入後皆為 `dark` 並顯示 Overview；切換 `light` 並重整後保留 `light` 且 `mock.preference.admin` 記錄 `{"theme":"light"}`；切換 `system` 後隨瀏覽器偏好即時在 `dark`/`light` 間切換且下拉選單維持 `system`。）

### 第 2 條：主導覽、帳號選單與 `dev` 權限隔離

- **執行指令／操作**：於同隔離情境以 `admin` 開啟 `/` 並依序點選主導覽五項與帳號選單五項（驗證對應路徑與 Sign out）；登出後以 `dev`/`dev` 登入檢查 Project 選單、帳號選單與直接造訪 `/admin/users`。
- **實際輸出**：
  ```text
  CARD2_PASS nav=["Overview","Workloads","Traffic","Catalog","Explorer"] adminMenu=["Tenants","Users","Groups","Settings","Sign out"] devProjects=["dev"] devMenu=["Settings","Sign out"] devAdminUsers=Access denied
  ```
- **判定**：**PASS**（主導覽與 `admin` 選單順序完全相符，`/admin/tenants`、`/admin/users`、`/admin/groups`、`/settings` 皆正確開啟，Sign out 回到登入頁；`dev` 僅見 `dev` 專案與 `Settings`／`Sign out`，直連 `/admin/users` 顯示 `Access denied`。）

### 第 3 條：帳號選單純鍵盤操作與焦點還原

- **執行指令／操作**：桌面寬度（1440px）以 `admin` 登入後僅使用鍵盤 `Tab` 聚焦至 `Account: admin` 並讀取計算後外框樣式；按 `Enter` 展開檢查首項焦點，按 `End` + `ArrowUp` 移至 `Settings` 並按 `Enter` 開啟，隨後按 `Space` 重新展開再按 `Escape` 關閉。
- **實際輸出**：
  ```text
  CARD3_PASS focusOutline="3px solid" firstFocused=Tenants settingsFocused=Settings afterSelectFocus="Account: admin" afterEscFocus="Account: admin"
  ```
- **判定**：**PASS**（焦點外框為 `3px solid` 清楚可見，`Enter` 聚焦 `Tenants`、`End`+`ArrowUp` 移至 `Settings` 並開啟，`Space` 展開後按 `Esc` 關閉並將焦點還回帳號按鈕。）

### 第 4 條：刪除確認對話框與禁用瀏覽器原生對話框

- **執行指令／操作**：以 `admin` 進入 Explorer 選擇 `team-a` 與 `widgets.demo.io · v1`，點擊 `sample` 列之 Delete，先填入 `Sample` 檢查 Delete 按鈕狀態與按 `Enter` 行為，再填入 `sample` 並點擊 Delete，同時監聽 Chromium `dialog` 事件計數。
- **實際輸出**：
  ```text
  CARD4_PASS disabledWrong=true stillOpenAfterEnter=true enabledRight=true remainingRows=0 nativeDialogs=0
  ```
- **判定**：**PASS**（輸入 `Sample` 時 Delete 停用且按 `Enter` 對話框不關閉；輸入 `sample` 後可確認並使該列從清單消失，全程零原生瀏覽器對話框。）

### 第 5 條：前端、Rust、離線 E2E、相依／CRD 檢查與 1440px／390px 截圖檢視

- **執行指令與實際輸出**：

| 目錄 | 命令 | Exit Code | 實際輸出摘要 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | `0` | ESLint 無錯誤 |
| `web/` | `npm run typecheck` | `0` | `tsc --noEmit` 無錯誤 |
| `web/` | `npm test` | `0` | 10 個測試檔、32 個測試全部通過 |
| `web/` | `npm run build` | `0` | `vite build` 建置成功（1.30s） |
| `web/` | `npm run check:browser` | `0` | 6 組 Chromium 檢查全數 PASS（`discovered Widget CRUD`、`390px layout and contrast in Dark and Light`、`theme persistence and System changes, admin and dev navigation, keyboard focus, dev exec, and M3 color source scan`、`1440px layout and contrast in Dark and Light`、`scale, logs, terminal, and editor/terminal theme changes`、`alice isolation`） |
| repo 根目錄 | `cargo test --offline --locked --workspace` | `0` | 全部 workspace 單元與離線整合測試通過（含 `profile_defaults_to_dark_only_for_new_preferences`） |
| repo 根目錄 | `tests/e2e/run.sh offline` | `0` | `syntax`、`chart`、`rbac`、`rbac-live`、`guards`、`client` 全部 `exit 0` |
| repo 根目錄 | `cargo run --offline --locked -p platform-api-types --bin crdgen -- --check --helm-out deploy/helm/platform-suite/crds` | `0` | `deploy/crds/` 與 `deploy/helm/platform-suite/crds/` 一致 |
| repo 根目錄 | `git diff --exit-code ff089d69a1e65ce09531d4fab13f64bb407421c9 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml' deploy/` | `0` | 無新增相依套件或部署／CRD 變更 |
| 390px 互動實測 | Chromium 切至 390×844，點選 `Main menu` 並切換 `Workloads` | `0` | `CARD5_390_PASS noOverflow390=true expandedAfterNav=false` |

- **截圖實際檢視**：已實際檢視 `web/node_modules/.cache/console-screenshots/` 之 1440px 與 390px（Dark／Light）截圖（`1440-dark-sign-in.png`、`1440-dark-overview.png`、`1440-light-account-menu.png`、`1440-dark-delete-dialog.png`、`1440-dark-catalog.png`、`390-dark-expanded-navigation.png`、`390-light-workloads.png`、`390-light-delete-dialog.png`），確認字體與背景對比清晰、焦點外框清楚、390px 寬表格於自身容器內水平捲動且無整頁水平溢出、無重疊或未套樣式元件。
- **判定**：**PASS**

---

## 🏁 總結判定

驗收卡 `v1` 共 5 條全數實測通過（**ALL PASS**），核可結案並將任務檔狀態更新為 `CLOSED`。
