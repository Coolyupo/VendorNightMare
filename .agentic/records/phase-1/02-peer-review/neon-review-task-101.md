# Code Review: neon on sol's task-101

> Plan 僅由使用者審閱核可；Agent 之間的 Peer Review 專注於實作與測試完成後的**獨立 Code Review**。

Reviewer: neon
Author: sol
Track / Task: Phase Track / `phase-1` `task-101`（M3 設計基礎與導覽）
Approved task / plan: [task-101-m3-foundation-and-navigation.md](../../../phases/phase-1/tasks/task-101-m3-foundation-and-navigation.md) / [opus-plan-task-101.md](../01-planning/opus-plan-task-101.md)（v1）
Scope: [review-request-task-101.md](review-request-task-101.md)；實際變更 29 個產品與測試檔案，全部位於核可 Target Files 清單內。
Reviewed Git baseline / diff: Base Commit `2d6b6459a610ca20cf3a0fe146466a4910bb0268`（相依與部署比對基線 `ff089d69a1e65ce09531d4fab13f64bb407421c9`），完整檢視 `git diff HEAD`、9 個新增原始碼／測試檔與 Chromium 截圖。
Date: 2026-12-31

---

## 🔍 Review Checklist

- [x] **Independent Review**: Reviewer（neon）未參與 task-101 實作，依指派執行獨立審查。
- [x] **Interface & Plan Match**: 實際變更符合 [spec.md](../../../phases/phase-1/spec.md) 第 1、2 節與 opus plan v1：`styles/theme.css`、`theme.ts`、`Dialog.tsx`、`AccountMenu.tsx`、`Sidebar.tsx`、`Console.tsx`、`Editor.tsx`、`Pod.tsx`、`profile.rs`、模擬模式 `dev` 帳號與實機 E2E 選取器同步皆到位。
- [x] **Module Boundary & Git Hygiene**: `git diff --name-only HEAD` 與 `git ls-files --others --exclude-standard` 核對 29 個檔案與核可 `target_files` 完全一致；`web/package.json`、`Cargo.toml` 與 `deploy/` 皆無差異，`crdgen --check` 通過。
- [x] **Correctness & Security**:
  - `crates/platform-apiserver/src/profile.rs` 僅在尚無 `UserPreference` 物件時預設 `Theme::Dark`（且 GET 不寫入物件），不影響既有 `light`、`system` 或缺 `theme` 欄位物件的向後相容行為。
  - `web/src/mocks/browser.ts` 以單一 `rules`/`allowed` 函式統一控管 SSAR、SSRR、REST、watch 與 exec，`alice`、`dev` 與 `admin` 的專案與管理權限隔離一致。
  - 全站已移除瀏覽器原生 `prompt`/`alert`/`confirm`，刪除確認要求精確名稱比對且鎖定開啟時的目標物件，避免背景刷新導致誤刪。
  - 切換主題時 Monaco 編輯器保留草稿並支援 `tabFocusMode: true`；xterm 終端機不重連 WebSocket，設定 `minimumContrastRatio: 4.5` 並支援 `F6` 移焦至 Close。
- [x] **Testing Evidence**: 已親自重新執行所有前端、Rust、離線 E2E、CRD 與語法檢查，並實際檢視 1440px 與 390px（Dark／Light）截圖。

## 🧪 Independent Verification Run

| 目錄 | 命令 | Exit Code | 結果 |
| --- | --- | --- | --- |
| `web/` | `npm run lint && npm run typecheck && npm test && npm run build && npm run check:browser` | 0 | ESLint、TypeScript、10 檔 32 測試、production build 與 Chromium 瀏覽器驗證（對比、色碼掃描、1440px/390px 版面、主題、導覽、鍵盤、刪除對話框、`dev`/`alice` 隔離、Monaco/xterm 切換主題）全數通過 |
| repo 根目錄 | `cargo test --offline --locked --workspace` | 0 | 全 workspace 70 測試通過（含 `profile_defaults_to_dark_only_for_new_preferences`） |
| repo 根目錄 | `tests/e2e/run.sh offline` | 0 | syntax、chart、rbac、rbac-live、guards、client 全部通過 |
| repo 根目錄 | `cargo run --offline --locked -p platform-api-types --bin crdgen -- --check --helm-out deploy/helm/platform-suite/crds` | 0 | CRD 一致 |
| repo 根目錄 | `git diff --exit-code ff089d69a1e65ce09531d4fab13f64bb407421c9 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock 'crates/*/Cargo.toml' deploy/` | 0 | 無新增相依或部署檔變更 |
| repo 根目錄 | `node --check tests/e2e/live/console.mjs && node --check tests/e2e/live/browser.mjs && node --check tests/e2e/live/catalog.mjs && git diff --check` | 0 | 實機 E2E 腳本語法與 diff 格式通過 |

截圖檢視：已抽檢 `web/node_modules/.cache/console-screenshots/` 中 1440px 與 390px 的 Dark／Light 畫面（登入頁、Overview、Workloads、Traffic、Catalog、Explorer、展開導覽、帳號選單、刪除對話框），確認 M3 層級、圓角、對比與焦點框清晰，無重疊、截斷或整頁水平溢出。

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers

None

### Minor Suggestions / Improvements

- `web/src/components/Dialog.tsx:24-31`：`useLayoutEffect` cleanup 會先呼叫 `dialog.close()`，隨後 `useEffect` cleanup 才移除 `close` 監聽器。依 HTML 規範 `close` 事件為非同步排程，因此實測在 Chromium 運作正常；若未來遇到同步派發 `close` 的環境或 polyfill，在 `closed` handler 中檢查 `dialog.isConnected` 可更保險（目前不影響使用，無需阻擋）。

## 🏁 Verdict

**APPROVED**

本次變更完整達成 AC1–AC9 與 spec 契約，無 Major 問題，可以進入 HANDOFF 階段。

<!-- review complete -->
