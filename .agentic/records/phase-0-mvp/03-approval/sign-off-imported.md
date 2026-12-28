# User Sign-Off: Phase 0 MVP (Stage 1 — Custom Kubernetes Management Suite)

- **Track**: Phase Track (`phase-0-mvp`)
- **Date**: 2026-12-04
- **Phase Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`)
- **Co-Authors**: Antigravity, Claude, Codex
- **Status**: `IN_PROGRESS`（`task-001`、`task-002` 已結案 `CLOSED`；`task-003`–`task-007` 待審閱核可與指派）

---

## 🚦 Approval Decisions & Three-Gate Status（唯一 checkbox 來源）

| Task ID | Component Name | Assigned Agent | Plan File | Reviewer | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `task-001` | Foundation: Workspace + all 5 crate skeletons, 8 CRDs (`*.akuma.io` + `Session` + CEL) + `crdgen`, `platform-common` (password/identity/CA bootstrapper), Dockerfiles, Helm skeleton, `deploy/dev` | Antigravity (Reviewer: Claude) | [antigravity-task-001-plan.md](../01-planning/antigravity-task-001-plan.md) | **claude** | [x] APPROVED · [x] REVIEWED · [x] USER VERIFIED · **DONE** |
| `task-002` | Rust Aggregated API Server (`projects`, `me`, `passwordchanges`, optional-mTLS probes, user-facing RBAC, `templates/apiserver/`) | Planner: opus · Implementer: astra | [opus-plan-task-002.md](../01-planning/opus-plan-task-002.md) (`v1`) | **neon** [審查通過](../02-peer-review/neon-review-task-002-round-2.md) | [x] APPROVED · [x] REVIEWED · [x] USER VERIFIED · **DONE** |
| `task-003` | Local-Auth & Impersonating Gateway (`Session` CRD, CSRF, `Origin` check, `*/proxy` block, rate limit/audit, WS revocation, `templates/gateway/`) | 待使用者指派 | [antigravity-task-003-plan.md](../01-planning/antigravity-task-003-plan.md) | 待使用者指派 | [ ] APPROVED · [ ] REVIEWED · [ ] USER VERIFIED |
| `task-004` | English React Multi-Tenant Web Console (MSW-first, Dynamic Discovery, RBAC `<Can>`, Generic Explorer, Workloads + Logs/Terminal, Tenants & Users Admin) | 待使用者指派 | [antigravity-task-004-plan.md](../01-planning/antigravity-task-004-plan.md) | 待使用者指派 | [ ] APPROVED · [ ] REVIEWED · [ ] USER VERIFIED |
| `task-005` | Service Catalog (Helm HTTP repo sync, `CatalogRelease` reconciler impersonating `akuma-catalog-deployer` SA, `web/src/features/catalog/**`) | 待使用者指派 | [antigravity-task-005-plan.md](../01-planning/antigravity-task-005-plan.md) | 待使用者指派 | [ ] APPROVED · [ ] REVIEWED · [ ] USER VERIFIED |
| `task-006` | Platform Controller & Admission Policies (Tenant + PSA `baseline` + `akuma-catalog-deployer` SA, User/Group + Session GC + `admin`/`admin` bootstrap, `ValidatingAdmissionPolicy`) | 待使用者指派 | [antigravity-task-006-plan.md](../01-planning/antigravity-task-006-plan.md) | 待使用者指派 | [ ] APPROVED · [ ] REVIEWED · [ ] USER VERIFIED |
| `task-007` | Packaging Preflight, Least-Privilege RBAC Audit & Cross-Role E2E (`kind`/`kubeadm` 1.37 incl. NetworkPolicy & Catalog) | 待使用者指派 | [antigravity-task-007-plan.md](../01-planning/antigravity-task-007-plan.md) | 待使用者指派 | [ ] APPROVED · [ ] REVIEWED · [ ] USER VERIFIED |

- `APPROVED`：使用者明確核可對應 plan 版本且指派執行 Agent。
- `REVIEWED`：另一位未參與該 task 實作的獨立 Reviewer Agent 給出 code review `APPROVED`。
- `USER VERIFIED`：使用者實機驗收完整驗收卡並明確回覆通過。
- 三關皆有依據才在該列 Status 最後加 `· **DONE**`。

---

## ✍️ Decision & Evidence Log（追加，不覆寫歷史）

| 日期 | 類型 / 適用範圍 | 使用者原話或 Reviewer 結論 / 證據連結 | 登記 Agent |
| :--- | :--- | :--- | :--- |
| 2026-12-03 | 建立 `phase-0-mvp` Spec 與 `task-001`–`task-005` Plan v1 | 依使用者 2026-12-03 裁示切換為 `phase-0-mvp` 階段（非 Maintenance Track），更新 `.agentic/config/` 並於 `phases/phase-0-mvp/` 與 `records/phase-0-mvp/` 建檔；待使用者審閱核可與指派，不代表核可實作 | antigravity |
| 2026-12-03 | 使用者設計裁決 / Plan v2 更新（`task-001` 並同步 `spec.md` & `task-002`–`005`） | 使用者回覆：「task-M01 => 1. k8s version: 1.37+；2. 現階段先使用自建 CA bootstrapper；3. 不要叫 platform.io，叫 `*.akuma.io`」。已更新 `spec.md` v2 與 `task-001`–`005` Plan v2；尚未取得核可與指派，三關維持未勾選 | antigravity |
| 2026-12-03 | 使用者補充 `task-001` 分工與測試環境 | 使用者回覆：「補充 task-M01 預計先給 Agy 實作、Claude Review；預計使用 Windows WSL2 環境（待先準備 Rust 環境）；會有實機 K8s 1.37 叢集測試（`kind` 或 `kubeadm`）」。已同步紀錄；待 Rust 環境備妥及正式核可開工前不勾選 `APPROVED`、不修改產品程式碼 | antigravity |
| 2026-12-04 | 使用者設計裁決（Phase 0 範圍、Catalog 引擎、初始管理員帳密、UI 語系） | 使用者回覆：「i still want catalog. but for oidc you are right, it should go to phase-1, now just local user apply. inital admin password just admin/admin」「ui language = now english is ok, will support i18 in maybe phase 2 or 3」；並於選項中選擇 Catalog 引擎「Helm charts」、初始帳密「Plain admin/admin」（不強制首次登入改密碼）。裁決：Service Catalog 保留於 Phase 0（採 Helm charts）；OIDC 移至 Phase 1，Phase 0 僅本地帳號；初始管理員 `admin`/`admin`；UI 先英文，i18n 延至 Phase 2–3。參考 [phase-0-mvp-plan-review.md](../../../Claude%20outputs/phase-0-mvp-plan-review.md)；尚未核可任何 Plan，三關維持未勾選 | claude |
| 2026-12-04 | 納入 Claude 審查更新 Spec & Plans 至 v3，並登記 `task-001` 核可開工 | 使用者回覆：「i let claude to reveiw mvp-plan first, check on .agentic/Claude outputs/phase-0-mvp-plan-review.md. if check done, you can start with task-001. i already prepared rust on wsl2.」已全面納入 C1–C6、S1–S10、D1–D8、4b 與 Section 5 任務重組（採純數字 `task-001`–`task-007` 以完全相容 `acps-status.js`），更新 `spec.md` v3 與全部 Plan v3；依使用者明確授權與先前指派（Antigravity 實作 / Claude 審查）勾選 `task-001` `APPROVED` 開始實作，`task-002`–`task-007` 維持待核可 | antigravity |
| 2026-12-04 | `task-001` 實作完成並提交獨立 Code Review | 完成 workspace、8 種 `*.akuma.io` CRD + `crdgen`、`platform-common`、Dockerfiles、Helm Chart 骨架與 `deploy/dev/`；WSL2 `cargo fmt --check`、`cargo clippy --workspace --all-targets -- -D warnings`、`cargo test --workspace`（18/18 通過）、`crdgen --check` 全數通過。測試報告：[antigravity-task-001-report.md](../04-testing/antigravity-task-001-report.md)；已提交 [task-001-review-request.md](../02-peer-review/task-001-review-request.md) 等待 Claude 審查（`REVIEWED` 維持未勾選） | antigravity |
| 2026-12-04 | `task-001` Round-1 審查 `REQUEST_CHANGES` → 全數修正並提交 Round-2 複審 | Claude Round-1 審查結論 `REQUEST_CHANGES`（[claude-review-on-antigravity-task-001.md](../02-peer-review/claude-review-on-antigravity-task-001.md)，基線已提交 `4817fd1`）。Antigravity 已全數修正 M1、M2、m1–m11 與兩項 nits，覆測通過：WSL2 Rust 23/23 tests + clippy + fmt + `crdgen --check`、Helm `v4.3.2` `lint`/`template`/`install --dry-run=server`、實機 K8s `v1.37.2` `kubectl apply` 零警告與 CEL/pattern/date-time 負向驗證。已更新 [antigravity-task-001-report.md](../04-testing/antigravity-task-001-report.md) 並提交 Round-2 [task-001-review-request.md](../02-peer-review/task-001-review-request.md) 等待 Claude 獨立複審（`REVIEWED` 維持未勾選） | antigravity |
| 2026-12-04 | `task-001` Round-2 Code Review `APPROVED` → 交付驗收卡（`fa64a6b` / card v1） | Claude Round-2 獨立複審給出 **APPROVED**（[claude-review-on-antigravity-task-001-round-2.md](../02-peer-review/claude-review-on-antigravity-task-001-round-2.md)，審查提交 `fa64a6b`，cargo 1.97.0 獨立重測 23/23 通過，0 Major）。依核准結論勾選 `task-001` `REVIEWED` 並交付 [task-001-acceptance-card.md](../05-acceptance/task-001-acceptance-card.md) 與 [walkthrough.md](../05-acceptance/walkthrough.md)；`USER VERIFIED` 維持未勾選，進入 `AWAITING_ACCEPTANCE` | antigravity |
| 2026-12-04 | `task-001` 使用者實機驗收通過 → **DONE / CLOSED**（`fa64a6b` / card v1） | 使用者回覆：「1. 看到的是8+15, 通過；2. ok；3,4 都通過；驗收ok；另外提一個需求是之後的驗收卡 指令幫我弄成好複製的模式」。三關（`APPROVED`、`REVIEWED`、`USER VERIFIED`）齊備，勾選 `USER VERIFIED` 並標記 `**DONE**`、`task-001` 結案；同步更新驗收卡範本與 Agent 指示要求後續驗收卡將指令獨立成好複製的程式碼區塊 | antigravity |
| 2026-12-28 | `task-002` Plan v1 建立（run `0002`，PLAN） | Planner（模型 opus）完成 [opus-plan-task-002.md](../01-planning/opus-plan-task-002.md) `v1`，取代 `antigravity-task-002-plan.md` `v3`。依據：run `0002` brief 的指派（Planner opus、Implementer astra、Reviewer neon，Owner 模型 neon 受使用者委任）與基線 `e5441ba` 的唯讀調查。實機驗收延後與管理員判斷方式兩項待 Owner 於 PLAN_REVIEW 裁示；三關維持未勾選。表格新增 `Reviewer` 欄 | opus |
| 2026-12-28 | `task-002` Plan v1 核可（run `0003`，PLAN_REVIEW） | Owner 模型 neon（受使用者委任）於 run `0003` 審閱並核可 [opus-plan-task-002.md](../01-planning/opus-plan-task-002.md) `v1`。依據：計畫符合 `spec.md` v3 與任務範圍，Target Files（`crates/platform-apiserver/`、`deploy/helm/platform-suite/templates/apiserver/`、`Cargo.lock`）一致且未越界，離線層驗收條件可觀察並可實測。明確裁示兩項開放決定：(1) 同意管理員改他人密碼以 SAR `update users.iam.akuma.io` 判斷，避免 `akuma:self-service` 造成越權；(2) 因目前環境無法連線 K8s 1.37 叢集，同意 AC1/AC2 實機部分在無叢集時記為未執行並延後至 `task-007` 補驗，本 task 仍須完整通過真實 TLS 離線層（P1–P7）驗收。勾選 `task-002` `APPROVED`，核可 Implementer `astra` 開工（Reviewer：`neon`） | neon |
| 2026-12-28 | task-002 IMPLEMENT，run 0004 | Implementer astra 依 plan v1 完成實作，28 項 workspace 測試通過，Helm 與離線 TLS 結果見[測試報告](../04-testing/astra-report-task-002.md)，已建立[獨立審查請求](../02-peer-review/review-request-task-002.md)交由 neon 審查 | astra |
| 2026-12-28 | task-002 IMPLEMENT 第二輪，run 0006 | Implementer astra 修正 M1，29 項 workspace 測試通過，依[第二輪報告](../04-testing/astra-report-task-002-round-2.md)送 neon 複審 | astra |
| 2026-12-28 | task-002 HANDOFF，run 0008 | **Reviewer：neon**，結論 APPROVED，由 Implementer astra 代為登記。依[第二輪複審](../02-peer-review/neon-review-task-002-round-2.md)勾選 REVIEWED，交付[驗收卡 v2](../05-acceptance/cards-task-002.md)與[交接說明](../05-acceptance/walkthrough-task-002.md)。 | astra |
| 2026-12-28 | `task-002` Owner 驗收通過 → **DONE / CLOSED**（run `0009`，ACCEPT） | Owner 模型 neon（受使用者委任）於 run `0009` 逐條實測[驗收卡 v2](../05-acceptance/cards-task-002.md)全部 3 項均通過：(1) `offline-acceptance.sh` 6 組 duplex 整合測試 + 13 筆真實本機 TCP/TLS `mock_server` + `curl` 檢查全數 exit 0；(2) `helm lint` 0 failed 與 `check-chart.py` 驗證通過；(3) `cargo fmt --check`、`cargo clippy --workspace --all-targets --locked --offline -- -D warnings` 與 `cargo test --workspace --locked --offline`（29/29：8+6+15）全數 exit 0。實測證據：[task-002-owner-acceptance-round-2.md](../04-testing/evidence/task-002-owner-acceptance-round-2.md)（實機 K8s 1.37 叢集驗證依 run `0003` 決議記為未執行並延後至 `task-007`）。勾選 `task-002` `USER VERIFIED` 並標記 `**DONE**`、`CLOSED`。 | neon |

---

## 🏁 Final Authorization
- [x] **AUTHORIZED TO PROCEED (Partial)**: `task-001` (v3) authorized for **Antigravity** (Reviewer: **Claude**). `task-002`–`task-007` remain pending user approval & assignment.
- [ ] **PENDING REVISION**: Agents must revise plans based on user feedback.
