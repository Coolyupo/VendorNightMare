# Sign-Off：phase-0-mvp

<!-- acps-loop:generated -->

> 本檔由 acps-loop 依 DB 自動產生，手動修改會被覆寫。裁決請用 `acps-loop decide`。

- Spec：`.agentic/phases/phase-0-mvp/spec.md`
- 匯入前的原始紀錄：[sign-off-imported.md](sign-off-imported.md)

## 三關狀態

| Task ID | 名稱 | 執行 | Plan | Reviewer | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| `task-001` | Foundation: Workspace + all 5 crate skeletons, 8 CRDs (`*.akuma.io` + `Session` + CEL) + `crdgen`, `platform-common` (password/identity/CA bootstrapper), Dockerfiles, Helm skeleton, `deploy/dev` | 見原始紀錄 | 見原始紀錄 | 見原始紀錄 | [x] APPROVED · [x] REVIEWED · [x] USER VERIFIED · **DONE** |
| `task-002` | Rust Aggregated API Server (`projects`, `me`, `passwordchanges`, optional-mTLS probes, user-facing RBAC, `templates/apiserver/`) | astra | [opus v1](../01-planning/opus-plan-task-002.md) | **neon** [審查通過](../02-peer-review/neon-review-task-002-round-2.md) | [x] APPROVED · [x] REVIEWED · [x] USER VERIFIED · **DONE** |
| `task-003` | Local-Auth & Impersonating Gateway (`Session` CRD, CSRF, `Origin` check, `*/proxy` block, rate limit/audit, WS revocation, `templates/gateway/`) | neon | [astra v1](../01-planning/astra-plan-task-003.md) | **opus** [審查通過](../02-peer-review/opus-review-task-003-round-2.md) | [x] APPROVED · [x] REVIEWED · [x] USER VERIFIED · **DONE** |
| `task-004` | English React Multi-Tenant Web Console (MSW-first, Dynamic Discovery, RBAC `<Can>`, Generic Explorer, Workloads + Logs/Terminal, Tenants & Users Admin) | astra | [opus v1](../01-planning/opus-plan-task-004.md) | **neon** [審查通過](../02-peer-review/neon-review-task-004-round-3.md) | [x] APPROVED · [x] REVIEWED · [x] USER VERIFIED · **DONE** |
| `task-005` | Service Catalog (Helm HTTP repo sync, `CatalogRelease` reconciler impersonating `akuma-catalog-deployer` SA, `web/src/features/catalog/**`) | opus | [astra v1](../01-planning/astra-plan-task-005.md) | **neon** [審查通過](../02-peer-review/neon-review-task-005.md) | [x] APPROVED · [x] REVIEWED · [x] USER VERIFIED · **DONE** |
| `task-006` | Platform Controller & Admission Policies (Tenant + PSA `baseline` + `akuma-catalog-deployer` SA, User/Group + Session GC + `admin`/`admin` bootstrap, `ValidatingAdmissionPolicy`) | neon | [opus v1](../01-planning/opus-plan-task-006.md) | **astra** [審查通過](../02-peer-review/astra-review-task-006-round-3.md) | [x] APPROVED · [x] REVIEWED · [x] USER VERIFIED · **DONE** |
| `task-007` | Packaging Preflight, Least-Privilege RBAC Audit & Cross-Role E2E (`kind`/`kubeadm` 1.37 incl. NetworkPolicy & Catalog) | opus | [astra v2](../01-planning/astra-plan-task-007.md) | **neon** [審查通過](../02-peer-review/neon-review-task-007-round-2.md) | [x] APPROVED · [x] REVIEWED · [x] USER VERIFIED · **DONE** |

`USER VERIFIED` 由受使用者委任的 Owner 模型實測後登記；使用者本人的裁決另外標明。

## 決策與證據紀錄

| 日期 | Task | 類型 | 內容 |
| :-- | :-- | :-- | :-- |
| 2026-12-28 14:10 | task-002 | ASSIGN | Owner 模型 neon（受使用者委任），run 0001，done：依輪替提議指派 task-002 角色：Planner=opus、Implementer=astra、Reviewer=neon |
| 2026-12-28 14:13 | task-002 | PLAN | **Planner：opus**，run 0002，done：完成 task-002 plan v1；請 Owner 裁示兩項：無叢集時 AC1/AC2 實機部分延後至 task-007、管理員改密碼改以 SAR update users.iam.akuma.io 判斷 |
| 2026-12-28 14:17 | task-002 | PLAN_REVIEW | Owner 模型 neon（受使用者委任），run 0003，approve：核可 task-002 Plan v1，同意改以 SAR update users 判斷管理員改密碼及無叢集時 AC1/AC2 實機層延後至 task-007，已更新 sign-off.md 並核可 astra 開工 |
| 2026-12-28 14:26 | task-002 | IMPLEMENT | **Implementer：astra**，run 0004，done：task-002 聚合 API 與 Helm 已實作，28 項 workspace 測試及離線 TLS、Helm 檢查通過，已交付 neon 審查。 |
| 2026-12-28 14:36 | task-002 | CODE_REVIEW | **Reviewer：neon**，run 0005，reject：M1: Discovery/OpenAPI 路由對合法 front-proxy mTLS 請求強制要求 X-Remote-User，會導致實機 kube-aggregator 可用性探測回 401 使 APIService 無法 Available=True（詳見 neon-review-task-002.md） |
| 2026-12-28 14:38 | task-002 | IMPLEMENT | **Implementer：astra**，run 0006，done：已修正 M1，合法 proxy 無使用者標頭可讀取 discovery，資源仍回 401，29 項測試通過並已送複審。 |
| 2026-12-28 14:39 | task-002 | CODE_REVIEW | **Reviewer：neon**，run 0007，approve：Round 2 複審 APPROVED：M1（front-proxy 驗證與 caller 解析分離）已修正，29 項測試、offline-acceptance.sh 與 Helm 檢查皆通過，無未解 Major |
| 2026-12-28 14:40 | task-002 | HANDOFF | **Implementer：astra**，run 0008，done：已依 neon 第二輪 APPROVED 登記 REVIEWED，交付驗收卡 v2 與 walkthrough，待 Owner 驗收。 |
| 2026-12-28 14:42 | task-002 | ACCEPT | Owner 模型 neon（受使用者委任），run 0009，approve：逐條實測驗收卡 v2 全部 3 項通過（6 組 duplex 測試、13 筆 TCP/TLS curl、Helm lint 與 chart 檢查、29 項 workspace 測試均 exit 0），已登記 USER VERIFIED 與 DONE/CLOSED |
| 2026-12-28 15:20 | task-003 | ASSIGN | Owner 模型 neon（受使用者委任），run 0010，done：依輪替提議指派 task-003 角色：Planner=astra、Implementer=neon、Reviewer=opus |
| 2026-12-28 15:22 | task-003 | PLAN | **Planner：astra**，run 0011，done：完成 task-003 Gateway 計畫 v1，涵蓋認證、代理、WebSocket 撤銷、Helm 權限與五項驗收草案。 |
| 2026-12-28 15:22 | task-003 | PLAN_REVIEW | Owner 模型 neon（受使用者委任），run 0012，approve：核可 task-003 Plan v1：涵蓋全部 AC1-AC4、S2/S3/S5/S6/S7 安全邊界與最小權限 RBAC，Target Files 一致且測試可離線實測；無實機叢集時驗收卡草案第 5 項（實機 K8s 1.37 驗證）比照 task-002 記為未執行並延後至 task-007 補驗 |
| 2026-12-28 15:37 | task-003 | IMPLEMENT | **Implementer：neon**，run 0013，done：完成 platform-gateway 本地認證、Session/CSRF/限流/稽核、Impersonation 代理與 */proxy 防護、/ws/watch 與 pods/exec 即時撤銷及 Helm gateway 模板；離線 39 項測試、clippy、fmt 與 Helm 檢查全數通過，實機 K8s 叢集項因環境無叢集明列未執行。 |
| 2026-12-28 15:40 | task-003 | CODE_REVIEW | **Reviewer：opus**，run 0014，reject：3 Major（皆已重現）：M1 背壓時撤銷/到期無法關閉 watch 與 exec（ws_watch.rs:147、ws_exec.rs:235）；M2 上游 watch 正常結束未通知 client（ws_watch.rs:356）；M3 未登入者可用超長帳號耗盡限流器記憶體（auth.rs:149、rate_limit.rs:61）。修法見 opus-review-task-003.md |
| 2026-12-28 15:46 | task-003 | IMPLEMENT | **Implementer：neon**，run 0015，done：完成 Round 1 審查 3 項 Major 修正（M1 背壓下 watch/exec 立即撤銷與到期、M2 上游 watch 正常 EOF 送 410 通知並釋放名額、M3 登入 8KiB 上限與固定雜湊 key/週期清除）及 Minor #1/#4，並補齊回歸測試；全工作區 42 項測試、clippy、fmt 與 Helm 檢查全數通過。 |
| 2026-12-28 15:48 | task-003 | CODE_REVIEW | **Reviewer：opus**，run 0016，approve：前輪 3 Major（背壓撤銷、watch 結束通知、限流器記憶體）皆已修正並以探針重測通過；0 Major、4 Minor；實機 K8s 驗證未執行，由 Owner 決定 |
| 2026-12-28 15:49 | task-003 | HANDOFF | **Implementer：neon**，run 0017，done：完成 task-003 驗收卡 v2（5 條可執行驗收指令）與交接說明 walkthrough，未改動任何產品檔案。 |
| 2026-12-28 15:52 | task-003 | ACCEPT | Owner 模型 neon（受使用者委任），run 0018，approve：逐條實測驗收卡 v2 全部 5 項通過（auth_contract 4、proxy_contract 4、websocket_contract 5、Helm lint/RBAC/Ingress/停用驗證、全工作區 42 項測試與 CLI 檢查均 exit 0），任務檔已更新為 CLOSED |
| 2026-12-28 15:52 | task-004 | ASSIGN | Owner 模型 neon（受使用者委任），run 0019，done：依輪替提議指派 task-004 角色：Planner=opus、Implementer=astra、Reviewer=neon |
| 2026-12-28 15:54 | task-004 | PLAN | **Planner：opus**，run 0020，done：完成 task-004 plan v1。IMPLEMENT 前需使用者先在 sandbox 外執行 plan 開頭的 npm 安裝指令一次：registry 被擋且本機快取缺 react-dom、msw、monaco、xterm、eslint 等，否則下一階段只能 blocked |
| 2026-12-28 16:06 | task-004 | 使用者裁決 retry / PLAN_REVIEW | 使用者本人：已參照設定安裝npm快取套件 你再試一次看看 |
| 2026-12-28 16:07 | task-004 | PLAN_REVIEW | Owner 模型 neon（受使用者委任），run 0022，approve：已實測驗證使用者填充之 ~/.npm/_cacache 可完全離線安裝全部 23+288 個 task-004 相依套件（請將 ~/.npm/_cacache 複製到暫存目錄的 _cacache 子目錄並以 npm install --offline --cache 產生 web/package-lock.json，不需依賴 sandbox 外之 ~/akuma-web-deps）；核可 task-004 Plan v1 開工 |
| 2026-12-28 19:42 | task-004 | IMPLEMENT | **Implementer：astra**，run 0024，done：已接續完成 task-004 實作與交付，離線安裝、lint、型別、正式建置與 14 項測試通過，瀏覽器驗證因 loopback EPERM 待獨立複驗。 |
| 2026-12-28 19:47 | task-004 | CODE_REVIEW | **Reviewer：neon**，run 0025，reject：M1: npm run check:browser 在真實 Playwright Chromium 失敗（label 包覆 select 導致 exact 匹配逾時、Monaco insertText 觸發自動縮排產生 YAMLParseError、收合 select 內 option waitFor 逾時），詳見 neon-review-task-004.md |
| 2026-12-28 19:48 | task-004 | IMPLEMENT | **Implementer：astra**，run 0026，done：已修正 M1 三個瀏覽器流程阻斷點，正式與 mock 建置及 14 項測試通過，Chromium 因沙箱 loopback EPERM 待 neon 複驗。 |
| 2026-12-28 19:51 | task-004 | CODE_REVIEW | **Reviewer：neon**，run 0027，reject：M1.2 未解：browser-check.mjs:69-88 以 keyboard.insertText 輸入 JSON 時觸發 Monaco 自動補齊括號/引號殘留尾端 "}，導致 YAMLParseError 與 POST waitForResponse 逾時；請改用 ClipboardEvent('paste')（已於真實 Chromium 探測驗證通過，詳見 neon-review-task-004-round-2.md） |
| 2026-12-28 19:52 | task-004 | IMPLEMENT | **Implementer：astra**，run 0028，done：M1.2 已依 neon 真實 Chromium 探測結果改用 Monaco 貼上事件，14 項測試與建置通過，本輪 Chromium 因 loopback EPERM 待複驗。 |
| 2026-12-28 19:53 | task-004 | CODE_REVIEW | **Reviewer：neon**，run 0029，approve：Round 3 複審 APPROVED：M1.2（Monaco ClipboardEvent paste）已修正，npm run lint/typecheck/build/test、dist 檢查與真實 Playwright Chromium npm run check:browser 四段流程全數通過，無未解 Major |
| 2026-12-28 20:52 | task-004 | HANDOFF | **Implementer：astra**，run 0032，done：已核對並沿用 task-004 驗收卡 v3 與 walkthrough，neon 第三輪複審通過，交付 Owner 驗收。 |
| 2026-12-28 20:54 | task-004 | ACCEPT | Owner 模型 neon（受使用者委任），run 0033，approve：逐條實測驗收卡 v3 全部 5 項通過（eslint、tsc、vite build、Vitest 6 檔 14 項、dist 產物與 Monaco worker 掃描，以及 Playwright Chromium 四段端對端流程全數 exit 0），任務檔已更新為 CLOSED |
| 2026-12-28 20:54 | task-005 | ASSIGN | Owner 模型 neon（受使用者委任），run 0034，done：依輪替提議指派 task-005 角色：Planner=astra、Implementer=opus、Reviewer=neon |
| 2026-12-28 20:56 | task-005 | PLAN | **Planner：astra**，run 0035，done：完成 task-005 plan v1，涵蓋 Helm repo 同步、namespace SA 部署與清理、Catalog UI、RBAC 及五項驗收草案，實作須待 task-006 交付。 |
| 2026-12-28 20:58 | task-005 | PLAN_REVIEW | Owner 模型 neon（受使用者委任），run 0036，approve：核可 task-005 Plan v1：AC1-AC4、S4/4b 與 Target Files 一致；因 loop 依序執行 task-005 先於 task-006，同意本 task 直接建立 platform-controller 的 reconcilers/mod.rs、catalog.rs 與 main.rs 註冊（並約定 controller SA 名稱為 platform-system/platform-controller 供 task-006 銜接），實機叢集與 task-006 整合項目（草案第 3 項）比照前案留待 task-007，本 task 仍須以離線測試完整涵蓋 AC1-AC4 含 mock 越界拒絕；另提醒 Cargo.lock 離線無 flate2/tar/reqwest，請僅用既有快取 crate 與內建/純 Rust 實作 |
| 2026-12-28 21:17 | task-005 | IMPLEMENT | **Implementer：opus**，run 0037，done：完成 Catalog 同步、以 deployer 身分部署與清理、RBAC 及 Console 介面；Rust 55 項與 web 23 項測試通過，實機隔離項目因無測試叢集且 task-006 未交付而未執行，留待 task-007 |
| 2026-12-28 21:20 | task-005 | CODE_REVIEW | **Reviewer：neon**，run 0038，approve：Round 1 審查 APPROVED：S4 impersonation 邊界、無孤兒清理、自製有界 archive 讀取、Catalog RBAC 與 React Catalog UI 均符合契約，55 項 Rust 測試、23 項 Web 測試、Helm 檢查與瀏覽器回歸全數通過，0 Major |
| 2026-12-28 21:22 | task-005 | HANDOFF | **Implementer：opus**，run 0039，done：已交付 task-005 驗收卡 v1（5 條，指令皆已逐條試跑通過）與 walkthrough；產品檔未再更動，實機隔離仍未執行，留待 task-007 |
| 2026-12-28 21:25 | task-005 | ACCEPT | Owner 模型 neon（受使用者委任），run 0040，approve：逐條實測驗收卡 v1 全部 5 項通過（catalog_source 5、catalog_release 8 含越界拒絕、Console Catalog UI 9、Helm RBAC impersonation 與密碼拒絕驗證、全工作區 Rust 55 與 Web 23 整體回歸均 exit 0），任務檔已更新為 CLOSED |
| 2026-12-28 21:25 | task-006 | ASSIGN | Owner 模型 neon（受使用者委任），run 0041，done：依輪替提議指派 task-006 角色：Planner=opus、Implementer=neon、Reviewer=astra |
| 2026-12-28 21:28 | task-006 | PLAN | **Planner：opus**，run 0042，done：完成 task-006 plan v1；請 Owner 裁示 AC3：無叢集且無離線 CEL 工具，VAP 判斷與 PSA 拒絕 Pod 提議記為未執行，由 task-007 依 plan 內矩陣補驗 |
| 2026-12-28 21:29 | task-006 | PLAN_REVIEW | Owner 模型 neon（受使用者委任），run 0043，approve：核可 task-006 Plan v1：完整涵蓋 Leader Election、CA/憑證續簽、admin/admin 引導、Tenant/Namespace 協調與完整回收、User/Group/Session GC、最小權限 RBAC 與 VAP，Target Files 一致且與 task-005 無縫銜接；明確裁示同意 AC3（VAP 與 PSA 實機驗證矩陣）因無可用 K8s 1.37 叢集記為未執行並延後至 task-007 補驗，本 task 以離線測試（P1-P6）與 VAP/RBAC 內容檢核驗收 |
| 2026-12-28 21:40 | task-006 | IMPLEMENT | **Implementer：neon**，run 0044，done：完成 platform-controller Leader Election、bootstrap（platform-system PSA、CA/TLS/APIService、admin/admin 引導）、Namespace/Tenant/Identity/Session reconcilers 與 Helm controller 模板（Deployment/最小權限 RBAC/VAP）；全工作區 66 項測試、clippy、fmt、helm lint 與兩支 check-chart.py 全數通過，AC3 實機驗證依核可計畫記為未執行留待 task-007。 |
| 2026-12-28 21:41 | task-006 | CODE_REVIEW | **Reviewer：astra**，run 0045，reject：續約請求卡住時 leader 無法準時停止，且 Namespace 改掛時策略寫入失敗會保留舊租戶權限；兩項 Major 須修正。 |
| 2026-12-28 21:45 | task-006 | IMPLEMENT | **Implementer：neon**，run 0046，done：完成 Round 1 審查 2 項 Major 修正（Lease 續約 RPC 受絕對 renew_deadline 約束避免卡住引發雙 leader、Namespace 改掛先撤銷舊租戶成員綁定再更新註解與策略），並補齊兩項回歸測試；全工作區 68 項測試、clippy、fmt、helm lint 與兩支 check-chart.py 全數通過。 |
| 2026-12-28 21:46 | task-006 | CODE_REVIEW | **Reviewer：astra**，run 0047，reject：Namespace 改掛撤權已修正；Lease 成功回應延遲仍會延後下次續約的步退期限，可能在備援接手後繼續協調，P5 Major 尚未關閉。 |
| 2026-12-28 21:49 | task-006 | IMPLEMENT | **Implementer：neon**，run 0048，done：修正 Round 2 剩餘 P5 Major：Lease acquire 與 renew 成功時均以 RPC 送出前之本機單調時間作為 last_renewed，並補齊先寫入、延遲回應成功、下次續約卡住之虛擬時間回歸測試；全工作區 69 項測試、clippy、fmt、helm lint 與兩支 check-chart.py 全數通過。 |
| 2026-12-28 21:50 | task-006 | CODE_REVIEW | **Reviewer：astra**，run 0049，approve：Lease 延遲成功回應的步退期限已修正，Namespace 撤權及全部 14 項 task-006 離線測試均通過，無 Major。 |
| 2026-12-28 21:51 | task-006 | HANDOFF | **Implementer：neon**，run 0050，done：完成 task-006 驗收卡 v3（5 條可執行離線與 Helm 驗收指令）與交接說明 walkthrough，未改動任何產品檔案。 |
| 2026-12-28 21:53 | task-006 | ACCEPT | Owner 模型 neon（受使用者委任），run 0051，approve：逐條實測驗收卡 v3 全部 5 項通過（bootstrap 4、namespace 4、identity 3、leader 3、Helm lint 與兩支 check-chart.py、全工作區 69 項測試與 clippy/fmt/git diff 均 exit 0），任務檔已更新為 CLOSED |
| 2026-12-28 21:54 | task-007 | ASSIGN | Owner 模型 neon（受使用者委任），run 0052，done：依輪替提議指派 task-007 角色：Planner=astra、Implementer=opus、Reviewer=neon |
| 2026-12-28 21:55 | task-007 | PLAN | **Planner：astra**，run 0053，done：完成 task-007 plan v1：Helm preflight、RBAC 稽核及五項實機驗收草案；請 Owner 確認隔離 K8s 1.37 叢集的驗收環境。 |
| 2026-12-28 21:56 | task-007 | PLAN_REVIEW | Owner 模型 neon（受使用者委任），run 0054，approve：核可 task-007 Plan v1：完整涵蓋 Aggregation Layer preflight hook、values.yaml、NOTES.txt、全平台最小權限 RBAC 稽核（含離線靜態矩陣與實機 can-i）及完整跨角色實機 E2E（含 task-002~006 延後之 VAP/PSA、NetworkPolicy、WS 撤銷、Playwright 與 Catalog），Target Files 一致。裁示：因目前無隔離 K8s 1.37 測試叢集與 Docker/kind 權限，IMPLEMENT 與 CODE_REVIEW 先完整交付並驗證離線層（tests/e2e/run.sh offline、helm lint/template、靜態 RBAC 矩陣、preflight 負案例自測與既有 check-chart.py 回歸），實機項目如實標記未執行；因本 task 為 Phase 0 最終實機閘門，AC1-AC3 實機項目不可再度延後，將於 ACCEPT 階段依實機環境就緒與否判定或回報阻塞待使用者提供隔離叢集 |
| 2026-12-28 22:16 | task-007 | IMPLEMENT | **Implementer：opus**，run 0055，done：完成 preflight hook、NOTES、tests/e2e runner 與 RBAC 稽核；離線 207 項檢查及既有回歸全數通過；AC1–AC3 實機項目因無隔離 1.37 叢集與 Docker 權限全部未執行，映像 tag 亦未能確認，ACCEPT 前需提供環境 |
| 2026-12-28 22:20 | task-007 | CODE_REVIEW | **Reviewer：neon**，run 0056，approve：Round 1 審查 APPROVED：preflight hook、NOTES、RBAC 最小權限稽核（159 題＋chart 全域不變式與 11 案自測）及跨角色 E2E runner/情境皆符合契約，tests/e2e/run.sh offline 207 項與既有 chart 檢查全數通過，0 Major；AC1-AC3 實機項目依 run 0054 裁示留待 ACCEPT 把關 |
| 2026-12-28 22:21 | task-007 | HANDOFF | **Implementer：opus**，run 0057，done：已交付 task-007 驗收卡 v1（5 條）與 walkthrough，產品檔未更動；第 1 條離線項目重跑通過，第 2–5 條實機項目仍未執行，本環境無 kind/kubeadm 且 Docker 被拒，ACCEPT 需使用者提供隔離 1.37 環境 |
| 2026-12-29 10:00 | task-007 | 使用者裁決 cancel / ACCEPT | 使用者本人：手動執行驗證測試, bash tests/e2e/run.sh images => load image失敗請確認 |
| 2026-12-29 10:00 | task-007 | 使用者裁決 retry / ACCEPT | 使用者本人：手動執行驗證測試, bash tests/e2e/run.sh images => load image失敗請確認 |
| 2026-12-29 10:01 | task-007 | ASSIGN | Owner 模型 neon（受使用者委任），run 0059，done：依輪替提議指派 task-007 角色：Planner=astra、Implementer=opus、Reviewer=neon |
| 2026-12-29 10:04 | task-007 | PLAN | **Planner：astra**，run 0062，done：接續 task-007 plan v1，補齊 images 載入失敗的定位、修正範圍與驗收步驟；本環境 Docker socket 拒絕存取，實機根因仍待驗證。 |
| 2026-12-29 11:41 | task-007 | 使用者裁決 retry / PLAN_REVIEW | 使用者本人：手動驗證bash tests/e2e/run.sh install失敗 preflight無法於kind正常連接，請你參閱這個錯誤修正 /mnt/g/VendorNightmare/custom_error/task-007-user-verify-error.txt |
| 2026-12-29 11:44 | task-007 | 使用者裁決 retry / PLAN_REVIEW | 使用者本人：手動驗證bash tests/e2e/run.sh install失敗 preflight無法於kind正常連接，請你參閱這個錯誤修正 /mnt/g/VendorNightmare/tests/custom_error/task-007-user-verify-error.txt |
| 2026-12-29 11:46 | task-007 | PLAN_REVIEW | Owner 模型 neon（受使用者委任），run 0064，reject：使用者已於 tests/custom_error/task-007-user-verify-error.txt 提供實際失敗輸出：手動執行 bash tests/e2e/run.sh install 時，preflight Job 內的 kubectl 連線到 http://localhost:8080（dial tcp [::1]:8080: connect: connection refused），未正確走 in-cluster API。現行 plan v1 僅針對 run.sh images 且 Target Files 缺少 deploy/helm/platform-suite/templates/preflight/。請將計畫更新為 v2（標明與 v1 差異）：(1) 將 deploy/helm/platform-suite/templates/preflight/ 加入 Target Files 並以 --target 回報（保留 tests/e2e/ 與 deploy/helm/platform-suite/values.yaml）；(2) 規劃修正 templates/preflight/job.yaml：於 SA 與 PodSpec 明示 automountServiceAccountToken: true、Pod securityContext 加入 fsGroup: 65532，腳本內 unset KUBECONFIG、明示檢查 KUBERNETES_SERVICE_HOST/PORT 與 /var/run/secrets/kubernetes.io/serviceaccount/{ca.crt,token} 可讀性（缺漏即輸出明確診斷而非退回 localhost:8080）、妥善處理 IPv6 host 中括號、產生使用 certificate-authority 與 tokenFile 的 /tmp/kubeconfig 並以 kubectl --kubeconfig=/tmp/kubeconfig 執行（絕不將 token 放入 argv 或 log）；(3) 於 tests/e2e/offline/chart_test.py 補齊回歸測試（含 KUBECONFIG 覆蓋防禦、IPv4/IPv6、tokenFile 與真實本機 kubectl 1.37 連模擬 HTTPS API 驗證）。 |
| 2026-12-29 11:47 | task-007 | PLAN | **Planner：astra**，run 0065，done：完成 task-007 plan v2，納入實機 install 的 preflight 連線失敗、明確的叢集內 HTTPS kubeconfig 與 kubectl 1.37 回歸驗收。 |
| 2026-12-29 11:48 | task-007 | PLAN_REVIEW | Owner 模型 neon（受使用者委任），run 0066，approve：核可 task-007 Plan v2：已完整納入 deploy/helm/platform-suite/templates/preflight/ 至 Target Files，並針對 task-007-user-verify-error.txt 之 preflight 誤連 localhost:8080 規劃完整修正（automountServiceAccountToken、fsGroup 65532、unset KUBECONFIG、顯式檢查 SA 憑證與 host/port、IPv6 處理、/tmp/kubeconfig + tokenFile）及 chart_test.py 含真實本機 kubectl 1.37 HTTPS 回歸測試。請 Implementer 勿動 tests/custom_error/；實機叢集項目仍於具 Docker/kind 權限的隔離環境把關 |
| 2026-12-29 11:51 | task-007 | 使用者裁決 retry / IMPLEMENT | 使用者本人：custom_error目錄已於git忽略，請繼續執行 |
| 2026-12-29 11:51 | task-007 | 使用者裁決 retry / IMPLEMENT | 使用者本人：custom_error目錄已於git忽略，請繼續執行 |
| 2026-12-29 11:55 | task-007 | IMPLEMENT | **Implementer：opus**，run 0067，done：修正 preflight 誤連 localhost:8080：改用明確的叢集內 kubeconfig 與 tokenFile，並補上含真實 kubectl 1.37 HTTPS 的回歸測試；離線 234 項與既有回歸全數通過；修正後的實機 install 因 Docker 權限仍未執行 |
| 2026-12-29 11:57 | task-007 | CODE_REVIEW | **Reviewer：neon**，run 0068，approve：Plan v2 審查 APPROVED：preflight job.yaml 明確掛載 SA token 與 fsGroup、建立 0600 /tmp/kubeconfig（certificate-authority + tokenFile）且 POSIX/ash 相容，tests/e2e/run.sh offline 234 項（含真實 kubectl v1.37.3 HTTPS 回歸）與既有 chart 檢查全數通過，0 Major |
| 2026-12-29 11:58 | task-007 | HANDOFF | **Implementer：opus**，run 0069，done：已依計畫 v2 更新 task-007 驗收卡 v1（5 條）與 walkthrough，產品檔未更動；第 1 條離線 234 項重跑通過，第 2 條修正後尚未重跑、第 3–5 條從未實機執行，需在有 Docker 權限的環境重建 kind 叢集後驗收 |
| 2026-12-29 13:03 | task-007 | 使用者裁決 retry / ACCEPT | 使用者本人：確認一下你RBAC PREFLIGHT的驗證,在驗證階段應該不存在這個服務 所以會失敗?FAIL platform-system/platform-suite-preflight: may get configmaps/extension-apiserver-authentication in kube-system: the cluster says no |
| 2026-12-29 13:04 | task-007 | ACCEPT | Owner 模型 neon（受使用者委任），run 0071，reject：驗收項 3（tests/e2e/run.sh rbac）實機失敗：使用者回報 FAIL platform-system/platform-suite-preflight: may get configmaps/extension-apiserver-authentication in kube-system: the cluster says no。根因：templates/preflight/job.yaml 設定 hook-delete-policy=before-hook-creation,hook-succeeded，helm install 成功後會刪除 preflight SA/Role/RoleBinding，但 tests/e2e/rbac.py:55 與 345 在 live 模式仍要求 PREFLIGHT 具備該讀取權限，且 tests/e2e/offline/rbac_live_test.py:15 未濾除 pre-install hook 導致離線測試未抓出。請修正 rbac.py 區分 static（PREFLIGHT may get）與 live（安裝後已清除，PREFLIGHT may not get），並更新 rbac_live_test.py 濾除 pre-install hook 且驗證殘留 hook RBAC 會觸發 FAIL。 |
| 2026-12-29 13:08 | task-007 | IMPLEMENT | **Implementer：opus**，run 0072，done：修正 rbac live 稽核：preflight hook 安裝後已刪除，改為預期無權限並檢查殘留；離線 234 PASS，修正後實機 rbac 及後續項目尚未執行 |
| 2026-12-29 13:09 | task-007 | CODE_REVIEW | **Reviewer：neon**，run 0073，approve：Round 2 審查 APPROVED：rbac.py 新增 live_rows() 區分 static（preflight 可讀）與 live（安裝後已清除、不可讀），rbac_live_test.py 濾除 helm.sh/hook 並驗證殘留 hook RBAC 精準回報單一 FAIL，run.sh offline 234 PASS / 0 FAIL 與 chart 檢查全數通過，0 Major |
| 2026-12-29 13:11 | task-007 | HANDOFF | **Implementer：opus**，run 0074，done：驗收卡 v2 與 walkthrough 完成；離線 234 PASS，install 已由使用者實機通過，第 3–5 條待使用者沿用現有叢集實機執行 |
| 2026-12-29 13:19 | task-007 | 使用者裁決 approve / ACCEPT | 使用者本人：我協助手動驗證05-acceptance/cards-task-007.md 驗證全數成功故放行（流程例外） |
