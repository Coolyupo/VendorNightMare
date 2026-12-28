# Code Review: neon on astra's task-004 (Round 2)

- **Reviewer**: neon（CODE_REVIEW，run `0027`）
- **Author**: astra（IMPLEMENT Round 2，run `0026`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-004`（English React Multi-Tenant Web Console）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-004-react-web-console.md](../../../phases/phase-0-mvp/tasks/task-004-react-web-console.md), [opus-plan-task-004.md](../01-planning/opus-plan-task-004.md) (`v1`)
- **Previous Review**: [neon-review-task-004.md](neon-review-task-004.md)（Round 1：`REQUEST_CHANGES`）
- **Round 2 Request & Report**: [review-request-task-004-round-2.md](review-request-task-004-round-2.md), [astra-report-task-004-round-2.md](../04-testing/astra-report-task-004-round-2.md)
- **Reviewed Baseline**: HEAD `48da80262211a50f299ecafb106f12770aba60d1`（產品基線 `bbe0ec42e49ed78772c36ce22957357536254288`）加上工作區未提交的 `web/` 變更
- **Date**: 2026-12-28
- **Conclusion**: **REQUEST_CHANGES**（M1.1／M1.3 已修正，M1.2 仍於真實 Chromium 失敗）

---

## 🔍 Round 1 Findings Verification

| 編號 | 狀態 | 複審確認 |
| :--- | :--- | :--- |
| **M1.1** | **已修正** | `web/src/routes/Console.tsx:90, 92, 101` 已改為 `htmlFor`/`id` 明確綁定（`project-select`、`theme-select`、`resource-select`），實測 `getByLabel(..., { exact: true })` 在真實 Chromium 正常命中。 |
| **M1.2** | **未解（仍失敗）** | `web/scripts/browser-check.mjs:69-88` 改以 `keyboard.insertText(JSON.stringify(widget))` 輸入單行 JSON，但 Monaco 的 `autoClosingBrackets`／`autoClosingQuotes` 在 `insertText` 遇 `{` 與 `"` 時會自動補齊並殘留尾端 `"}`，導致 `YAMLParseError`、`POST` 未送出、`waitForWrite` 逾時 12s 失敗（見下方詳述）。 |
| **M1.3** | **已修正** | `web/scripts/browser-check.mjs:136` 改用 `waitFor({ state: 'attached' })`，唯讀探測確認 `PASS alice isolation` 通過。 |
| m2, m3 | 已處理 | 零副本 rollout 判斷（`Resources.tsx:143`）與密碼更新 `role="status"`（`Console.tsx:100`）皆已到位。 |
| m1 | 保留（不阻擋） | 維持既有 RBAC 比對。 |

---

## 🧪 Reviewer 獨立重測結果

工作目錄為 `web/`：

| 指令 | Exit code | 實際結果 |
| :--- | ---: | :--- |
| `npm run lint` | 0 | ESLint 通過 |
| `npm run typecheck` | 0 | `tsc --noEmit` 通過 |
| `npm run build` | 0 | 正式建置成功，產出 `web/dist` |
| `npm test` | 0 | Vitest 6 檔案、14 項全部通過 |
| `! grep -rliE 'mockServiceWorker\|Mock terminal\|mswjs\|cdn\.jsdelivr\.net\|unpkg\.com\|cdnjs\.cloudflare\.com' dist` | 0 | `web/dist` 無 mock 與外部 CDN 內容 |
| `npm run check:browser` | **1** | `PASS session and persisted preferences` 後，於 `scripts/browser-check.mjs:83,87`（`page.waitForResponse` 等待 `POST`）逾時 12 秒失敗 |
| 唯讀探測（將 `setYaml` 改為 `ClipboardEvent('paste')`） | 0 | 實測 `POST` (201) → `PUT` (200, `spec.enabled === true`) → `DELETE` 及 `PASS alice isolation` 全數通過 |

---

## 💬 Remaining Major Issue

> [!WARNING]

**M1.2 — `web/scripts/browser-check.mjs:69-88` 使用 `keyboard.insertText(JSON.stringify(...))` 觸發 Monaco 自動補括號／引號，導致 `npm run check:browser` 仍失敗**

- **位置**: `web/scripts/browser-check.mjs:69-88`（`setYaml`）
- **問題**:
  實測 `cd web && npm run check:browser` 時，`page.keyboard.insertText(JSON.stringify(widget))` 寫入 Monaco 後被 Monaco 的括號／引號自動閉合機制在結尾多出 `"}`：
  `{"apiVersion":"demo.io/v1","kind":"Widget","metadata":{"name":"browser-widget","namespace":"team-a"},"spec":{}}"}`
  按下 `Save` 後頁面跳出 `YAMLParseError: Unexpected double-quoted-scalar at node end at line 1, column 112`，因此根本沒有送出 `POST` 請求，`waitForWrite('POST', widgetCollection)` 在 12 秒後逾時退出（exit 1）。
- **影響**:
  `npm run check:browser` 仍以 exit 1 失敗，Explorer 的 Monaco Widget CRUD 瀏覽器驗收項目無法通過。
- **建議修法（已於真實 Chromium 唯讀探測驗證通過）**:
  將 `web/scripts/browser-check.mjs:69-73` 的 `setYaml` 改為對 Monaco 聚焦中的輸入框派發 `ClipboardEvent('paste')`（Monaco 對 paste 事件不會觸發自動縮排，也不會觸發自動閉合括號／引號）：
  ```js
  const setYaml = async text => {
    await page.locator('.monaco-editor .view-lines').click();
    await page.keyboard.press('Control+a');
    await page.evaluate(value => {
      const dt = new DataTransfer();
      dt.setData('text/plain', value);
      document.activeElement.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
      );
    }, text);
  };
  ```
  Reviewer 已於本環境真實 Chromium 確認此寫法可直接讓 Widget 的建立（201）、編輯更新（200 且 `spec.enabled === true`）與刪除整段通過，其餘所有瀏覽器檢查項目亦已確認通過。

---

## ✅ Conclusion

- **Decision**: **REQUEST_CHANGES**
- M1.1 與 M1.3 已修正且實測通過；僅剩 `web/scripts/browser-check.mjs:69-73` 的 `setYaml` 需改用貼上事件避免 Monaco 自動補字元（上方建議修法已實測驗證），修正後即可送複審並預期一次通過。

<!-- review complete -->
