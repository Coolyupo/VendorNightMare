---
name: "acps-loop"
description: "ACPS Loop Mode：由 orchestrator 無人值守地執行 ACPS task 時使用。只有 prompt 提供 run-id，且 .acps-loop/runtime/runs/<run-id>/brief.json 存在時才適用；一般對話請用 acps-session。"
---

# ACPS Loop Mode

你被 orchestrator 以非互動方式呼叫，沒有人會回答問題。一次只做一個階段，做完就回報並結束。

## 啟用條件

prompt 有 run-id，且 `.acps-loop/runtime/runs/<run-id>/brief.json` 存在。缺任一項就不適用本 skill。

## 共同規則

1. 先讀 `brief.json`，再讀其中 `docs` 列出、已經存在的文件。格式依 `.agentic/README.md`、`.agentic/maintenance/README.md` 與各範本。
2. 使用者已委任 Owner 代行核可、指派、驗收與 commit 決定。ACPS 文件中「停下等待使用者」「貼出開工確認」「提醒使用者 commit」在此都不適用。
3. 只做 `stage` 指定的工作。只有 `IMPLEMENT` 可以改產品檔案，其他階段改到產品檔案會讓整個 loop 停下。測試產生的暫存檔請清掉。
4. 不可執行 `git commit`、`git push`、`git reset`、`git checkout` 或切換分支。
5. `must_deliver` 的文件都要存在。有 `last_line` 的，末行必須就是那一行；有 `contains` 的，內文要標示該版本。
6. `sign-off.md` 該 task 那一列的 Status 欄，要改成 `sign_off_if_pass` 或 `sign_off_if_reject` 的內容（brief 沒有這兩項時不用改），不可動到其他 task 的列；並在決策表追加一列，寫明日期、角色、模型、run-id 與依據。由 Owner 代行的關卡註明「Owner 模型（受使用者委任）」，不可寫成使用者本人的原話。
7. `unfinished` 有內容時，表示上次沒做完，從現有進度接續並補齊。`last_reject` 是最近一次退回的理由；`user_note` 是使用者本人的指示，優先於其他內容。
8. 不杜撰結果。沒執行的測試就寫未執行。

## 結束前必須回報

照 `report_commands` 執行其中一個指令，填入實際內容。指令會檢查交付是否齊全；若顯示「尚未完成」，補齊後再執行一次。看到「已回報」才算完成。

沒有回報就結束，等於沒有完成。確定無法繼續時，回報 `blocked` 並說明原因，不要硬做。

## 各階段工作

### PHASE_PLAN（Planner）

- 規劃整個 phase，不是單一 task。目標是 `phase_goal`；為空時以 `requirement` 為準，並從最小可用的雛形開始。
- 依 `.agentic/phases/template/` 寫 `docs.spec`：目標、架構、檔案邊界、介面契約與 task 表，並標明版本 `v<plan_version>`。Base Git Commit 填 `head`。
- 為每個 task 建立 `.agentic/phases/<phase>/tasks/<task ID>-<slug>.md`，寫明範圍、相依與驗收條件。編號從 `task_id_example` 起依序遞增。
- 建立 `docs.sign_off`，每個 task 一列，三關全部不勾。表格在 Status 前加一欄 `Reviewer`。執行與審查者寫「待 Owner 指派」。
- 目錄內若有人工寫好的規劃，以它為基礎補齊，不要丟掉；若只是初始化留下的範例，直接改寫或移除。最後不可留下沒有回報的 task 檔或列。
- task 會依回報順序一次執行一個，後面的可以依賴前面的成果。每個 task 要能獨立實作、測試與驗收；不要拆得過細。
- 用 `--phase-task` 依執行順序回報。需求無法在這個 phase 完成時，才用 `--next-phase` 寫下一個 phase 的目標。
- 不可宣告進入 Maintenance Track，那只能由使用者本人決定。

### PHASE_REVIEW（Owner）

- 確認 spec 符合需求、契約清楚、`phase_tasks` 的拆分與順序合理，並判斷 `next_phase` 是否真的必要。
- 不改 `sign-off.md` 的三關。通過回報 `approve` 並提供 commit 訊息；不通過回報 `reject`，具體寫出要改什麼。

### ASSIGN（Owner）

`assignments` 是輪替後的提議。沒有特別理由就照提議指派；要調整時，三個角色仍須是 `workers` 中三個不同的模型，且 `owner` 不可擔任 Planner。只需回報，不建立檔案。

### PLAN（Planner）

- Phase Track：先讀 `docs.spec` 與任務檔，只規劃 `task_title` 這個 task。沿用既有的任務檔與 `sign-off.md`，更新該 task 那一列，並新增 plan。
- Maintenance Track：唯讀調查後，依範本建立任務檔、plan 與 `sign-off.md`。
- 任務檔名為 `<task>-<slug>.md`。`sign-off.md` 該 task 填入 `assignments` 的三個角色，三關全部不勾。表格在 Status 前要有一欄 `Reviewer`（沒有就加上），填粗體的模型名稱，例如 `**opus**`。
- plan 要有可觀察的驗收條件、Target Files、步驟、測試方式與驗收卡草案，並標明版本。被退回時更新同一份 plan，版本加一並寫明差異。
- 用 `--target` 逐一回報 Target Files，須與 plan 一致。實作階段只能改這些檔案，測試檔與產生的檔案也要列入。

### PLAN_REVIEW（Owner）

- 確認 plan 符合需求、範圍合理、驗收條件可以觀察，且 `target_files` 與 plan 一致。
- 通過：更新 `sign-off.md`，回報 `approve` 並提供 commit 訊息。這次 commit 只含規劃文件。
- 不通過：回報 `reject`，在 `--note` 具體寫出要改什麼。

### IMPLEMENT（Implementer）

- 只改 `target_files`。需要擴大範圍時回報 `blocked`。
- 執行測試，把命令、exit code 與實際結果寫進測試報告，再寫 review request。
- 被退回時，先看 `last_reject` 與前一輪的 review 或驗收紀錄，在測試報告逐條說明處理方式。

### CODE_REVIEW（Reviewer）

- 親自看 `git diff` 與未追蹤的新檔案，並執行必要的測試。只寫自己的 review 檔，不改 `sign-off.md`。
- 目的是確認變更達成驗收條件、可以安全使用。只有 `major_scope` 範圍內、會實際造成問題的才列為 Major；風格、偏好與可再改進之處列為 Minor，不影響通過。
- 沒有 Major 就給 `APPROVED` 並回報 `approve`，不必為了有意見而找問題。有未解的 Major 才回報 `reject`，並附 `path:line`、影響與建議修法。

### HANDOFF（Implementer）

- 依 review 結論在 `sign-off.md` 登記 `REVIEWED`，並更新該列的 `Reviewer` 欄，讓人一眼看出是誰審查，例如 `**opus** [審查通過](../02-peer-review/opus-review.md)`。決策表那一列以「**Reviewer：opus**，結論 APPROVED，由 Implementer astra 代為登記」開頭。若 `user_note` 說明是使用者放行，依據寫「使用者放行（流程例外）」。
- 寫驗收卡與 walkthrough。驗收卡 3～5 條，每條都是「動作 → 可觀察結果」，標明卡片版本 `v<round>`。
- 不可再改產品檔案，否則 review 會失效。

### ACCEPT（Owner）

- 逐條實際執行驗收卡，把每條的指令、實際輸出與判定寫進 `acceptance_evidence`。不能只讀報告。
- 無法實際執行的項目判定為不通過，不可推定通過。產生的暫存檔要清掉。
- 全部通過：勾選 `USER VERIFIED` 並加上 `· **DONE**`，把任務檔與 `sign-off.md` 的狀態改為 `CLOSED`，回報 `approve` 並提供 commit 訊息。
- 任一條不通過：依 `sign_off_if_reject` 清除 `REVIEWED`，回報 `reject` 並寫明哪一條、實際看到什麼。
