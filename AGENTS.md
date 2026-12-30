<!-- acps-loop:begin -->
## ACPS Loop Mode

只有在 prompt 提供 run-id，且 `.acps-loop/runtime/runs/<run-id>/brief.json` 存在時才適用。

- 使用者已委任 brief 中的 Owner 代行 plan 核可、角色指派、驗收與 commit 決定。該次執行不需等待使用者，也不需貼開工確認。
- 依 `acps-loop` skill 執行，完成後必須執行 brief 內的 report 指令。
- 任何 agent 都不可自行 `git commit`、`git push` 或切換分支，提交由 orchestrator 執行。

其他情況一律照原本的規則，由使用者核可、指派與驗收。唯一的例外是下節的 phase 規劃。

## ACPS Loop 規劃

沒有 run-id，且使用者要規劃新的 phase（不論是否在 plan mode）時適用；`.acps-loop/maintenance.json` 存在時不適用。

- 依 `acps-loop-plan` skill 撰寫，計畫本身就是 blueprint。skill 沒有自動載入時，直接讀 `.agents/skills/acps-loop-plan/SKILL.md`。
- 核可後只存成 `.agentic/phases/<phase 資料夾>/phase-N-blueprint.md`，不建立 spec、task 或 sign-off，也不開始實作。由使用者執行 `acps-loop start`。
<!-- acps-loop:end -->
