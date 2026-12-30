# Phase 2 Blueprint：Console 重新設計與叢集可視化

> 存放位置：`.agentic/phases/phase-2/phase-2-blueprint.md`。核可後只需要存檔，不要開始實作；由使用者執行 `acps-loop start phase-2-blueprint.md`。
> Owner 會依這份文件切割 task；每個 task 的實作步驟由各自的 Planner 規劃，這裡不需要寫。

## 目標

使用者登入後，第一眼就能看到叢集是否健康、容量剩多少、最近發生什麼事。之後能在同一套 Material Design 3（M3）介面中：

- 看懂工作負載的副本、HPA、用量與事件，以及它們使用的儲存與設定；管理者可看全叢集，使用者只看自己的專案。
- 追蹤流量從 Ingress 到 Pod 的路徑，並知道會不會被 NetworkPolicy 擋下。
- 像逛 Artifact Hub 一樣瀏覽、安裝 Helm chart；管理員可在介面加入遠端 repo。

部署時，使用者能自訂 Ingress host、用一份範例建立 `dev` 帳號，並用一個腳本 build 出符合 Artifact Registry 路徑的 image。

## 範圍

- 要做：
  - 全站 M3 重新設計，預設暗色並保留亮色；導覽列與右上角帳號選單重整。
  - 新的 Overview 首頁、強化的 Workloads（含 PVC、PV、ConfigMap、Secret，並區分管理者與使用者視野）、新的 Traffic 頁、整理後的 Explorer。
  - Artifact Hub 形式的 Catalog，以及 chart 來源管理。
  - Helm chart 的 Ingress 設定、`dev` 使用者範例、image build 腳本、Kubernetes 1.38 支援。
- 不做：
  - Prometheus、Grafana 等 metrics service 的串接與歷史趨勢圖，只保留可替換的資料來源。
  - Cilium Hubble、真實封包或即時流量；Gateway API、Istio、Traefik CRD、CiliumNetworkPolicy 的顯示與計算。
  - 直接搜尋 artifacthub.io、OCI registry 形式的 chart、在介面設定私有 repo 的憑證、手動「立即同步」。
  - 非管理員新增 chart 來源。
  - StatefulSet、DaemonSet、Job 的 Workloads 專屬頁面，它們仍在 Explorer。
  - 建立或編輯 HPA、PVC、PV、ConfigMap、Secret 的專用表單，以 YAML 編輯即可；StorageClass 的專屬頁面、PVC 擴容精靈與 snapshot。
  - 部署到 GKE、自動 push image、gcloud 登入或 IAM 設定、image pull secret。使用者會自行處理。
  - 介面多語系，文字維持英文；OIDC 登入。
  - 變更租戶的預設 NetworkPolicy 或既有權限模型。

## 需求

### 介面與導覽

1. 全站（含登入頁、對話框、編輯器、終端機）採用 M3：色彩角色、字級、圓角、層級，以及 hover／focus／pressed／disabled 狀態一致。所有顏色都來自同一組 M3 色彩角色，元件不另寫固定色碼。
2. 主題有 Dark、Light、System 三種。登入頁與從未儲存過主題的使用者為 Dark；已儲存的偏好照舊生效，重新整理後保留。
3. 兩種主題的一般文字與背景對比至少 4.5:1，大字與圖示至少 3:1。所有操作可用鍵盤完成，且看得到 focus 位置。
4. 介面在 1440px 與 390px 寬度都可使用，整頁不出現水平捲軸；寬表格只在自己的容器內捲動。窄螢幕的主導覽可收合。
5. 主導覽依序為 Overview、Workloads、Traffic、Catalog、Explorer。登入後與開啟 `/` 時顯示 Overview。
6. 右上角為帳號按鈕，點開後的選單依序列出 Tenants、Users、Groups、Settings、Sign out，並顯示目前使用者名稱。這些項目不再出現於主導覽。沒有 IAM 管理權限的人只看到 Settings 與 Sign out。選單可用 Esc 或點選外部關閉。
7. 既有網址 `/workloads`、`/catalog`、`/explorer`、`/settings`、`/admin/tenants`、`/admin/users`、`/admin/groups` 繼續有效；無權限者直接開啟 `/admin/*` 仍顯示 Access denied。
8. 不再使用瀏覽器原生的 `prompt`／`alert`／`confirm`，改用 M3 對話框。刪除資源仍需輸入完整名稱才能確認。

### Overview

9. 能列出叢集 Node 的使用者看到叢集視圖：Kubernetes 版本、Node Ready 數／總數，以及整體狀態。所有 Node 都 Ready 且下一項的服務全部 Healthy 時為 `Healthy`，否則為 `Degraded`。資料讀取失敗時為 `Unknown`，不可顯示成 Healthy。
10. 叢集視圖分兩區列出 `kube-system` 與 `platform-system` 的核心服務：Deployment、StatefulSet、DaemonSet，以及 `kube-system` 中控制平面的 static Pod（kube-apiserver、etcd、kube-controller-manager、kube-scheduler，存在才列）。每項顯示 ready／desired、重啟次數與狀態：全部 ready 為 `Healthy`，部分為 `Degraded`，全無為 `Down`；desired 為 0 時顯示 `Scaled to zero`，不影響整體狀態。
11. 叢集視圖顯示 CPU、記憶體、Pod 數的容量：全叢集合計與每個 Node 的 allocatable、已 request 量與比例。metrics API 可用時，另外顯示 CPU 與記憶體的實際用量。已結束（Succeeded、Failed）的 Pod 不計入。
12. metrics API 不可用時，Overview 與 Workloads 的其他內容照常顯示，用量欄位顯示 `—` 並說明 metrics 無法取得，不出現整頁錯誤。
13. 用量資料與畫面之間有明確的替換界線：日後改接其他 metrics service 時，只需提供另一個來源，不必改動畫面。這次唯一的來源是 `metrics.k8s.io`。
14. 叢集視圖顯示所有 namespace 的 event，規則同需求 20，並多一欄 namespace。
15. 不能列出 Node 的使用者看到專案視圖：目前專案的 Pod 各狀態數量、Deployment 可用數量、ResourceQuota 用量（沒有則說明未設定）與該 namespace 的 event。不可出現叢集層級的資料，也不可因權限不足而顯示錯誤。
16. Overview 的資料最慢每 30 秒更新一次，並顯示最後更新時間；更新時不清空既有內容。

### Workloads

17. Workloads 的分頁依序為 Deployments、Pods、Autoscaling（HPA）、Volume Claims（PVC）、Volumes（PV，僅管理者）、ConfigMaps、Secrets，預設為 Deployments；視野規則見需求 42–47。名稱只用一般文字，不出現 `v1`、`apps/v1`、`deployments.apps · v1` 這類 API 版本或群組字樣；YAML 內容除外。
18. Deployments 列出名稱、狀態、Ready（ready／desired）、Up-to-date、Available、HPA、CPU 與記憶體用量、Age。HPA 欄顯示目前副本數、min–max 與各指標的目前值／目標值，沒有 HPA 時為 `—`。點開後可看到它的 ReplicaSet（revision、desired、ready、Age）與所屬 Pod。Autoscaling 分頁列出目標、min、max、目前與期望副本數、各指標的目前值／目標值，以及無法擴縮的原因。
19. Pods 列出名稱、狀態、Ready 容器數、重啟次數、Node、IP、CPU 與記憶體用量、Age。狀態要反映實際原因，例如 `CrashLoopBackOff`、`ImagePullBackOff`、`Terminating`，而非只顯示 phase。點開後可看到容器狀態與該 Pod 自己的 event。
20. Workloads 頁顯示目前 namespace（全叢集視野時為所有 namespace，並多一欄 namespace）的 event 總覽：依最後發生時間由新到舊，在固定高度的區塊內以滾輪捲動，最多顯示最新 500 筆，超過時註明總數。每筆有時間、類型、原因、物件、訊息、次數；Warning 以顏色及文字或圖示區分；可切換只看 Warning；新事件在 30 秒內出現，且不打斷使用者目前的捲動位置。Pod 的 event 使用相同的排序與呈現。
21. 保留既有操作：YAML 檢視與編輯、建立、刪除、Scale、Restart rollout、Logs、Terminal，並依權限顯示。對有 HPA 的 Deployment 執行 Scale 時，先提示副本數會被 HPA 覆寫，使用者確認後仍可執行。

### Traffic 與 Explorer

22. 新的 Traffic 頁集中顯示目前專案的 Ingress、Service、Endpoints、NetworkPolicy，四類都可瀏覽，並依權限檢視 YAML、建立、編輯與刪除。Endpoints 以 EndpointSlice 為資料來源，顯示位址、port、ready 狀態與對應的 Pod。
23. Traffic 以由左至右的流向圖呈現 Ingress（host 與 path）→ Service（port）→ Endpoints → Pod，並標示哪些 NetworkPolicy 套用於 Pod。點選任一節點時，高亮所有與它相連的上下游，其餘淡化；再點一次或按 Esc 取消。點選節點也能看到它的摘要並開啟 YAML。
24. 流向圖直接標出斷點：Ingress 指向不存在的 Service 或 port、Service 的 selector 找不到 Pod、沒有 ready 的 endpoint。沒有 Ingress 的 Service 也要出現在圖中。專案內沒有任何流量資源時顯示空狀態說明。
25. Traffic 提供路徑模擬：來源可選專案內的 Pod 或 Ingress 規則，有權限的人也可選其他 namespace 的 Pod；目的地選 Service 與 port。結果逐段列出（規則、Service、endpoint、來源端 egress、目的端 ingress），每段標示 `Allowed`、`Blocked` 或 `Undetermined`，並在流向圖上標出路徑。Blocked 必須指出是哪些 NetworkPolicy 或哪個斷點；Undetermined 必須說明原因。
26. 模擬依 Kubernetes 標準 NetworkPolicy 語意計算：沒有被任何 policy 選中的方向即放行；多條 policy 取聯集；支援 podSelector、namespaceSelector、兩者並用、port、endPort、具名 port 與 protocol。以下情況為 `Undetermined`：缺少必要的讀取權限；Pod 使用 hostNetwork；只有 ipBlock 可能放行 Pod 流量；來源為 Ingress，且結果取決於 ingress controller 的 namespace 或標籤。最後一種要提示可改選 controller 的 Pod 作為來源。
27. 模擬區固定註明：結果由叢集設定推算，不是真實流量，且不含 CiliumNetworkPolicy。
28. Explorer 改為可搜尋、依類別分組的資源清單。已有專屬頁面的類型（Pod、Deployment、HPA、PersistentVolumeClaim、PersistentVolume、ConfigMap、Secret、Ingress、Service、Endpoints、EndpointSlice、NetworkPolicy、Tenant、User、Group）不再列出。使用者無權列出的叢集層級資源也不列出。同一資源有多個版本時只列 API server 偏好的版本。其餘資源（含第三方 CRD）的檢視、建立、編輯、刪除維持可用。

### Catalog

29. Catalog 以卡片瀏覽 chart，每個來源的每個 chart 一張：圖示、名稱、最新版本、app version、來源、簡介。沒有圖示或載入失敗時顯示預設圖示。可用關鍵字搜尋名稱與簡介，並以來源及類別篩選；沒有結果時顯示說明。
30. 點開 chart 進入詳細頁，有自己的網址，可直接開啟與重新整理。內容包含 README、可選的版本清單與發布日期、app version、Kubernetes 版本需求、維護者、首頁與原始碼連結、預設 values，以及 Install。缺少的欄位不顯示，不留空標題。
31. README 與預設 values 取自該 chart 的最新版本，只在開啟詳細頁時才讀取，不可包含在 chart 清單的回應中。README 超過 128 KiB 時截斷並註明。支援標題、段落、清單、表格、程式碼、強調與連結；其中的 HTML 與 script 一律不執行，連結只允許 `http`、`https` 與頁內錨點。
32. 有權限的管理員可在 Catalog 的來源管理中新增 Helm repo（名稱、顯示名稱、URL），並編輯或刪除。清單顯示每個來源的狀態、最後同步時間、chart 版本數與錯誤原因。新增後會自動同步，畫面不必重新整理就能看到結果。沒有權限的人看不到來源管理。
33. URL 不是 `http://` 或 `https://` 時，在送出前就提示錯誤。無法連線、找不到 `index.yaml` 或格式錯誤時，來源顯示失敗與原因；已同步的 chart 保留可用。
34. 刪除來源前，對話框列出仍在使用其 chart 的 release（namespace 與名稱），並說明已部署的資源不會被刪除、但之後無法從該來源升級。
35. 每個 chart 只同步最新的 10 個版本，正在被 release 使用的版本另外保留，讓版本很多的公開 repo 也能載入。有問題的 chart 項目不影響同一來源的其他 chart。
36. 既有的 release 清單、安裝、升級、刪除、依 schema 產生表單與 YAML 編輯功能維持可用。

### 部署

37. Helm chart 的 `values.yaml` 列出並註解完整的 `gateway.ingress` 設定：`enabled`（預設 `false`）、`host`、`className`、`annotations`、`tlsSecretName`、`insecureHttp`（預設 `false`）。`className` 留空時使用叢集預設的 IngressClass，不綁定特定 controller。啟用但沒填 `host` 時，安裝中止並說明原因。
38. 啟用 Ingress 時，對應的 origin 自動加入 gateway 允許清單，使用者不需重複填寫，也不影響既有的 `allowedOrigins`。預設為 `https://<host>`，session cookie 保持 Secure，適用於以 `tlsSecretName` 或前端代理終止 TLS。只有明確設定 `insecureHttp=true` 時，才改用 `http://<host>` 並關閉 cookie 的 Secure 屬性，安裝後的說明須警告僅供測試。`insecureHttp=true` 與 `tlsSecretName` 同時設定時，安裝中止並說明原因。
39. `deploy/examples/dev-owner.yaml` 是可直接 `kubectl apply` 的範例，建立 namespace `dev`、tenant `dev`、使用者 `dev`（密碼 `dev`，以雜湊儲存）。`dev` 為該 tenant 的 admin，因而在 `dev` namespace 取得內建 `admin` ClusterRole 的權限，在其他 namespace 與叢集層級沒有額外權限。檔案註明用途、實際產生的 RBAC、套用與移除方式，並警告弱密碼不可用於正式環境。Helm 安裝不會自動建立此帳號。
40. `deploy/gcp/build-images.sh` 一次 build 三個平台 image，名稱預設為：
    - `asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma/platform-controller:dev`
    - `asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma/platform-apiserver:dev`
    - `asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma/platform-gateway:dev`

    registry 路徑與 tag 可用參數覆寫，也可只 build 指定的元件，並提供 `--help`。gateway image 必須包含 Console。可從任何目錄執行。任何一個 build 失敗即以非 0 結束並指出是哪一個。腳本不登入、不 push，成功後印出對應的 `docker push` 指令，以及使用這些 image 的 Helm 參數。
41. 平台支援 Kubernetes 1.37 與 1.38：chart 可安裝於兩者，preflight 預設使用 `alpine/kubectl:1.38.0`，`tests/e2e` 的實機安裝檢查接受 1.37 與 1.38 並拒絕其他版本。本機 kind 設定維持 `kindest/node:v1.37.0`，因為 1.38.0 的官方 image 尚未發布。相關文件同步更新。

### Workloads 的管理者與使用者視野

42. Workloads 有兩種視野。能列出所有 namespace 的 Pod 者為管理者，可在 `All namespaces`（cluster scope）與單一專案（namespace scope）之間切換，預設為 `All namespaces`；其他人為使用者，固定為目前專案，不顯示切換選項，也不顯示任何全叢集資料。畫面須清楚標示目前的視野。視野依實際權限判斷，不依帳號或群組名稱。
43. `All namespaces` 視野中，除 Volumes 外的每個分頁都多一欄 namespace，並可依 namespace 篩選。需求 21 的操作須作用在該列所屬的 namespace；從此視野建立資源時，須先選擇 namespace。切換分頁時保留目前的視野與篩選。
44. Volume Claims 列出名稱、狀態、綁定的 PV、容量、access mode、StorageClass、使用中的 Pod、Age。尚未綁定時，PV 欄為 `—`，點開後顯示該 PVC 的 event 以說明原因。對管理者，PV 名稱可點選並開啟該 PV；對使用者只顯示純文字名稱，不提供連結，也不向 API 讀取 PV。
45. Volumes 只給能列出 PersistentVolume 的人，沒有 namespace 欄，且不受專案選擇影響。列出名稱、狀態、容量、access mode、reclaim policy、StorageClass、綁定的 PVC（namespace／名稱，可點選）、Age。沒有權限的人看不到此分頁；直接開啟其網址時顯示 Access denied。
46. ConfigMaps 列出名稱、key 數量、Age，點開後可檢視各 key 的內容；二進位內容只顯示大小。
47. Secrets 列出名稱、類型、key 數量、Age；清單的回應不可包含 Secret 內容。點開後只列出 key，值預設遮蔽，須逐一按下才顯示解碼後的內容，離開詳細內容後恢復遮蔽；二進位內容只顯示大小。開啟 YAML 前先提示會顯示內容。Secret 的值不可寫入瀏覽器儲存空間、網址或 console 記錄。沒有列出 Secret 權限的人（例如 tenant 的 viewer）看不到此分頁。PVC、PV、ConfigMap、Secret 皆依權限提供 YAML 檢視與編輯、建立、刪除。

## 限制

- 所有對 Kubernetes 的讀寫都經由既有的 gateway，以登入者身分執行。不可為了顯示資料而擴大 gateway 的權限，也不可用平台自己的權限替使用者讀取其無權查看的資料。
- 既有 API 路徑、CRD 與 Helm values 不可移除或更名。CRD 只能新增選填欄位或新增 CRD，既有物件必須維持有效。`gateway.ingress.tls` 等目前可用的設定須繼續有效。
- 不新增 npm 套件或 Rust crate，執行環境可能無法下載。字型、圖示與程式資源都隨 Console 提供，不從外部 CDN 載入；chart 自己宣告的圖示網址除外。
- 不可連線或修改使用者目前的 kube context，也不可執行 `docker push`、`gcloud` 或任何會變更外部服務的指令。驗收一律使用模擬模式、測試替身與離線檢查。
- 模擬模式（`npm run dev:mock` 與 `npm run check:browser`）須涵蓋本 phase 的頁面，並提供 `admin`、`alice`、`dev` 三個帳號，密碼與帳號相同；`dev` 只能使用 `dev` 專案。
- 既有測試只能因畫面或規格改變而調整，不可刪除其原本保護的行為，尤其是帳號隔離、CSRF 與權限檢查。

## 驗收條件

以下的「模擬模式」指以瀏覽器自動化操作 `web/` 的模擬模式；「測試替身」指以假的 Kubernetes API、HTTP 伺服器或指令取代真實服務。

### 共通

1. 在 `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser` → 全部結束碼 0。
2. 執行 `cargo test --offline --locked --workspace` 與 `tests/e2e/run.sh offline` → 全部結束碼 0。
3. 比對 phase 前後的 `web/package.json`、`Cargo.toml` 與各 crate 的 `Cargo.toml` → 沒有新增相依套件；重新產生 CRD 後，`deploy/crds` 與 chart 內的 CRD 沒有差異。（需求 29–35 與限制）

### 介面與導覽

4. 以沒有儲存過偏好的帳號開啟登入頁並登入 → 兩者皆為 Dark。改選 Light 並重新整理 → 仍為 Light；選 System → 隨瀏覽器的色彩偏好改變。（需求 2）
5. 在 Dark 與 Light 下，對登入頁、五個主頁面、帳號選單與一個對話框，自動計算可見文字與背景的對比 → 全部符合需求 3 的門檻；搜尋元件原始碼 → 除主題定義外沒有固定色碼。（需求 1、3）
6. 分別以 1440px 與 390px 寬開啟登入頁及五個主頁面 → 頁面本身沒有水平捲軸，390px 時可展開導覽並切換頁面。檢視兩種寬度的截圖 → 沒有重疊、截斷或未套用樣式的元件。（需求 1、4）
7. 以 `admin` 登入 → 顯示 Overview，主導覽依序為五項；點右上角帳號 → 出現 Tenants、Users、Groups、Settings、Sign out，每項都能開啟對應功能。以 `dev` 登入 → 選單只有 Settings 與 Sign out，直接開啟 `/admin/users` → 顯示 Access denied。（需求 5、6、7）
8. 只用鍵盤開啟帳號選單、移動到 Settings 並開啟，再開啟選單後按 Esc → 操作成功、focus 可見，Esc 後選單關閉且 focus 回到帳號按鈕。（需求 3、6）
9. 在模擬模式刪除一個資源並輸入錯誤名稱 → 無法確認；輸入正確名稱 → 刪除成功；全程沒有觸發瀏覽器原生對話框。（需求 8）

### Overview

10. 以 `admin` 開啟 Overview，且所有 Node 與核心服務正常 → 顯示版本、Node 數、`Healthy`，以及兩個 namespace 的核心服務與 ready／desired。（需求 9、10）
11. 以測試替身讓一個 `kube-system` Deployment 為 1/2，另一個為 0/1 → 分別顯示 `Degraded`、`Down`，整體為 `Degraded`；讓 Node 讀取失敗 → 整體為 `Unknown`；讓某服務 desired 為 0 → 顯示 `Scaled to zero` 且整體狀態不受影響。（需求 9、10）
12. 以固定的 Node、Pod（含一個 Succeeded Pod）與 metrics 資料執行測試 → allocatable、request、用量與比例等於手算結果，Succeeded Pod 不計入。（需求 11）
13. 讓 metrics API 回應 404 與 503 → Overview 與 Workloads 其他內容正常，用量為 `—` 並有說明。（需求 12）
14. 測試中以另一個假的用量來源取代 `metrics.k8s.io` 來源 → 不改動畫面元件即可顯示該來源的數值。（需求 13）
15. 以 `dev` 開啟 Overview → 顯示 `dev` 專案的 Pod、Deployment、quota 與 event，畫面沒有 Node、`kube-system` 資料或錯誤訊息。（需求 15）
16. 叢集 event 有跨 namespace 的資料 → 由新到舊排列且顯示 namespace；更新測試資料並推進時間 30 秒 → 內容與最後更新時間都改變，期間既有內容沒有消失。（需求 14、16）

### Workloads

17. 開啟 Workloads 的所有分頁 → 顯示需求 18、19、44–47 列出的欄位，畫面文字不含 `v1`、`apps/` 或 `autoscaling/`。（需求 17、18、19）
18. 測試資料含一個由 HPA 管理的 Deployment（min 2、max 5、目前 3、CPU 60%／80%）→ Deployments 與 Autoscaling 顯示相同數值；點開 Deployment → 列出其 ReplicaSet 與 Pod，不含其他 Deployment 的。（需求 18）
19. 測試資料含 `CrashLoopBackOff`、`ImagePullBackOff` 與刪除中的 Pod → 分別顯示該原因與 `Terminating`；點開 Pod → 只顯示該 Pod 的 event。（需求 19、20）
20. 提供 600 筆時間欄位格式不同的 event → 顯示最新 500 筆、由新到舊，並註明總數 600；在區塊內滾動滑鼠滾輪 → 區塊捲動而頁面版面不變；切換只看 Warning → 只剩 Warning；向下捲動後加入新事件 → 30 秒內出現，且原本看的項目位置不變。（需求 20）
21. 對有 HPA 的 Deployment 執行 Scale → 先出現覆寫提示，確認後送出；YAML 編輯、Restart rollout、Logs、Terminal 在模擬模式皆可完成；`alice` 看不到其無權限的操作。（需求 21）

### Traffic 與 Explorer

22. 開啟 Traffic → 可瀏覽四類資源，並以 `admin` 建立、編輯、刪除一個 Service；`alice` 看不到這些寫入操作。（需求 22）
23. 測試資料含完整的 Ingress → Service → Endpoints → Pod → 圖中依序相連；點選 Service → 其上下游高亮、無關節點淡化，並可開啟 YAML；按 Esc → 恢復。（需求 23）
24. 測試資料含指向不存在 Service 的 Ingress、selector 無符合 Pod 的 Service、沒有 ready endpoint 的 Service，以及沒有 Ingress 的 Service → 前三者各自標出對應的斷點，第四個正常出現在圖中；空專案 → 顯示空狀態。（需求 24）
25. 以單元測試驗證模擬：沒有 policy → Allowed；default-deny ingress → Blocked 並指出 policy 名稱；default-deny egress → Blocked 於來源端；兩條 policy 之一放行 → Allowed；podSelector 與 namespaceSelector 並用、endPort、具名 port、protocol 不符各有放行與阻擋的案例，結果都符合 Kubernetes 語意。（需求 26）
26. 以單元測試驗證需求 26 列出的四種 Undetermined 情況 → 每種都為 `Undetermined` 並附原因；以 Ingress 為來源時，附有改選 controller Pod 的提示。（需求 25、26）
27. 在模擬模式選擇一條會被阻擋的路徑 → 逐段結果顯示 Blocked 與 policy 名稱，流向圖標出同一路徑；畫面有「由設定推算、不含 CiliumNetworkPolicy」的說明。（需求 25、27）
28. 開啟 Explorer → 資源分組顯示，搜尋 `widget` 只剩相符項目，需求 28 列出的類型都不存在，多版本資源只出現一次；對第三方 `Widget` 完成建立、編輯、刪除。（需求 28）

### Catalog

29. 開啟 Catalog → chart 以卡片顯示需求 29 的內容；圖示網址失效的 chart 顯示預設圖示；搜尋、來源與類別篩選可同時作用；搜尋不存在的字 → 顯示無結果說明。（需求 29）
30. 開啟 chart 詳細頁並重新整理 → 同一 chart 仍顯示需求 30 的內容；沒有維護者資料的 chart 不出現該標題；從此頁可完成安裝。（需求 30、36）
31. 開啟 chart 清單並檢查回應 → 不含 README 與預設 values。以含 `<script>`、`onerror` 屬性、`javascript:` 連結的 README 開啟詳細頁 → 沒有任何程式執行，也沒有可點擊的 `javascript:` 連結；200 KiB 的 README → 截斷並註明。（需求 31）
32. 以 `admin` 新增來源 → 不重新整理頁面即看到狀態由同步中變為成功，且其 chart 出現；編輯與刪除皆成功；輸入 `ftp://example.com` → 送出前提示錯誤。以 `dev` 開啟 → 沒有來源管理。（需求 32、33）
33. 以本機假 repo 測試 controller：正常 index、404、無效 YAML、含一個壞項目 → 正常者發布全部 chart；404 與無效 YAML 顯示原因且保留先前的 chart；含壞項目者，其他 chart 仍可用且狀態指出問題項目。（需求 33、35）
34. 以本機假 repo 提供一個有 6,000 個版本的 chart → 只發布最新 10 個，同步成功；其中一個較舊版本被 release 使用時，重新同步後仍保留。（需求 35）
35. 刪除一個仍被 release 使用的來源 → 對話框列出該 release 的 namespace 與名稱，並有需求 34 的說明；取消後來源仍在。（需求 34）
36. 在模擬模式完成 release 的安裝、升級與刪除，並分別使用表單與 YAML → 皆成功。（需求 36）

### 部署

37. 以預設值執行 `helm template` → 沒有 Ingress。設定 `enabled=true`、`host=console.example.com` → Ingress 的 host 相符、沒有 `ingressClassName`，gateway 允許清單含 `https://console.example.com` 與原有 origin，cookie 保持 Secure；加上 `className=cilium`、`tlsSecretName` 與 annotations → 都出現在結果中。（需求 37、38）
38. 啟用 Ingress 但不填 host，以及同時設定 `insecureHttp=true` 與 `tlsSecretName` → 兩者都以非 0 結束並說明原因。只設定 `insecureHttp=true` → origin 為 `http://<host>`、cookie 的 Secure 關閉，且安裝說明含警告。（需求 37、38）
39. 解析 `deploy/examples/dev-owner.yaml` 並以平台的密碼驗證邏輯檢查 → 密碼 `dev` 通過、其他密碼不通過，檔案內容沒有明文密碼欄位，且所有自訂資源符合 CRD schema。（需求 39）
40. 以該範例的 tenant 執行 controller 的測試替身 → 在 `dev` namespace 產生將使用者 `dev` 綁定到 ClusterRole `admin` 的 RoleBinding，沒有產生任何 ClusterRoleBinding。以預設值執行 `helm template` → 沒有 `dev` 使用者。（需求 39）
41. 以假的 `docker` 指令從專案外的目錄執行 `deploy/gcp/build-images.sh` → 恰好 build 需求 40 的三個名稱，gateway 帶有包含 Console 的 build 參數，沒有呼叫 `push`、`login` 或 `gcloud`，並印出三行 `docker push` 指令。（需求 40）
42. 同樣以假的 `docker` 指定其他 registry、tag 與單一元件 → 只 build 該元件且名稱正確；讓第二個 build 失敗 → 結束碼非 0 並指出元件名稱；執行 `--help` → 顯示用法且不 build。（需求 40）
43. 以 `--kube-version 1.37.0` 與 `1.38.0` 執行 `helm template` → 皆成功，preflight image 為 `alpine/kubectl:1.38.0`；以 1.36.0 執行 → 失敗。e2e 安裝檢查的離線測試 → 接受 1.37 與 1.38，拒絕 1.36 與 1.39。（需求 41）

### Workloads 的管理者與使用者視野

44. 以 `admin` 開啟 Workloads → 預設為 `All namespaces`，同時列出多個 namespace 的資源且有 namespace 欄；依 namespace 篩選後切換分頁 → 視野與篩選保留；切到單一專案 → 只剩該專案的資源。以 `dev` 開啟 → 沒有切換選項與 Volumes 分頁，只有 `dev` 專案的資源，且過程中沒有送出跨 namespace 或 PV 的讀取請求。（需求 42、43、45）
45. 以測試替身提供一個不屬於 `admins` 群組、但能列出所有 namespace Pod 的帳號 → 得到管理者視野。（需求 42）
46. 在 `All namespaces` 中，對兩個 namespace 內同名的 Deployment 之一執行 Scale → 只有所選 namespace 的那個改變；建立 ConfigMap 時未選 namespace → 無法送出。（需求 43）
47. 測試資料含一個已綁定與一個 Pending 的 PVC → 前者顯示 PV 名稱、容量與使用中的 Pod，後者 PV 為 `—` 且點開可看到原因 event。`admin` 點選 PV 名稱 → 開啟該 PV，並可由 PV 連回 PVC；`dev` 看到的 PV 名稱不是連結。（需求 44、45）
48. 以 `dev` 直接開啟 Volumes 的網址 → 顯示 Access denied，且沒有 PV 資料。（需求 45）
49. 開啟 ConfigMap 詳細內容 → 顯示各 key 的文字內容，二進位 key 只顯示大小。（需求 46）
50. 開啟 Secrets 清單並檢查所有回應 → 不含 Secret 的值；點開一個 Secret → 值皆遮蔽，顯示其中一個 → 只有該值解碼後出現，關閉再開啟 → 重新遮蔽；檢查 localStorage、sessionStorage、網址與 console → 不含該值；開啟 YAML → 先出現提示。（需求 47）
51. 以沒有 Secret 列出權限的 `alice` 開啟 Workloads → 沒有 Secrets 分頁，也沒有錯誤訊息；以 `admin` 對 PVC、PV、ConfigMap、Secret 各完成一次建立、YAML 編輯與刪除 → 皆成功。（需求 47）

## 建議切割（選填）

1. M3 設計基礎與導覽：需求 1–8；驗收條件 1、4–9。
2. Overview 與共用的用量、event 呈現：需求 9–16；驗收條件 10–16。
3. Workloads 的視野切換與 Deployments、Pods、Autoscaling：需求 17–21、42、43；驗收條件 18–21、44–46。
4. Workloads 的儲存與設定（PVC、PV、ConfigMap、Secret）：需求 44–47；驗收條件 17、47–51，並確認驗收條件 44 的 Volumes 部分。
5. Traffic 資源、流向圖與 Explorer 整理：需求 22–24、28；驗收條件 22–24、28。
6. Traffic 路徑模擬：需求 25–27；驗收條件 25–27。
7. Catalog 後端同步與資料：需求 31、33、35 的後端部分；驗收條件 33、34。
8. Catalog 介面與來源管理：需求 29–34、36；驗收條件 29–32、35、36。
9. 部署、`dev` 範例與 build 腳本：需求 37–41；驗收條件 37–43，並在所有 task 完成後確認驗收條件 1–3。
