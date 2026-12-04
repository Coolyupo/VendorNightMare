# Code Review: [Reviewer Agent] on [Author Agent]'s task-XXX

> 2026-09-17 起 plan 只由使用者審閱，Agent 之間的 peer review 只做 code review。

Reviewer: [Reviewer Agent Name]
Author: [Author Agent Name]
Track / Task: [Maintenance / task-MNNN，或既有 Phase / task-XXX]
Approved task / plan: [Links and plan version]
Scope: [review-request 路徑與實際變更檔]
Reviewed version / baseline: [Commit or diff/file hashes; distinguish unrelated worktree changes]
Date: [YYYY-MM-DD]

---

## 🔍 Review Checklist

- [ ] **Independent Review**: Reviewer did not implement this task and is assigned by the user.
- [ ] **Interface Match**: Actual changes match the approved task/plan and existing contracts (legacy Phase Spec only where applicable).
- [ ] **Module Boundary**: Actual changes stay within approved Target Files and preserve unrelated work.
- [ ] **Correctness**: Edge cases, regression risks, dependencies, concurrency, and relevant security risks are addressed.
- [ ] **Testing Evidence**: Executed tests cover the relevant risks; unrun checks and mock-only limitations are explicit.

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers
> [!WARNING]
> List blocking implementation defects, contract violations, or security issues. Each finding needs path:line, problem, impact, and suggested fix. Write "None" if none.

### Minor Suggestions / Improvements
> [!NOTE]
> Performance suggestions, refactoring tips, or optional test cases.

## 🏁 Verdict
Write exactly one verdict: **APPROVED** or **REQUEST_CHANGES**.

- APPROVED: The reviewed implementation is ready for an acceptance card; this is not user acceptance.
- REQUEST_CHANGES: Resolve the blocking findings, retest, and submit the updated implementation for independent re-review.

Do not approve with unresolved Major findings. State remaining Minor findings and their disposition.
Reviewer writes only this review; the implementer records REVIEWED from the verdict in sign-off.md. USER VERIFIED requires the user's explicit acceptance reply.

## Re-review evidence

[Link the author's response in the test report or review request, changed files/version, retest evidence, and resolution of each finding. Preserve prior review history.]

<!-- review complete -->

