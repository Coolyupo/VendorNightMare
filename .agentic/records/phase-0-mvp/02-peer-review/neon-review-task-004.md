# Code Review: neon on astra's task-004 (Round 1)

- **Reviewer**: neon（CODE_REVIEW，run `0025`）
- **Author**: astra（IMPLEMENT，run `0024`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-004`（English React Multi-Tenant Web Console）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-004-react-web-console.md](../../../phases/phase-0-mvp/tasks/task-004-react-web-console.md), [opus-plan-task-004.md](../01-planning/opus-plan-task-004.md) (`v1`)
- **Review Request & Report**: [review-request-task-004.md](review-request-task-004.md), [astra-report-task-004.md](../04-testing/astra-report-task-004.md)
- **Reviewed Baseline**: HEAD `48da80262211a50f299ecafb106f12770aba60d1`（產品基線 `bbe0ec42e49ed78772c36ce22957357536254288`）加上工作區未提交的 `web/` 變更
- **Date**: 2026-12-28
- **Conclusion**: **REQUEST_CHANGES**（1 Major，3 Minor）

---

## 🔍 Review Checklist

- [x] **Independent Review**: `neon` 未參與 `task-004` 實作，由指派擔任 Reviewer。
- [x] **Target Files & Build Boundary**: 產品變更嚴格限於 `web/`（未建 `web/src/features/catalog/**`，未動 `docker/**`、`deploy/**`、`crates/**`、根目錄 `index.html` 與 `.gitignore`）。`web/dist` 確認無 MSW／mock 檔案與外部 CDN 網址，Monaco worker 已本機打包。
- [x] **API / Gateway / Security Contract**: 所有非 GET 請求（含 `/auth/logout`、SSRR/SSAR、`PUT me`、`POST passwordchanges`）皆附記憶體內 `X-CSRF-Token`；401 與 WS close `1008` 會清空 session、Query cache 並關閉 watch／terminal；`segment()` 保留 `.` 並擋下 `.` / `..` / `/` / `%`；`me` 先 GET 合併再 PUT；`projects` 不啟動 watch；`pods/exec` 實作 v5 通道且僅於協商 `v5.channel.k8s.io` 送出 `255,0`；純英文 UI。
- [ ] **Browser Verification (`npm run check:browser`)**: 實際於 Playwright Chromium 執行 `npm run check:browser` 失敗（**M1**），包含 `<label>` 包覆 `<select>` 導致 `getByLabel(..., { exact: true })` 失敗、Monaco 自動縮排導致 `insertText` 送出非法 YAML、以及 `<option>` 預設 hidden 導致 `waitFor()` 逾時。

### Reviewer 獨立重測結果

工作目錄為 `web/`：

| 指令 | Exit code | 實際結果 |
| :--- | ---: | :--- |
| `npm run lint` | 0 | ESLint 通過 |
| `npm run typecheck` | 0 | `tsc --noEmit` 通過 |
| `npm run build` | 0 | 產出 `web/dist`（Monaco worker 本機打包） |
| `npm test` | 0 | Vitest 6 檔案、14 項全部通過 |
| `! grep -rliE 'mockServiceWorker\|Mock terminal\|mswjs\|cdn\.jsdelivr\.net\|unpkg\.com\|cdnjs\.cloudflare\.com' web/dist` | 0 | `web/dist` 無 mock 與外部 CDN 內容 |
| `npm run check:browser` | **1** | `PASS session and persisted preferences` 後於 `scripts/browser-check.mjs:68` 逾時失敗（見 **M1**）；另以唯讀探測確認共 3 處失敗點，同時確認 Scale、Logs、Terminal 畫面互動正常 |

未執行：真實 Gateway 與 Kubernetes 1.37 叢集整合（依 plan v1 延至 `task-007`）。

---

## 💬 Detailed Findings

### Major Issues（阻擋通過）

> [!WARNING]

**M1 — `npm run check:browser` 在真實 Playwright Chromium 執行失敗（3 處阻斷點），瀏覽器驗收流程無法通過**

- **位置**:
  1. `web/src/routes/Console.tsx:90, 99` 與 `web/scripts/browser-check.mjs:68, 99, 106, 124`
  2. `web/scripts/browser-check.mjs:72-81`
  3. `web/scripts/browser-check.mjs:123`
- **問題**:
  實測 `cd web && npm run check:browser`（啟動真實 HTTP loopback + Playwright Chromium）依序暴露 3 個失敗：
  1. **`getByLabel('Resource', { exact: true })` / `getByLabel('Project', { exact: true })` 逾時 12 秒**：`Console.tsx` 將 `<select>` 直接包在 `<label>Resource <select>...</select></label>` 與 `<label>Project <select>...</select></label>` 中，沒有 `htmlFor`/`id`。依瀏覽器可存取名稱計算規則，`<label>` 內所有 `<option>` 文字會併入標籤文字，造成 `{ exact: true }` 永遠匹配不到。
  2. **Monaco YAML `keyboard.insertText` 觸發自動縮排導致 `YAMLParseError`**：`browser-check.mjs:72-79` 以 `keyboard.insertText` 輸入多行已縮排的 YAML 時，Monaco 會在換行後自動加上縮排，實際寫入編輯器的內容變成 `metadata:\n  name: browser-widget\n    namespace: team-a\n    spec: {}`，點擊 `Save` 後頁面顯示 `YAMLParseError: Nested mappings are not allowed in compact mappings`，Widget 無法建立，導致第 84 行等待 `browser-widget` 逾時。
  3. **`getByRole('option', { name: 'team-a', exact: true }).waitFor()` 逾時**：收合狀態的 `<select>` 內 `<option>` 在 Chromium 中屬 `hidden`，預設 `waitFor()`（要求 `visible`）會持續重試直到逾時（`locator resolved to hidden <option>team-a</option>`）。
- **實際影響**:
  `opus-plan-task-004.md` 與驗收卡草案第 2–5 條均以 `npm run check:browser` 驗證瀏覽器端登入、偏好持久化、Monaco Widget CRUD、Workloads Scale/Logs/Terminal 與 alice 隔離；目前該指令實際執行以 exit 1 失敗，無法完成驗收且會在 `ACCEPT` 階段直接不通過。另外第 1 點也使 `<select>` 在輔助技術（ARIA accessible name）中的標籤名稱混入所有選項文字。
- **建議修法**:
  1. 在 `web/src/routes/Console.tsx:90, 99`（以及 `Settings` 的 Theme `<select>`）改用明確的 `htmlFor`/`id` 綁定（例如 `<label htmlFor="project-select">Project</label><select id="project-select" ...>`、`<label htmlFor="resource-select">Resource</label><select id="resource-select" ...>`），讓 `<select>` 的可存取名稱精確為 `Project` / `Resource`，`getByLabel(..., { exact: true })` 即可正常命中。
  2. 在 `web/scripts/browser-check.mjs:72-81` 修正 Monaco 輸入方式，避免觸發重複縮排：例如改輸入合法的單行流式 YAML（`{apiVersion: demo.io/v1, kind: Widget, metadata: {name: browser-widget, namespace: team-a}, spec: {}}`），或透過 `Editor`／clipboard 貼上不經自動縮排的文字，並確認 `YAML` 編輯更新（第 87-91 行 `extra: true` 亦不受自動縮排破壞）與刪除流程都能完整通過。
  3. 在 `web/scripts/browser-check.mjs:123` 將 `option` 的 `waitFor()` 改為 `waitFor({ state: 'attached' })`，或等待 `#project-select` 的值成為 `'team-a'`。

---

### Minor Suggestions（不阻擋通過）

> [!NOTE]

- **m1 — RBAC 規則比對支援 `<resource>/*` 萬用子資源**
  - **位置**: `web/src/rbac/Can.tsx:14`
  - **說明**: `matches()` 目前比對 `[resource, '*', ...(a.subresource ? ['*/' + a.subresource] : [])]`，若叢集 RBAC 規則寫成 `pods/*`，目前無法匹配 `pods/log` 或 `pods/exec`；可補入 `a.resource + '/*'`。
- **m2 — Deployment 副本為 0 時的 rollout 狀態顯示**
  - **位置**: `web/src/features/Resources.tsx:143`
  - **說明**: 副本數縮為 `0` 時，Kubernetes `status.updatedReplicas` / `status.availableReplicas` 可能省略為 `undefined`，目前 `undefined === 0` 會顯示 `Progressing 0`；改以 `?? 0` 處理會更準確。
- **m3 — Settings 密碼更新成功訊息與錯誤共用 `role="alert"` 樣式**
  - **位置**: `web/src/routes/Console.tsx:100`
  - **說明**: 修改密碼成功後呼叫 `error('Password updated')` 會以紅色錯誤樣式呈現，建議改用獨立提示狀態或 `role="status"` 區分成功與錯誤。

---

## ✅ Conclusion

- **Decision**: **REQUEST_CHANGES**
- 應用程式本體（API client、CSRF、Discovery、RBAC、Explorer、Workloads、Logs、Terminal、Admin 與 production dist）設計精簡且符合契約，但 **M1** 導致 `npm run check:browser` 在真實 Chromium 環境無法通過。請修正 M1 的 3 處問題後重跑檢查並送複審（若 Implementer 沙箱無法開 loopback，請修正後交由 Reviewer 實測確認）。

<!-- review complete -->
