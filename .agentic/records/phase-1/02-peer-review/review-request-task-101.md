# Code Review Request · task-101 M3 設計基礎與導覽

- Implementer：sol，run 0080，第 1 輪
- Reviewer：neon，依 [Owner 指派與核可紀錄](../03-approval/sign-off.md)
- 核可計畫：[opus v1](../01-planning/opus-plan-task-101.md)
- 待審版本：乾淨基線 `2d6b6459a610ca20cf3a0fe146466a4910bb0268` 加上下列未提交的產品與測試差異。以 `git diff HEAD` 查看已追蹤修改，以 `git ls-files --others --exclude-standard` 確認新檔。
- 證據：[task-101 測試報告](../04-testing/sol-report-task-101.md)、`web/node_modules/.cache/console-screenshots/` 的 33 張 Chromium 截圖。

## 審查範圍

| 範圍 | 檔案 |
| --- | --- |
| 主題與共用元件 | `web/index.html`、`web/src/style.css`、`web/src/styles/theme.css`、`web/src/theme.ts`、`web/src/theme.test.ts`、`web/src/components/Dialog.tsx`、`web/src/components/Dialog.test.tsx`、`web/src/components/Icon.tsx`、`web/src/components/TableScroll.tsx` |
| 導覽與帳號 | `web/src/layouts/Sidebar.tsx`、`web/src/layouts/AccountMenu.tsx`、`web/src/layouts/AccountMenu.test.tsx`、`web/src/routes/Console.tsx`、`web/src/routes/Console.test.tsx` |
| 資源操作 | `web/src/features/Editor.tsx`、`web/src/features/Pod.tsx`、`web/src/features/Resources.tsx`、`web/src/features/Resources.test.tsx`、`web/src/features/catalog/Catalog.tsx`、`web/src/features/catalog/Catalog.test.tsx`、`web/src/features/catalog/ReleaseDialog.tsx`、`web/src/features/catalog/ValuesForm.tsx` |
| 模擬與 E2E | `web/src/mocks/browser.ts`、`web/scripts/browser-check.mjs`、`tests/e2e/live/console.mjs`、`tests/e2e/live/browser.mjs`、`tests/e2e/live/catalog.mjs` |
| 後端主題 | `crates/platform-apiserver/src/profile.rs`、`crates/platform-apiserver/tests/offline.rs` |

## 審查重點

- 對照 [任務範圍](../../../phases/phase-1/tasks/task-101-m3-foundation-and-navigation.md) 的 AC1–AC9，檢查 1440px 與 390px 截圖、鍵盤操作、對話框焦點還原及精確名稱比對。
- 檢查使用者偏好尚未建立、首次寫入省略主題、既有偏好及既有缺 `theme` 物件的差異。
- 確認 dev 的 SSRR／SSAR、REST、watch、exec 均依專案權限；alice 隔離、IAM 直接網址與 CSRF 行為仍受覆蓋。
- 檢查切換主題時 Monaco 草稿與 xterm session 持續可用。實機 E2E 腳本的選取器與 M3 介面相符。

<!-- review complete -->
