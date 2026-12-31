# Implementation Plan · task-108 Catalog 介面與來源管理

- Planner：sol（run 0131）
- 日期與版本：2026-12-31 / **v1**（初版）
- 實作基線：`f23d5d2febf28ab5018f41f98e1dc7acd36ba09b`，與 brief 一致。接手時只有 orchestrator 管理的 `sign-off.md` 有未提交差異。
- 依據：[任務](../../../phases/phase-1/tasks/task-108-catalog-ui-and-source-management.md)、[Blueprint](../../../phases/phase-1/phase-1-blueprint.md) 需求 29–34、36、[Spec](../../../phases/phase-1/spec.md) 第 8 節。task-101、task-107 已結案。

## 可觀察的驗收條件

| 條件 | 結果 |
| :-- | :-- |
| AC29 | 同一來源與 chart 的多版本只顯示一張卡。卡片顯示名稱、最新版本、app version、來源、簡介，缺圖或圖失敗改為內建圖示。名稱／簡介搜尋與來源、類別篩選可同時作用，沒有結果時有可辨識訊息。 |
| AC30 | 以網址直接開啟、重新整理及從卡片導覽皆顯示同一 chart。可選版本、發布日期與可取得的版本 metadata 正確，缺欄位時省略整項。詳細頁 Install 可安裝所選版本。 |
| AC31 | 清單的原始 HTTP 回應沒有 README 或預設 values，Open Catalog、篩選和卡片安裝捷徑均無詳情請求。只在詳細頁依 `detailRef` GET。README 的合法 Markdown 節點可閱讀，HTML 不執行，危險 scheme 不可點擊；200 KiB fixture 的 controller 投影只回傳 128 KiB 並顯示截斷提示。 |
| AC32 | 已授權 Admin 可新增、編輯、刪除 Helm repo，表格顯示狀態、上次同步時間、版本數與錯誤。新增後不用重整即可看到 Syncing → Ready 與新卡片。非 HTTP(S) URL 在送出前提示；連線失敗、404、格式不符的同步結果保留既有已發布 chart 並顯示原因。Dev／Alice 無來源管理入口，直接進入管理頁也不發送來源清單或寫入請求。 |
| AC35 | 刪除確認列出所有受影響 release 的 namespace／名稱，說明已部署資源保留、日後無法從該來源升級；取消不發出 DELETE。清單無法完整取得時沒有刪除動作。 |
| AC36、AC1 | 原 release 清單、表單／YAML 安裝、升級、刪除及專案隔離測試通過。五項前端檢查均 exit 0，1440px／390px 在 Dark／Light 沿用既有瀏覽器檢查。 |

## 現況與 Target Files

- `Catalog.tsx` 已有 templates 和依專案讀 releases 的 Query、依 generation 辨識 release 狀態、M3 名稱確認刪除及 `ReleaseDialog`。保留 release 流程及瀏覽卡片的 Install 捷徑，讓既有 live E2E 與使用者操作仍可走原入口。現有 upgrade 在 template 遺失時會列出所有 chart，需改為明確的來源不可用狀態以配合刪除來源契約。
- task-107 的 `CatalogTemplate.spec.detailRef` 指向 `CatalogChartDetail`，舊版本也可指向同一 chart 的最新詳情。兩 CRD 分開發布；有短暫落差時需核對 `sourceName/chart/version/digest`。詳情提供 `readmeTruncated`、`defaultValuesOmitted`。來源使用 `spec.sourceType: 'helm-repo'`，狀態在 `status.lastSyncTime/templateCount/conditions`，須依目前 generation 解讀 Syncing 與 Ready。來源的刪除由 Kubernetes 處理其模板／詳情 ownerReferences，前端只刪來源。
- Gateway 已能以登入者權限讀 Catalog CRDs。所有登入者可讀 templates 與 details，但沒有同等的來源權限。清單端以 `sourceName` 顯示和篩選，來源的顯示名稱由管理頁使用。跨 namespace release 影響查核另外明確授權。

| 狀態 | 路徑 | 用途 |
| :-- | :-- | :-- |
| MODIFY | `web/src/routes/Console.tsx` | 識別 Catalog 子路由並傳入 pathname |
| MODIFY | `web/src/features/catalog/Catalog.tsx` | 瀏覽、詳情、來源路由與既有 release 流程 |
| MODIFY | `web/src/features/catalog/resources.ts` | 擴充 CRD 型別、路徑、版本排序與來源狀態轉換 |
| NEW | `web/src/features/catalog/CatalogBrowse.tsx` | 卡片、圖示、搜尋及組合篩選 |
| NEW | `web/src/features/catalog/ChartDetail.tsx` | URL 詳情、版本選取及按需載入 |
| NEW | `web/src/features/catalog/CatalogSources.tsx` | 權限、來源 CRUD、輪詢及刪除影響 |
| NEW | `web/src/features/catalog/Markdown.tsx` | 純 React Markdown 渲染與安全 URL |
| NEW | `web/src/features/catalog/Markdown.test.tsx` | Markdown 功能、純文字 fallback 與 URL 檢查 |
| NEW | `web/src/features/catalog/catalog.css` | M3 卡片、來源表格、詳情與響應式 |
| MODIFY | `web/src/features/catalog/Catalog.test.tsx` | 保留 release 回歸並覆蓋詳情、來源與查詢隔離 |
| MODIFY | `web/src/features/catalog/fixtures.ts` | Vitest templates/details 分離與來源、權限 fixture |
| MODIFY | `web/src/mocks/browser.ts` | 瀏覽器 Catalog APIs、資料及模擬同步狀態 |
| MODIFY | `web/scripts/browser-check.mjs` | 卡片、直連、按需查詢、管理員與 release 流程 |

驗證輸出位於 `web/dist/`、`web/node_modules/.cache/mock-dist/` 和 `web/node_modules/.cache/console-screenshots/`。記錄結果後清理本次新增的暫存輸出，保留執行前已有的檔案。

## 實作步驟與介面

1. **資料層與路由。** 沿用 `/apis/catalog.akuma.io/v1alpha1/catalogtemplates`，按 `(sourceName, chart)` 分組。使前端版本排序與 controller 的 `version_order` 一致（數字 core、prerelease 的數字／字串順序、可選 v 與省略 core 位數、build metadata 不影響排序優先序），加上固定同順位順序。保留 controller 已發布的使用中舊版。明確支援 `/catalog`、`/catalog/<source>/<chart>` 和 `/catalog/sources`，使用現有 router 導覽與逐段安全編解碼；格式錯誤或不存在顯示可返回的空狀態，不發送由不合法 path 組成的 API 請求。維持 Catalog 主導覽高亮與 Project 切換關閉舊對話框。
2. **卡片與詳細頁。** 以伺服器的 `displayName/chart`、description 搜尋，source、category 多條件採交集，分開呈現尚未同步與篩選無結果。優先使用 chart 的 HTTP(S) 圖示，缺少或載入錯誤顯示內建圖示。圖示 URL 隨卡片更新，無外部 CDN 相依。卡片採獨立可鍵盤到達的名稱連結與 Install 按鈕。詳情可選版本並顯示各版發布日期和 metadata，Install 傳所選 template 給既有 ReleaseDialog，保留使用者選 namespace 與既有表單驗證。
   - 只在詳細頁已定位 chart 且最新 template 有 `detailRef` 時，透過 gateway GET `/apis/catalog.akuma.io/v1alpha1/catalogchartdetails/<detailRef>`。詳細文字使用最新版本資料；切換所選舊版時仍明示 README／預設 values 對應的最新版本。核對來源、chart 與版本識別、digest；同順位已發布版本用 detail 指到的版本確認最新詳情。遇到 template/detail 發布競態或短暫 404 時保留版本與安裝區，顯示詳情暫不可用並重試讀取。詳情請求使用 signal，查詢 key 依 detailRef 和最新版本識別，離開後停止重試。缺少 detailRef 的舊 template 仍可安裝與顯示清單欄位。
   - 使用後端 `readmeTruncated` 呈現 128 KiB 提示，前端在渲染前再以 UTF-8 位元組上限保護異常回應並避免截斷字元。預設 values 以文字 `pre/code` 顯示，`defaultValuesOmitted` 時說明省略。缺少維護者、Kubernetes 需求、首頁、來源碼等資料時省略對應區塊。外部 metadata 連結亦經安全 HTTP(S) URL 檢查。
3. **安全 Markdown。** 用 React 元素與文字節點支援標題、段落、連續清單（有序／無序）、pipe 表格、fenced／inline code、粗體、斜體、連結、頁內錨點。優先識別程式碼與字元跳脫，避免把 code 當成連結或標記。HTML 一律為文字，禁止 raw HTML 注入或由 README 建立 image／iframe 等網路載入節點。只將絕對 `http:`、`https:` 或 `#` 片段設為 href；拒絕控制字元、協定相對 URL 與其餘 scheme，無效連結保留文字。產生可重複但唯一的標題錨點，固定外部連結屬性。對嵌套深度及輸入大小設上限，單元測試合法格式、畸形語法和不安全連結，避免使用新增套件。
4. **來源管理。** 用嚴格 `SelfSubjectAccessReview` 檢查 CatalogSource 的 list 與個別 create、patch、delete 權限，只在能管理時提供入口與管理頁資料。未決先等待，拒絕／查詢失敗收起動作和資料，不以群組名稱或樂觀的 `Can` 放行。使用同一 API group 的 `catalogsources` collection。建立以 `metadata.name/spec.displayName/spec.url/spec.sourceType` 送 POST，編輯鎖定資源名稱，只更新顯示名稱與 URL，確保其餘 spec（例如 sync interval 與既有 auth reference）保留。URL 用 trim 後精確 `http://`／`https://` 前綴、有效 hostname 與不含內嵌憑證的 URL 驗證；錯誤在送出前顯示，無 POST/PATCH。沿用 M3 Dialog 與具名刪除確認。
   - 以當前 `metadata.generation` 解讀條件。Syncing=True 為同步中，Ready=True 為成功，Ready=False 顯示失敗／局部失敗原因；尚未有本世代結果則顯示等待。顯示 `lastSyncTime`、`templateCount`，保留 controller 訊息。建立／更新後立即 invalidation 並短輪詢來源／templates，來源一完成便再次刷新 templates。管理頁呈現 Ready 後仍可在同一頁返回看到新 chart。平時以正常週期更新，離開停止額外輪詢。來源錯誤不清空 templates，也不改由瀏覽器直接抓 repo index。
5. **刪除來源與 release 回歸。** 對已授權的刪除，先確認 cluster-scope `list catalogreleases`，再新讀取完整 templates 與 `/apis/catalog.akuma.io/v1alpha1/catalogreleases`，處理 server 分頁或 continue。以來源的 template 名稱集合和 release 的 `spec.templateRef.name` 關聯，列出所有 namespace/name（即使不同於頁首專案）。只保留顯示用識別資訊，不將其他專案的 release values 放入一般 release query cache。查核失敗則顯示原因並阻止確認，成功查無影響時明示。確認前再檢查受影響名單，資料變動時更新對話框請使用者確認新名單。DELETE 帶來源 UID precondition（來源同名替換時拒絕），成功刷新來源及 templates；取消不寫入。對話框說明 Helm 已部署資源保留、未來無法從已刪的來源升級。原有 release 仍可檢視、刪除；當其來源 template 遺失時顯示升級不可用。模板存在時 Upgrade 仍可選同來源 chart 的其他版本並沿用現有 schema／YAML 值與 generation 衝突檢查。
6. **Mock 與瀏覽器驗收。** 登入者可讀 templates 與單筆 details；來源管理和跨 namespace releases 採獨立 RBAC，保留 CSRF、project 隔離與原 release 生命週期。建立有效來源後模擬新的 generation、Syncing、Ready 和新 chart；編輯可觸發模擬 404／無效 index／連線失敗，保留上一批 templates。刪除 fixture 模擬只移除來源和該來源的 templates/details。加入跨 namespace 的 release、同名跨來源 chart、壞圖、缺可選欄位及 controller 已截斷的 README。使用請求斷言確認清單、卡片安裝捷徑、非管理帳號不觸發不必要的詳情、來源或跨 namespace 請求。

## 測試、驗收卡草案與回復

在 `web/` 執行 `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run check:browser`，記錄 exit code。可先執行 `npm test -- src/features/catalog`。使用模擬模式及替身；PLAN 尚未執行產品測試。

- Vitest 覆蓋安全 Markdown 及連結、版本排序與舊模板相容、詳情 mismatch／404、權限未決／拒絕、generation 更新、同步失敗保留資料、刪除影響跨 namespace 與分頁、清單讀取失敗阻止刪除、取消與過期 UID、既有 release 生命週期。
- Chromium 觀察真實路由重整、拖寬／窄版、可見焦點、壞圖回退、按需請求、來源狀態更新及 release 實際寫入。依測試替身回復資料。若需回復產品差異，由 Owner 依本次實作提交與基線反向套用表內檔案。

### 驗收卡草案 v1

1. 用模擬帳號開 Catalog，結合搜尋、來源及類別篩選 → 同來源的同 chart 只有一張卡，壞圖顯示替代圖示，無結果時有說明，Network 清單回應和請求均沒有帶入詳情內容。
2. 進入 chart 詳情、重新整理、切換版本 → 同一 chart 仍可選版及安裝，缺項隱藏；README 只在詳情載入，文字渲染及外連白名單正確，超限資料顯示截斷提示。
3. Admin 新增、編輯有效來源並觀察同步，另測非法 URL 與失敗 index → 原頁顯示 Syncing、Ready 與新 chart；非法 URL 不發送，失敗顯示原因並保留舊卡片。Dev 與 Alice 看不到管理入口，直連管理頁無來源讀取。
4. Admin 對有多專案 release 的來源開啟刪除，先取消再對測試來源確認 → 看到完整 namespace/name 與部署、升級影響；取消保留來源，確認僅刪除來源及由其 controller 產生的目錄資料，release 仍在。
5. 從詳情安裝，再以既有表單及 YAML 升級並刪除 release → 選定 namespace 內的測試資源按預期變動；五項前端檢查均 exit 0。

<!-- planning complete -->
