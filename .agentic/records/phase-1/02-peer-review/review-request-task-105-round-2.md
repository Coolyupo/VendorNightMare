# Review Request：phase-1 / task-105（Round 2 複審）

- **Phase / Task**：`phase-1` / `task-105`（Traffic 資源、流向圖與 Explorer 整理）
- **實作者**：`neon`（run 0110，Round 2）
- **Reviewer**：`sol`
- **核可 Plan 版本**：[opus-plan-task-105.md](../01-planning/opus-plan-task-105.md)（v1）
- **前輪審查紀錄**：[sol-review-task-105.md](sol-review-task-105.md)（run 0109，1 項 Major）
- **待審 Git 基線與差異**：`Base Commit cb7cd8a767c9e066eb9675c9e8f9b029c04ebf04`；以 `git status` 與 `git diff` 核對變更（全部修改皆限定於核可之 23 個 `Target Files`）

```text
你是本任務的獨立 Code Reviewer（sol）。請先讀你的規則檔與 .agentic/README.md；
本輪為 Round 2 複審，角色僅限 Code Review，請勿修改任何產品程式碼、任務檔或 sign-off.md。

【先跑狀態檢查】
執行 `node .agentic/bin/acps-status.js phase-1`，將輸出放在審查檔最上方作為背景參考。

【必讀（依序）】
1. .agentic/records/phase-1/02-peer-review/sol-review-task-105.md（Round 1 退回理由）
2. .agentic/records/phase-1/04-testing/neon-report-task-105-round-2.md（Round 2 逐條修正與實測報告）
3. Round 2 修正之檔案與回歸測試（請執行 `git diff` 逐行核對）：
   - web/src/features/traffic/topology.ts
   - web/src/features/traffic/Traffic.tsx
   - web/src/features/traffic/TrafficTables.tsx
   - web/src/features/traffic/topology.test.ts
   - web/src/features/traffic/Traffic.test.tsx
   - web/src/mocks/browser.ts

【複審重點】
- 確認 Round 1 Major #1 已完整解決：
  1. `topology.ts` 改以 `${namespace}/${name}` 索引 Pod，並在 `targetRef.uid` 存在時驗證 UID；跨 namespace（如 `team-a` EndpointSlice 指向 `team-b/web`）或同 namespace 舊 UID（`uid-old` vs `uid-live`）不會錯配本地同名 Pod 的 IP、狀態或 NetworkPolicy，且節點 ID 不碰撞。
  2. `Traffic.tsx` 僅在 `node.resolved === true` 且 `name`／`namespace`／`uid` 一致時才提供 Pod 的 YAML／Delete 操作；未核對身分時顯示提示並停用寫入／檢視操作。
  3. 回歸測試覆蓋跨 namespace 同名 Pod 與同 namespace 舊 UID 案例（純函式與 UI 層），且既有全部 23 檔 115 項測試與 `check:browser` 均通過。

【輸出要求】
依 .agentic/records/template/02-peer-review/review-template.md 寫入
.agentic/records/phase-1/02-peer-review/sol-review-task-105-round-2.md。
Verdict 僅限 APPROVED 或 REQUEST_CHANGES（有未解 Major 不得 APPROVED）。
檔案末行請務必放上 `<!-- review complete -->` 定稿標記；切勿代勾 sign-off.md。
```

<!-- review complete -->
