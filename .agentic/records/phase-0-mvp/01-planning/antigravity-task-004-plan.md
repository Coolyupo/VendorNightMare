# Implementation Plan: Antigravity - task-004 / English React Multi-Tenant Web Console

- **Drafted by**: Antigravity
- **Date / Version**: 2026-12-04 / v3（納入使用者 2026-12-04 裁決「純英文 UI」與 Claude 審查建議 C4、D5/D6、Section 4）
- **Phase**: `phase-0-mvp`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`)
- **Task**: [task-004-react-web-console.md](../../../phases/phase-0-mvp/tasks/task-004-react-web-console.md)
- **Status**: `AWAITING_PLAN_APPROVAL`

---

## 🎯 Goal Summary

建立英文版 React 19 + TypeScript + Vite 多租戶 Web Console（i18n 延至 Phase 2–3），核可後即可透過 MSW 雙角色 mock（`admin` 與 `alice`）獨立開發。涵蓋本地登入、專案切換（定時/聚焦刷新 `projects` — **C4**）、Dynamic Discovery + Generic Explorer（Monaco YAML + `as=Table`）、Workloads（Scale / Logs / `xterm.js` Terminal）與 Tenants/Users Admin 管理頁。

## 🛠️ Architecture & Files to Change

- `[NEW] web/**`（保留 `web/src/features/catalog/**` 給 `task-005`）

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] 初始化 `web/`（React 19 + TS + Vite + Tailwind + TanStack Router/Query + Zustand + MSW + Vitest），純英文介面文案。
2. [ ] 實作本地登入/登出、`me` 偏好同步與 `projects` 切換器（聚焦/定時更新，無 `watch` — **C4**）。
3. [ ] 實作 Dynamic API Discovery、按需 `/openapi/v3` 載入與 RBAC `<Can>` 引擎（namespace 用 `SelfSubjectRulesReview` 僅作 UI 隱藏、cluster 用 `SelfSubjectAccessReview`、以 `403` 為準 — **D6**；Terminal 檢查 `create pods/exec`、Logs 檢查 `get pods/log` — **D5**）。
4. [ ] 實作 `/ws/watch` 多工快取同步、Generic Resource Explorer（Monaco YAML + `as=Table`）與 Tier-1 Workloads（Scale / Logs / `xterm.js` Terminal）及 Admin（Tenants / Users / Groups）畫面。
5. [ ] 撰寫 Vitest 雙角色測試並驗證 `npm run build` 輸出 `web/dist` 供 Gateway 映像封裝。
