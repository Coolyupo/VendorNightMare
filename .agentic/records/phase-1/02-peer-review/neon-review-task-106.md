# Code Review: neon on opus's task-106

> Plan 僅由使用者審閱核可；Agent 之間的 Peer Review 專注於實作與測試完成後的**獨立 Code Review**。

Reviewer: neon
Author: opus
Track / Task: Phase Track / `phase-1` `task-106`（Traffic 路徑模擬）
Approved task / plan: [task-106-traffic-path-simulation.md](../../../phases/phase-1/tasks/task-106-traffic-path-simulation.md) / [sol-plan-task-106.md](../01-planning/sol-plan-task-106.md)（v1）
Scope: [review-request-task-106.md](review-request-task-106.md)；實際變更 13 個產品與測試檔案（10 個修改、3 個新增），全部位於核可 Target Files 清單內。
Reviewed Git baseline / diff: Base Commit `804ecf93ccf13238b7913f394a0e7f30f6b7d2a5`（相依與後端比對基線 `0f00f810978939c0188d9a797ddfe2a0e5c3d348`），完整檢視 `git diff HEAD`、3 個新增檔案與 Chromium 截圖。
Date: 2026-12-31

---

## 🔍 Review Checklist

- [x] **Independent Review**: Reviewer（neon）未參與 task-106 實作，依指派執行獨立審查。
- [x] **Interface & Plan Match**: 實際變更符合 [spec.md](../../../phases/phase-1/spec.md) 第 7 節與 sol plan v1；純函式模擬引擎（`simulation.ts`）、互動模擬面板（`TrafficSimulation.tsx`）與既有的 `TrafficGraph` `highlightedPath` 完整銜接。
- [x] **Module Boundary & Git Hygiene**: `git diff --name-only HEAD` 與 `git ls-files --others --exclude-standard` 核對 13 個檔案與核可 `target_files` 完全一致；`web/package.json`、`Cargo.toml`、`crates/`、`deploy/` 均無差異。
- [x] **Correctness & Security**:
  - **標準 Kubernetes NetworkPolicy 語意**：`simulation.ts` 以三態 `Match = boolean | string` 計算，確保未知原因不會誤判為放行或阻擋，且已證實的放行規則不被另一條未知 peer 否決。正確處理未隔離放行、default-deny ingress／egress、多 policy／rule／peer 聯集、同一 peer 同時含 `podSelector` 與 `namespaceSelector` 的交集、Pod-only peer 限於 policy namespace、`port`／含首尾的 `endPort`、具名 port 僅於目的 Pod（含 `restartPolicy: Always` sidecar）解析、TCP／UDP／SCTP、以及 Pod 自身連線。
  - **四種 `Undetermined` 與提示**：缺少讀取權限（與讀到空清單明確區分）、`hostNetwork`（主體與對端皆不誤判為 Blocked）、僅 `ipBlock` 可能放行（且 port 不符時正確判為 Blocked）、Ingress 來源結果取決於 controller namespace／標籤，皆判定為 `Undetermined` 並附明確原因，Ingress 情境附改選 controller Pod 提示。
  - **路由、EndpointSlice 與共用 Pod 身分驗證**：以 EndpointSlice 對應所選 Service port／protocol 的實際後端數字 port（非 Service port）；`resolvePodReference` 抽出後維持 task-105 的同 namespace 與 UID 驗證；多後端結果不一時計為整體 `Undetermined` 並提供分支切換。
  - **跨 namespace 讀取權限隔離**：`useGuardedList` 與 `useNamespace` 皆先通過 SSAR 才發出 GET；外部來源的 NetworkPolicy 僅在按 Simulate 後讀取，Namespace 標籤僅在 `requiredNamespaces()` 確實需要時才以具名 `get namespaces` 檢查並讀取；模擬期間無寫入請求。
  - **流向圖疊加與免責說明**：`overlaySimulation` 對 Pod 來源新增標記 `simulated: true` 的暫時 Source 節點（無 YAML／寫入操作），不修改既有 discovered topology，變更選項或清除即撤下；手動選取暫時優先、Esc 恢復模擬標示；固定免責說明可見。
- [x] **Testing Evidence**: 已親自重跑全套前端驗證與瀏覽器測試，並檢視 1440px／390px（Dark／Light）模擬截圖。

## 🧪 Independent Verification Run

| 目錄 | 命令 | Exit Code | 結果 |
| --- | --- | --- | --- |
| `web/` | `npm run lint && npm run typecheck && npm test && npm run build && npm run check:browser` | 0 | ESLint、TypeScript、24 檔 161 測試（含 `simulation.test.ts` 36 項、`topology.test.ts`、`Traffic.test.tsx`）、production build 與六個獨立 Chromium 情境（9 項 PASS，含 AC25–AC27 路徑模擬、斷點、跨 namespace、`dev` 隔離、手動選取／Esc 恢復與對比／色碼掃描）全數通過 |
| repo 根目錄 | `git diff --exit-code 0f00f810978939c0188d9a797ddfe2a0e5c3d348 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/` | 0 | 相依、後端與部署檔均無變更 |
| repo 根目錄 | `node --check web/scripts/browser-check.mjs && git diff --check` | 0 | 腳本語法與 diff 格式通過 |

截圖檢視：已檢視 `web/node_modules/.cache/console-screenshots/` 中 `1440-dark-traffic-simulation.png`、`1440-light-traffic-simulation.png`、`390-dark-traffic-simulation.png`、`390-light-traffic-simulation.png`，流向圖路徑高亮、逐段徽標、policy 名稱、controller 提示與固定免責說明皆清晰可讀，無重疊、截斷或整頁水平溢出。

> 註：依核可計畫，本次未修改 Rust 或實機 E2E 腳本，未執行 `cargo test` 與實機叢集整合測試；所有驗證於單元測試與模擬模式執行。

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers

None

### Minor Suggestions / Improvements

None

## 🏁 Verdict

**APPROVED**

本次變更完整達成 AC1、AC25–AC27 與 Traffic 路徑模擬契約，無 Major 問題，可以進入 HANDOFF 階段。

<!-- review complete -->
