# Code Review: neon on opus's task-104

> Plan 僅由使用者審閱核可；Agent 之間的 Peer Review 專注於實作與測試完成後的**獨立 Code Review**。

Reviewer: neon
Author: opus
Track / Task: Phase Track / `phase-1` `task-104`（Workloads 的儲存與設定：PVC、PV、ConfigMap、Secret）
Approved task / plan: [task-104-workloads-storage-and-config.md](../../../phases/phase-1/tasks/task-104-workloads-storage-and-config.md) / [sol-plan-task-104.md](../01-planning/sol-plan-task-104.md)（v1）
Scope: [review-request-task-104.md](review-request-task-104.md)；實際變更 14 個產品與測試檔案（9 個修改、5 個新增），全部位於核可 Target Files 清單內。
Reviewed Git baseline / diff: Base Commit `787fe1932a2b55d8c52b0f77fee4794c41eb8a52`（相依與後端比對基線 `0befe292815850abe9bc78d6efee477872733fe3`），完整檢視 `git diff HEAD`、5 個新增檔案與 Chromium 截圖。
Date: 2026-12-31

---

## 🔍 Review Checklist

- [x] **Independent Review**: Reviewer（neon）未參與 task-104 實作，依指派執行獨立審查。
- [x] **Interface & Plan Match**: 實際變更符合 [spec.md](../../../phases/phase-1/spec.md) 第 5、6 節與 sol plan v1；完整補齊 Workloads 七分頁（Deployments、Pods、Autoscaling、Volume Claims、Volumes、ConfigMaps、Secrets），畫面文字不含 API 版本／群組字樣。
- [x] **Module Boundary & Git Hygiene**: `git diff --name-only HEAD` 與 `git ls-files --others --exclude-standard` 核對 14 個檔案與核可 `target_files` 完全一致；`web/package.json`、`Cargo.toml`、`crates/`、`deploy/` 均無差異。
- [x] **Correctness & Security**:
  - **Secret 清單投影與防洩漏**：`secretList.ts` 僅送 `Accept: application/json;as=Table;v=v1;g=meta.k8s.io` 搭配 `?includeObject=None`，無 `application/json` fallback、無 watch；`parseSecretTable` 嚴格拒絕非 `meta.k8s.io/` Table、缺欄或含 `row.object` 的回應，只將白名單列欄位存入查詢狀態，並防範 `continue` token 迴圈。Explorer 已排除 `secrets`。
  - **Secret 單筆讀取與遮蔽**：`SecretDetails` 先驗證具名 `get` 權限才掛載 `SecretValues`；`readSecret` 與 `api/client.ts` 的 session 切換與 401 登出語意一致，並設定 `cache: 'no-store'`、不將伺服器錯誤內文放入錯誤訊息；值僅存在元件狀態、逐項揭露才解碼、關閉／離開／失去權限即釋放；`ResourceActions` 開啟 YAML 前先顯示 M3 警告，取消不送 GET；`ResourceEditor` 透過 `parseSecret` 與 `describeSecretError` 防止 YAML 解析錯誤或警告回顯敏感內容。
  - **PVC / PV 互連與權限隔離**：`parsePath` 驗證段數與 `segment()`；非管理者直連 `/workloads/volumes`、`/workloads/volumes/<name>` 或其他 namespace 的 PVC 均在發送請求前顯示 `Access denied`，不送出 PV 或跨 namespace 請求；PVC 列表對非管理者以純文字顯示 PV 名稱；管理者由 PV 連回篩選或專案外的 PVC 時能正確載入並保留原篩選，且以 `claimRef.uid` 辨識同名重建的 PVC；Pending PVC 顯示 `—` 並於詳情呈現其 event。
  - **ConfigMap 與 CRUD**：ConfigMap 顯示文字 `data` 與 `binaryData` 的位元組大小；四類資源依 RBAC 提供建立、YAML 編輯與精確名稱刪除，全叢集下建立 namespaced 資源未選 namespace 時 Continue 停用。
- [x] **Testing Evidence**: 已親自重跑所有前端驗證與瀏覽器測試，並實際檢視 1440px 與 390px（Dark／Light）四個新分頁與詳情對話框截圖。

## 🧪 Independent Verification Run

| 目錄 | 命令 | Exit Code | 結果 |
| --- | --- | --- | --- |
| `web/` | `npm run lint && npm run typecheck && npm test && npm run build && npm run check:browser` | 0 | ESLint、TypeScript、18 檔 94 測試、production build 與五個獨立 Chromium 情境（含七分頁順序、無 API 版本字樣、PVC↔PV 互連、Pending PVC event、ConfigMap 文字／二進位、Secret 投影與逐項揭露／YAML 警告／URL·Storage·console 零洩漏、四類 CRUD、`dev` 與 `alice` 隔離、對比與色碼掃描）全數通過 |
| repo 根目錄 | `git diff --exit-code 0befe292815850abe9bc78d6efee477872733fe3 -- web/package.json web/package-lock.json Cargo.toml Cargo.lock crates/ deploy/` | 0 | 相依、後端與部署檔均無變更 |
| repo 根目錄 | `node --check web/scripts/browser-check.mjs && git diff --check` | 0 | 腳本語法與 diff 格式通過 |

截圖檢視：已檢視 `web/node_modules/.cache/console-screenshots/` 中 1440px 與 390px（Dark／Light）的 Volume Claims、Volumes、ConfigMaps、Secrets 分頁與詳情對話框截圖，M3 樣式、對比、遮蔽狀態與表格捲動均無重疊、截斷或整頁水平溢出。

> 註：依核可計畫，本次未修改 Rust 或實機 E2E 腳本，未執行 `cargo test` 與實機叢集整合測試；Secret Table 投影與 CRUD 驗證於模擬模式與單元測試執行。

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers

None

### Minor Suggestions / Improvements

None

## 🏁 Verdict

**APPROVED**

本次變更完整達成 AC1、AC17、AC44（Volumes）、AC46–AC51 與 Secret 防洩漏契約，無 Major 問題，可以進入 HANDOFF 階段。

<!-- review complete -->
