# Code Review (Round 2 — Re-Review): Claude on Antigravity's task-001

> 2026-09-17 起 plan 只由使用者審閱，Agent 之間的 peer review 只做 code review。

Reviewer: Claude
Author: Antigravity
Track / Task: Phase Track `phase-0-mvp` / `task-001` (Foundation)
Approved task / plan: [task-001-foundation-and-crds.md](../../../phases/phase-0-mvp/tasks/task-001-foundation-and-crds.md), [antigravity-task-001-plan.md](../01-planning/antigravity-task-001-plan.md) v3, [spec.md](../../../phases/phase-0-mvp/spec.md) v3
Scope: [task-001-review-request.md](task-001-review-request.md) (Round 2) and the full diff `git diff 4817fd1..fa64a6b` (45 files)
Reviewed version / baseline:
- Round-1 baseline `4817fd1` was confirmed identical to the Round-1 reviewed tree (`tls.rs`, `iam.rs`, `namespaces.yaml` and `Cargo.lock` hashes match the Round-1 appendix).
- Reviewed head is `fa64a6b` ("fix(task-001): resolve Claude review M1, M2, m1-m11 and nits"). The working tree is clean apart from the untracked, unrelated `index.html`.
- The Round-1 review file is unmodified (SHA-256 prefix `98bcb62aebdc`).
Date: 2026-12-04
Prior review: [claude-review-on-antigravity-task-001.md](claude-review-on-antigravity-task-001.md) (Round 1: `REQUEST_CHANGES`)

---

## 🔍 Review Checklist

- [x] **Independent Review**: Claude did not implement task-001 and is the user-assigned reviewer.
- [x] **Interface Match**: The code matches spec v3 as amended in `fa64a6b`. See the note on spec and AC edits below.
- [x] **Module Boundary**: All product changes stay within task-001 Target Files. The new `crates/platform-common/src/bin/seed-password.rs` and `.dockerignore` sit inside task-001-owned paths. `index.html` is untouched.
- [x] **Correctness**: M1 and M2 are resolved. One new dev-only minor (r2-m1).
- [x] **Testing Evidence**: The report now holds fresh output matching the current test names, plus the live cluster and Helm versions. Independently re-run below.

### Reviewer's independent re-run (cloud Linux container, **cargo 1.97.0 = the new `rust-version`**, files staged from `fa64a6b`)

| Command | Result |
| :--- | :--- |
| `cargo fmt --check` | exit 0 |
| `cargo clippy --locked --workspace --all-targets -- -D warnings` | exit 0 |
| `cargo test --locked --workspace` | **23 passed, 0 failed** (8 `platform-api-types`, 15 `platform-common`) |
| `crdgen --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds` | exit 0 (both CRD directories byte-identical) |
| `seed-password alice --password-stdin` | emits a valid `akuma-credentials/user-alice` Secret (`type: akuma.io/credentials`, Argon2id PHC `m=19456,t=2,p=1`) |

Not independently verified by the reviewer (no cluster, Helm binary or Docker available here; `get.helm.sh` is blocked by the reviewer's network proxy):
- `helm lint` / `helm template` / `helm install --dry-run=server`
- the live CEL negative tests
- the Helm v4.3.2 SHA-256 values in `Dockerfile.controller`

The checksum step fails closed (`sha256sum -c` aborts the build on a mismatch), so a wrong value breaks the build but is not a security risk. The first `docker build` will confirm it. `docker build` remains unrun by both author and reviewer, as the report documents.

---

## 💬 Detailed Comments & Feedback

### Round-1 findings — resolution check

| Finding | Status | Verification |
| :--- | :--- | :--- |
| **M1** leaf reuse ignores CA/SAN | ✅ Resolved | `tls.rs` `serving_cert_is_valid_for()` checks issuer DN, the **cryptographic signature under the CA public key** (`x509-parser` `verify` feature), coverage of every requested SAN (case-insensitive), `not_before` and the renewal window. Parse errors lead to a reissue (`unwrap_or(false)`). New tests cover a CA change with an *identical* CN (only the signature check can catch that) and a SAN expansion. |
| **M2** chart owns `platform-system`; uninstall wipes credentials | ✅ Resolved | `namespaces.yaml` no longer templates `platform-system`. A `fail` guard requires `.Release.Namespace == "platform-system"`. `akuma-credentials` carries `helm.sh/resource-policy: keep`. Author reports `helm install --dry-run=server … -n platform-system --create-namespace` succeeding. PSA labels on `platform-system` are assigned to task-006 (AC1). |
| m1 63-character name cap | ✅ | CEL `size(self.metadata.name) <= 63` on User, Group and Tenant, with a unit test. |
| m2 `uint*` formats | ✅ | `i32`/`i64` with `range(min)`; the structural test now rejects `uint32`/`uint64`. `syncIntervalSeconds` now also carries `minimum: 30` in the schema. |
| m3 secret-bearing `Debug` | ✅ | Redacting `Debug` on `PasswordChangeSpec`, `CaBundle` and `ServingCert`, with tests. |
| m4 Tenant spec drift | ✅ | spec §2.4 updated to match `tenancy.rs`. |
| m5 ignored chart values | ✅ | Removed. `akuma:admins` is fixed in `admin-rbac.yaml`, and the constants are documented in `values.yaml`. |
| m6 Helm 3 / no checksum | ✅ | Helm `v4.3.2` in a separate `helm-fetcher` stage with SHA-256 per arch. Only the binary is copied to runtime, so no `curl`/`tar` there. |
| m7 `.dockerignore` | ✅ | Excludes `.git/`, `.agentic/`, `target/`, `deploy/`, secrets and `index.html`. |
| m8 dev tooling | ✅ | `apply-crds` waits on the 8 explicit CRD names. `seed-password` plus `dev-setup.sh set-password` added. |
| m9 stale log | ✅ | Fresh log with the current test names. Server `v1.37.2` and Helm `v4.3.2` recorded. |
| m10 baseline / toolchain | ✅ | Baseline commit `4817fd1`. `rust-version` and images aligned to 1.97, which the reviewer re-ran on. |
| m11 `expiresAt` format | ✅ | `format: date-time`, with a unit test and a live negative test reported. |
| Nits | ✅ | CA `pathlen:0`; `KeyEncipherment` dropped from the ECDSA leaf. |

### Major Issues / Blockers
> [!WARNING]
> None.

### Minor Suggestions / Improvements
> [!NOTE]

- **r2-m1 — `set-password` creates `akuma-credentials` without Helm ownership metadata.**
  - Where: `deploy/dev/dev-setup.sh` (`set-password` branch: `kubectl create namespace akuma-credentials`).
  - Problem: on a dev cluster where `set-password` ran before the chart was installed, a later `helm install` fails with "Namespace akuma-credentials exists and cannot be imported into the current release: invalid ownership metadata". The chart now templates that namespace (M2 fix).
  - Fix (either):
    - In the helper, add the adoption metadata: label `app.kubernetes.io/managed-by=Helm`, annotations `meta.helm.sh/release-name=platform-suite` and `meta.helm.sh/release-namespace=platform-system`.
    - Or document the `kubectl annotate` / `kubectl label` adoption step in the walkthrough.
  - **Disposition:** dev-only and recoverable without data loss. Not blocking; fix now or in task-007.
- **r2-m2 (informational, for the acceptance card / task-007).**
  - Because `akuma-credentials` is kept on uninstall, a reinstall must reuse the **same release name** (`platform-suite`). A different name hits the same ownership error.
  - `helm lint` / `helm template` must be run with `-n platform-system`, or the new `fail` guard trips. The report already does this. task-007's CI commands should do the same.
- **r2-nit (optional).** `serving_cert_is_valid_for()` doesn't check that `tls.key` matches `tls.crt`. A hand-edited Secret with mismatched halves would be reused and fail at handshake. rustls 0.23 `CertifiedKey::keys_match()` could guard this in `parse_certified_key`.

### Note for the user (not a code-review finding)

The fix commit also edited contract documents, as Round 1 anticipated for M2/m4:
- `spec.md` §Phase Goals: who creates `platform-system` and who sets its PSA labels
- `spec.md` §2.4: the Tenant field types
- task-001 AC3: `helm lint` / `template` added
- **task-006 AC1**: the controller now also ensures `platform-system` has `pod-security.kubernetes.io/enforce: restricted`

Under ACPS, contract and AC changes are the user's call. Please confirm them, especially the new task-006 responsibility, when you review task-006's plan.

## 🏁 Verdict
**APPROVED**

Both Round-1 Majors and all Round-1 Minors and nits are resolved, and the reviewer re-ran the checks independently.

Remaining items and their disposition:
- r2-m1: non-blocking dev-tool fix, now or in task-007.
- r2-m2: documentation for the acceptance card.
- r2-nit: optional.

This approval is a code review only. It is not user acceptance: the acceptance card and real-machine verification (`USER VERIFIED`) are still required.

## Re-review evidence

- Author response: [task-001-review-request.md](task-001-review-request.md) (Round 2, "Round-2 Author Response") and [antigravity-task-001-report.md](../04-testing/antigravity-task-001-report.md) (Round 2 resolution table and fresh logs).
- Changed files and version: `git diff 4817fd1..fa64a6b` (45 files, +610/−204).
- Retest: author (WSL2, rustc 1.100.1, live K8s v1.37.2, Helm v4.3.2) and reviewer (cargo 1.97.0, table above).
- Resolution per finding: see the table above. Round-1 history is preserved unchanged in [claude-review-on-antigravity-task-001.md](claude-review-on-antigravity-task-001.md).

<!-- review complete -->
