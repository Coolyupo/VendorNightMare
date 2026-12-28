# task-005 Service Catalog 實作計畫 v1

- 規劃：astra（Planner，run 0035），2026-12-28
- 角色：opus（Implementer）、neon（Reviewer / Owner）
- 基線：`f8b4dc1d65e7dceec52d5c5eec948fcdf73bac73`。接手時已有 loop config 與 sign-off 的工作區差異。
- 契約：[phase spec v3](../../../phases/phase-0-mvp/spec.md) §1–3（S4、4b）、[task-005 AC1–AC4](../../../phases/phase-0-mvp/tasks/task-005-service-catalog-helm.md)。沿用 [原始規劃](antigravity-task-005-plan.md) 的功能範圍。

## 基線與相依

`platform-api-types::catalog` 已提供三種 CRD 型別，`Dockerfile.controller` 已安裝校驗過的 Helm v4.3.2。Console 已有 wildcard 路由、Project 選擇、共用 CSRF API client 與權限元件。實作接在 `Console.tsx` 與 `Sidebar.tsx`，沿用路由與 namespace 切換。

目前 controller 的 main 仍是 skeleton，controller chart 也尚無 Deployment；task-006 必須先交付 controller 啟動入口、ServiceAccount、租戶 namespace 標籤與 deployer SA / edit RoleBinding。Owner 核可計畫時請把 task-005 的實作排在 task-006 合併之後，並核對下列共用檔交接。若實際交接需要新的寫入路徑，依 loop 規則回報 blocked 後重核 Targets。實機驗收同時使用 task-003 gateway 及可用的 Kubernetes 1.37+ 測試叢集。

## Target Files

- `crates/platform-controller/Cargo.toml`（controller 自身依賴）
- `Cargo.lock`（同步 controller 相依，配合 Docker 的 `--locked`）
- `crates/platform-controller/src/main.rs`（task-006 啟動入口的 Catalog 註冊）
- `crates/platform-controller/src/reconcilers/mod.rs`（模組註冊）
- `crates/platform-controller/src/reconcilers/catalog.rs`（同步、部署、清理與 Rust fixture 測試）
- `web/src/features/catalog/`（介面、測試與 MSW fixture）
- `web/src/routes/Console.tsx`（掛載功能）
- `web/src/layouts/Sidebar.tsx`（導航入口）
- `deploy/helm/platform-suite/templates/catalog/`（RBAC 與 Catalog 使用說明）

## 實作步驟

1. **同步來源（AC1）**。以 kube runtime watch CatalogSource，依 syncIntervalSeconds 重排，沿用 status conditions。Rust HTTP(S) client 以 timeout、資料量上限與受控重新導向抓取經典 Helm repo 的 index.yaml；用 index URL 解析相對 chart URL，驗證下載 archive 的 SHA-256 與 index digest。支援已存在的 authSecretRef，認證資料只用於已設定的來源 origin；RBAC 以 akuma-credentials 中的指定 Secret 名稱授權。讀 archive 中可選的 values.schema.json，限制解壓大小與路徑且避免展開任意檔案。以來源、chart、version、digest 得出穩定名稱，保留版本 pin；重跑同一 index 時不重複建立。來源同步整批驗證完成後才清理已消失且未被 release 引用的 template。狀態記錄成功同步時間、數量或可診斷的失敗原因，遮蔽憑證。
2. **渲染與授權（AC2、AC3）**。依 CatalogRelease 的 templateRef 取 template 和 source，再抓指定版本 archive 並與 template digest 核對。paused 跳過部署，刪除仍可觸發清理。從 Kubernetes version 和 release metadata 取得 `--kube-version`、`--namespace`；以 argv 呼叫固定 Helm 二進位，輸入放在私有暫存工作區，限制執行時間與輸出。解析多文件 YAML，透過 discovery 解析 GVK 與 scope。對每個目標做 impersonated dry-run SSA，利用 Kubernetes RBAC 回報 cluster-scoped / 跨 namespace 拒絕。整批驗證同時要求物件是 namespaced 且 namespace 與 release 一致，避免額外授權改變任務邊界。真正 deploy、prune、delete 都只走以 release namespace 的 `system:serviceaccount:<ns>:akuma-catalog-deployer` impersonate 的 client；確認 namespace 由 Tenant 管理，權限錯誤直接進 conditions。
3. **生命週期（AC2、AC4）**。使用 release UID 標示及檢查物件所有權；遇到其他 owner 的同名物件回報衝突。用 SSA 管理 desired resources，以 status.deployedResources 比對消失項目，在新版全部成功後才 prune。部署前先登記 finalizer；規劃重試可辨識部分成功的物件，例如以 UID 標記查回受管物件，避免 status patch 失敗後留下孤兒。刪除時核對物件 UID / ownership，再執行具 UID precondition 的 delete；已不存在可視為清理完成。失敗保留 finalizer 並重試。更新 phase、conditions、renderedDigest 與 inventory，收斂時避免無變更 status update 觸發迴圈。
4. **Chart RBAC（S4、4b）**。CatalogTemplate 的 get/list/watch 授予 system:authenticated，CatalogRelease 的使用者 CRUD 以 aggregate-to-edit/admin 發佈。Catalog 專屬 Role/ClusterRole 綁 task-006 controller SA，範圍為 Catalog CRD 協調、status/finalizer 所需權限與以 resourceNames 限定的 deployer SA impersonation。應用物件的權限來自租戶 namespace 的既有 RoleBinding。以 template render 核對 controller.enabled、namespace 和 SA 名稱。使用說明涵蓋來源設定、認證 Secret 格式與授權、手動升級方式，以及 Helm template 限制（hook 執行及排序不支援、lookup 為空、僅支援 namespace-scoped chart）。
5. **Console（AC4）**。以共用 client 經 gateway 直讀 `/apis/catalog.akuma.io/v1alpha1/catalogtemplates`，以 `/apis/catalog.akuma.io/v1alpha1/namespaces/<project>/catalogreleases` 讀寫目標 Project 的 release。重用 React Query 與 `Can`，依 namespace/verb 控制建立、升級、刪除，處理伺服器 403，變更後刷新所選 Project 的 cache。以 schema 的 object、基本型別、enum 與必填欄位建立表單並保留既存 values；沒有 schema 時用既有 YAML 套件解析 object，清楚呈現輸入錯誤。升級提交所選版本的 templateRef 及 values，顯示 phase、conditions、缺少 Project 或空結果。UI 文案使用英文。

## 驗收卡草案 v1

1. **來源同步（AC1）**。`cargo test --locked -p platform-controller catalog_source` → 本地 HTTP fixture 的兩個版本各產生含 chart/version/digest 的唯一 template；含 schema 的版本可讀到 schema；重跑不增生；錯誤 digest 或下載失敗能看到失敗 condition，既有 template 保留。
2. **渲染、升級與刪除（AC2）**。`cargo test --locked -p platform-controller catalog_release` → fixture chart 渲染收到正確 Helm 參數；mock Kubernetes 捕捉雜湊校驗後的 SSA、prune 和 delete 均帶正確的 deployer impersonation；升級後 inventory 收斂，部分寫入後重試仍可完成清理，paused 不部署。Kubernetes fixture 及 Helm 測試置於 Catalog 模組。
3. **實機隔離（AC2、AC3）**。在隔離叢集以兩個受管 namespace 部署 chart，依序測合法 chart、含 ClusterRole 的 chart 及寫入另一 namespace 的 chart → 合法 release Ready 且升級修剪成功；其餘 release Failed、conditions 可見拒絕原因，兩類越界物件皆不存在。用 `kubectl auth can-i` 對兩個 deployer 身分查核，並留存 apply / dry-run 行為證據。mock 拒絕與此實機卡分開記錄。
4. **介面（AC4）**。`npm --prefix web test -- src/features/catalog` → 在 Catalog 自有 MSW fixtures 中，schema 與 YAML 兩條流程皆能建立；升級請求更新 templateRef/values，刪除後更新列表。切換 Project 不混用 release，唯讀使用者不顯示操作，伺服器拒絕可見。
5. **RBAC 與回歸**。`helm lint deploy/helm/platform-suite -n platform-system` 和 `helm template suite deploy/helm/platform-suite -n platform-system` → 三類 Catalog 權限主體與範圍符合上述契約，controller 的 impersonation 規則限指定 deployer SA。再跑 `cargo fmt --all -- --check`、`cargo clippy --locked -p platform-controller --all-targets -- -D warnings`、`cargo test --locked --workspace`，以及 web 的 test、lint、typecheck、build。

驗收須記錄每條指令、實際輸出和判定。若無叢集或 task-006 尚未交付，明列實機項目未執行，保留其待驗狀態。需回退時由 orchestrator 依基線與本次 diff 還原核可的實作檔；測試叢集先刪除 fixture release 並確認其物件清理，再移除測試來源與安裝。PLAN 階段未執行產品測試。

<!-- planning complete -->
