# Grok Build Environment Guidelines (ACPS)

## Active Track：Phase Track — `phase-0-mvp`（Stage 1 MVP）

Read `.agentic/README.md` and `.agentic/phases/phase-0-mvp/spec.md` first. This repository is currently in **`phase-0-mvp`** (not Maintenance Track). Primary co-authors are **Antigravity**, **Claude**, and **Codex** (Grok follows the same shared protocol when invited).

1. Architecture, module boundaries, and contracts live in `.agentic/phases/phase-0-mvp/spec.md`; tasks live in `.agentic/phases/phase-0-mvp/tasks/task-NNN-<slug>.md`.
2. Store all records under `.agentic/records/phase-0-mvp/`: `01-planning/`, `02-peer-review/`, `03-approval/sign-off.md`, `04-testing/`, `05-acceptance/`.
3. **Only the user reviews/approves plans and assigns the implementing Agent and Reviewer Agent.** Do not implement product code until both approval and assignment exist in `03-approval/sign-off.md`.
4. Implement only the approved Target Files and contracts. Preserve unrelated changes and coordinate a single writer for shared files.
5. Run relevant checks for the affected crates/packages and record observed results in `04-testing/<implementer>-task-NNN-report.md`.
6. **Code review requires another Agent who did not implement this task.** Review request and review files must end with `<!-- review complete -->` on the last line.
7. After review approval, deliver `05-acceptance/task-NNN-acceptance-card.md` and `walkthrough.md`. Only explicit user acceptance permits checking `USER VERIFIED` and marking `**DONE**`.

Use `node .agentic/bin/acps-status.js phase-0-mvp` to inspect gate status.

## Grok Conventions

- Do not overwrite another Agent's mounted config except through `agent-sync.js`.
- Never commit `.env`, credentials, session cookies, or private keys.
- If the activated root `GROK.md` is edited, run `node .agentic/bin/agent-sync.js --save`. Keep `.grok/rules/GROK.md` aligned if present.
