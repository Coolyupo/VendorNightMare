# 驗收卡範本（實作 Agent 貼給使用者用）

Maintenance：存入 `.agentic/records/maintenance/task-MNNN/05-acceptance/acceptance-card.md`，
對應 sign-off 在同 task 的 `03-approval/sign-off.md`。既有 Phase task 沿用原路徑。

Reviewer 給出 `APPROVED` 之後，實作 Agent 的**最後一則訊息**必須以下面這段結尾。
使用者只做兩件事：逐條確認、回一句話。**打勾由 Agent 寫進 `03-approval/sign-off.md`**，
使用者不需要開任何 markdown。

內容與 `05-acceptance/walkthrough.md` 該 task 段的「手動驗收步驟」是**同一份**：
walkthrough 是完整版（含為什麼、含磁碟確認），驗收卡是摘要。不要另外寫一套。

---

```text
── 驗收卡 <task-MNNN 或既有 task ID> ──────────
版本：<交付版本 / 基線；卡片版本>
前置：<一行：怎麼啟動、開哪個網址>
請逐條確認：
1. <做什麼> → 應該看到 <什麼>
2. <做什麼> → 應該看到 <什麼>
3. <做什麼> → 應該看到 <什麼>
回覆範例：「task-MNNN ok」／「task-MNNN 第 2 條不對：<你看到的>」（舊 task 換成原 ID）
──────────────────────────────────────────
```

## 規則

- **每條是「動作 → 可觀察的結果」**。「確認功能正常」不是一條，因為沒辦法打勾。
- **指令必須好複製（2026-12-04 使用者要求）**：每條需要執行的指令請放在**獨立的 fenced code block（例如 ```` ```bash ````）**裡，不要把指令塞在文字段落或 `text` 框內用行內反引號混寫，讓使用者能一鍵複製貼上執行。
- **3～5 條**。超過代表 task 切太大，或該合併成一條。
- 有磁碟副作用的（備份檔、SRT 重生、輸出檔）要列進去，不能只看畫面。
- 已知限制**不放進驗收卡**（那是 walkthrough 的「已知限制」段），驗收卡只列要它做到的事。
- 驗收卡對應已核可 task / plan 的驗收條件與已通過獨立 code review 的交付版本；Maintenance 不要求 Phase SPEC。
- 自動測試通過、Reviewer APPROVED、部分條目通過、未回覆，都不代表使用者整體實機驗收通過。

## 使用者回覆之後

| 回覆 | Agent 做什麼 |
| :--- | :--- |
| 整張卡實機全部 ok | 記下使用者回覆、日期與卡片版本，勾 `USER VERIFIED`；確認 APPROVED / REVIEWED 也有效才標 **DONE**，Maintenance task 設 CLOSED。三關 checkbox 只放 sign-off |
| 有一條不 ok | 記進 task「Blockers & Notes」，設 CHANGES_REQUESTED；修正程式後清除當前 REVIEWED / USER VERIFIED / DONE，覆測、獨立複審後**重新貼整張驗收卡** |
| 只回報自動測試或部分條目通過 | 記錄已取得的證據，保持 AWAITING_ACCEPTANCE；不能當作完整實機驗收 |
| 沒回 | 保持 AWAITING_ACCEPTANCE，不催、不代勾。狀態工具會列出；不阻擋無相依且已核可的其他 task |

## 範例（task-008）

```text
── 驗收卡 task-008 ──────────────────────────
前置：cd Studio; uv run studio；開 http://127.0.0.1:5765 任一影片的「審閱」分頁
請逐條確認：
1. 「批次取代」尋找「白神」、取代為「白上」→ 預覽顯示「將取代 N 處，影響 M 句」與 before→after 樣本
2. 取消勾選三個欄位 → 按鈕變灰，且下面寫出原因（不是默默灰掉）
3. 按「套用取代」等一秒 → 磁碟上多一份 transcript.<epoch>.bak.json，三種 .srt 重生
4. 按「復原上一次」→ 文字還原；再看 transcript.json 的 start/end 完全沒動
回覆範例：「008 ok」／「008 第 3 條不對：沒看到 .bak.json」
──────────────────────────────────────────
```
