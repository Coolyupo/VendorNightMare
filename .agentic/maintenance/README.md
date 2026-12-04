# Maintenance Track 作業規範

生效：2026-09-22。Maintenance、Maintaince、Maintenance Phase 均指本流程；路徑統一使用 `maintenance`。
這是持續維護的 task 流程，不建立編號 Phase，也不建立新的 Phase SPEC。

## 1. 角色與核可權

| 角色 | 責任 |
| :-- | :-- |
| 使用者 | 提需求、核可 plan、指派執行 Agent、決定 Reviewer、實機驗收並決定是否通過 |
| 接收 / Planning Agent | 查現況、建立 task 與 plan、整理待決事項並交使用者核可；不自動成為執行者 |
| 執行 Agent | 依核可 plan 實作、測試、準備 review request、修正缺失、交驗收卡並依證據登記狀態 |
| Reviewer Agent | 審實際變更與測試證據、提出缺失、給出 APPROVED 或 REQUEST_CHANGES；不代替使用者驗收 |

- Planner 與執行者可以相同或不同；**Reviewer 必須是未參與該 task 實作的另一位 Agent**，只換角色名稱做自審不算獨立審查。
- Plan 只由使用者審閱，不安排 Agent plan peer review；Planner 可以自檢，不能自行核可。
- 人選以使用者指派為準，不沿用舊 Phase 的固定角色或 wave 分工。Reviewer 未決定時可提名，等待使用者指派；已有指派就沿用，不重複詢問。
- 對話中的明確核可 / 指派 / 驗收回覆是有效依據，由 Agent 記錄日期、原話或準確摘要、適用 task 與版本。使用者不必手改 Markdown，也不必重複核可同一版本。

## 2. 建檔與識別

- ID 使用 `task-M001`、`task-M002`…，至少三位數，持續遞增且不重用；不編 Phase、不編 wave。
- 建檔前檢查 `maintenance/tasks/` 與 `records/maintenance/` 的既有 ID，以最大值加一。避免同時佔號；撞號時修正尚未核可的新 task 及其所有連結。
- Task：`.agentic/maintenance/tasks/task-MNNN-<slug>.md`，使用 [task 範本](template/task-template.md)。
- Records：`.agentic/records/maintenance/task-MNNN/`，每個 task 自己一份，避免跨 task 共用 sign-off。

| 紀錄 | 相對該 task records 目錄的路徑 |
| :-- | :-- |
| Plan | `01-planning/<planner>-plan.md` |
| 核可 / 指派 / 三關狀態 | `03-approval/sign-off.md` |
| 測試報告 / 證據 | `04-testing/<implementer>-report.md`、`04-testing/evidence/` |
| Review request | `02-peer-review/review-request.md` |
| Code review / 複審 | `02-peer-review/<reviewer>-review.md`、`<reviewer>-review-round-N.md` |
| 驗收卡 / 完整說明 | `05-acceptance/acceptance-card.md`、`05-acceptance/walkthrough.md` |

建 task 時一併建立 plan 與 sign-off，未取得的核可全部保持未勾選。其餘紀錄在對應步驟產生。
範本不是真正 task；沒有需求時不預建空 task 或假造核可。

## 3. 任務流程

### A. 收到需求 → 建 task 與 planning

1. 接收 Agent 先讀本規範，搜尋相同需求、舊待辦或既有 task；續辦則更新原 task，避免重複建單。
2. 記錄需求、目前問題 / 重現方式、預期結果、範圍與不包含項目、可觀察的驗收條件。
3. 調查程式、既有契約與未提交變更，列出 Target Files、相依 task、風險、測試與必要回復方式。可做唯讀調查或安全的基線驗證，不提前修改產品程式。
4. 用 [plan 範本](template/plan-template.md) 提出步驟、介面增量與驗收卡草案，明列待使用者裁決事項。
5. 設為 `AWAITING_PLAN_APPROVAL`，交付 task、plan、範圍摘要及待決事項，等待核可與執行者指派。

### B. 使用者核可 plan 並指派 Agent → 實作與測試

1. 使用者可一次或分開給核可與指派。**兩者都有才可開工**；plan 已核可但未指派時為 `AWAITING_ASSIGNMENT`。
2. 接收回覆的 Agent 將依據登記在 [sign-off 範本](template/sign-off-template.md)，填入 plan 版本與執行者，再勾選 `APPROVED`。單純「建立 task / plan」不是核可實作。
3. 執行 Agent 讀 task、核可 plan、sign-off 與最新紀錄。Planner 不同時依原核可內容接手，不因換人重做 planning 或要求重複核可。
4. 設為 `IN_PROGRESS`，只修改核可範圍，更新進度及基線。依 plan 測試，報告記命令、環境、實際結果、未測項目與理由。
5. 完成實作並有測試證據後準備 review request，記檔案清單、差異 / commit 或檔案雜湊基線、plan 版本、測試報告與審查重點；設為 `AWAITING_REVIEW`。

### C. 另一位 Agent code review → 修正與複審

1. 使用 [Maintenance review request 範本](template/review-request-template.md) 與 [共用 review 範本](../records/template/02-peer-review/review-template.md)。Reviewer 讀核可 task / plan、實際差異與測試，檢查正確性、契約、邊界、退化與相關安全風險。**審查檔與 review request 末行固定放 `<!-- review complete -->` 作為定稿標記；沒有這行視為未完成**。
2. Finding 包含 `path:line`、問題、影響、建議修法；Major 為阻擋問題，Minor 為品質建議。結論只選 `APPROVED` 或 `REQUEST_CHANGES`。
3. Reviewer 只寫自己的 review，不改產品程式、task 或 sign-off，不代勾 `USER VERIFIED`。執行者依真實結論登記 `REVIEWED`。
4. `REQUEST_CHANGES` → `CHANGES_REQUESTED` → 執行者修正與覆測 → 獨立 Reviewer 複審。未解 Major 不得標記 `REVIEWED`。
5. `APPROVED` 且審查範圍與交付版本一致，才可勾選 `REVIEWED` 並進入 `AWAITING_ACCEPTANCE`。測試通過、作者自檢或等待太久都不能替代 review。


### D. 驗收卡 → 使用者實機驗收 → 結案

1. Review 通過後，執行者交付驗收卡並存入 `05-acceptance/acceptance-card.md`；完整說明與已知限制放在 `walkthrough.md`。
2. 依 [驗收卡範本](../records/template/05-acceptance/acceptance-card-template.md)，提供前置條件、驗收版本、3～5 條「動作 → 可觀察結果」及回覆例子。包含必要磁碟副作用與實機整合；自動測試不代表使用者驗收。
3. 保持 `AWAITING_ACCEPTANCE`，由使用者依自己的時間實機操作。未回覆不催、不代勾；不阻擋無相依且已核可的其他 task。
4. 使用者明確回覆該 task 整張驗收卡通過後，執行 Agent 記錄回覆、日期、卡片版本，勾選 `USER VERIFIED`；確認三關齊全才標記 `DONE`，task 設為 `CLOSED`。
5. 結案補齊成果與證據連結、已知限制 / 使用者同意延後的事項、相依 task 狀態，釋放 writer；來自 backlog 時回填 task 與結案結果。
6. 只回報自動測試通過、部分卡片通過或延後驗收，不代表完整驗收。無法確定回覆適用哪個 task / 版本時先釐清，不能推定。

## 4. 退回、變更與重開

- **Plan 要改**：回到 `PLANNING`，更新版本與差異摘要，再交使用者核可。
- **擴大需求、Target Files、API / schema 或驗收條件**：先更新 task / plan；新版本三關清回未勾並移除 `DONE`，設 `AWAITING_PLAN_APPROVAL`，等待使用者核可。舊版本證據保留；核可範圍內的實作細節、bug 修正與覆測不需重複核可。
- **Review 後又改產品程式或測試**：保留原 review，清除當前 `REVIEWED`、`USER VERIFIED` 與 `DONE`，覆測並交差異複審，不拿舊 review 為新版本背書。純紀錄整理不使有效 review 失效。
- **驗收不通過**：記失敗條目與實際結果，設為 `CHANGES_REQUESTED`；修正、覆測、獨立複審後重新貼整張驗收卡。新增需求另建 task 或變更 plan 後重新核可。
- **已結案又出問題**：使用者要求修原範圍則重開原 task，保留舊結案證據，清除當前 review / 驗收 / DONE；獨立新需求另建 task 並互連。
- **阻塞 / 暫緩 / 取消**：記原因、進度、下一步與負責人；實際阻塞用 `BLOCKED`，使用者決定暫緩 / 取消才用 `ON_HOLD` / `CANCELLED`。取消不標 `DONE`。
- 歷史證據追加保留，不覆寫他人決策或 review。三關列代表目前版本狀態；失效原因與原核可仍保留在決策紀錄。

## 5. 狀態與單一事實來源

`PLANNING → AWAITING_PLAN_APPROVAL → AWAITING_ASSIGNMENT（若需要）→ IN_PROGRESS → AWAITING_REVIEW → AWAITING_ACCEPTANCE → CLOSED`

`CHANGES_REQUESTED` 可回實作 / 複審；`BLOCKED`、`ON_HOLD`、`CANCELLED` 另記原因。
Task 的 Status / 交接表是進度摘要，**三關 checkbox 只放在該 task 的 `03-approval/sign-off.md`**。
每次交接或停止時更新 task 的階段、負責 Agent、待處理事項與證據連結。

`npm run acps:status` 預設查 Maintenance；加 `-- task-M001` 查單一 task；加 `-- phase-3-studio` 查舊 Phase。
指令不會改檔。退出碼 `0` 表示沒有已審未驗收項目，`1` 表示等待驗收，`2` 表示紀錄缺失或不一致。
`1` 是提醒，不是其他無相依 task 的全域開工禁令；`0` 也不代表所有 task 已結案。
