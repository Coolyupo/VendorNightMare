# Code Review · phase-1 / task-105

- Reviewer：sol（run 0109，CODE_REVIEW，第 1 輪）
- Implementer：neon
- 日期：2026-12-31
- 核可範圍：[任務檔](../../../phases/phase-1/tasks/task-105-traffic-topology-and-explorer.md)、[Plan v1](../01-planning/opus-plan-task-105.md)、[審查請求](review-request-task-105.md)
- Git 基線：`cb7cd8a767c9e066eb9675c9e8f9b029c04ebf04`。核對 `git diff` 與未追蹤檔案，產品與測試差異共 23 檔，與核可清單一致。`git diff --check` 與相依套件及後端差異檢查均通過。

## ACPS 狀態

`node .agentic/bin/acps-status.js phase-1` 結束碼 0。接手時 task-105 已核可 Plan，待獨立審查及驗收。專案根目錄未提供 `npm run acps:status` 所需的 package.json，因此使用審查請求列出的 Node 指令。

## Major

1. **EndpointSlice 的 Pod 參照可能連到同名的另一個 Pod，並對錯誤的資源提供寫入操作。** `web/src/features/traffic/topology.ts:435` 以 Pod 名稱建立節點與查詢資料，`web/src/features/traffic/topology.ts:527` 也只按名稱套用 NetworkPolicy。`web/src/features/traffic/Traffic.tsx:157` 同樣只用名稱解析 YAML 和刪除操作的目標。以離線資料執行 `buildTopology`，讓 team-a 的 EndpointSlice 參照 team-b 的 `web`（位址 `10.0.2.8`），並讓 team-a 有同名 Pod（位址 `10.0.1.7`）。實際節點標示 team-b，卻帶有 team-a 的 IP、狀態和 NetworkPolicy。將參照改為同 namespace 但不同 UID 時，也重現錯配。依操作元件的路徑組裝，具權限的使用者從該摘要開啟 YAML 或確認 Delete 時，目標會是 team-a 的同名 Pod。這會誤導 AC23 的流量診斷，且可能刪除錯誤的 Pod。建議依 namespace 與名稱解析參照，參照有 UID 時驗證 UID，並以同一份解析結果提供 Pod 詳情、policy 標示與資源操作。無法核對身分時，保留 EndpointSlice 的位址與參照資訊並停用該 Pod 的操作。補上跨 namespace 同名 Pod 與同 namespace 舊 UID 的回歸測試。

## 驗證

| 驗收 | 獨立審查結果 |
| --- | --- |
| AC1 | 在 `web/` 重跑 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser`，全部結束碼 0。Vitest 共 23 檔、113 個測試通過。 |
| AC22 | 模擬瀏覽器通過四類資源瀏覽、admin 建立／編輯／刪除 Service、alice 唯讀及 dev 專案隔離。 |
| AC23 | 正常鏈路、連線位置、高亮、摘要、YAML、Esc 與 `highlightedPath` 有測試佐證。另以離線案例重現上述 Pod 錯配，該條件待修正。 |
| AC24 | 模擬瀏覽器及單元測試涵蓋 Service 或 port 不存在、selector 無匹配、無 ready endpoint、無 Ingress 的 Service 和空專案。 |
| AC28 | 模擬瀏覽器通過 Explorer 分組、搜尋、排除、偏好版本去重、叢集資源權限與 Widget CRUD。亦確認直接開啟 Secret 網址不會請求該資源。 |

實際檢視 1440px Dark／Light 流向圖、390px Dark 流向圖及 1440px Dark Explorer 截圖。本輪驗證使用離線資料與模擬瀏覽器，未連線真實叢集，也未重跑 Rust 或後端 e2e。

## 結論

**REQUEST_CHANGES**

<!-- review complete -->
