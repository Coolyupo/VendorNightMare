# Walkthrough & Acceptance: opus - task-M001

- **Agent**: opus（Implementer，run `0152`）
- **Date**: 2026-12-31
- **Track / Task**: Maintenance / `task-M001`
- **Delivery Git Baseline & Card Version**: Base Commit `19364de` + 已審查的工作區差異（尚未提交）；Acceptance Card `v1`
- **Plan / Review**: [plan v2](../01-planning/sol-plan.md)、[neon review 第 1 輪 APPROVED](../02-peer-review/neon-review.md)

---

## 🚀 Accomplishments & Changes

依五張參考圖重新設計 Akuma Console 的共用外框與五個頁面。API、權限規則與既有資源操作沿用原本的行為。

| AC | 成果 |
| :-- | :-- |
| AC1 共用外框 | 可收合側欄、含目前路徑的頂列、主題快捷切換、Project 與帳號選單，亮暗兩套配色 |
| AC2 Overview | 四張摘要卡，`kube-system` 與 `platform-system` 各自篩選、搜尋與分頁 |
| AC3 Workloads | Scope／Namespace／搜尋工具列，Deployments 可依名稱或映像搜尋並分頁 |
| AC4 Traffic／Explorer | 路徑模擬在前，新增服務流向列表，保留完整拓撲；Explorer 逐分類分頁 |
| AC5 Catalog | Release 與來源摘要、篩選列、分頁圖卡，有權限者可在瀏覽頁新增來源 |

### Modified Files

- [web/scripts/browser-check.mjs](../../../../../web/scripts/browser-check.mjs)
- [web/src/components/Icon.tsx](../../../../../web/src/components/Icon.tsx)
- [web/src/features/catalog/Catalog.test.tsx](../../../../../web/src/features/catalog/Catalog.test.tsx)
- [web/src/features/catalog/Catalog.tsx](../../../../../web/src/features/catalog/Catalog.tsx)
- [web/src/features/catalog/CatalogBrowse.tsx](../../../../../web/src/features/catalog/CatalogBrowse.tsx)
- [web/src/features/catalog/CatalogSources.tsx](../../../../../web/src/features/catalog/CatalogSources.tsx)
- [web/src/features/catalog/catalog.css](../../../../../web/src/features/catalog/catalog.css)
- [web/src/features/explorer/Explorer.test.tsx](../../../../../web/src/features/explorer/Explorer.test.tsx)
- [web/src/features/explorer/Explorer.tsx](../../../../../web/src/features/explorer/Explorer.tsx)
- [web/src/features/explorer/explorer.css](../../../../../web/src/features/explorer/explorer.css)
- [web/src/features/overview/Overview.test.tsx](../../../../../web/src/features/overview/Overview.test.tsx)
- [web/src/features/overview/Overview.tsx](../../../../../web/src/features/overview/Overview.tsx)
- [web/src/features/overview/overview.css](../../../../../web/src/features/overview/overview.css)
- [web/src/features/traffic/Traffic.test.tsx](../../../../../web/src/features/traffic/Traffic.test.tsx)
- [web/src/features/traffic/Traffic.tsx](../../../../../web/src/features/traffic/Traffic.tsx)
- [web/src/features/traffic/TrafficSimulation.tsx](../../../../../web/src/features/traffic/TrafficSimulation.tsx)
- [web/src/features/traffic/traffic.css](../../../../../web/src/features/traffic/traffic.css)
- [web/src/features/workloads/DeploymentsTab.tsx](../../../../../web/src/features/workloads/DeploymentsTab.tsx)
- [web/src/features/workloads/Workloads.test.tsx](../../../../../web/src/features/workloads/Workloads.test.tsx)
- [web/src/features/workloads/Workloads.tsx](../../../../../web/src/features/workloads/Workloads.tsx)
- [web/src/features/workloads/data.ts](../../../../../web/src/features/workloads/data.ts)
- [web/src/features/workloads/workloads.css](../../../../../web/src/features/workloads/workloads.css)
- [web/src/layouts/AccountMenu.tsx](../../../../../web/src/layouts/AccountMenu.tsx)
- [web/src/layouts/Sidebar.tsx](../../../../../web/src/layouts/Sidebar.tsx)
- [web/src/mocks/browser.ts](../../../../../web/src/mocks/browser.ts)
- [web/src/routes/Console.test.tsx](../../../../../web/src/routes/Console.test.tsx)
- [web/src/routes/Console.tsx](../../../../../web/src/routes/Console.tsx)
- [web/src/style.css](../../../../../web/src/style.css)
- [web/src/styles/theme.css](../../../../../web/src/styles/theme.css)
- [web/src/components/Pagination.test.tsx](../../../../../web/src/components/Pagination.test.tsx)
- [web/src/components/Pagination.tsx](../../../../../web/src/components/Pagination.tsx)
- [web/src/features/traffic/ServiceFlows.test.tsx](../../../../../web/src/features/traffic/ServiceFlows.test.tsx)
- [web/src/features/traffic/ServiceFlows.tsx](../../../../../web/src/features/traffic/ServiceFlows.tsx)

---

## 📺 Demonstration & Media

執行 `npm run check:browser` 會在 `web/node_modules/.cache/console-screenshots/` 產生截圖（Git 忽略）。與參考圖對照時看 `1280-dark-reference-*.png`。

---

## ⚙️ 手動驗收步驟

步驟與[驗收卡 v1](acceptance-card.md) 相同，以下補充細節。

1. 在 `web/` 執行 `npm run dev:mock`，開啟 `http://localhost:5173`。尚未安裝依賴時先執行 `npm ci`。
2. 帳號與密碼相同：`admin`（管理者）、`alice`（team-a 唯讀）、`dev`（只有 dev 專案）。

| 卡片條目 | 補充 |
| :-- | :-- |
| 1 外框／Overview | 也可用鍵盤開啟帳號選單，按 Escape 後焦點回到帳號按鈕。390px 時用 Main menu 開啟導覽，寬表格只在自身區域捲動 |
| 2 Workloads | 映像搜尋不分大小寫。變更搜尋或 Scope 後都回到第 1 頁 |
| 3 Traffic | 目的地維持預設的 `web`、port 80。NetworkPolicy 為 `team-a/akuma-tenant-isolation` 與 `team-a/allow-web-ingress`。Services 等資源分頁仍可切換 |
| 4 Explorer | 各分類的頁碼互不影響。dev 帳號的計數不含未授權資源 |
| 5 Catalog | 刪除時需輸入 release 名稱確認。dev 直接開 `/catalog/sources` 會顯示 Access denied |

**資料副作用**：mock 的資源只存在瀏覽器頁面的記憶體，重新整理後會還原。登入狀態在 sessionStorage，主題偏好在 localStorage。不會寫入叢集或磁碟。

### 交付前試跑

2026-12-31 由 opus 以 Playwright Chromium 對 `dev:mock`（port 5199）照五條操作試跑，全部看到卡片所列結果。這是作者自檢，不代替 Owner 驗收。

---

## ⚠️ Known Limitations

- **實機未驗證**：`tests/e2e/run.sh browser` 與 `catalog` 需要已安裝的叢集，尚未執行。本卡只涵蓋 mock 環境，不能證明實際 IAM、RBAC 與 Helm release 生命週期正常。
- 只以 Chromium 檢查，未測 Firefox 與 Safari。
- 參考圖中沒有資料來源的項目已省略：API p95、etcd quorum、核心服務逐列用量與 Logs、req/s、延遲、Cilium eBPF、叢集 IP／版本／連線燈。
- Review 的兩項 Minor 未處理，審查者建議維持現狀：清單縮短後又回長時會回到原頁碼；Catalog 工具列以負邊距對齊頁首，日後副標變長換行時需調整。

## 🏁 User Acceptance Record

- **Status**: Awaiting acceptance（由使用者委任的 Owner neon 執行）
- **Acceptance Card**: [acceptance-card.md](acceptance-card.md)
- **Sign-Off（唯一三關 checkbox 來源）**: [sign-off.md](../03-approval/sign-off.md)
