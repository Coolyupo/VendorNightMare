# Implementation Plan: opus - task-004 / English React Multi-Tenant Web Console

- **Drafted by**: opus（Planner，run `0020`）
- **Date / Version**: 2026-12-28 / v1
- **Phase / Task**: `phase-0-mvp` / `task-004`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`，§1、§3、§4、§5)
- **Task**: [task-004-react-web-console.md](../../../phases/phase-0-mvp/tasks/task-004-react-web-console.md)
- **Git Baseline**: `bbe0ec4`（`web/` 尚不存在；工作區只有 orchestrator 產生的 `sign-off.md` 變更）
- **取代**: [antigravity-task-004-plan.md](antigravity-task-004-plan.md) (`v3`，保留作歷史)
- **角色**: Implementer `astra` · Reviewer `neon` · Owner `neon`

---

## ⛔ 開工前置條件：npm 套件（需要使用者執行一次）

規劃時實測，sandbox 連不到 `registry.npmjs.org`（403）。本機 npm 快取有 react、vite、vitest、typescript、playwright，但**沒有** react-dom、msw、monaco-editor、xterm、eslint、tailwindcss、TanStack、jsdom、testing-library。沒有這些套件，AC1 的 lint、typecheck、build、test 都無法執行。

請使用者在一般終端機（sandbox 外）執行一次：

```bash
mkdir -p ~/akuma-web-deps && cd ~/akuma-web-deps && npm init -y
npm install react@19 react-dom@19 @tanstack/react-query@5 @tanstack/react-router@1 \
  monaco-editor @xterm/xterm @xterm/addon-fit yaml@2
npm install -D typescript@5.9 vite@8 @vitejs/plugin-react@6 vitest@5 jsdom msw@2 \
  tailwindcss@4 @tailwindcss/vite@4 eslint@9 @eslint/js@9 typescript-eslint@8 \
  eslint-plugin-react-hooks @testing-library/react @testing-library/user-event \
  @testing-library/jest-dom @types/react@19 @types/react-dom@19 @types/node playwright@1.65.2
```

這會填滿 `~/.npm` 快取並留下 `package-lock.json`，Implementer 之後可離線安裝。這組版本在規劃環境無法實際安裝驗證；若 npm 回報 peer 衝突，以 npm 提示的相容版本為準，並在測試報告記錄。

Implementer 的第一步是檢查這個條件。條件不成立就立刻回報 `blocked`，不要改用手寫替代品或跳過檢查。

## 🎯 Goal Summary

建立 `web/`：英文版 React 19 主控台，以 `admin` 與 `alice` 兩個 mock 角色在沒有叢集時完整開發與驗收，並產出 `web/dist` 供 Gateway 提供靜態檔。

不做：OIDC、i18n、Catalog 畫面（`task-005`）、`projects` watch、Networking/Storage/Nodes 精選畫面（由 Generic Explorer 涵蓋）。

## 🔎 對照已完成程式碼後的介面事實

以下以 `task-002`、`task-003` 的實際程式碼為準，前端與 mock 都必須照這些行為實作。

| 主題 | 實際行為與前端做法 |
| :--- | :--- |
| CSRF | 所有 POST/PUT/PATCH/DELETE（含登出、`SelfSubjectAccessReview`）都要帶 `X-CSRF-Token`。Token 來自登入或 `GET /auth/session`，只放記憶體 |
| 錯誤格式 | Gateway 回 `{error}`，Kubernetes 回 `metav1.Status`。API client 統一轉成一種 `ApiError` |
| 登入 | 401 不區分原因；429 可能帶 `Retry-After`，也可能沒有 |
| `me` | PUT 會以 `preference` 整份取代。必須由最新資料合併後送出，不可只送變更欄位 |
| 改密碼 | 改自己（包含 admin）一定要 `currentPassword`；改別人不需要。回應是 `Status` |
| `projects` | Table 欄位為 Name、Tenant、Phase；對象看不到時回 404 |
| `/ws/watch` | 每條連線最多 64 個訂閱；只傳原始物件，**不支援 Table**。上游正常結束會收到 `ERROR` 410，訂閱同時失效 |
| Session 撤銷 | WebSocket 以 close code 1008 關閉 → 清除狀態並回登入頁，不自動重連 |
| `pods/exec` | 只接受 Kubernetes 子協定，優先使用 `v5.channel.k8s.io` |
| 路徑 | `*/proxy` 一律 403；編碼後的 `.`、`/`、`%` 會被拒絕，所以名稱中的 `.` 不可編碼 |
| 部署 | Dockerfile 執行 `npm ci && npm run build` 並取 `web/dist`，因此 lockfile 必須提交；Gateway 對未知路徑回 `index.html` |

另外兩項設計決定：

- **Monaco 必須隨 build 打包**，worker 用 Vite 的 `?worker` 匯入。不可使用預設從 CDN 載入的包裝套件，否則無對外網路的叢集無法編輯 YAML。
- **正式 build 不得含有 mock。** MSW 只在 `--mode mock` 載入，worker 檔放在獨立的 mock public 目錄。

## ✅ 可觀察的驗收條件

- **P1（AC1）**：`npm ci`、lint、typecheck、build、test 全部 exit 0；`dist/` 內找不到 mock 程式或外部 CDN 網址。
- **P2（AC1）**：登入成功進入主控台；401 與 429 顯示對應訊息；登出後回登入頁，且重新整理仍為未登入。專案清單在視窗取得焦點時與每 30 秒重新列表。主題變更經 `PUT me` 儲存，重新載入後仍在，其他偏好未遺失。
- **P3（AC2）**：Explorer 由 discovery 列出內建資源與 `widgets.demo.io`，不寫死資源清單；聚合 discovery 不可用時改用傳統 discovery，結果一致。可用 YAML 建立、修改、刪除 Widget；版本衝突（409）時保留使用者編輯內容並提示。`/openapi/v3` 只在開啟該資源時載入該 group。
- **P4（AC3）**：alice 看不到沒有權限的操作；規則結果為 `incomplete` 時保留操作，由伺服器決定。伺服器回 403 時顯示錯誤，不會假裝成功。Terminal 與 Logs 各自依 `create pods/exec`、`get pods/log` 顯示。
- **P5（AC4）**：Workloads 可 scale、rollout restart、看 rollout 狀態、串流 log、開 terminal。`/ws/watch` 事件會更新清單，410 後自動重新列表並重新訂閱。
- **P6（AC4）**：admin 可管理 Tenants、Users、Groups；alice 看不到 Admin 選單，直接輸入網址也只會看到無權限頁，且只看得到 `team-a`。切換帳號後不殘留前一位使用者的任何快取。

真實 Gateway 與叢集的整合不在本 task 驗證，記為「未執行」，由 `task-007` 補驗（與 `task-002`、`task-003` 的裁示一致）。

## 🛠️ Architecture & Target Files

- `[NEW] web/`（含 `package-lock.json`；`node_modules/`、`dist/` 已被 `.gitignore` 排除）

不改 `docker/**`、`deploy/**`、`crates/**`、根目錄 `index.html` 與 `.gitignore`。mock build 輸出到 `web/node_modules/.cache/`，避免產生未忽略的檔案。

| 路徑（`web/` 下） | 職責 |
| :--- | :--- |
| `package.json`、`vite.config.ts`、`tsconfig*.json`、`eslint.config.js`、`index.html` | 工具設定；dev server 使用 5173，將 `/auth`、`/k8s`、`/ws` 轉到 `localhost:8080` |
| `src/api/` | `client.ts`（CSRF、錯誤、401 處理）、`paths.ts`、`discovery.ts`、`openapi.ts`、`watch.ts`、`exec.ts` |
| `src/auth/` | Session context、登入頁、改密碼 |
| `src/rbac/` | 權限查詢 hook 與 `<Can>` |
| `src/projects/`、`src/preferences/` | 專案切換、`me` 同步 |
| `src/routes/`、`src/layouts/Sidebar.tsx` | 路由註冊與側欄（`task-005` 會在此加入 Catalog） |
| `src/features/{explorer,workloads,admin}/` | 三組功能畫面 |
| `src/components/` | Table、YamlEditor、確認視窗、錯誤顯示 |
| `src/mocks/` | MSW handlers、WebSocket handlers、有狀態的 mock store、兩個角色 |
| `src/**/*.test.ts(x)`、`scripts/browser-check.mjs` | 單元與整合測試；真實瀏覽器檢查 |

`src/features/catalog/` 保留給 `task-005`，本 task 不建立。

技術選擇：TanStack Router 採程式碼定義路由（不產生檔案）、TanStack Query 管理伺服器狀態、其餘狀態用 React context。不加入 Zustand，因為沒有需要它的全域狀態。

## 🔗 Interface & Mock Strategy

**API client 與 session**

- 所有請求走同一個 client，路徑片段逐段編碼。一般請求收到 401 時清除 session 與整個 Query cache，再回登入頁。
- 登入、登出、換帳號時都要清空 Query cache、關閉 watch 與 terminal。

**Discovery**

- 對 `/api` 與 `/apis` 以 `apidiscovery.k8s.io/v2` 請求；回應格式不符或 406 時改讀 `/api/v1`、`/apis` 與各 group。單一 group 失敗時只標示該 group，不影響其他資源。
- Explorer 只列出支援 `list` 的資源，因此 `me` 與 `passwordchanges` 不出現。

**RBAC**

- Namespace 範圍使用 `SelfSubjectRulesReview`，叢集範圍使用 `SelfSubjectAccessReview`，結果快取 60 秒。
- 規則比對需支援 `*`、`resourceNames` 與子資源。查詢失敗或 `incomplete` 時顯示操作，因為這層只負責隱藏 UI，不是安全邊界。

**Watch**

- 單一連線多工。先 list 取得 `resourceVersion` 再訂閱。
- Workloads 直接套用事件。Explorer 使用伺服器 Table，收到事件後最多每秒重新列表一次。
- 收到 410 重新列表再訂閱；403 停止並提示；斷線以指數退避重連（上限 30 秒）；1008 視為登出。

**Logs / Terminal**

- Logs 用 `follow=true` 串流讀取，畫面保留最近 5000 行，離開時中止請求。
- Terminal 實作 v5 通道：0 stdin、1 stdout、2 stderr、3 結束狀態、4 resize、255 關閉通知；協商到 v4 時不送 255。多容器 Pod 可選容器。

**Workloads / Admin**

- Scale 走 `/scale` 子資源；restart 更新 template 的 `kubectl.kubernetes.io/restartedAt` 註解；rollout 狀態由 `status` 與 `observedGeneration` 判斷。
- 建立使用者分兩步：先建 `User`，再送 `passwordchanges`。第二步失敗時明確顯示帳號已建立但尚無密碼，並可重試。
- 刪除需輸入名稱確認。密碼不寫入 log、Query cache 或瀏覽器儲存空間。

**Mock**：handlers 依上表的真實行為回應，包含缺少 CSRF 時回 403、`me` 整份取代、watch 410。mock store 依角色執行權限，讓「UI 隱藏」與「伺服器拒絕」可分開測試。Mock 結果不得寫成實機結果。

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] **前置檢查**：複製 `~/.npm/_cacache` 到 `$TMPDIR/npm-cache`（原快取在 sandbox 內不可寫），複製 `~/akuma-web-deps/package-lock.json` 到 `web/`，再執行 `npm install --offline --cache "$TMPDIR/npm-cache"`。失敗就回報 `blocked`。
2. [ ] 建立工具設定與空白 App，先讓 lint、typecheck、build、test 全部通過。
3. [ ] 完成 mock store、兩個角色與 handlers。
4. [ ] 完成 API client、session、登入登出、專案切換、偏好設定與改密碼。
5. [ ] 完成 discovery、OpenAPI 按需載入、RBAC 與 `<Can>`。
6. [ ] 完成 Explorer：Table、YAML 檢視、建立、更新、刪除、衝突處理。
7. [ ] 完成 watch client、Workloads、Logs、Terminal。
8. [ ] 完成 Admin 畫面與無權限頁。
9. [ ] 完成 `scripts/browser-check.mjs`：在 loopback 提供 mock build，用已安裝的 Playwright Chromium 執行兩個角色的流程，逐條印出結果，任一條失敗即非 0 結束。
10. [ ] 執行全部檢查，寫測試報告與 review request。

依賴順序為 2 → 3 → 4 → 5，其後 6、7、8 可分開進行。

## 🧪 Verification & Rollback Plan

```bash
cd web
npm ci --offline --cache "$TMPDIR/npm-cache"
npm run lint && npm run typecheck && npm run build && npm test
npm run check:browser
```

必要測試：CSRF 標頭、兩種錯誤格式、discovery 降級、規則比對（`*`、`resourceNames`、`incomplete`）、watch 410 與 1008、exec 通道編解碼、`me` 合併、409 保留編輯、使用者建立第二步失敗、換帳號後快取清空，以及 alice 直接開啟 admin 網址。

環境限制：

- `task-002` 的報告顯示 `astra` 的 sandbox 禁止 loopback。`check:browser` 在該環境無法執行時記為「未執行」，由 Reviewer 與 Owner 執行。
- 規劃時已在 sandbox 內以本機的 Chromium（`chromium_headless_shell-1255`，需 `--no-sandbox`）成功開啟 loopback 頁面。Playwright 1.65.2 是否正好對應此版本尚未驗證，不符時以 `executablePath` 指定。
- Monaco 與 xterm 在 jsdom 內無法真正繪製，單元測試只驗證資料流；實際畫面由 `check:browser` 驗證。

**Acceptance Card Draft**：

1. 執行 lint、typecheck、build、test → 全部 exit 0；搜尋 `dist/` 沒有 mock 或 CDN 內容。
2. `check:browser` 的 session 段 → admin 登入、改主題並重新載入後仍保留；登出後重新整理仍在登入頁。
3. Explorer 段 → 出現 `widgets.demo.io`，以 YAML 編輯器建立、修改、刪除 Widget，清單隨之更新。
4. Workloads 段 → 副本數由 2 改為 3 後清單顯示 3；log 持續出現新行；Terminal 輸入指令後顯示輸出。
5. alice 段 → 專案只有 `team-a`，沒有 Admin 選單，開啟 `/admin/users` 顯示無權限頁。

**Rollback**：所有變更都在 `web/`，移除該目錄或還原該次提交即可。

## ⚠️ Known Limitations

- 自動化檢查只對 mock；真實 Gateway 的 cookie、WebSocket 與叢集行為留待 `task-007`。
- 使用 Vite dev server 連接真實 Gateway 時，session cookie 帶 `Secure`，須使用瀏覽器視為安全來源的 `localhost`。

## ❓ Open Decisions for Owner

- npm 前置條件必須由使用者完成。尚未完成時，請先不要進入 IMPLEMENT，否則該階段只會回報 `blocked`。

未獲核可前不得修改產品程式碼。

<!-- planning complete -->
