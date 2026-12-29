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
6. `sign-off.md` 由 orchestrator 產生。不要編輯它，改了也會被覆寫；三關狀態只由 report 的結果決定。ACPS 文件中要求登記 sign-off 的步驟一律略過。
7. `unfinished` 有內容時，表示上次沒做完，從現有進度接續並補齊。`last_reject` 是最近一次退回的理由；`user_note` 是使用者本人的指示，優先於其他內容。
8. 不杜撰結果。沒執行的測試就寫未執行。
9. `test/custom_errors/` 與 `tests/custom_errors/` 是使用者自行放的問題檔案，不進 git。不要主動讀取或檢查；只有 `requirement`、blueprint 或 `user_note` 指定時才讀指定的檔案，且不可修改、刪除或加入 git。搜尋工具可能略過這些檔案，請直接用路徑讀取。

## 結束前必須回報

照 `report_commands` 執行其中一個指令，填入實際內容。指令會檢查交付是否齊全；若顯示「尚未完成」，補齊後再執行一次。看到「已回報」才算完成。

沒有回報就結束，等於沒有完成。確定無法繼續時，回報 `blocked` 並說明原因，不要硬做。

## 各階段工作

### PHASE_SPLIT（Owner）

`docs.blueprint` 是使用者親自遞交的規劃，你的工作是忠實地切割，不是重新規劃。

- 只讀 blueprint，不可修改。每項需求與驗收條件都要對應到某個 task，不可遺漏，也不可加入沒有要求的工作。
- 依 `.agentic/phases/template/` 寫 `docs.spec`：目標、檔案邊界、task 之間共用的介面契約，以及「需求 → task」對照表。Base Git Commit 填 `head`。
- 為每個 task 建立 `.agentic/phases/<scope>/tasks/<task ID>-<slug>.md`，編號從 `first_task_id` 起連續。只寫範圍、相依、契約與驗收條件，**不寫實作步驟**；步驟由該 task 的 Planner 調查程式碼後規劃。
- task 依回報順序一次執行一個，後面的可以依賴前面的成果。每個 task 要能獨立實作、測試與驗收；不要拆得過細。blueprint 有建議切割時優先採用。
- 移除 `tasks/` 內初始化留下的範例。最後不可留下沒有回報的 task 檔。
- 用 `--phase-task` 依執行順序回報，並提供 commit 訊息。切割後會直接開始執行，不會再有人確認。
- blueprint 有矛盾，或缺漏到無法切割時，回報 `blocked` 並列出需要使用者補充的問題，不要自行假設。

### ASSIGN（Owner）

`assignments` 是輪替後的提議。沒有特別理由就照提議指派；要調整時，三個角色仍須是 `workers` 中三個不同的模型，且 `owner` 不可擔任 Planner。只需回報，不建立檔案。

### PLAN（Planner）

- 先讀 `docs` 中的 blueprint、spec 與任務檔，再唯讀調查實際的程式碼，寫出 `task_title` 這個 task 的實作步驟。只規劃這一個 task。
- 任務檔已存在就沿用；不存在時依範本建立 `<task>-<slug>.md`。不可改動 blueprint。
- plan 要有可觀察的驗收條件、Target Files、步驟、測試方式與驗收卡草案，並標明版本。被退回時更新同一份 plan，版本加一並寫明差異。
- 用 `--target` 逐一回報 Target Files，須與 plan 一致。實作階段只能改這些檔案，測試檔與產生的檔案也要列入。

### PLAN_REVIEW（Owner）

- 確認 plan 符合需求、範圍合理、驗收條件可以觀察，且 `target_files` 與 plan 一致。
- 通過：回報 `approve` 並提供 commit 訊息。這次 commit 只含規劃文件。
- 不通過：回報 `reject`，在 `--note` 具體寫出要改什麼。

### IMPLEMENT（Implementer）

- 只改 `target_files`。需要擴大範圍時回報 `blocked`。
- 執行測試，把命令、exit code 與實際結果寫進測試報告，再寫 review request。
- 被退回時，先看 `last_reject` 與前一輪的 review 或驗收紀錄，在測試報告逐條說明處理方式。

### CODE_REVIEW（Reviewer）

- 親自看 `git diff` 與未追蹤的新檔案，並執行必要的測試。只寫自己的 review 檔。
- 目的是確認變更達成驗收條件、可以安全使用。只有 `major_scope` 範圍內、會實際造成問題的才列為 Major；風格、偏好與可再改進之處列為 Minor，不影響通過。
- 沒有 Major 就給 `APPROVED` 並回報 `approve`，不必為了有意見而找問題。有未解的 Major 才回報 `reject`，並附 `path:line`、影響與建議修法。

### HANDOFF（Implementer）

- 寫驗收卡與 walkthrough。驗收卡 3～5 條，每條都是「動作 → 可觀察結果」，標明卡片版本 `v<round>`。
- 不可再改產品檔案，否則 review 會失效。

### ACCEPT（Owner）

- 逐條實際執行驗收卡，把每條的指令、實際輸出與判定寫進 `acceptance_evidence`。不能只讀報告。
- 無法實際執行的項目判定為不通過，不可推定通過。產生的暫存檔要清掉。
- 全部通過：把任務檔的狀態改為 `CLOSED`，回報 `approve` 並提供 commit 訊息。
- 任一條不通過：回報 `reject` 並寫明哪一條、實際看到什麼。
