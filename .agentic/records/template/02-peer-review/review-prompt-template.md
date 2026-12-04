# Review Request 範本（貼給 Reviewer Agent 用）

本範本保留給既有 Phase task；Maintenance 新任務使用 `.agentic/maintenance/template/review-request-template.md`。

實作者每完成一個任務就複製本範本到 `.agentic/records/phase-X/02-peer-review/review-request-task-XXX.md`，
填好「建議 Reviewer」「要讀的檔案」與「審查重點」。使用者指定 Reviewer 後把整段貼給他。

> Phase 1 的 Reviewer 固定是 Antigravity（gemini-3.8-flash）。**Phase 2 起 Reviewer 在任務結束當下決定**：
> 實作者在下方寫「建議 Reviewer」，使用者拍板；唯一硬規則是 Reviewer ≠ 實作者。
> 審查檔命名 `<reviewer>-review-task-XXX.md`（`antigravity-`／`claude-`／`opus5-`／`grok-`／`codex-`）。

---

**建議 Reviewer：** <Agent 名稱> —— <一句理由，例如「後端契約增量，找寫過 Phase 1 後端的 Opus」>

```text
你是本任務的 Reviewer（<Agent 名稱>）。請先讀你的規則檔（.agents/AGENTS.md、CLAUDE.md、GROK.md 之一）與
.agentic/README.md 了解 ACPS 流程；這一輪你的角色是審查，不是實作 —— 不要修改任何程式碼或任務檔。

【本次審查】Phase: phase-X ／ Task: task-XXX ／ 實作者: <agent>

【先跑】node .agentic/bin/acps-status.js phase-X，把輸出貼在審查檔最上方（純資訊，不影響結論）。

【必讀（依序）】
1. .agentic/phases/phase-X/spec.md（契約，尤其是 <相關章節>）
2. .agentic/phases/phase-X/tasks/task-XXX-*.md（任務邊界與 checklist）
3. .agentic/records/phase-X/04-testing/<agent>-report-task-XXX.md（實作者的測試報告）
4. 程式碼：<檔案清單>
5. 測試：<檔案清單>

【審查重點】
- 契約符合度：函式簽章、API 路徑、資料欄位是否與 spec 逐條一致；有無自行發明的平行介面
- 邊界：是否只動了任務檔 Target Files 列出的檔案（允許的一行跨界有沒有記進任務檔）
- 正確性與邊角案例：<本任務特有的風險點>
- 安全：金鑰是否會進 log / 回應 / DB 明文；子行程參數是否可被注入；路徑是否可穿越；上傳是否驗檔頭
- 測試充分性：關鍵路徑有沒有測試；測試是否只驗自己該驗的（不環境相依）；報告裡的數字是不是實測
- 可維護性：SOLID、註解是否寫「為什麼」、是否有重複邏輯

【輸出】
把結果寫到 .agentic/records/phase-X/02-peer-review/<reviewer>-review-task-XXX.md，
格式照 .agentic/records/template/02-peer-review/review-template.md。
每個問題要附：檔案路徑:行號、問題描述、為什麼重要、建議修法。
Major = 不修會出錯/違反契約/安全問題；Minor = 品質建議。
最後只能二選一：APPROVED 或 REQUEST_CHANGES。不要客套，找不到問題就明說找不到。
使用者驗收欄不要代勾：驗收由使用者在對話中回覆、實作者落筆，Reviewer 不參與。
```
