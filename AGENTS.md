<!-- acps-loop:begin -->
## ACPS Loop Mode

只有在 prompt 提供 run-id，且 `.acps-loop/runtime/runs/<run-id>/brief.json` 存在時才適用。

- 使用者已委任 brief 中的 Owner 代行 plan 核可、角色指派、驗收與 commit 決定。該次執行不需等待使用者，也不需貼開工確認。
- 依 `acps-loop` skill 執行，完成後必須執行 brief 內的 report 指令。
- 任何 agent 都不可自行 `git commit`、`git push` 或切換分支，提交由 orchestrator 執行。

其他情況一律照原本的規則，由使用者核可、指派與驗收。
<!-- acps-loop:end -->
