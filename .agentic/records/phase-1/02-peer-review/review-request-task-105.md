# Review Request：phase-1 / task-105

- **Phase / Task**：`phase-1` / `task-105`（Traffic 資源、流向圖與 Explorer 整理）
- **實作者**：`neon`（run 0108）
- **Reviewer**：`sol`
- **核可 Plan 版本**：[opus-plan-task-105.md](../01-planning/opus-plan-task-105.md)（v1）
- **待審 Git 基線與差異**：`Base Commit cb7cd8a767c9e066eb9675c9e8f9b029c04ebf04`；以 `git status` 與 `git diff` 核對變更（全部修改均限定於核可之 23 個 `Target Files`，無新增相依或後端變更）

```text
你是本任務的獨立 Code Reviewer（sol）。請先讀你的規則檔與 .agentic/README.md；
本輪你的角色僅限 Code Review，請勿修改任何產品程式碼、任務檔或 sign-off.md。

【先跑狀態檢查】
執行 `npm run acps:status -- phase-1`（或 `node .agentic/bin/acps-status.js phase-1`），
將輸出放在審查檔最上方作為背景參考（退出碼不直接決定審查結論）。

【必讀（依序）】
1. .agentic/phases/phase-1/spec.md（介面契約與檔案邊界，特別是第 7 節）
2. .agentic/phases/phase-1/tasks/task-105-traffic-topology-and-explorer.md（任務範圍與 AC22–AC24、AC28）
3. .agentic/records/phase-1/01-planning/opus-plan-task-105.md（核可之 Plan v1）
4. .agentic/records/phase-1/03-approval/sign-off.md（核可與指派依據）
5. .agentic/records/phase-1/04-testing/neon-report-task-105.md（實測報告）
6. 實際變更檔案與測試（請執行 `git diff` 並檢查未追蹤新檔）：
   - web/src/features/traffic/resources.ts
   - web/src/features/traffic/topology.ts
   - web/src/features/traffic/topology.test.ts
   - web/src/features/traffic/TrafficGraph.tsx
   - web/src/features/traffic/TrafficGraph.test.tsx
   - web/src/features/traffic/TrafficTables.tsx
   - web/src/features/traffic/Traffic.tsx
   - web/src/features/traffic/Traffic.test.tsx
   - web/src/features/traffic/traffic.css
   - web/src/features/explorer/groups.ts
   - web/src/features/explorer/Explorer.tsx
   - web/src/features/explorer/explorer.css
   - web/src/features/explorer/Explorer.test.tsx
   - web/src/api/discovery.ts
   - web/src/api/discovery.test.ts
   - web/src/routes/Console.tsx
   - web/src/routes/Console.test.tsx
   - web/src/features/Resources.tsx
   - web/src/features/Resources.test.tsx
   - web/src/features/ResourceEditor.tsx
   - web/src/features/workloads/data.ts
   - web/src/mocks/browser.ts
   - web/scripts/browser-check.mjs

【審查重點】
- 契約與計畫符合度：
  - `topology.ts` 與 `TrafficGraph.tsx` 對 `task-106` 暴露的介面（`Topology`、`TopologyNode`、`TopologyEdge`、`HighlightedPath`、`buildTopology`、`connected`、`matchesSelector`、`TrafficGraph` 支援外部來源節點與 `highlightedPath`，且使用者選取優先）。
  - 四類斷點條件與未讀取保護、無 `opacity` 淡化、有向祖先／後代高亮（不誤亮共用 Pod 之其他 Service）、Esc 鍵與開啟中對話框／選單的互動、空狀態對預設 `akuma-tenant-isolation` NetworkPolicy 的處理。
  - `discovery.ts` 聚合與舊式回應的偏好版本去重。
  - Explorer 依 `group/name` 排除需求 28 類型（含 `extensions/ingresses` 且保留同名第三方 CRD）、叢集資源併發上限 8 的 SSAR 檢查與重試、直接開被排除／Secrets 網址零請求、返回清單保留搜尋文字。
- 模組邊界與 Git 乾淨度：僅修改 23 個 Target Files，無新增相依套件，全站使用 M3 色彩角色無固定色碼。
- 正確性、邊界條件與退化風險：確認 `Resources.tsx` 依 `verbs` 隱藏操作不影響既有 IAM 與 CRUD 測試，並檢視 1440px 與 390px 截圖（含連線位置）。
- 測試證據：確認 `lint`、`typecheck`、`test`、`build`、`check:browser` 全數通過。

【輸出要求】
依 .agentic/records/template/02-peer-review/review-template.md 寫入
.agentic/records/phase-1/02-peer-review/sol-review-task-105.md（複審加 -round-N）。
每條問題須附 `path:line`、問題描述、影響與建議修法，區分 Major（阻擋）與 Minor。
Verdict 僅限 APPROVED 或 REQUEST_CHANGES（有未解 Major 不得 APPROVED）。
檔案末行請務必放上 `<!-- review complete -->` 定稿標記；切勿代勾 sign-off.md。
```

<!-- review complete -->
