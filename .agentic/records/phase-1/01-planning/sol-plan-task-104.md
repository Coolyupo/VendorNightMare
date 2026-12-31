# Implementation Plan · task-104 Workloads 的儲存與設定

- Planner：sol（run 0099）
- 日期與版本：2026-12-31 / **v1**（初版）
- 實作基線：`0befe292815850abe9bc78d6efee477872733fe3`，與 brief 一致。接手時只有 orchestrator 管理的 `sign-off.md` 有未提交差異。
- 依據：[任務](../../../phases/phase-1/tasks/task-104-workloads-storage-and-config.md)、[Blueprint](../../../phases/phase-1/phase-1-blueprint.md) 需求 17、42–47、[Spec](../../../phases/phase-1/spec.md) 第 4–6 節。task-101、task-102、task-103 已結案。

## 可觀察的驗收條件

| 條件 | 結果 |
| :-- | :-- |
| AC1、AC17 | 五項前端檢查均 exit 0。全權帳號看見七個分頁，順序為 Deployments、Pods、Autoscaling、Volume Claims、Volumes、ConfigMaps、Secrets，預設 Deployments。四個新分頁具備規定欄位，UI 在 YAML 以外不顯示 API 群組與版本。 |
| AC44、AC46、AC48 | Admin 切頁時保留視野和 namespace 篩選，列操作用該列的 namespace。在 All namespaces 開啟建立 ConfigMap，尚未選目標 namespace 時 Continue 停用且沒有 POST。Dev 只收到本專案資源，無 Volumes 分頁；直連 `/workloads/volumes` 或個別 PV 均顯示 Access denied，HTTP 與 WebSocket 均無 PV 或跨 namespace 資源讀取。 |
| AC47 | Bound PVC 顯示容量、PV 及同專案中掛載它的 Pod；Pending PVC 的 PV 為 `—`，詳情顯示對應 event。Admin 從 PVC 進入正確 PV，再由 PV 開啟正確的 namespace／PVC。Dev 只看到 PV 名稱文字。PV 表含名稱、狀態、容量、access mode、reclaim policy、StorageClass、PVC、Age，沒有獨立 namespace 欄，專案與篩選切換不改變 PV 集合。 |
| AC49 | ConfigMap 清單顯示名稱、key 數量、Age；詳情顯示 `data` 的文字及 `binaryData` 的位元組大小。 |
| AC50 | Secret 清單 HTTP 原始回應只有安全表格欄位與清單 metadata。開啟詳情才讀取單筆，初始只見 key，揭露一項不會揭露其他值，二進位僅顯示大小；關閉再開即恢復遮蔽。未確認 M3 警告時 YAML 元件尚未掛載，亦無該次 YAML GET。測試的原值與 base64 值均未出現在網址、瀏覽器儲存空間或 console。 |
| AC51 | Alice 沒有 Secrets 路由內容、分頁或清單讀取，正常瀏覽其他分頁無權限錯誤。Admin 對四類資源各完成建立、YAML 編輯及輸入正確名稱後刪除，畫面與 mock 資料可驗證修改生效。 |

## 調查與介面

- `Console.tsx` 已將 `/workloads/*` 交給 Workloads。內層 `tabs` 的 `access`、`clusterScoped` 已供擴充；`ScopedWorkloads` 維護視野、namespace 清單與篩選，`useWorkloadView` 提供 Age 時鐘、已輪詢的事件。沿用 `WorkloadTable`、`EventsPanel`、`ResourceActions`、`CreateResource`、`ResourceEditor` 與 M3 Dialog。
- `useResourceList` 處理標準 `items` 清單及 watch。Secret 另用專屬投影查詢，避免任何一般 LIST、watch、relist 或 cache 共用洩入完整物件。現有 generic Explorer 對資源可訂閱完整 watch，故本 task 在 Explorer 的資源選項排除已由專用頁接管的 Secret。其餘 Explorer 整理由 task-105 接續。
- Kubernetes Secret Table 列由 apiserver 產生 Name、Type、Data（key 數量）、Age。使用 `includeObject=None` 去除每列物件，避免 metadata annotation 帶回曾儲存的 Secret manifest。沒有 row metadata 時，namespace 由 list 請求路徑補入。 [Kubernetes Secret printer](https://github.com/kubernetes/kubernetes/blob/v1.37.0/pkg/printers/internalversion/printers.go#L1815) · [Table 投影實作](https://github.com/kubernetes/apiserver/blob/master/pkg/endpoints/handlers/response.go#L352)
- Mock 現有通用 Table 會附上原物件，Secret 必須有專用分支。全部請求沿用 gateway 的登入者身分與 CSRF 機制，無須新增 API、相依套件或 RBAC grant。

## Target Files

| 狀態 | 路徑 | 用途 |
| :-- | :-- | :-- |
| MODIFY | `web/src/features/workloads/Workloads.tsx` | 四分頁、路由、權限、共用視野資料 |
| MODIFY | `web/src/features/workloads/data.ts` | 資源描述及 Pod volume claim 型別 |
| MODIFY | `web/src/features/workloads/ResourceActions.tsx` | 既有 CRUD 接線與 Secret YAML 警告 |
| MODIFY | `web/src/features/workloads/workloads.css` | 詳情與長 key／值的捲動與換行 |
| MODIFY | `web/src/features/ResourceEditor.tsx` | 既有 YAML 編輯器的 Secret 載入／錯誤處理 |
| MODIFY | `web/src/routes/Console.tsx` | 專用 Secret 頁上線後移除 Explorer 的一般 Secret 瀏覽入口 |
| NEW | `web/src/features/workloads/StorageTabs.tsx` | PVC、PV 資料表及互連詳情 |
| NEW | `web/src/features/workloads/ConfigMapsTab.tsx` | ConfigMap 資料表及 key 詳情 |
| NEW | `web/src/features/workloads/SecretsTab.tsx` | Secret 投影表、單筆詳情及逐項揭露 |
| NEW | `web/src/features/workloads/secretList.ts` | 依範圍讀取、驗證與轉換 Secret Table |
| NEW | `web/src/features/workloads/secretList.test.ts` | 投影、無普通清單 fallback、錯誤與 namespace 測試 |
| MODIFY | `web/src/features/workloads/Workloads.test.tsx` | 路由、RBAC、namespace 與詳情整合測試 |
| MODIFY | `web/src/mocks/browser.ts` | `PVC/PV`/ConfigMap/Secret fixtures、投影及 RBAC |
| MODIFY | `web/scripts/browser-check.mjs` | 真實瀏覽器 CRUD、資料洩漏檢查及分頁回歸 |

`web/dist/`、`web/node_modules/.cache/mock-dist/`、`web/node_modules/.cache/console-screenshots/` 為驗證產物。執行後清理本次暫存資料，保留執行前已有的內容。

## 實作步驟

1. **分頁、路由與權限。** 維持原有 scope SSAR 與 project 鎖定。新增 `volume-claims`、`volumes`、`configmaps`、`secrets` 路徑與 tabs。PV 使用獨立的 cluster `list persistentvolumes` 權限，並遵守使用者視野禁止叢集資源的契約，故需同時具備 Workloads 叢集視野資格；切到專案的管理者仍可看 Volumes。Secret 以目前視野的 list SSAR 決定可見性，All namespaces 使用 cluster-wide review，project 帶 namespace。權限尚未確認時不掛載查詢，明確拒絕時直連顯示 Access denied。已掛載的查詢 403 時清除該處的可見資料與詳情，讓權限重新確認。專案或身分切換卸載舊詳情，晚到的回應不顯示在新範圍。
2. **PVC、PV 與互連。** 從 `/api/v1/namespaces/<ns>/persistentvolumeclaims` 或 `/api/v1/persistentvolumeclaims` 取得 PVC，讀 phase、`spec.volumeName`、`status.capacity.storage`（Pending 可用 `spec.resources.requests.storage` 顯示要求容量）、access modes、StorageClass、Age。以 Pod volume 的 `persistentVolumeClaim.claimName` 和相同 namespace 找出未終止 Pod，Pod 查詢失敗時標示未知。展開未綁定 PVC 使用 `useWorkloadView().events` 與 `EventsPanel` 的 target 條件（優先 UID，fallback kind/name/namespace），維持原事件輪詢和篩選行為。
   - PV 使用 `/api/v1/persistentvolumes`，綁定看 `spec.claimRef`。以 `/workloads/volumes/<name>`、`/workloads/volume-claims/<namespace>/<name>` 開啟指定詳情，參數逐段處理並沿用安全的 path segment。PVC→PV 連結只在 PV tab 已獲授權且目標可讀時出現，使用者不觸發 PV 資源讀取。PV→PVC 的明確連結以 claim namespace 作單筆讀取，查該 namespace 的具名權限；即使該列不在有效篩選，仍能在授權後開啟指定詳情，既有 scope／filter 保留。受限使用者直連其他 namespace 在發送請求前拒絕；不存在、權限拒絕及 claim UID 與重建後 PVC 不符有可辨識狀態。
3. **ConfigMap。** 使用標準清單與 namespace 篩選。以 `data` 與 `binaryData` 的 key 數量顯示清單；詳情只以文字呈現 `data`。二進位先以 base64 計算解碼位元組數，畫面只顯示大小。缺少欄位視為空 map，資料以 React 文字節點呈現。
4. **Secret 清單。** 專案使用 `GET /api/v1/namespaces/<ns>/secrets?includeObject=None`，只送 `Accept: application/json;as=Table;v=v1;g=meta.k8s.io`。All namespaces 用授權範圍的 namespace 清單逐 namespace 取得同一投影，將 namespace 明確填入列模型。全域篩選仍用原共用狀態；有篩選時只查所選 namespace。若沒有 `list namespaces` 權限，使用 Workloads 已掌握的專案與觀測 namespace，清楚註明目前結果限於已知 namespace，使用者可切到有權限的專案。個別 namespace 拒絕時省略該資料並標示結果不完整。處理 Table `metadata.continue` 時持續使用同一投影。依欄名解析必要欄位，驗證 meta.k8s.io Table 格式及 row 無 object，拒絕普通 SecretList 或異常回應，僅將白名單列欄位存入 React Query。輪詢與寫入後刷新皆使用相同投影，切換或卸載透過 signal 取消。任何情況均不退回完整 LIST 或 WS watch。
5. **Secret 詳情與操作。** 只有明確開啟單筆詳情且確認 `get` 權限才發出具名 GET，使用暫存於當前詳情的狀態與 AbortSignal。每個 key 各自揭露，未揭露不解碼；以 UTF-8 嚴格解碼並將無效 UTF-8 或含非文字控制位元組的資料只顯示大小，空值與無效 base64 各有明確呈現。關閉、切分頁／專案、換帳號或失去權限時清除原值與揭露狀態。YAML 按鈕先顯示 M3 警告，取消不發請求，確認才掛載 ResourceEditor；沿用卸載即釋放的 Monaco model，敏感讀取不保留瀏覽器 HTTP cache，詳情及編輯錯誤用簡短訊息避免回顯含值的回應或 YAML 片段。任何值都不進網址、瀏覽器儲存空間、console 或清單查詢快取。
   - 以共用 ResourceActions/CreateResource 執行四類 CRUD。GET／update／delete 用列的真實 namespace，PV 使用叢集路徑。CreateResource 在 All namespaces 對 namespaced 資源要求明確選取並確認 create 權限；套用 YAML identity lock，保留 resourceVersion 與衝突處理。刪除須輸入完整名稱。完成後刷新各自的清單並關閉失效詳情。
6. **Mock 與瀏覽器。** 建立不同 namespace 同名的 PVC／ConfigMap／Secret、Bound/Pending PVC 及事件、PV→claimRef 和 Pod volume fixture、文字和二進位 key。保留 session 與 CSRF 驗證，在既有 scopes 補 mock 規則，Alice 無 Secret 權限，Dev 無跨 namespace 或 PV 權限。Secret Table 的安全分支只回傳指定的 cells，對缺少投影條件的清單回 406。測試明確檢查無 Secret watch，不使用禁止 watch 的 mock 行為替代請求斷言。

## 測試、驗收卡與回復

在 `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser`。定向測試用 `npm test -- src/features/workloads/Workloads.test.tsx src/features/workloads/secretList.test.ts`。測試用本機替身與 mock；PLAN 階段尚未執行產品測試。

- 定向測試含 list/get 分離、403／406、惡意或意外的非 Table payload、namespace 切換及晚到回應、同名資源定位、PVC events 篩選、Secret 逐一揭露與二進位大小。瀏覽器檢查原始清單回應、取消 YAML 警告後沒有單筆 GET、HTTP 與 WS 路徑、兩種編碼的 fixture 值均未進入 URL／Storage／console，並執行每類 CRUD。維護既有 Workloads 及 IAM、CSRF 檢查。
- 若需回復，由 Owner 依本次實作提交與基線回復本表檔案。CRUD 驗收僅使用 mock 物件。

### 驗收卡草案 v1

在實作核可後，於 `web/` 執行 `npm run dev:mock`，使用測試帳號操作。自動化從同一目錄執行。

1. Admin 開啟 Workloads 並逐頁查看 → 七分頁順序及欄位符合規格，切換儲存與設定分頁後 namespace 篩選仍在，Volumes 集合不隨篩選或專案改動。
2. Admin 點開 Pending PVC，再由 Bound PVC 開啟 PV 並返回 PVC → Pending 顯示原因 event，互連開啟正確物件。Dev 查看 PVC 並直連 Volumes → PV 名稱是文字，直連顯示 Access denied，網路紀錄沒有 PV 或跨 namespace 讀取。
3. 開啟 ConfigMap 與 Secret 詳情 → ConfigMap 顯示文字、二進位只顯示大小。Secret 清單原始回應只有安全欄位；單筆詳情逐項揭露、關閉重開恢復遮蔽，YAML 先警告，網址／Storage／console 均無值。以 Alice 登入 → 無 Secrets 分頁。
4. Admin 在 All namespaces 分別建立、編輯、刪除四類資源 → ConfigMap 建立未選 namespace 時無法繼續；每次建立和變更只作用於目標資源，錯誤刪除名稱無法送出，正確名稱刪除後清單更新。
5. 執行五項前端檢查 → 全部 exit 0，既有 Workloads 流程與 390px／1440px 的瀏覽器檢查通過。

<!-- planning complete -->
