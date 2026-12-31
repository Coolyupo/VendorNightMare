# Phase 1 Specification: Console 重新設計與叢集可視化

> **適用範圍**：階段性開發期（Phase Track）。本規格依 [phase-1-blueprint.md](phase-1-blueprint.md) 忠實切割，作為 `phase-1` 各 task 共用邊界與介面契約的單一真相來源。

- **Phase ID**: `phase-1`
- **Blueprint**: `.agentic/phases/phase-1/phase-1-blueprint.md`
- **Base Git Commit**: `e424185efe46e63d90f7ad3d6369537685ba1791`
- **Date**: `2026-12-31`

---

## 🎯 Phase Goals

將 Console 重新設計為一致的 Material Design 3（M3）介面（預設暗色、保留亮色與 System），提供完整的叢集可視化、多視野工作負載與儲存／設定管理、流量拓撲與 NetworkPolicy 路徑模擬、Artifact Hub 風格 Catalog 與來源管理，以及可自訂的部署、範例帳號、映像建置腳本與 Kubernetes 1.37／1.38 支援：

- [ ] **介面與導覽（需求 1–8）**：全站 M3 設計系統、Dark／Light／System 主題（未存偏好與登入頁預設 Dark）、對比度與鍵盤可及性、1440px／390px 響應式版面、新主導覽（Overview、Workloads、Traffic、Catalog、Explorer）與右上角帳號選單、全面改用 M3 對話框。
- [ ] **Overview 首頁與共用基礎（需求 9–16）**：依 `list nodes` 權限呈現叢集視圖或專案視圖、核心服務健康狀態、容量／用量計算與可替換 `MetricsProvider` 界線、全叢集或單專案事件流、最慢 30 秒非破壞性自動更新。
- [ ] **Workloads 強化與雙視野（需求 17–21、42–47）**：依實際權限切換 `All namespaces` 與單一專案視野；完整提供 Deployments（含 HPA、ReplicaSet、Pod 展開）、Pods（真實原因與事件）、Autoscaling（HPA）、Volume Claims（PVC）、Volumes（PV，僅管理者）、ConfigMaps、Secrets（清單不含值、逐一揭露、防洩漏）分頁與事件總覽。
- [ ] **Traffic 與 Explorer（需求 22–28）**：集中管理 Ingress、Service、Endpoints（EndpointSlice）、NetworkPolicy；左至右流向圖與斷點偵測；標準 Kubernetes NetworkPolicy 路徑模擬與 `Undetermined` 判定；Explorer 搜尋、分組、排除專屬頁資源與多版本去重。
- [ ] **Catalog 後端與介面（需求 29–36）**：每 chart 同步最新 10 版與 release 使用中之版本、壞項目隔離、README（128 KiB 截斷）與預設 values 改為詳細頁按需讀取；Artifact Hub 卡片瀏覽、可重整詳細頁、安全 Markdown、管理員來源管理與刪除前 release 影響提示。
- [ ] **部署與環境支援（需求 37–41）**：Helm `gateway.ingress` 完整設定與自動 origin／cookie Secure 處理、`deploy/examples/dev-owner.yaml`、`deploy/gcp/build-images.sh`，以及 Kubernetes 1.37／1.38 支援與文件同步。

### 非目標（明確不做）

- 不串接 Prometheus／Grafana 或歷史趨勢圖（僅保留可替換資料來源界線）。
- 不做 Cilium Hubble、真實封包或即時流量，不顯示或計算 Gateway API、Istio、Traefik CRD、CiliumNetworkPolicy。
- 不直接搜尋 artifacthub.io、不支援 OCI registry chart、不在介面設定私有 repo 憑證、不做手動「立即同步」、不開放非管理員新增 chart 來源。
- 不為 StatefulSet、DaemonSet、Job 建立 Workloads 專屬分頁（維持在 Explorer）；不為 HPA、PVC、PV、ConfigMap、Secret 製作專用建置／編輯表單（以 YAML 編輯即可）；不做 StorageClass 專屬頁、PVC 擴容精靈與 snapshot。
- 不執行部署到 GKE、自動 `docker push`、`gcloud` 登入／IAM 或 image pull secret。
- 不做介面多語系（維持英文）、不做 OIDC 登入；不變更租戶預設 NetworkPolicy 或既有權限模型。

---

## 🛡️ 全域限制（所有 Task 共同遵守）

1. **既有 Gateway 與登入者身分**：所有 Kubernetes 讀寫經由既有 `platform-gateway` 以登入者身分執行；不得擴大 gateway 權限，也不得以平台權限代讀使用者無權查看的資料。
2. **向後相容**：既有 API 路徑、CRD 與 Helm values（含 `gateway.ingress.tls`）不可移除或更名；CRD 僅可新增選填欄位或新增 CRD，既有物件維持有效。重新執行 `crdgen` 後，`deploy/crds/` 與 `deploy/helm/platform-suite/crds/` 必須完全一致。
3. **零新增套件與無外部 CDN**：不可新增 npm 套件或 Rust crate（`web/package.json`、`Cargo.toml` 與各 crate 的 `Cargo.toml` 相依不增加）。字型、圖示與資源隨 Console 內建，不從外部 CDN 載入（chart 自身宣告的圖示網址除外）。
4. **離線與安全驗收**：不可連線或修改使用者目前 kube context，不可執行 `docker push`、`gcloud` 或任何會變更外部服務的指令；一律使用模擬模式、測試替身與離線檢查。
5. **模擬模式涵蓋**：`npm run dev:mock` 與 `npm run check:browser` 須涵蓋本 phase 所有頁面，並提供 `admin`、`alice`、`dev` 三個帳號（密碼與帳號相同）；`dev` 僅能使用 `dev` 專案。
6. **既有測試保護不退化**：既有測試只能因畫面或規格變更調整，不可刪除原保護行為（尤其是帳號隔離、CSRF 與權限檢查）。

---

## 🗺️ Architectural Changes & File Boundary Allocations

`phase-1` 依序一次執行一個 task，後續 task 可安全接續前序成果。各 task 的檔案邊界如下（實際細部檔案清單由各 task 的 Planner 調查程式碼後於 plan 定案）：

| Task ID | 主要負責範圍與檔案邊界 |
| :--- | :--- |
| `task-101` | `web/src/styles/` 或 `web/src/style.css`（M3 tokens 與主題）、`web/src/components/`（共用 M3 對話框／選單／控制項）、`web/src/layouts/`（主導覽與頂部列／帳號選單）、`web/src/routes/Console.tsx`、`web/src/main.tsx`、`web/src/features/Editor.tsx`、`web/src/features/Pod.tsx`、`web/src/features/Resources.tsx`（改用 M3 對話框與色彩角色）、`web/src/mocks/browser.ts`（補上 `dev` 帳號與預設 Dark 主題基礎）、`web/scripts/browser-check.mjs`；若需調整未存偏好預設主題，可調整 `crates/platform-api-types/src/console.rs` 與 `crates/platform-apiserver/src/profile.rs`（維持既有已存偏好相容）。 |
| `task-102` | `web/src/api/metrics.ts`（`MetricsProvider` 介面與 `metrics.k8s.io` 實作）、`web/src/components/EventsPanel.tsx`（共用事件清單／捲動／過濾元件）、`web/src/features/overview/`（叢集視圖、專案視圖、核心服務與容量計算）、`web/src/routes/Console.tsx`（接上 Overview 頁面）、`web/src/mocks/browser.ts`（Node、核心服務、metrics、ResourceQuota、跨 namespace Event mock）。 |
| `task-103` | `web/src/features/workloads/`（視野偵測與切換器、Deployments、Pods、Autoscaling／HPA 分頁、HPA Scale 覆寫確認、Workloads 事件總覽與共用分頁框架）、`web/src/routes/Console.tsx`（Workloads 路由與分頁接線）、`web/src/mocks/browser.ts`（HPA、ReplicaSet、多狀態 Pod、跨 namespace 資源與非 `admins` 群組管理者測試資料）。 |
| `task-104` | `web/src/features/workloads/`（新增 Volume Claims／PVC、Volumes／PV、ConfigMaps、Secrets 分頁與詳情檢視、PV↔PVC 互連、Secret 遮蔽／逐一揭露／YAML 提示）、`web/src/routes/Console.tsx`（Volumes 直接網址 Access denied 路由保護）、`web/src/mocks/browser.ts`（PVC、PV、ConfigMap、Secret metadata-only list 與 RBAC 隔離 mock）。 |
| `task-105` | `web/src/features/traffic/`（Traffic 資源瀏覽、EndpointSlice 對應、左至右流向圖、節點高亮／摘要／YAML、斷點偵測與空狀態）、`web/src/features/explorer/` 與 `web/src/api/discovery.ts`（Explorer 分組、搜尋、專屬頁資源排除、無權限叢集資源隱藏、多版本偏好去重）、`web/src/routes/Console.tsx`、`web/src/mocks/browser.ts`（Ingress、Service、EndpointSlice、NetworkPolicy、多版本與 CRD mock）。 |
| `task-106` | `web/src/features/traffic/simulation.ts`（純函式 Kubernetes NetworkPolicy 路徑模擬引擎與完整單元測試）、`web/src/features/traffic/`（模擬器面板、逐段結果呈現、`Undetermined` 提示、免責註明、與 `task-105` 流向圖路徑疊加高亮）、`web/src/mocks/browser.ts`（供模擬模式測試之 NetworkPolicy 與跨 namespace Pod 資料）。 |
| `task-107` | `crates/platform-api-types/src/catalog.rs`、`crates/platform-api-types/src/lib.rs`、`crates/platform-api-types/src/bin/crdgen.rs`、`deploy/crds/`、`deploy/helm/platform-suite/crds/`、`deploy/helm/platform-suite/templates/catalog/rbac.yaml`、`crates/platform-controller/src/reconcilers/catalog.rs`（與相關 controller／CRD 測試）。 |
| `task-108` | `web/src/features/catalog/`（Artifact Hub 卡片、搜尋／來源／類別篩選、可重整 chart 詳細頁、安全 Markdown 渲染器、按需詳情載入、管理員來源管理 CRUD 與自動同步狀態更新、刪除來源前 release 影響對話框、既有 release 生命週期與表單／YAML 編輯）、`web/src/routes/Console.tsx`（`/catalog/...` 詳細頁網址）、`web/src/mocks/browser.ts`、`web/scripts/browser-check.mjs`。 |
| `task-109` | `deploy/helm/platform-suite/Chart.yaml`、`deploy/helm/platform-suite/values.yaml`、`deploy/helm/platform-suite/templates/gateway/`、`deploy/helm/platform-suite/templates/NOTES.txt`、`deploy/examples/dev-owner.yaml`、`deploy/gcp/build-images.sh`、`tests/e2e/`（1.37／1.38 版本檢查與相關離線測試）、相關 README／文件（以及全 phase 驗收條件 1–3 最終確認）。 |

---

## 🔌 API & Module Contracts

以下契約定義跨 task 銜接的介面與資料邊界，各 task 的 Planner 與 Implementer 必須遵守。

### 1. M3 主題、導覽與對話框契約（`task-101` 提供，全前端共用）

- **色彩與主題**：所有 UI 顏色皆取自單一組 M3 色彩角色 CSS 自訂屬性（`--md-sys-color-*` 等語意 token），元件原始碼不得寫死固定色碼（主題 token 定義檔除外）。
- **主題狀態與預設**：
  - 支援 `'dark' | 'light' | 'system'`。
  - 登入頁（未登入）與從未儲存過 `UserPreference` 的使用者一律套用 `dark`。已儲存的偏好（含 `light`、`dark`、`system`）照舊生效並於重整後保留。
  - 後端 `UserPreference` 若尚未建立，`GET /apis/console.api.akuma.io/v1alpha1/me` 應回傳預設 `dark`（或可區分未儲存狀態使前端呈現 `dark`，且不破壞已存有 `theme: system`／`light`／`dark` 之現有物件）。
- **路由表**：
  - `/`、`/overview` → Overview（登入後與 `/` 皆導向／顯示 Overview）
  - `/workloads`（及分頁子路徑／查詢參數，含 Volumes 直接網址供 `task-104` 檢查權限）→ Workloads
  - `/traffic` → Traffic
  - `/catalog`（及 `task-108` 的 chart 詳細頁網址如 `/catalog/:source/:chart`）→ Catalog
  - `/explorer` → Explorer
  - `/settings` → Settings
  - `/admin/tenants`、`/admin/users`、`/admin/groups` → IAM 管理頁（無權限者顯示 `Access denied`）
- **M3 對話框 API**：提供共用確認／輸入確認對話框元件，完全取代瀏覽器原生 `window.alert`、`window.confirm`、`window.prompt`。刪除資源對話框須強制輸入完整資源名稱相符才可確認。

### 2. 模擬模式帳號契約（`task-101` 建立基礎，各前端 task 補齊該頁資料）

- `npm run dev:mock` 與 `npm run check:browser` 固定提供三個本機帳號（密碼與帳號相同）：
  - `admin`（群組 `akuma:admins`）：全叢集管理權限，可看所有 namespace、PV、Secrets、IAM 管理與 Catalog 來源管理。
  - `alice`（群組 `akuma:team-a-dev`，僅 `team-a` 唯讀／無 Secret list 權限、無寫入與 IAM 權限）：用於驗證受限角色隱藏寫入按鈕與無 Secret 權限時不顯示 Secrets 分頁且無錯誤。
  - `dev`（`dev` tenant 的 `admin`，僅能存取 `dev` 專案，無叢集 Node／PV／IAM／CatalogSource 權限）：用於驗證專案視圖、使用者視野隔離、`Access denied` 與一般專案管理操作。

### 3. 可替換 Metrics 資料來源契約（`task-102` 提供，`task-103` 消費）

```typescript
export interface ResourceUsage {
  cpuNanoCores: number;     // 以固定整數或 nanocores/millicores 表示，避免浮點誤差
  memoryBytes: number;
}

export interface NodeMetricsSnapshot {
  available: boolean;
  reason?: string;
  byNode: Record<string, ResourceUsage>;
}

export interface PodMetricsSnapshot {
  available: boolean;
  reason?: string;
  /** key: `${namespace}/${name}` */
  byPod: Record<string, ResourceUsage>;
}

export interface MetricsProvider {
  readonly id: string;
  getNodeMetrics(signal?: AbortSignal): Promise<NodeMetricsSnapshot>;
  getPodMetrics(namespace?: string, signal?: AbortSignal): Promise<PodMetricsSnapshot>;
}
```

- 預設實作對接 `metrics.k8s.io/v1beta1`（透過既有 gateway `/k8s/clusters/local/apis/metrics.k8s.io/v1beta1/...`）。
- 404／503／不可用時回傳 `{ available: false, reason, byNode/byPod: {} }`，不拋出整頁錯誤；畫面用量欄位顯示 `—` 並附說明。
- 畫面元件透過 React Context／props 注入 `MetricsProvider`，測試可替換為自訂假實作而不改動任何畫面元件（需求 13、驗收條件 14）。

### 4. 共用 Event 清單契約（`task-102` 提供，`task-103`、`task-104` 消費）

- 支援正規化不同格式之 Kubernetes Event 時間欄位（依序採用 `eventTime`、`series.lastObservedTime`、`lastTimestamp`、`firstTimestamp`、`metadata.creationTimestamp`），依最後發生時間**由新到舊**排序。
- 固定高度區塊內以滾輪捲動，最多顯示最新 500 筆；超過 500 筆時明確註明總數。
- 欄位包含：時間、類型（Warning 以顏色加上文字或圖示雙重區分）、原因、物件、訊息、次數；跨 namespace 模式（Overview 叢集視圖、Workloads `All namespaces`）額外顯示 `Namespace` 欄。
- 支援切換「只看 Warning」；30 秒輪詢更新時不清空既有清單，且維持使用者目前的捲動位置（scroll anchoring）。
- 同時支援全叢集、單一 namespace 與單一物件（特定 Pod 或 PVC 的 `involvedObject`）過濾。

### 5. Workloads 視野與分頁契約（`task-103` 建立，`task-104` 擴充）

- **視野判定**：透過 `SelfSubjectAccessReview`（`verb: 'list'`, `group: ''`, `resource: 'pods'`, 無 namespace）判斷是否具全叢集 Pod 列表權限，**嚴禁依帳號名稱或群組名稱判斷**。
  - 管理者：可在 `All namespaces`（預設）與單一專案間切換，並提供 namespace 篩選；切換分頁時保留視野與篩選。
  - 非管理者：固定目前專案，隱藏切換選項，絕不送出跨 namespace 列表請求。
- **分頁順序（需求 17）**：`Deployments` → `Pods` → `Autoscaling` → `Volume Claims` → `Volumes`（僅具備 `list persistentvolumes` 權限者顯示）→ `ConfigMaps` → `Secrets`（僅於目前視野具備 `list secrets` 權限者顯示）。分頁與介面文字不出現 `v1`、`apps/v1`、`autoscaling/` 等 API 版本或群組字樣（YAML 內容除外）。
- **PV ↔ PVC 互連（`task-104`）**：`task-104` 須支援在 Volume Claims 點選已綁定 PV 名稱切換／開啟該 PV（僅管理者），以及在 Volumes 點選已綁定 PVC（`namespace/name`）開啟該 PVC。

### 6. Secret 清單無資料與防洩漏契約（`task-104`）

- 取得 Secret 清單時，請求必須使用不回傳 `data`/`stringData` 的投影（例如 `Accept: application/json;as=Table;v=v1;g=meta.k8s.io` 搭配 `includeObject=Metadata` 或 `None`，並由 MSW mock 嚴格比照僅回傳 metadata／table columns），確保 HTTP 清單回應完全不含 Secret 值。
- 僅於使用者點開單一 Secret 詳情時才 `GET` 該 Secret；所有 key 值預設遮蔽，逐一點擊才解碼顯示；離開詳情即重設遮蔽狀態；二進位值僅顯示位元組大小；開啟 YAML 前先彈出 M3 警告對話框。
- Secret 值嚴禁寫入 `localStorage`、`sessionStorage`、URL 路徑／查詢／hash 或 `console.*`。

### 7. Traffic 拓撲圖與路徑模擬契約（`task-105` 提供，`task-106` 消費）

- `task-105` 建立結構化的拓撲資料模型（節點類型 `ingress | service | endpoints | pod | policy`、有向邊、斷點標記）與流向圖元件，對外暴露 `highlightedPath?: { nodeIds: string[]; edgeIds: string[]; status: 'Allowed' | 'Blocked' | 'Undetermined' }`（或等價介面）供 `task-106` 在同一張圖上疊加模擬路徑高亮。
- `task-106` 提供純函式模擬引擎（不依賴 DOM，可直接由 Vitest 單元測試涵蓋需求 26 所有規則與 4 種 `Undetermined` 情境），將評估結果（逐段清單 + 路徑節點／邊 ID）回饋至 Traffic 畫面與流向圖。

### 8. Catalog CRD、按需詳情與同步契約（`task-107` 提供，`task-108` 消費）

- **向後相容的 `CatalogTemplateSpec` 選填欄位擴充**（`catalog.akuma.io/v1alpha1`）：
  - 保留既有全部欄位（`sourceName`、`chart`、`version`、`digest`、`displayName`、`category`、`description`、`icon`、`valuesSchema`）。
  - 新增選填欄位供清單與詳情頁顯示：`appVersion?: string`、`created?: string`（發布日期）、`kubeVersion?: string`、`home?: string`、`sources?: string[]`、`maintainers?: { name: string; email?: string; url?: string }[]`。
  - **嚴格禁止**將 `readme` 或預設 `values.yaml` 放入 `CatalogTemplate`。
- **新增按需詳情 CRD（例如 `CatalogChartDetail`，`catalog.akuma.io/v1alpha1`，Cluster-scoped）**：
  - 每個 `(sourceName, chart)` 對應一份詳情物件（或固定決定性命名 `<sourceName>-<chart>`／含安全 hash 符合 63 字元 DNS label 並由 `CatalogTemplate.spec.detailRef` 或決定性規則對應），存放該 chart 最新版本的 `version`、`digest`、`readme?: string`、`readmeTruncated?: boolean`、`defaultValues?: string`。
  - README 超過 128 KiB（131,072 bytes）時於 controller 側安全截斷（不切斷 UTF-8 字元）並標記 `readmeTruncated: true`。
  - `deploy/helm/platform-suite/templates/catalog/rbac.yaml` 須讓 `akuma:catalog-reader`（`system:authenticated`）具備對該詳情 CRD 的唯讀權限，讓 `platform-controller-catalog` 具備管理權限；前端僅在開啟 chart 詳細頁時才 `GET` 該詳情物件。
- **`CatalogSource` 同步語意與狀態**：
  - 每個 chart 僅同步最新 10 個版本，加上任何目前仍被任一 namespace 的 `CatalogRelease` 引用的版本（受保護不被剪枝）。
  - 單一壞 chart 項目不影響同一來源其他 chart 同步；`CatalogSource.status` 反映同步狀態（同步中／成功／失敗）、`lastSyncTime`、`templateCount` 及條件訊息（包含失敗原因或部分壞項目警示）；連線失敗、404 或無效 YAML 時保留先前已同步的 `CatalogTemplate`（與詳情物件）繼續可用。
- **CRD 同步**：`task-107` 必須重新執行 `crdgen` 並更新 `deploy/crds/` 與 `deploy/helm/platform-suite/crds/`，確保兩處完全一致。

### 9. 部署、範例帳號、建置腳本與 K8s 1.37／1.38 契約（`task-109`）

- **Helm `gateway.ingress`**：
  - `values.yaml` 完整定義並註解：`enabled: false`、`host: ""`、`className: ""`、`annotations: {}`、`tlsSecretName: ""`、`insecureHttp: false`（保留既有 `tls` 相容）。
  - 驗證防呆：`enabled=true` 且 `host` 為空 → `fail` 並說明原因；`insecureHttp=true` 且設定 `tlsSecretName` → `fail` 並說明原因。
  - `className` 留空時不輸出 `ingressClassName`。
  - `AKUMA_ALLOWED_ORIGINS` 自動附加 `https://<host>`（`insecureHttp=true` 時為 `http://<host>`），不覆蓋既有的 `gateway.allowedOrigins` 清單。
  - `AKUMA_COOKIE_SECURE` 預設維持 `true`；僅於 `insecureHttp=true` 時設為 `false`，並於 `NOTES.txt` 印出僅供測試警告。
- **`deploy/examples/dev-owner.yaml`**：單檔可 `kubectl apply`，建立 Namespace `dev`（帶 `tenancy.akuma.io/tenant: dev`）、Tenant `dev`（`admins` 含 User `dev`）、User `dev` 與 `akuma-credentials/user-dev` Secret（密碼 `dev` 的 Argon2id 雜湊，無明文密碼欄位）；註明用途、實際產生的 namespace 層級 `admin` RoleBinding（無 ClusterRoleBinding）、套用／移除方式與弱密碼警告；Helm chart 預設不建立此帳號。
- **`deploy/gcp/build-images.sh`**：預設建置三個 Artifact Registry image（`asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma/platform-{controller,apiserver,gateway}:dev`），gateway 帶 `--build-arg BUILD_WEB=true`；支援參數覆寫 registry／tag 與篩選元件、`--help`、任意工作目錄執行、任一失敗非 0 結束並指明元件、不執行 `docker push`/`docker login`/`gcloud`、成功後印出 `docker push` 與 Helm 參數。
- **Kubernetes 1.37／1.38**：`Chart.yaml` 支援 1.37／1.38 並拒絕 1.36；`preflight.image.tag` 預設 `"1.38.0"`；`tests/e2e/live/install.mjs`（含離線測試）接受 1.37 與 1.38 並拒絕 1.36 與 1.39；`kind-config.yaml` 維持 `kindest/node:v1.37.0`；同步更新相關文件。

---

## 📊 需求 → Task 對照表

| 需求編號 | 需求摘要 | 負責 Task |
| :--- | :--- | :--- |
| 1 | 全站 M3 設計系統與單一色彩角色（無固定色碼） | `task-101` |
| 2 | Dark／Light／System 主題，登入頁與未存偏好預設 Dark | `task-101` |
| 3 | 對比度（4.5:1／3:1）、鍵盤操作與可見 focus | `task-101` |
| 4 | 1440px／390px 響應式、無整頁水平捲軸、窄螢幕可收合導覽 | `task-101` |
| 5 | 主導覽順序（Overview、Workloads、Traffic、Catalog、Explorer）與 `/` 預設 Overview | `task-101` |
| 6 | 右上角帳號選單（依權限顯示項目、Esc／點外關閉） | `task-101` |
| 7 | 既有網址相容與 `/admin/*` 無權限 Access denied | `task-101` |
| 8 | 全面改用 M3 對話框取代原生 `prompt`/`alert`/`confirm`，刪除須輸入完整名稱 | `task-101` |
| 9 | Overview 叢集視圖：K8s 版本、Node Ready/Total、整體狀態（Healthy/Degraded/Unknown） | `task-102` |
| 10 | Overview `kube-system` 與 `platform-system` 核心服務及控制平面 static Pod 狀態 | `task-102` |
| 11 | Overview CPU／記憶體／Pod 全叢集與逐 Node 容量、request、用量（排除 Succeeded/Failed Pod） | `task-102` |
| 12 | metrics API 不可用時降級顯示 `—` 與說明（Overview 與 Workloads） | `task-102`（共用）、`task-103`（消費） |
| 13 | 用量資料與畫面間可替換界線（本次僅 `metrics.k8s.io`） | `task-102` |
| 14 | Overview 叢集視圖跨 namespace event（含 namespace 欄） | `task-102` |
| 15 | Overview 專案視圖（無 Node 權限者：Pod 狀態、Deployment、ResourceQuota、專案 event） | `task-102` |
| 16 | Overview 最慢 30 秒自動更新、顯示最後更新時間、不清空既有內容 | `task-102` |
| 17 | Workloads 七個分頁順序與純文字名稱（不含 API 版本／群組字樣） | `task-103`（基礎與前三頁）、`task-104`（後四頁完成） |
| 18 | Deployments（含 HPA、展開 ReplicaSet／Pod）與 Autoscaling（HPA）分頁 | `task-103` |
| 19 | Pods 分頁（真實原因狀態、展開容器狀態與 Pod event） | `task-103` |
| 20 | Workloads（及 Pod）事件總覽：最新 500 筆、固定高度捲動、Warning 篩選、30 秒無打斷更新 | `task-102`（共用元件）、`task-103`（整合） |
| 21 | 保留 Workloads 既有操作與 RBAC 控管、有 HPA 時 Scale 覆寫提示 | `task-103` |
| 22 | Traffic 瀏覽與 CRUD（Ingress、Service、EndpointSlice 驅動之 Endpoints、NetworkPolicy） | `task-105` |
| 23 | Traffic 由左至右流向圖、NetworkPolicy 標示、節點選取高亮／Esc 取消／摘要與 YAML | `task-105` |
| 24 | Traffic 斷點標示、無 Ingress 的 Service 顯示、空專案空狀態 | `task-105` |
| 25 | Traffic 路徑模擬介面、逐段判定（Allowed／Blocked／Undetermined）與流向圖路徑標示 | `task-106` |
| 26 | 標準 Kubernetes NetworkPolicy 模擬語意與四種 Undetermined 條件及提示 | `task-106` |
| 27 | 模擬區固定免責註明（設定推算、非真實流量、不含 CiliumNetworkPolicy） | `task-106` |
| 28 | Explorer 可搜尋分組清單、排除專屬頁資源、隱藏無權限叢集資源、多版本去重與 CRD CRUD | `task-105` |
| 29 | Catalog 卡片檢視、預設圖示 fallback、關鍵字與來源／類別篩選 | `task-107`（資料）、`task-108`（介面） |
| 30 | Chart 詳細頁（獨立網址可重整、README、版本清單、元資料、預設 values、Install、空欄隱藏） | `task-107`（資料）、`task-108`（介面） |
| 31 | README／預設 values 按需載入（清單不含）、128 KiB 截斷、安全 Markdown 與連結白名單 | `task-107`（後端）、`task-108`（前端） |
| 32 | 管理員 Catalog 來源管理 CRUD、狀態／同步時間／版本數／錯誤、免重整自動同步結果 | `task-107`（狀態）、`task-108`（介面） |
| 33 | URL scheme 送出前檢查；無法連線／404／格式錯誤顯示原因並保留既有 chart | `task-107`（後端）、`task-108`（前端） |
| 34 | 刪除來源前對話框列出受影響 release 與升級影響說明 | `task-108` |
| 35 | 每 chart 僅同步最新 10 版 + release 使用中之版本保留 + 壞項目隔離 | `task-107` |
| 36 | 保留既有 Catalog release 清單、安裝、升級、刪除、schema 表單與 YAML 編輯 | `task-108` |
| 37 | Helm `values.yaml` 完整 `gateway.ingress` 設定、空 `className`、缺 `host` 中止 | `task-109` |
| 38 | Ingress 自動加入 `allowedOrigins`、預設 HTTPS／Secure cookie、`insecureHttp` 規則與衝突中止 | `task-109` |
| 39 | `deploy/examples/dev-owner.yaml`（namespace/tenant/user/雜湊密碼、`admin` RoleBinding、不自動建） | `task-109` |
| 40 | `deploy/gcp/build-images.sh`（三個預設 image、覆寫參數、單元件、`--help`、不 push／login） | `task-109` |
| 41 | Kubernetes 1.37／1.38 支援、preflight `1.38.0`、e2e 版本檢查、kind 維持 `1.37.0` 與文件更新 | `task-109` |
| 42 | Workloads 權限導向雙視野（管理者預設 `All namespaces`、使用者鎖定專案、標示目前視野） | `task-103`（主實作）、`task-104`（遵循） |
| 43 | `All namespaces` 之 namespace 欄、篩選、列操作作用於所屬 namespace、建立前選 namespace、跨分頁保留 | `task-103`（主實作）、`task-104`（遵循） |
| 44 | Volume Claims（PVC）分頁、未綁定 event、管理者 PV 連結 vs 使用者純文字且不讀 PV | `task-104` |
| 45 | Volumes（PV）分頁（僅權限者、無 namespace 欄、連回 PVC、無權限直連顯示 Access denied） | `task-104` |
| 46 | ConfigMaps 分頁與詳情（文字內容、二進位僅顯示大小） | `task-104` |
| 47 | Secrets 分頁（清單不含值、逐一揭露、離開重遮蔽、YAML 提示、禁寫儲存／URL／console、RBAC CRUD） | `task-104` |

---

## ✅ 驗收條件 → Task 對照表

| 驗收條件 | 驗證重點 | 負責 Task |
| :--- | :--- | :--- |
| 1 | `web/` lint、typecheck、test、build、check:browser 皆 exit 0 | 各前端 task 持續驗證，`task-109` 最終確認 |
| 2 | `cargo test --offline --locked --workspace` 與 `tests/e2e/run.sh offline` 皆 exit 0 | `task-101`（若改 Rust）、`task-107`、`task-109` 最終確認 |
| 3 | 無新增 npm／Rust 套件；`crdgen` 後 `deploy/crds` 與 chart CRDs 無差異 | `task-107`（CRD 與 Rust 相依）、`task-109` 全 phase 最終確認 |
| 4–9 | 主題預設與切換、對比度與無固定色碼、1440px／390px 版面、導覽與帳號選單、鍵盤與 Esc、M3 刪除確認對話框 | `task-101` |
| 10–16 | Overview 叢集視圖、Degraded／Down／Unknown／Scaled to zero、容量手算、metrics 404/503 降級、假 MetricsProvider 替換、專案視圖、跨 ns event 與 30 秒更新 | `task-102` |
| 17 | Workloads 全部分頁欄位與無 API 版本／群組字樣 | `task-104`（涵蓋 `task-103` + `task-104` 全部七頁） |
| 18–21 | Deployments／HPA／ReplicaSet／Pod 展開、Pod 真實原因與事件、600 筆 event 與捲動／Warning 篩選、HPA Scale 覆寫提示與 RBAC | `task-103` |
| 22–24, 28 | Traffic 四類資源與 RBAC、流向圖高亮／YAML／Esc、斷點與無 Ingress Service／空狀態、Explorer 分組／搜尋／排除／去重／CRD CRUD | `task-105` |
| 25–27 | NetworkPolicy 模擬語意單元測試、4 種 Undetermined 案例、模擬模式阻擋路徑與免責註明 | `task-106` |
| 29–32, 35–36 | Catalog 卡片與篩選、詳細頁重整與安裝、清單不含 README/values 與安全 Markdown／截斷、來源管理與 URL 檢查、刪除前 release 影響對話框、既有 release 生命週期 | `task-108` |
| 33–34 | 本機假 repo 測試（正常／404／壞 YAML／壞項目保留既有 chart）、6,000 版本截留最新 10 版 + release 引用版本保留 | `task-107` |
| 37–43 | Helm Ingress 模板與防呆、`insecureHttp` 與警告、`dev-owner.yaml` 雜湊／CRD／RoleBinding 與 Helm 不自動建、`build-images.sh` 假 docker 測試、K8s 1.37／1.38 模板與 e2e 離線測試 | `task-109` |
| 44–46 | Workloads 管理者預設 `All namespaces` 與篩選保留、`dev` 隔離、非 `admins` 群組管理者視野、同名跨 ns Scale 與建立必選 ns | `task-103`（核心）、`task-104`（確認 Volumes 部分與零 PV 請求） |
| 47–51 | PVC 綁定／Pending 與 PV 互連、`dev` 直連 Volumes Access denied、ConfigMap 文字／二進位、Secret 清單無值／遮蔽／防洩漏／YAML 提示、`alice` 隱藏 Secrets 與四類資源 CRUD | `task-104` |

---

## 📋 Task Breakdown & Execution Order

以下 9 個 task 依序執行，每個 task 對應 `.agentic/phases/phase-1/tasks/<task ID>-<slug>.md`；三關卡簽核由 orchestrator 維護於 `.agentic/records/phase-1/03-approval/sign-off.md`。

| 執行順序 | Task ID | 名稱 | 任務檔 | 相依 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `task-101` | M3 設計基礎與導覽 | [task-101-m3-foundation-and-navigation.md](tasks/task-101-m3-foundation-and-navigation.md) | None |
| 2 | `task-102` | Overview 與共用的用量、event 呈現 | [task-102-overview-and-shared-metrics-events.md](tasks/task-102-overview-and-shared-metrics-events.md) | `task-101` |
| 3 | `task-103` | Workloads 的視野切換與 Deployments、Pods、Autoscaling | [task-103-workloads-scope-and-core-tabs.md](tasks/task-103-workloads-scope-and-core-tabs.md) | `task-101`, `task-102` |
| 4 | `task-104` | Workloads 的儲存與設定（PVC、PV、ConfigMap、Secret） | [task-104-workloads-storage-and-config.md](tasks/task-104-workloads-storage-and-config.md) | `task-101`, `task-102`, `task-103` |
| 5 | `task-105` | Traffic 資源、流向圖與 Explorer 整理 | [task-105-traffic-topology-and-explorer.md](tasks/task-105-traffic-topology-and-explorer.md) | `task-101` |
| 6 | `task-106` | Traffic 路徑模擬 | [task-106-traffic-path-simulation.md](tasks/task-106-traffic-path-simulation.md) | `task-105` |
| 7 | `task-107` | Catalog 後端同步與資料 | [task-107-catalog-backend-sync-and-metadata.md](tasks/task-107-catalog-backend-sync-and-metadata.md) | None（可獨立驗證；依序於 `task-106` 後執行） |
| 8 | `task-108` | Catalog 介面與來源管理 | [task-108-catalog-ui-and-source-management.md](tasks/task-108-catalog-ui-and-source-management.md) | `task-101`, `task-107` |
| 9 | `task-109` | 部署、`dev` 範例與 build 腳本 | [task-109-deployment-examples-build-and-k8s-138.md](tasks/task-109-deployment-examples-build-and-k8s-138.md) | `task-101`–`task-108`（並做全 phase 最終驗收確認） |
