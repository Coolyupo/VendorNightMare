# Task task-004：English React Multi-Tenant Web Console

- **Phase**: `phase-0-mvp`
- **Status**: `CLOSED`（2026-12-28 結案 — `APPROVED` + `neon` Round-3 `REVIEWED` + Owner 模型 `neon`（受使用者委任）run `0033` 實測驗收卡 `v3` 全部 5 項通過 `USER VERIFIED`；真實 Gateway 與叢集整合依 plan `v1` 延後至 `task-007`）
- **Assigned Agent**: `astra`（Planner：`opus`）
- **Reviewer Agent**: `neon`（不得參與本 task 實作）
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [opus-plan-task-004.md](../../../records/phase-0-mvp/01-planning/opus-plan-task-004.md) (`v1`；取代 [antigravity-task-004-plan.md](../../../records/phase-0-mvp/01-planning/antigravity-task-004-plan.md) `v3`)
- **Sign-Off Reference**: [sign-off.md](../../../records/phase-0-mvp/03-approval/sign-off.md)
- **Target Files**:
  - `[NEW] web/**`（React 19 + TypeScript + Vite + Tailwind + Monaco + `xterm.js` + MSW + Vitest；保留 `web/src/features/catalog/**` 給 `task-005`）
- **Dependencies**: 無前置檔案依賴（核可後即可依 `spec.md` v3 以 MSW 並行開發；實機整合依賴 `task-001`–`003`、`006`）

---

## 🎯 Acceptance Criteria

- **AC1**：純英文 UI（i18n 延至 Phase 2–3），`npm run lint && npm run typecheck && npm run build && npm test` 全數通過；支援本地登入/登出、專案切換（定時/聚焦重新列表 `projects`，無 `watch` — **C4**）與 `me` 偏好設定同步。
- **AC2**：透過 Dynamic API Discovery（`apidiscovery.k8s.io/v2` + 降級）與按需 `/openapi/v3` 載入，Generic Resource Explorer（Monaco YAML + `as=Table`）可管理全部內建資源與任意第三方 CRD。
- **AC3**：RBAC `<Can>` 引擎對 namespace 範圍採 `SelfSubjectRulesReview`（僅用於 UI 隱藏，以伺服器 `403` 為準 — **D6**）、對叢集範圍採 `SelfSubjectAccessReview`；Terminal 依 `create pods/exec` 控管、Logs 依 `get pods/log` 控管（**D5**）。
- **AC4**：Phase 0 Tier-1 精選畫面涵蓋 Workloads（Scale / Rollout / Logs / `xterm.js` Terminal）與 Admin（Tenants / Users / Groups），且 `/ws/watch` 即時更新清單；`admin` 與 `alice` 雙角色權限呈現完全隔離。

---

## ⚠️ Blockers & Notes

- 規劃基線：`bbe0ec4`（run `0020`，2026-12-28）。
- **開工前置條件（未完成）**：sandbox 連不到 npm registry，本機快取也缺少 react-dom、msw、monaco-editor、xterm、eslint 等必要套件。需由使用者在 sandbox 外執行 plan `v1` 開頭的安裝指令一次，IMPLEMENT 才能進行。
- 真實 Gateway 與叢集整合依先前裁示留待 `task-007`；本 task 以 MSW 與真實瀏覽器驗收。
