# Owner Acceptance Evidence: task-004 (Round 3)

- **Run ID**: `0033`（ACCEPT）
- **Date**: `2026-12-28`
- **Role / Model**: Owner 模型 `neon`（受使用者委任）
- **Track / Scope / Task**: Phase Track / `phase-0-mvp` / `task-004`（English React Multi-Tenant Web Console）
- **Acceptance Card**: [cards-task-004.md](../../05-acceptance/cards-task-004.md) (`v3`)
- **Walkthrough**: [walkthrough-task-004.md](../../05-acceptance/walkthrough-task-004.md)
- **Reviewed Baseline**: HEAD `48da80262211a50f299ecafb106f12770aba60d1`（產品基線 `bbe0ec42e49ed78772c36ce22957357536254288`）加上第三輪工作區差異
- **Overall Verdict**: **PASS（全部 5 項通過）**

> 註：依核可計畫 `v1` 與交接紀錄，真實 Gateway 與 Kubernetes 1.37 叢集整合標記為「未執行」，留待 `task-007` 實機整合補驗。本次驗收逐條實測驗收卡 `v3` 全部 5 項（含真實 Playwright Chromium 瀏覽器端對端驗證）。

---

## 逐條實測紀錄

### 驗收項 1：Lint、型別檢查、正式建置、Vitest 與 `dist` 產物掃描

- **指令**：
  ```bash
  cd /mnt/g/VendorNightmare/web &&
  npm run lint &&
  npm run typecheck &&
  npm run build &&
  npm test &&
  test -n "$(find dist/assets -name 'editor.worker-*.js' -print -quit)" &&
  ! grep -rliE 'mockServiceWorker|Mock terminal|mswjs|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com' dist
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  > akuma-console@1.0.0 lint
  > eslint src

  > akuma-console@1.0.0 typecheck
  > tsc --noEmit

  > akuma-console@1.0.0 build
  > vite build

  vite v8.4.6 building client environment for production...
  ✓ 922 modules transformed.
  dist/index.html                            0.36 kB │ gzip:   0.27 kB
  dist/assets/editor.worker-CMOdHzDq.js    280.78 kB
  dist/assets/Pod-BrP-ENHg.css               3.93 kB │ gzip:   1.01 kB
  dist/assets/index-BR3LmCHM.css             6.59 kB │ gzip:   2.30 kB
  dist/assets/Editor-CJEeZjoM.css           74.22 kB │ gzip:  11.68 kB
  dist/assets/yaml-EjywKSOw.js               3.88 kB │ gzip:   1.47 kB
  dist/assets/Pod-CcXcbuZ5.js              333.18 kB │ gzip:  83.91 kB
  dist/assets/index-B_WmRlYN.js            437.24 kB │ gzip: 139.63 kB
  dist/assets/Editor-DDC0mZHn.js         2,496.49 kB │ gzip: 639.45 kB
  ✓ built in 1.77s

  > akuma-console@1.0.0 test
  > vitest run

   RUN  v5.1.2 /mnt/g/VendorNightmare/web
   ✓ src/api/exec.test.ts (2 tests) 3ms
   ✓ src/api/watch.test.ts (1 test) 3ms
   ✓ src/api/client.test.ts (7 tests) 10ms
   ✓ src/features/Resources.test.tsx (2 tests) 88ms
   ✓ src/routes/Console.test.tsx (1 test) 90ms
   ✓ src/rbac/Can.test.tsx (1 test) 26ms

   Test Files  6 passed (6)
        Tests  14 passed (14)
     Duration  10.18s
  ```
- **判定**：**PASS**（`eslint`、`tsc --noEmit`、`vite build`、`vitest run` 6 檔 14 項測試皆通過，`dist/assets/editor.worker-CMOdHzDq.js` 存在，且 `dist` 無 mock 或 CDN 字串）。

---

### 驗收項 2–5：真實 Playwright Chromium 瀏覽器端對端驗證

- **指令**：
  ```bash
  cd /mnt/g/VendorNightmare/web && npm run check:browser
  ```
- **Exit Code**：`0`
- **實際輸出**：
  ```text
  > akuma-console@1.0.0 check:browser
  > vite build --mode mock && node scripts/browser-check.mjs

  vite v8.4.6 building client environment for mock...
  ✓ 1159 modules transformed.
  node_modules/.cache/mock-dist/index.html                            0.36 kB │ gzip:   0.27 kB
  node_modules/.cache/mock-dist/assets/editor.worker-CMOdHzDq.js    280.78 kB
  ...
  ✓ built in 2.04s
  PASS session and persisted preferences
  PASS discovered Widget CRUD
  PASS scale, logs, terminal
  PASS alice isolation
  ```
- **逐條判定**：
  - **驗收項 2（登入、偏好與登出流程）**：**PASS** — 輸出 `PASS session and persisted preferences`，並於切換 `alice` 時確認登出與重新登入流程。
  - **驗收項 3（Explorer 的 Widget 操作）**：**PASS** — 輸出 `PASS discovered Widget CRUD`（Discovery 載入 `widgets.demo.io`、Monaco 建立 201、更新 `spec.enabled: true`、刪除移除列）。
  - **驗收項 4（Workloads 擴容、日誌與 Terminal）**：**PASS** — 輸出 `PASS scale, logs, terminal`（副本擴容至 3、Pod 日誌出現 `Request completed`、xterm 執行 `echo sample` 出現獨立 `sample` 行）。
  - **驗收項 5（`alice` 隔離）**：**PASS** — 輸出 `PASS alice isolation`（僅見 `team-a`、側欄無 Users、直連 `/admin/users` 顯示 `Access denied`）。

---

## 未執行項目（已依計畫 `v1` 延後）

- 真實 Gateway 與 Kubernetes 1.37 叢集的 Cookie、WebSocket 與端對端整合：**未執行**（依核可計畫 `v1` 延後至 `task-007` 補驗）。

---

## 結論

驗收卡 `v3` 全部 5 項皆實測通過（0 失敗），產物與 mock 建置均位於 `.gitignore` 範圍內無額外殘留暫存檔。Owner 模型 `neon`（受使用者委任）判定 `task-004` **ACCEPT 通過**，將任務檔狀態更新為 `CLOSED` 並回報 `approve`。
