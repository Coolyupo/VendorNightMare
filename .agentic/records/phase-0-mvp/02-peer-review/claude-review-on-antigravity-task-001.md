# Code Review: Claude on Antigravity's task-001

> 2026-09-17 起 plan 只由使用者審閱，Agent 之間的 peer review 只做 code review。

Reviewer: Claude
Author: Antigravity
Track / Task: Phase Track `phase-0-mvp` / `task-001` (Foundation: workspace, 8 CRDs, `platform-common`, Dockerfiles, Helm skeleton, `deploy/dev`)
Approved task / plan: [task-001-foundation-and-crds.md](../../../phases/phase-0-mvp/tasks/task-001-foundation-and-crds.md), [antigravity-task-001-plan.md](../01-planning/antigravity-task-001-plan.md) v3, [spec.md](../../../phases/phase-0-mvp/spec.md) v3
Scope: [task-001-review-request.md](task-001-review-request.md) and every file it lists
Reviewed version / baseline: Uncommitted working tree (the repo has no commits yet). The reviewed files are identified by SHA-256 prefix in the appendix. The unrelated root `index.html` is untouched (mtime 2026-10-30).
Date: 2026-12-04

---

## 🔍 Review Checklist

- [x] **Independent Review**: Claude did not implement task-001 and was assigned as reviewer by the user (`sign-off.md`, 2026-12-03 / 2026-12-04 entries).
- [ ] **Interface Match**: Mostly matches spec v3. One chart contract conflicts with task-007 (M2), and there are small schema/spec drifts (m4, m5).
- [x] **Module Boundary**: All changes stay within the approved Target Files. `index.html` is preserved.
- [ ] **Correctness**: Serving-cert reuse ignores a CA/SAN change (M1). The chart's Namespace ownership breaks the specified install and makes `helm uninstall` destructive (M2).
- [ ] **Testing Evidence**: Re-run independently and green (see below). The report's log is stale for the reviewed code (m9), and helm/docker checks are unrun (documented).

### Reviewer's independent re-run (Claude, cloud Linux container, cargo 1.97.0, copy of the reviewed files)

| Command | Result |
| :--- | :--- |
| `cargo fmt --check` | exit 0 |
| `cargo clippy --locked --workspace --all-targets -- -D warnings` | exit 0 |
| `cargo test --locked --workspace` | **18 passed, 0 failed** (6 `platform-api-types`, 12 `platform-common`) |
| `crdgen --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds` | exit 0 (generated YAML matches the committed files; both directories identical) |
| Probe test (local only, **not** added to the repo) for M1 | Confirms a leaf issued by an old CA is reused after the CA changes (`issuer: CN=old-ca`), and that a SAN change is ignored |

Not run by the reviewer: real-cluster `kubectl` / CEL checks (no cluster here), `helm lint` (no helm binary), `docker build`, and a Rust 1.95 build (installing the 1.95 toolchain failed in the reviewer container).

---

## 💬 Detailed Comments & Feedback

### Major Issues / Blockers
> [!WARNING]

**M1 — The serving-cert Secret is reused even when it was signed by a different CA or for different SANs**
- **Where:** `crates/platform-common/src/tls.rs:330-339` (`ensure_serving_cert_secret`)
- **Problem:** An existing `kubernetes.io/tls` Secret is reused if its cert is not within the renewal window. Nothing checks that the cert:
  - was issued by the `ca` passed in, or
  - covers the requested `dns_sans`.
- **Impact:**
  - If `platform-system/akuma-ca` is ever recreated (deleted by an operator, restored from backup, rotated by hand), the apiserver keeps serving a leaf from the old CA for up to 60 days, while `inject_apiservice_ca_bundle` publishes the new CA. kube-apiserver then fails TLS verification and the `APIService` goes `Available=False`.
  - An unavailable aggregated API is not local to this product. Every client's discovery reports errors for the group, and namespace deletion cluster-wide can stall on discovery failures.
  - A Service rename (SAN change) is ignored in the same way.
  - The reviewer probe reproduced both cases.
  - This is the module task-002 will build on, and it is the D7 "renewal" deliverable.
- **Fix:**
  - Reuse the existing leaf only if **all** of these hold: it chains to the current CA (verify the signature with the CA public key, or at least compare issuer DN plus AKI/SKI), its SAN set covers `dns_sans`, and it is outside the renewal window. Otherwise reissue and upsert.
  - Add unit tests for "CA changed → reissued" and "SANs changed → reissued".

**M2 — The chart owns the `platform-system` Namespace, which conflicts with the specified install command and makes `helm uninstall` delete all credentials**
- **Where:** `deploy/helm/platform-suite/templates/common/namespaces.yaml:1-20`, with `values.yaml:10-13` (`namespaces.create: true` by default). It conflicts with `phases/phase-0-mvp/tasks/task-007-packaging-and-e2e.md:20` (AC1: `helm install … -n platform-system --create-namespace`).
- **Problem:**
  - **Install fails.** `--create-namespace` creates `platform-system` without Helm ownership metadata, so rendering a `Namespace/platform-system` from the chart fails with "exists and cannot be imported into the current release: invalid ownership metadata". Without `--create-namespace`, Helm cannot store the release in a namespace that doesn't exist yet. With the default values, the chart cannot be installed into `platform-system` either way.
  - **Uninstall destroys data.** Both namespaces are release-owned, so `helm uninstall` deletes `akuma-credentials` (every user's password hash) and `platform-system` (the CA and all Sessions).
- **Impact:** task-007 AC1 cannot pass as written, and an uninstall/reinstall cycle silently wipes all identities. `templates/common/` is read-only after task-001, so this has to be fixed here.
- **Fix (suggested):**
  - Don't template the release namespace. Install with `-n platform-system --create-namespace`, and add a `{{ fail }}` guard if `.Release.Namespace` ≠ `platform-system`, because the code hard-codes that name (see m5).
  - Keep templating `akuma-credentials`, annotated with `helm.sh/resource-policy: keep`.
  - Decide who sets the Pod Security labels on `platform-system` (a documented `kubectl label` pre-step, or the controller at startup in task-006), and record that one-line decision in spec v3. The plan explicitly listed `platform-system` in AC3, so this needs a small spec/plan touch as well as the code change.

### Minor Suggestions / Improvements
> [!NOTE]

- **m1 — CRD names aren't capped at 63 characters, but other code requires it.**
  - Where: `iam.rs:127-130` (User), `iam.rs:150-153` (Group), `tenancy.rs:94-97` (Tenant).
  - Problem: the CEL rules check the DNS-label regex but not the length. `identity.rs:44-46` rejects anything over 63, and the Tenant name becomes the value of the `tenancy.akuma.io/tenant` label (max 63).
  - Impact: a 64+ character `User` is accepted by the API but can never log in or get a credential Secret, and a long-named `Tenant` can never own a namespace.
  - Fix: add `size(self.metadata.name) <= 63` to all three. The CRDs become read-only for downstream tasks, so fix this now.
- **m2 — `uint32` / `uint64` schema formats.**
  - Where: `iam.rs:90`, `catalog.rs:43` and `catalog.rs:52`.
  - Problem: these produce `format: uint32/uint64`, which kube-apiserver warns about (as your report notes).
  - Fix: use `i32`/`i64` with `minimum: 0`, e.g. via `#[schemars(range(min = 0))]`.
- **m3 — Secret-bearing types derive `Debug`.**
  - Where: `aggregated.rs:65-73` (`PasswordChangeSpec.new_password` / `current_password`), `tls.rs:50-60` (`CaBundle.key_pem`, `ServingCert.key_pem`).
  - Impact: one `{:?}` in a log line leaks a password or the CA private key.
  - Fix: implement a redacting `Debug`. `platform-api-types` is read-only downstream, so task-002 can't fix it later.
- **m4 — Spec and type drift on Tenant defaults.**
  - Where: `tenancy.rs:48-53` uses `BTreeMap<String,String>` and a custom `DefaultLimitRange`; spec v3 §2.4 says `ResourceQuotaSpec` / `LimitRangeSpec`.
  - Fix: either is fine for the MVP, but make spec v3 match the code so task-006 and task-004 build against the same shape.
- **m5 — Chart values that the code ignores.**
  - Where: `values.yaml:10-23` (`namespaces.system`, `namespaces.credentials`, `identity.adminGroup`, `tls.*Days`).
  - Problem: the same values are hard-coded in `common.rs:8-11`, `identity.rs:18-20`, `tls.rs:36-48` and the CRD CEL (`iam.rs:132`: `== 'akuma-credentials'`).
  - Impact: changing them silently breaks the system.
  - Fix: remove them, or `fail` when they differ from the defaults.
- **m6 — Helm in the controller image.**
  - Where: `docker/Dockerfile.controller:16-26`.
  - Problem:
    - It pins Helm `v3.17.2`. Helm's own end-of-life notice says security patches for Helm 3 continue only through February 2027 and the final v3 feature release was September 9, 2026, so a component shipping now should be on Helm 4.
    - The download is not checksum-verified.
    - `curl` and `tar` stay in the runtime image.
  - Fix: pin a Helm 4.x release plus its published `sha256`, download it in a separate stage, and copy only the binary.
- **m7 — No `.dockerignore`.**
  - Where: `docker/Dockerfile.gateway:23` (`COPY . /repo`).
  - Impact: the whole repo goes into a build stage, including `.git/`, `.agentic/` and any local `kubeconfig*`, and any file change busts the web-build cache.
  - Fix: add `.dockerignore`, and copy only `web/` once task-004 creates it.
- **m8 — Dev tooling gaps.**
  - `deploy/dev/dev-setup.sh:18` waits on `-l app.kubernetes.io/part-of=akuma-platform-suite`, but the generated CRDs carry no labels, so the wait always falls through. Use `kubectl wait --for=condition=Established crd/<name>…` instead.
  - `deploy/dev/seed-alice.yaml:2-3` says alice's password is provisioned by `dev-setup.sh`, but no such command exists. A tiny `set-password` command that builds the Secret with `platform-common::password` would let task-003 test login before task-002 ships, which is the point of the parallel plan.
- **m9 — The test log doesn't match the reviewed code.**
  - Where: `04-testing/antigravity-task-001-report.md:64,66`.
  - Problem: the log shows test names from before the CEL-cost change (`group_and_session_crds_have_cel_rules`, `…uses_structured_subjects`). The current code has `…have_cel_and_schema_bounds` / `…uses_bounded_structured_subjects`. My re-run passes, but ACPS needs the implementer's own observed output for the reviewed version.
  - Fix: paste a fresh log, and record the live cluster's server version (`kubectl version`) next to the CEL checks at `:28`.
- **m10 — Baseline and toolchain.**
  - There is no commit to review against. Please commit the reviewed tree (or tag it) before fixing, so the re-review can diff.
  - `Cargo.toml:15` and `docker/Dockerfile.rust:5` claim Rust 1.95, but builds were only observed on 1.100 (author) and 1.97 (reviewer). Either verify `cargo build --locked` on 1.95 or bump both.
- **m11 — `Session.spec.expiresAt` has no format.**
  - Where: `iam.rs:114-116`.
  - Fix: add `format: date-time` so malformed timestamps are rejected at the API server instead of breaking Session GC later.
- **Nits** (optional):
  - `tls.rs:91`: the CA could use `BasicConstraints::Constrained(0)`.
  - `tls.rs:123-126`: `KeyEncipherment` is meaningless for an ECDSA leaf.

### What is good

- `identity.rs` is a clean, well-tested single choke point. It covers the `akuma:` prefix, the `system:` hard-deny, the `oidc:` reservation, and rejects unprefixed groups.
- The CA bootstrapper race (D7) is handled correctly and tested deterministically.
- The `akuma-credentials` isolation is enforced both in CEL and in `extract_password_hash`.
- Replacing root `.all()` CEL loops with item-level `pattern` / `maxItems` was the right fix for the cost budget.
- The D4 workspace pre-registration does exactly what it should: task-002, task-003 and task-006 only need crate-local `Cargo.toml` edits.

## 🏁 Verdict
**REQUEST_CHANGES**

M1 and M2 must be fixed and retested before an independent re-review. Minors m1, m3 and m5 also affect files that become read-only for downstream tasks, so I recommend fixing them in the same pass. The other minors can be fixed now or carried as noted follow-ups. Each fix should be listed in the updated test report.

## Re-review evidence

- 2026-12-04, Round 2: the author fixed everything in `fa64a6b` (baseline `4817fd1`), and Claude re-reviewed it with verdict **APPROVED**. See [claude-review-on-antigravity-task-001-round-2.md](claude-review-on-antigravity-task-001-round-2.md). The Round-1 findings and verdict above are preserved unchanged as history.

---

### Appendix — reviewed file hashes (SHA-256, first 12 hex)

```text
46a9aea76199 Cargo.toml                         2562aba0f9af Cargo.lock
6740495fbb4e .gitignore                         fd82920863aa platform-api-types/src/lib.rs
334187d70752 platform-api-types/src/common.rs   8ebac2878b2a platform-api-types/src/iam.rs
cd928aab3e01 platform-api-types/src/tenancy.rs  51a51b67bb67 platform-api-types/src/console.rs
7ceefa932397 platform-api-types/src/catalog.rs  e32fe3a43cd5 platform-api-types/src/aggregated.rs
188d58ff0a80 platform-api-types/src/bin/crdgen.rs
621b2797937a platform-common/src/identity.rs    63e9db2d521a platform-common/src/password.rs
c9100772dcfe platform-common/src/tls.rs         eb4afcb27b69 platform-common/src/k8s.rs
0131ca08bcf7 platform-common/src/tracing_init.rs d564da5f9352 platform-common/src/lib.rs
67a023ea1d1a platform-controller/src/main.rs    fc09ce28d012 platform-apiserver/src/main.rs
de992035c51f platform-gateway/src/main.rs
49836cc59844 docker/Dockerfile.controller       c2ae17947474 docker/Dockerfile.gateway
1ad0f59121bf docker/Dockerfile.rust             2af164e6be78 helm Chart.yaml
3942bc1c2325 helm values.yaml                   7d799317d9f5 helm templates/common/namespaces.yaml
0439a04c31fe helm templates/common/admin-rbac.yaml
12eba6ef3c1e deploy/dev/dev-setup.sh            49b1ea9680f9 deploy/dev/kind-config.yaml
c27142303e10 deploy/dev/seed-alice.yaml
fb13b9d6fdff crds/tenants   9912b0dd0d18 crds/users   480f0aa63e83 crds/groups   53cd8427766a crds/sessions
28291e35b17a crds/userpreferences   77551a676caa crds/catalogsources   9568b38289ee crds/catalogtemplates   6bdec8ae1831 crds/catalogreleases
```

Source for m6: Helm 3 End of Life, https://helm.sh/blog/helm-v3-end-of-life

<!-- review complete -->
