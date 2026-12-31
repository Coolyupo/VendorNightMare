# Code Review: neon on sol's task-103

> Plan 僅由使用者審閱核可；Agent 之間的 Peer Review 專注於實作與測試完成後的**獨立 Code Review**。

Reviewer: neon
Author: sol
Track / Task: Phase Track / `phase-1` `task-103`（Workloads 的視野切換與 Deployments、Pods、Autoscaling）
Approved task / plan: [task-103-workloads-scope-and-core-tabs.md](../../../phases/phase-1/tasks/task-103-workloads-scope-and-core-tabs.md) / [opus-plan-task-103.md](../01-planning/opus-plan-task-103.md)（v1）
Scope: [review-request-task-103.md](review-request-task-103.md)；實際變更 24 個產品與測試檔案（12 個修改、12 個新增），全部位於核可 Target Files 清單內。
Reviewed Git baseline / diff: Base Commit `69236ade5a64e8253d986cb4baf2433ed3ff9fff`（相依與後端比對基線 `77eb358b66ebbbe0bdc0165ec15de11a5a17468d`），完整檢視 `git diff HEAD`、12 個新增檔案與 Chromium 截圖。
Date: 2026-12-31

---

## 🔍 Review Checklist

- [x] **Independent Review**: Reviewer（neon）未參與 task-103 實作，依指派執行獨立審查。
- [x] **Interface & Plan Match**: 實際變更符合 [spec.md](../../../phases/phase-1/spec.md) 第 3–5 節與 opus plan v1；已建立供 `task-104` 擴充的 `WorkloadScope`、`WorkloadTab`、`useResourceList`（支援 `accept` 與 `watch` 選項）、`ResourceActions`、`CreateResource` 與 `ResourceEditor`。
- [x] **Module Boundary & Git Hygiene**: `git diff --name-only HEAD` 與 `git ls-files --others --exclude-standard` 核對 24 個檔案與核可 `target_files` 完全一致；`web/package.json`、`Cargo.toml`、`crates/`、`deploy/` 均無差異。
- [x] **Correctness & Security**:
  - `Workloads.tsx` 僅在 `SelfSubjectAccessReview`（`list pods`、無 namespace）明確回傳 `allowed: true` 時啟用管理者全叢集視野，不依帳號或群組名稱判斷；查詢中與失敗時不送出資源清單請求，叢集請求收到 403 時重查權限並於撤銷時降級且清除全叢集快取。
  - `useWorkloadAccess` 採 fail-closed 語意，在全叢集視野先查一次共用 SSAR，不足或失敗才回退到該 namespace 的 SSRR 與具名 SSAR，兼顧安全與效能。
  - `useResourceList.ts` 以 `namespace/name` 為鍵、250ms 批次套用 watch 事件並檢查 `dataUpdatedAt` 防舊事件覆寫；支援 410 relist 與 watch 被拒後 30 秒輪詢，namespace 篩選於前端執行且跨分頁保留。
  - `data.ts` 以 controller `ownerReferences` UID 關聯 ReplicaSet 與 Pod、正確套用 Pod（含 sidecar 與 init 容器）與 Deployment 狀態優先序，並以 `hpaMetrics` 共用五種 HPA 指標配對格式化；`DeploymentsTab` 與 `AutoscalingTab` 顯示數值一致。
  - `ResourceActions.tsx` 與 `ResourceEditor.tsx` 鎖定每列實際 `namespace` 與 `name` 組寫入路徑；HPA Scale 先提示覆寫（取消不寫入），全叢集建立資源強制先選 namespace 且驗證建立權限，YAML 編輯在送出前拒絕變更 `metadata.namespace` 或 `metadata.name`。
  - `EventsPanel.tsx` 修正結果為空時重置捲動錨點的缺陷，並補上單元測試；Workloads 事件每 20 秒輪詢，30 秒內呈現新事件且維持捲動位置。
- [x] **Testing Evidence**: 已親自重跑所有前端驗證與瀏覽器測試，並實際檢視 1440px 與 390px（Dark／Light）的 Workloads 分頁與詳細對話框截圖。

## 🧪 Independent Verification Run

| 目錄 | 命令 | Exit Code | 結果 |
| --- | --- | --- | --- |
| `web/` | `npm run lint && npm run typecheck && npm test && npm run build && npm run check:browser` | 0 | ESLint、TypeScript、17 檔 75 測試、production build 與四個 Chromium 瀏覽器情境（含 Workloads 視野切換、HPA、所有權、Pod 狀態原因、同名寫入隔離、`dev`/`alice` 隔離、600 筆事件真實輪詢與捲動錨點、對比與色碼掃描）全數通過 |
| repo 根目錄 | `git diff --exit-code 77eb358b66ebbbe0bdc0165ec15de11a5a17468d -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/` | 0 | 相依、後端與部署檔均無變更 |
| repo 根目錄 | `node --check web/scripts/browser-check.mjs && git diff --check` | 0 | 腳本語法與 diff 格式通過 |

截圖檢視：已檢視 `web/node_modules/.cache/console-screenshots/` 中 1440px 與 390px（Dark／Light）的 Workloads（Deployments、Pods、Autoscaling）與 Deployment／Pod 詳細對話框截圖，M3 樣式、對比、表格捲動與欄位呈現均無重疊、截斷或整頁水平溢出。

> 註：依核可計畫，本次未修改 Rust 或實機 E2E 腳本，未執行 `cargo test` 與實機叢集整合測試；全叢集清單未做虛擬捲動（屬計畫已知限制）。

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers

None

### Minor Suggestions / Improvements

None

## 🏁 Verdict

**APPROVED**

本次變更完整達成 AC1、AC13、AC18–AC21、AC44（核心）、AC45、AC46 與 `task-104` 擴充契約，無 Major 問題，可以進入 HANDOFF 階段。

<!-- review complete -->
