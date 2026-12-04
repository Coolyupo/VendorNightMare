# Antigravity Rules (ACPS)

## Active Track：Phase Track — `phase-0-mvp`（Stage 1 MVP）

Read `.agentic/README.md` and `.agentic/phases/phase-0-mvp/spec.md` first. This repository is currently in **`phase-0-mvp`** (not Maintenance Track). Co-authors are **Antigravity**, **Claude**, and **Codex**.

1. **Specification & Task Setup**: Maintain the single source of truth for architecture, boundaries, and interface contracts in `.agentic/phases/phase-0-mvp/spec.md`, and define modular tasks in `.agentic/phases/phase-0-mvp/tasks/task-NNN-<slug>.md`.
2. **Records Directory**: Store all execution records under `.agentic/records/phase-0-mvp/`:
   - `01-planning/` (`antigravity-plan.md` / `antigravity-task-NNN-plan.md`)
   - `02-peer-review/` (`task-NNN-review-request.md` and `<reviewer>-review-on-<author>-task-NNN.md`)
   - `03-approval/sign-off.md` (the **sole** location of the three gate checkboxes per task)
   - `04-testing/` (`<implementer>-task-NNN-report.md` and `evidence/`)
   - `05-acceptance/` (`task-NNN-acceptance-card.md` and `walkthrough.md`)
3. **Plan Approval & Assignment Gate**: Submit plans to the user. **Only the user reviews/approves plans and assigns the implementing Agent and Reviewer Agent.** The Planning Agent is not automatically the implementer. Do not implement product code until both approval and assignment exist in `03-approval/sign-off.md`.
4. **Recording Explicit User Decisions**: Record explicit conversation approval, assignment, date, and plan version in `.agentic/records/phase-0-mvp/03-approval/sign-off.md`; do not ask again for authorization already given. A different implementer may continue an approved plan without replanning.
5. **Implementation & Boundaries**: Implement only the approved Target Files and contracts defined in `spec.md` and the task plan. Preserve unrelated changes, record the starting baseline, and coordinate a single writer for shared files (e.g., root `Cargo.toml`). Scope or contract expansion requires updating `spec.md`/plan and re-obtaining user approval.
6. **Testing & Evidence**: Run relevant checks for the affected crates/packages (e.g., `cargo test`, `cargo clippy`, `npm test`, `helm lint`). Record actual commands, environment, observed outputs, and untested/mock-only items in `04-testing/<implementer>-task-NNN-report.md`.
7. **Independent Code Review**: Prepare `02-peer-review/task-NNN-review-request.md`. **Code review requires another Agent who did not implement this task** (e.g., Claude or Codex if Antigravity implemented). Propose a Reviewer if unassigned and await the user's choice.
8. **As Reviewer**: Inspect actual changes against `spec.md`, the approved task/plan, and test evidence. Write only your review file, with `path:line` findings and exactly one verdict: `APPROVED` or `REQUEST_CHANGES`. Both review request and review files must end with `<!-- review complete -->` on the last line. Do not edit product code, task files, or `sign-off.md`. Never review plans or your own implementation.
9. **Re-Review & Gate Update**: Resolve requested changes, retest, and obtain independent re-review. The implementer checks `REVIEWED` in `sign-off.md` only for the version actually approved; later code/test changes invalidate that review.
10. **Acceptance Card**: After review approval, deliver and save `05-acceptance/task-NNN-acceptance-card.md` (prerequisites, version, 3–5 action → observable-result steps with **copy-friendly standalone `bash` code blocks** for every command, reply example) and `walkthrough.md`. Keep awaiting acceptance until the user completes real-machine verification.
11. **User Verification & Closure**: Only explicit user acceptance of the full acceptance card permits checking `USER VERIFIED`. Record reply/date/version, then mark `**DONE**` when all three gates (`APPROVED`, `REVIEWED`, `USER VERIFIED`) are satisfied.

Use `node .agentic/bin/acps-status.js phase-0-mvp` to inspect gate status. Pending acceptance on one task does not block unrelated approved tasks.

## Antigravity Conventions

- Roles are assigned per task by the user among Antigravity, Claude, and Codex.
- Before reviewing, run `node .agentic/bin/acps-status.js phase-0-mvp` and include its output as context; it does not determine your verdict.
- Review contract compliance (`spec.md`), file boundaries, correctness, edge cases, K8s/RBAC/impersonation security risks, test evidence, and maintainability. Every Major/Minor finding requires `path:line`, impact, and a suggested fix.
- Re-review verifies fixes against every outstanding finding while preserving earlier review history.
- Report only observed test results or explicitly attributed user reports; list unrun checks clearly.
- If the activated `.agents/AGENTS.md` is edited, run `node .agentic/bin/agent-sync.js --save`.
