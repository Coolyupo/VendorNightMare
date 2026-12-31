# 測試報告 · task-106 Traffic 路徑模擬

- 實作者 opus，run 0119，IMPLEMENT 第 1 輪，2026-12-31。依 [核可計畫 v1](../01-planning/sol-plan-task-106.md) 實作。
- 接手時 HEAD 為 `804ecf93ccf13238b7913f394a0e7f30f6b7d2a5`，工作區乾淨。
- `git status --short` 列出的產品與測試檔為 10 個修改、3 個新增，與 brief 的 13 個 Target Files 相同。逐檔清單見 [審查請求](../02-peer-review/review-request-task-106.md)。

## 指令與結果

| 執行目錄 | 指令 | Exit code | 結果 |
| --- | --- | --- | --- |
| `web/` | `npm run lint` | 0 | ESLint 通過 |
| `web/` | `npm run typecheck` | 0 | TypeScript 通過 |
| `web/` | `npm test` | 0 | 24 個測試檔、161 個測試通過（新增 45 個） |
| `web/` | `npm run build` | 0 | 建置完成 |
| `web/` | `npm run check:browser` | 0 | 六個獨立 Chromium 情境通過，9 行 PASS |
| repo 根目錄 | `node --check web/scripts/browser-check.mjs`、`git diff --check` | 0 | 語法與差異格式通過 |
| repo 根目錄 | `git diff --exit-code 0f00f81 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates deploy` | 0 | 相依、後端與部署均無差異 |

瀏覽器檢查的 Traffic 情境輸出：

```text
PASS Traffic topology, breakpoints, path simulation, Service CRUD, alice read-only, dev isolation, and Explorer cluster hiding
```

## 驗收條件對照

| 驗收條件 | 實測觀察 |
| --- | --- |
| AC25 | 單元測試涵蓋：沒有 policy、default-deny ingress 與 egress（指出 policy 名稱與方向）、多條 policy／rule／peer 聯集、同一 peer 的兩種 selector 取交集、`port`、`endPort` 首尾與範圍外、具名 port、TCP／UDP／SCTP。各有放行與阻擋案例。 |
| AC26 | 四種情況都得到 `Undetermined` 與原因：缺少讀取權限、hostNetwork、只有 ipBlock 可能放行、Ingress 結果取決於 controller。最後一種附改選 controller Pod 的提示。讀取被拒與讀到空清單的結果不同。 |
| AC27 | Chromium 中選 `web-ingress` 到 `web`，五段依序為 Allowed、Allowed、Allowed、Undetermined、Blocked，並列出 `team-a/akuma-tenant-isolation` 與 `team-a/allow-web-ingress`。流向圖標出 Ingress、Service、web-slice、web-2 與兩條 policy，共 5 條邊。固定說明可見。 |
| 斷點 | 選 `broken-ingress` 的 `/missing`，Service 段為 Blocked 並說明 `missing-svc` 不存在，標示停在該節點。 |
| 跨 namespace | admin 以 `platform-system/platform-gateway-0` 到 `internal-api` 五段皆 Allowed；以 `team-b/frontend-0` 到同一目的地則在來源 egress 被 `team-b/akuma-tenant-isolation` 阻擋，且不會誤標 `team-a` 的同名 policy。 |
| 權限 | dev 輸入 `team-b` 得到無權限說明，沒有任何含 `team-b` 的 GET，也沒有 `/api/v1/namespaces` 清單請求。元件測試確認 NetworkPolicy 或 namespace 標籤單獨被拒時，只有受影響的段落為 Undetermined。 |
| 互動 | 手動選取優先於模擬標示，按 Esc 後恢復；變更選項或清除時標示與來源節點都消失。模擬期間沒有寫入請求（權限查詢除外）。 |
| AC1 | 五項檢查 exit 0，task-105 的既有 Traffic 檢查仍通過。 |

已檢視截圖 `1440-dark-traffic-simulation`、`390-light-traffic-simulation`，修正樣式後再檢視 `1440-light-traffic-simulation`，位於 `web/node_modules/.cache/console-screenshots/`。

## 判定上的選擇

- **Ingress 來源不會得到整體 `Allowed`**。依計畫，未指定 controller Pod 時來源 egress 維持 `Undetermined`；要得到確定結果須改選 controller Pod。被證實阻擋時仍為 `Blocked`。
- **`namespaceSelector: {}` 對 Ingress 來源仍為 `Undetermined`**。controller 可能使用 hostNetwork 或不是一般 Pod，無法證實會被選中。
- **hostNetwork 的對端不會判為 `Blocked`**。Kubernetes 一律允許 Pod 與其所在節點之間的流量，設定無法排除這個情況。
- **多個後端結果不同時，整體為 `Undetermined`**，並可逐一切換查看各後端。
- 斷點之後未經過的段落標為 `Undetermined`，原因寫明未評估。

## 範圍與限制

- 全部驗證使用 mock 或測試替身。未與真實叢集或 CNI 的實際行為比對，Rust 測試與實機 E2E 未執行。
- 只採用 ready 的 endpoint；所有 endpoint 都在終止中時，kube-proxy 可能仍會轉送，模擬不計入。
- 專案沒有 Ingress、Service 與 Endpoints 時維持 task-105 的空狀態，不顯示模擬區。
- 多後端切換由單元測試驗證判定結果，瀏覽器情境沒有多後端資料。
