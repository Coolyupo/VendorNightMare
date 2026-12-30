---
name: acps-loop-plan
description: "規劃 acps-loop 的一個 phase，寫成 .agentic/phases/phase-N/phase-N-blueprint.md。適用於任何 coding agent（Claude Code、Codex、Antigravity 等），不論是否在 plan mode：計畫本身就寫成 blueprint，核可後存檔，再由使用者執行 acps-loop start。使用者提到 acps-loop plan、blueprint、phase-N-blueprint、「規劃下一個 phase」、「給 acps-loop 跑的計畫」，或在有 .acps-loop/ 的專案規劃新階段、新功能時使用，即使沒有說出 blueprint。Use to plan a phase for acps-loop, in or out of plan mode. 不適用：prompt 帶有 run-id 的 acps-loop worker（用 acps-loop skill）、單一 hotfix 或 Maintenance task。"
---

# ACPS Loop Plan

把使用者的想法寫成一份 `phase-N-blueprint.md`，放在該 phase 的資料夾，供使用者執行 `acps-loop start`。

讀者是無人值守的 agent：Owner 依 blueprint 切割 task，各 task 的 Planner 再調查程式碼並規劃實作步驟。執行期間沒有人能回答問題，blueprint 又只能在 phase 開工時遞交一次。所以這裡的重點是把「要什麼、怎樣算完成」講清楚，而不是「怎麼改程式」。

## 與一般規劃的差異

以下優先於 agent 的 plan mode 預設格式，以及專案規則中「撰寫 plan、建立 task」的步驟：

- **計畫的內容就是 blueprint**，從標題到最後一節都照範本。不寫背景說明、要修改的檔案、實作步驟等章節：實作步驟會與之後的 Planner 衝突，驗證方式則寫進「驗收條件」。
- **核可的意思是「存檔」，不是「開始寫程式」**。實作由 `acps-loop` 執行。
- 除了 blueprint，不建立或修改 `.agentic/` 底下的任何檔案。spec、task、plan 與 sign-off 都由 loop 產生。

## 流程

### 1. 確認編號與存放位置

先看專案狀態：

- 沒有 `.acps-loop/`：還沒初始化。照常規劃，最後提醒使用者先執行 `acps-loop init` 並 commit。
- 存在 `.acps-loop/maintenance.json`：已進入 Maintenance，不再接受 blueprint。告訴使用者改用 `acps-loop start "需求"`，並停在這裡。

再決定編號 N：

- 使用者指定了編號就用它，否則取「已開工的最大編號 + 1」，都沒開工則為 0。
- 判斷是否開工，看 `.agentic/records/phase-*/03-approval/sign-off.md`：含 `<!-- acps-loop:generated -->`，或有任何已勾選的關卡，就是已開工。只有資料夾或未勾選的範例不算，`phase-0-mvp` 常是初始化留下的骨架。
- 已開工的編號會被 `start` 拒絕。使用者指定到這種編號時，改用下一個，不必停下來問，但在送出核可前就說明原因，讓使用者核可時知道編號變了。
- 同編號的 blueprint 已存在但尚未開工時，以它為基礎修改，不要另開編號。

存放位置固定為 `.agentic/phases/<phase 資料夾>/phase-N-blueprint.md`：

- `.agentic/phases/` 已有編號 N 的資料夾就沿用，例如 `phase-0-mvp/phase-0-blueprint.md`；沒有則建立 `phase-N/`，不加名稱。同一編號不可有兩個資料夾，否則 `start` 會拒絕。
- 檔名必須完全符合 `phase-<數字>-blueprint.md`，不能加上 phase 名稱。

### 2. 調查

唯讀了解專案現況：已有的功能、技術選型、測試與啟動方式、前一個 phase 的 blueprint 與結果。目的是讓需求符合現實，並找出必須寫進「限制」的事。

### 3. 釐清

Owner 遇到矛盾或缺漏會停下整個 loop，所以把會影響範圍或驗收的疑問一次問完，有提問工具就用它；使用者已說明由你決定時就不用問。有合理預設的小事自行決定，並在 blueprint 寫成明確的需求或限制，讓使用者核可時看得到。完稿不留「待確認」「TBD」或二選一。

### 4. 撰寫

讀取與本檔同目錄的 `blueprint-template.md`，照它的章節名稱與順序撰寫，內文用使用者的語言（預設繁體中文）。填好所有 `<…>`，並移除說明文字。開頭的引言要保留並填入實際路徑：使用者可能在核可後清除對話，屆時只剩這份文件能說明接下來是存檔，而不是實作。

### 5. 核可與存檔

先用幾句話列出你替使用者決定的重要細節，再依目前的模式處理：

- **在 plan mode，或其他不能寫檔的模式**：把完整的 blueprint 當作計畫，用該 agent 原本的方式送出核可。有指定的計畫檔就寫進去，沒有就完整貼在計畫中，不可只給摘要。核可並可以寫檔後，第一件事就是把它原樣存到步驟 1 的位置。暫存的計畫檔不算存檔。
- **可以寫檔**：直接存到步驟 1 的位置，再請使用者過目。

存檔後確認檔案存在，再告訴使用者：

1. 檔案位置，以及下一步指令 `acps-loop start phase-N-blueprint.md`。只給檔名時，程式會到該 phase 的資料夾找；給完整路徑也可以。
2. `start` 不能在 `main`／`master` 執行，且除了 blueprint 以外的變更要先 commit。

到此結束。不改產品程式，也不自行執行 `start`，那會啟動長時間且耗用額度的無人值守流程，由使用者決定何時開始。

## 各節怎麼寫

**目標**：從使用者的角度寫成果，不寫「重構 X 模組」這類手段。

**範圍**：「不做」要列出容易被順手加進來的相關功能。Owner 不會加入沒寫的工作，但界線明確才不會誤判。

**需求**：每條一件事，寫行為與規則，包含會影響行為的細節，例如預設值、上限、錯誤時的反應。不寫函式名稱、逐檔修改或程式碼。對外的契約（指令、API 路徑、檔案格式）若使用者在意，屬於需求，可以寫明。

**限制**：只寫真正不可違反的事，例如既有 API 不可變動、不可新增相依套件。

**驗收條件**：Owner 會逐條實際執行，無法執行的一律判定不通過。因此每條都要：

- 能在專案環境中由 agent 獨力完成，不依賴真人操作、正式帳號或外部付費服務。必須用到時，改成可在本機驗證的方式，例如測試用的替身。
- 寫明動作與預期結果，讓兩個人看了會得到相同判定。
- 合起來涵蓋每一項需求，也包含重要的錯誤情況。

> 不好：匯出功能正常運作
> 好：以 3 筆訂單執行 `shop export --format csv` → 產生 `orders.csv`，共 4 行，第一行是欄位名稱
> 好：在沒有訂單時執行同一指令 → 顯示「沒有可匯出的訂單」，結束碼為 1，不產生檔案

**建議切割**：task 依序逐一執行，後面的可以依賴前面的成果。每個 task 要能獨立實作、測試與驗收，共用的基礎放前面，不要拆得過細。一個 task 就能完成，或沒有明確想法時，保留標題並寫「由 Owner 決定。」

## 送出核可前檢查

- 每項需求都有對應的驗收條件；有建議切割時，每項需求與驗收條件都有歸屬。
- 沒有互相矛盾、待確認的內容，也沒有留下範本的說明文字。
- 沒有實作步驟、要修改的檔案清單或程式碼。
- 標題、引言、檔名與資料夾的編號一致。
