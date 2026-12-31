# Task task-104: Workloads 的儲存與設定（PVC、PV、ConfigMap、Secret）

- **Phase**: `phase-1`
- **Status**: `CLOSED`
- **Spec Reference**: [spec.md](../spec.md)
- **Blueprint Reference**: [phase-1-blueprint.md](../phase-1-blueprint.md)
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Dependencies**: `task-101`, `task-102`, `task-103`

---

## 🎯 Scope

涵蓋 blueprint 需求 **17（補齊全七個分頁）與 44–47**，並完整銜接需求 **42、43** 的視野規則：

1. **Volume Claims（PVC）分頁（需求 44）**：
   - 列出名稱、狀態、綁定的 PV、容量、access mode、StorageClass、使用中的 Pod、Age（`All namespaces` 視野另含 namespace 欄與篩選）。
   - 尚未綁定時 PV 欄顯示 `—`，點開後顯示該 PVC 的 event（共用 `task-102` 事件元件）以說明原因。
   - 對具 PV 讀取權限的管理者，PV 名稱可點選並開啟該 PV；對使用者只顯示純文字名稱，不提供連結，且不向 API 發出任何 PV 讀取請求。
2. **Volumes（PV）分頁（需求 45）**：
   - 僅顯示給能列出 `PersistentVolume` 的使用者；不受專案選擇影響，無 namespace 欄。
   - 列出名稱、狀態、容量、access mode、reclaim policy、StorageClass、綁定的 PVC（`namespace／名稱`，可點選連回 PVC）、Age。
   - 無權限者看不到此分頁；直接開啟 Volumes 網址時顯示 `Access denied` 且無 PV 資料或請求。
3. **ConfigMaps 分頁（需求 46）**：
   - 列出名稱、key 數量、Age（`All namespaces` 視野含 namespace 欄）；點開後檢視各文字 key 內容，二進位內容（`binaryData`）僅顯示大小。
4. **Secrets 分頁與防洩漏（需求 47）**：
   - 列出名稱、類型、key 數量、Age；**清單的 HTTP 回應不可包含 Secret 內容**。
   - 點開後只列出 key，值預設遮蔽，須逐一按下才顯示解碼後內容，離開詳細內容後恢復遮蔽；二進位內容僅顯示大小。
   - 開啟 YAML 前先以 M3 對話框提示會顯示敏感內容。
   - Secret 的值不可寫入 `localStorage`、`sessionStorage`、網址或 `console` 記錄。
   - 沒有列出 Secret 權限者（例如 `alice`）看不到此分頁且無錯誤訊息。
5. **通用操作與命名**：PVC、PV、ConfigMap、Secret 皆依 RBAC 權限提供 YAML 檢視與編輯、建立（`All namespaces` 下建立 namespaced 資源必選 namespace）、刪除（M3 名稱確認對話框）；分頁與介面文字不出現 `v1`、`apps/`、`autoscaling/` 等 API 版本或群組字樣。

---

## 🔌 Contracts

- 接入 `task-103` 的 Workloads 分頁與雙視野框架，遵守 [spec.md](../spec.md) 第 5 節（Workloads 視野與分頁契約）與第 6 節（Secret 清單無資料與防洩漏契約）。
- 在模擬模式補齊 PVC（已綁定與 Pending 含 event）、PV、ConfigMap（含二進位 key）、Secret（metadata-only list 與 RBAC 權限控制）資料。

---

## ✅ Acceptance Criteria

對應 blueprint 驗收條件 **17、44（Volumes 部分）、47–51**（並維持驗收條件 **1、46** 之 ConfigMap 建立未選 namespace 驗證通過）：

- **AC17（對應總表 17）**：開啟 Workloads 的所有七個分頁 → 顯示需求 18、19、44–47 列出的所有欄位，畫面文字不含 `v1`、`apps/` 或 `autoscaling/`。
- **AC44-Volumes（對應總表 44 之 Volumes 與 PV 請求部分）**：以 `dev` 開啟 Workloads → 沒有切換選項與 Volumes 分頁，只有 `dev` 專案資源，且全程沒有送出跨 namespace 或 PV 的讀取請求。
- **AC47（對應總表 47）**：測試資料含一個已綁定與一個 Pending 的 PVC → 前者顯示 PV 名稱、容量與使用中的 Pod，後者 PV 為 `—` 且點開可看到原因 event；`admin` 點選 PV 名稱 → 開啟該 PV 並可由 PV 連回 PVC；`dev` 看到的 PV 名稱不是連結。
- **AC48（對應總表 48）**：以 `dev` 直接開啟 Volumes 的網址 → 顯示 Access denied，且沒有 PV 資料。
- **AC49（對應總表 49）**：開啟 ConfigMap 詳細內容 → 顯示各 key 的文字內容，二進位 key 只顯示大小。
- **AC50（對應總表 50）**：開啟 Secrets 清單並檢查所有回應 → 不含 Secret 的值；點開一個 Secret → 值皆遮蔽，顯示其中一個 → 只有該值解碼後出現，關閉再開啟 → 重新遮蔽；檢查 `localStorage`、`sessionStorage`、網址與 `console` → 不含該值；開啟 YAML → 先出現提示。
- **AC51（對應總表 51）**：以沒有 Secret 列出權限的 `alice` 開啟 Workloads → 沒有 Secrets 分頁，也沒有錯誤訊息；以 `admin` 對 PVC、PV、ConfigMap、Secret 各完成一次建立、YAML 編輯與刪除 → 皆成功（且在 `All namespaces` 建立 ConfigMap 未選 namespace 時無法送出）。
