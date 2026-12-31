# Task task-105: Traffic 資源、流向圖與 Explorer 整理

- **Phase**: `phase-1`
- **Status**: `CLOSED`
- **Spec Reference**: [spec.md](../spec.md)
- **Blueprint Reference**: [phase-1-blueprint.md](../phase-1-blueprint.md)
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Dependencies**: `task-101`

---

## 🎯 Scope

涵蓋 blueprint 需求 **22–24、28**：

1. **Traffic 頁四類資源管理（需求 22）**：
   - 在 `/traffic` 集中瀏覽目前專案的 `Ingress`、`Service`、`Endpoints`、`NetworkPolicy`，依 RBAC 權限提供 YAML 檢視、建立、編輯與刪除（使用 `task-101` M3 對話框）。
   - `Endpoints` 以 `EndpointSlice`（`discovery.k8s.io/v1`）為資料來源，顯示位址、port、ready 狀態與對應 Pod。
2. **由左至右流量流向圖（需求 23）**：
   - 呈現 `Ingress（host 與 path）→ Service（port）→ Endpoints → Pod`，並標示套用於各 Pod 的 `NetworkPolicy`。
   - 點選任一節點高亮所有相連上下游節點並淡化無關節點；再點一次或按 `Esc` 取消高亮；點選節點同時顯示摘要並提供開啟 YAML。
3. **斷點標示與邊界狀態（需求 24）**：
   - 於流向圖直接標出三類斷點：Ingress 指向不存在的 Service 或 port、Service 的 selector 找不到符合的 Pod、沒有 ready 的 endpoint。
   - 沒有被任何 Ingress 指向的 Service 仍須出現在圖中。
   - 專案內無任何流量資源時顯示清楚的空狀態說明。
4. **Explorer 重整（需求 28）**：
   - 改為可搜尋、依類別分組的資源清單。
   - 排除已有專屬頁面的資源類型：`Pod`、`Deployment`、`HorizontalPodAutoscaler`（HPA）、`PersistentVolumeClaim`、`PersistentVolume`、`ConfigMap`、`Secret`、`Ingress`、`Service`、`Endpoints`、`EndpointSlice`、`NetworkPolicy`、`Tenant`、`User`、`Group`。
   - 隱藏使用者無權列出的叢集層級資源。
   - 同一資源有多個 API 版本時，僅列出 API server 偏好的版本。
   - 其餘資源（包含第三方 CRD 如 `Widget`）的檢視、建立、編輯與刪除維持可用。

---

## 🔌 Contracts

- 遵守 [spec.md](../spec.md) 第 7 節（Traffic 拓撲圖與路徑模擬契約），確保拓撲資料模型與流向圖元件可讓 `task-106` 直接疊加模擬路徑高亮而不必重寫圖形元件。
- 沿用 `task-101` 的 M3 色彩角色、鍵盤可及性、響應式規範與 M3 對話框；擴充模擬模式涵蓋 Traffic 四類資源、完整與斷點情境、空專案以及 Explorer 多版本／第三方 CRD 資料。

---

## ✅ Acceptance Criteria

對應 blueprint 驗收條件 **22–24、28**（並維持驗收條件 **1** 通過）：

- **AC22（對應總表 22）**：開啟 Traffic → 可瀏覽四類資源，並以 `admin` 建立、編輯、刪除一個 Service；`alice` 看不到這些寫入操作。
- **AC23（對應總表 23）**：測試資料含完整的 `Ingress → Service → Endpoints → Pod` → 圖中依序相連；點選 Service → 其上下游高亮、無關節點淡化，並可開啟 YAML；按 `Esc` → 恢復。
- **AC24（對應總表 24）**：測試資料含指向不存在 Service 的 Ingress、selector 無符合 Pod 的 Service、沒有 ready endpoint 的 Service，以及沒有 Ingress 的 Service → 前三者各自標出對應的斷點，第四個正常出現在圖中；空專案 → 顯示空狀態。
- **AC28（對應總表 28）**：開啟 Explorer → 資源分組顯示，搜尋 `widget` 只剩相符項目，需求 28 列出的類型都不存在，多版本資源只出現一次；對第三方 `Widget` 完成建立、編輯、刪除。
