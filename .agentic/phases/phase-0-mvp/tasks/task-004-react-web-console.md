# Task task-004：English React Multi-Tenant Web Console

- **Phase**: `phase-0-mvp`
- **Status**: `AWAITING_PLAN_APPROVAL`
- **Assigned Agent**: 待使用者指派（建議：Claude 或 Codex）
- **Reviewer Agent**: 待使用者指派（不得參與本 task 實作）
- **Spec Reference**: [spec.md](../spec.md) (`v3`)
- **Plan Reference**: [antigravity-task-004-plan.md](../../../records/phase-0-mvp/01-planning/antigravity-task-004-plan.md) (`v3`)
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
