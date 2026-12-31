# Task task-106: Traffic 路徑模擬

- **Phase**: `phase-1`
- **Status**: `CLOSED`
- **Spec Reference**: [spec.md](../spec.md)
- **Blueprint Reference**: [phase-1-blueprint.md](../phase-1-blueprint.md)
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Dependencies**: `task-105`

---

## 🎯 Scope

涵蓋 blueprint 需求 **25–27**：

1. **路徑模擬互動介面（需求 25）**：
   - 在 Traffic 頁提供路徑模擬功能：來源可選擇目前專案內的 Pod 或 Ingress 規則（具權限者亦可選擇其他 namespace 的 Pod）；目的地選擇 Service 與 port。
   - 模擬結果逐段呈現（規則、Service、endpoint、來源端 egress、目的端 ingress），每段明確標示 `Allowed`、`Blocked` 或 `Undetermined`，並將同一路徑標示在 `task-105` 的流向圖上。
   - `Blocked` 必須明確指出阻擋的 `NetworkPolicy` 名稱或具體斷點；`Undetermined` 必須說明原因。
2. **標準 Kubernetes NetworkPolicy 模擬引擎（需求 26）**：
   - 依 Kubernetes 標準 `NetworkPolicy` 語意計算：某方向未被任何 policy 選中即放行；多條 policy 取聯集；完整支援 `podSelector`、`namespaceSelector`、兩者並用、`port`、`endPort`、具名 port 與 `protocol`。
   - 以下四種情況必須判定為 `Undetermined` 並附原因：
     1. 缺少必要的讀取權限（如跨 namespace 或 NetworkPolicy／Namespace 讀取權限不足）；
     2. Pod 使用 `hostNetwork`；
     3. 只有 `ipBlock` 規則可能放行 Pod 流量；
     4. 來源為 Ingress，且放行與否取決於 ingress controller 的 namespace 或標籤 — 此情況須額外提示可改選 ingress controller 的 Pod 作為來源。
3. **固定免責註明（需求 27）**：
   - 模擬區固定註明結果係由叢集設定推算，並非真實封包或即時流量，且不包含 `CiliumNetworkPolicy`。

---

## 🔌 Contracts

- 遵守 [spec.md](../spec.md) 第 7 節（Traffic 拓撲圖與路徑模擬契約），與 `task-105` 的流向圖整合路徑高亮。
- 不實作 Cilium Hubble、即時封包、Gateway API、Istio、Traefik CRD 或 CiliumNetworkPolicy 計算；所有跨 namespace 讀取皆須遵守登入者實際 RBAC 權限，遇權限不足降級為 `Undetermined` 而不報錯。

---

## ✅ Acceptance Criteria

對應 blueprint 驗收條件 **25–27**（並維持驗收條件 **1** 通過）：

- **AC25（對應總表 25）**：以單元測試驗證模擬：沒有 policy → `Allowed`；default-deny ingress → `Blocked` 並指出 policy 名稱；default-deny egress → `Blocked` 於來源端；兩條 policy 之一放行 → `Allowed`；`podSelector` 與 `namespaceSelector` 並用、`endPort`、具名 port、`protocol` 不符各有放行與阻擋的案例，結果全部符合 Kubernetes 標準語意。
- **AC26（對應總表 26）**：以單元測試驗證需求 26 列出的四種 `Undetermined` 情況 → 每種都判定為 `Undetermined` 並附原因；以 Ingress 為來源時，附有改選 controller Pod 的提示。
- **AC27（對應總表 27）**：在模擬模式選擇一條會被阻擋的路徑 → 逐段結果顯示 `Blocked` 與 policy 名稱，流向圖標出同一路徑；畫面有「由設定推算、不含 CiliumNetworkPolicy」的固定說明。
