# Code Review · phase-1 / task-105 · Round 2

- Reviewer：sol（run 0111，CODE_REVIEW）
- Implementer：neon（run 0110）
- 日期：2026-12-31
- 審查依據：[任務檔](../../../phases/phase-1/tasks/task-105-traffic-topology-and-explorer.md)、[Plan v1](../01-planning/opus-plan-task-105.md)、[前輪審查](sol-review-task-105.md)、[本輪審查請求](review-request-task-105-round-2.md)、[實作者測試報告](../04-testing/neon-report-task-105-round-2.md)
- Git 基線：`cb7cd8a767c9e066eb9675c9e8f9b029c04ebf04`。以 `git diff` 和未追蹤檔案核對全部 23 個核可檔案。`git diff --check` 及相依套件、後端差異檢查皆通過。
- ACPS 狀態：`node .agentic/bin/acps-status.js phase-1` 結束碼 0。task-105 已核可 Plan，待審查及驗收。

## 前輪問題複驗

跨 namespace 同名 Pod 和同 namespace 舊 UID 的回歸測試均通過。這兩種參照會保留 EndpointSlice 自身的位址，且不會借用本地 Pod 詳情、套用本地 NetworkPolicy 或顯示 YAML／Delete。身分相符的節點仍提供依權限顯示的操作。

## Major

1. **Traffic 的 Pod 刪除仍可能作用於使用者未確認的同名替代 Pod。** `web/src/features/traffic/Traffic.tsx:157` 在畫面解析時核對 UID，但傳給 `web/src/features/workloads/ResourceActions.tsx:71` 的操作仍以 namespace 和名稱送出無 request body 的 DELETE。以臨時 Vitest UI 測試重現：先以管理者在 Traffic 選擇 `team-a/web`（`uid-live`）並開啟 Delete，讓 API 測試替身在前端收到更新前把該 Pod 換成同名的 `uid-replaced`，再輸入名稱確認。替身確實收到 DELETE，本次取得的 body 為 `null`，缺少原 UID 的前置條件，測試退出碼 1。這是前輪誤操作另一個 Pod 的剩餘情境，尤其影響會以同名重建的 Pod。建議將使用者開啟確認時看到的 UID 固定下來，透過 Kubernetes DeleteOptions 的 `preconditions.uid` 讓 API 原子核對，再補上確認期間發生同名替換的回歸測試。若目前核可檔案邊界無法安全傳遞 UID，可先移除拓撲摘要的 Pod Delete 操作，該摘要的驗收要求是依權限開啟 YAML。

## 驗收與驗證

| 驗收 | 本輪結果 |
| --- | --- |
| AC1 | `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser` 均退出 0。正式測試共 23 檔、115 項通過。 |
| AC22 | 模擬瀏覽器通過四類資源瀏覽、Service CRUD、alice 唯讀與 dev 專案隔離。 |
| AC23 | 正常流向、SVG 連線、高亮、摘要、YAML 與 Esc 通過。上述額外 Pod 操作仍有誤刪風險。 |
| AC24 | 各類斷點、無 Ingress 的 Service 及空專案通過。 |
| AC28 | Explorer 分組、搜尋、排除、偏好版本、權限隱藏與 Widget CRUD 通過。 |

臨時驗證檔已清理。本輪使用離線測試替身與模擬瀏覽器，未連線真實叢集或執行後端 e2e。

## 結論

**REQUEST_CHANGES**

<!-- review complete -->
