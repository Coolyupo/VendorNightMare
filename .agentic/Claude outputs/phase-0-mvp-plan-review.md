# Phase 0 MVP — Plan Review (task-001 … task-005)

- **Reviewer**: Claude
- **Date**: 2026-12-04
- **Inputs**: `phases/phase-0-mvp/spec.md` v2, `phases/phase-0-mvp/tasks/task-001…005`, `records/phase-0-mvp/01-planning/antigravity-task-00N-plan.md` v2
- **Nature**: Advisory input for the user's own plan-approval decision. This is **not** an ACPS `02-peer-review` record, and it does not change any gate in `sign-off.md`.

---

## Update: user decisions (2026-12-04, also logged in `sign-off.md`)

| Topic | Decision |
| :--- | :--- |
| Service Catalog | **Stays in Phase 0** |
| Catalog engine | **Helm charts** |
| OIDC | **Phase 1**. Phase 0 is local users only |
| Initial admin | **`admin` / `admin`**, with no forced change on first login (the user accepted the risk) |
| UI language | **English**. i18n moves to Phase 2–3 |

Sections 4–6 below are updated to match. With the Catalog kept, **S4 is a must-fix in the catalog plan**, and **section 4b** adds notes specific to Helm.

---

## Verdict

The direction is right. Using native impersonation instead of a home-made authorization layer, keeping all state in etcd with no external database, reserving `/k8s/clusters/local` for a future multi-cluster hook, and keeping mock and real-cluster evidence separate are all good choices worth keeping.

**I would not approve the plans as they are**, for three reasons:

1. **Contract gaps (section 1).** Several interfaces between tasks are undefined. Task-002, task-003 and task-004 are meant to be built in parallel by different agents, so each agent would invent its own, incompatible answer.
2. **Security holes (section 2).** Three are high severity: tenant namespaces have no Pod Security, the gateway exposes `*/proxy` paths on the console's own origin, and WebSocket upgrades have no Origin check. The catalog design is also a confused-deputy risk.
3. **Scope (section 4).** For "MVP first", the scope is large. With the user's decisions, OIDC moves to Phase 1 and the Catalog stays. The Catalog becomes its own task and needs no aggregated API (section 5), which removes most of the cross-task edits.

**Next step:** Antigravity writes spec v3 and plan v3 covering sections 1–5, using the user decisions above.

---

## 1. Contract gaps in `spec.md` (fix before approving any task)

### C1. Identity naming: what the gateway impersonates
The spec never says which Kubernetes usernames and groups the gateway puts in `Impersonate-User` / `Impersonate-Group`. This is the most security-critical contract in the system.
- **Username.** Make `User.metadata.name` the username and drop `spec.username`. Today the two can disagree, and only `metadata.name` is guaranteed unique by etcd. `UserPreference` already uses `metadata.name == username`.
- **Groups.** Impersonate platform groups with a prefix, e.g. `akuma:team-a-dev`. Then a platform `Group` named `system:masters` can never become the Kubernetes superuser group.
- **Reserved names.** Reject `system:` prefixes, and `:` in local user and group names, at admission (CRD CEL or ValidatingAdmissionPolicy). The gateway should *also* hard-deny any `system:` user or group before setting the impersonation headers.
- **Future OIDC.** Reserve a provider prefix now (e.g. `oidc:alice`). Otherwise an OIDC user `alice` and a local user `alice` would become the same Kubernetes identity.
- **Tenant subjects.** `Tenant.spec.admins/members/viewers` should be `{kind: User|Group, name}` entries, not bare strings.
- **Platform admin.** Define how admin power is granted, e.g. group `akuma:admins` bound to `cluster-admin` by the chart.
- Task-002's AC2 (`--as-group=team-a-dev`) changes accordingly.

### C2. Tenant ↔ namespace ↔ role model
- **Too many sources of truth.** Namespace membership currently lives in three places: `Tenant.spec.namespaces`, a "managed namespace label" (protected by the task-001 webhook), and `POST projects`, which creates namespaces. Pick one. Recommendation: the namespace label `tenancy.akuma.io/tenant=<name>` is the truth, `Tenant.status.managedNamespaces` reports it, and `spec.namespaces` is dropped.
- **Role mapping.** State which ClusterRole each tenant role gets, e.g. admins → built-in `admin`, members → `edit`, viewers → `view`, each via a RoleBinding in every namespace.
- **`POST projects` authorization.** The aggregated apiserver's service account creates the namespace, so it needs cluster-wide `create namespaces`. The handler must therefore check that the caller is an admin of the target `Tenant`. The SAR on `projects` alone is not enough. Also define the response when the namespace name already exists.

### C3. Credentials, sessions, first admin
- **Password Secret format.** Task-002 writes password hashes and task-003 verifies them, so the format must be fixed in advance: Secret type, key name, and an Argon2id PHC string with its parameters. Best: one `platform-common::password` module built in task-001, used by both.
- **Session and revocation storage has no type.** The task-003 plan has a "K8s-backed revocation cache in `platform-system`", but none of the 7 CRDs holds it. `platform-api-types` is read-only after task-001, so task-003 cannot add one later. Recommended design:
  - The cookie carries an opaque random session ID.
  - A `Session` object stores only a hash of that ID, plus the username and expiry.
  - Logout deletes the object.
  - Disabling a user makes the controller delete that user's sessions.
  - The gateway caches sessions through an informer and falls back to a direct GET on a cache miss, so a login handled by another replica works immediately.
- **Resolve groups per request.** Resolve groups from the `User`/`Group` informer on each request instead of freezing them into the session. Group membership changes then apply immediately.
- **First admin (decided: `admin` / `admin`).** Task-002 and task-003 acceptance both need `admin` to exist before the final Helm chart, and `alice` too. Suggested: on first start, if no users exist, the controller creates `admin` with password `admin` in the credential Secret format above, as a member of the platform admin group (C1). This is owned by task-001b. A dev script creates `alice`.

### C4. Aggregated resource schemas and `projects` visibility
- **Schemas.** The JSON shapes of `Project` and `Me` are not in the spec. Rust (task-002) and TypeScript (task-004) will be written in parallel, so add them, e.g. `Project{metadata, spec.tenant, spec.displayName, status.phase}` and `Me{username, groups, preference}`.
- **Visibility rule.** "Namespaces the user can access" needs a precise rule. Suggested for the MVP:
  - If a SAR shows the caller can `list namespaces` cluster-wide, return all namespaces.
  - Otherwise, return the namespaces whose `Tenant` lists the caller directly or through one of their groups.
  - Document that namespaces granted only through hand-written RoleBindings won't appear. A full RBAC-evaluating cache, like OpenShift's, is out of scope.
- **`projects?watch=true`.** A filtered watch must invent ADDED/DELETED events when membership changes, which is hard to get right. Recommendation: drop watch on `projects` for the MVP. The console re-lists projects on focus or on a timer.

### C5. User-facing RBAC for the aggregated APIs
kube-apiserver authorizes requests to aggregated APIs **before** proxying them, and the server then does its own SAR. The task-002 manifests only cover the server's own RBAC (`auth-delegator`, `extension-apiserver-authentication-reader`). Without user-facing ClusterRoles, `kubectl --as=alice get projects` in AC2 returns 403 from kube-apiserver itself. Add:
- an `akuma:self-service` ClusterRole (`get`/`update` on `me`, `list`/`get` on `projects`) bound to `system:authenticated`
- an admin role for the password endpoint
- `aggregate-to-admin/edit/view` labels where tenant roles should see platform CRDs

### C6. Build and packaging ownership
- **Images.** No task owns Dockerfiles or image builds, or loading images into kind (`kind load docker-image`).
- **Gateway image.** The gateway serves the SPA, so its image needs `web/dist`. That is a build dependency between task-003 and task-004 that nobody owns.
- **Manifests written twice.** `deploy/manifests/apiserver` (task-002) and `deploy/manifests/gateway` (task-003) would be rewritten as Helm templates in task-005. Recommendation: task-001 creates `deploy/helm/platform-suite` with one template directory per component (`templates/controller/`, `templates/apiserver/`, `templates/gateway/`), and each task owns its own directory. That causes no single-writer conflict and no rewrite.

---

## 2. Security findings

### S1 — HIGH — Tenant namespaces get no Pod Security (task-001)
The Tenant reconciler creates a RoleBinding, ResourceQuota, LimitRange and NetworkPolicy, but sets no Pod Security Admission labels. A tenant member with `edit` can therefore run a `privileged` / `hostPath: /` pod. That gives root on the node and, from there, the cluster, so multi-tenancy is not real without this.
- **Fix:** the reconciler sets `pod-security.kubernetes.io/enforce: baseline` (or `restricted`) on managed namespaces, and admission stops tenants from changing those labels.
- Labels are the right mechanism here: cluster-wide PSA defaults need kube-apiserver configuration, which the spec rules out.

### S2 — HIGH — `*/proxy` subresources serve tenant content on the console's origin (task-003)
`/k8s/clusters/local/*` passes everything through, including `pods/{name}/proxy`, `services/{name}/proxy` and `nodes/{name}/proxy`. Attack:
1. alice runs a pod that serves an HTML page.
2. She sends an admin the link `/k8s/clusters/local/api/v1/namespaces/team-a/pods/x/proxy/`.
3. The admin's browser runs alice's JavaScript on the console origin, with the admin's cookie.
4. The script GETs `/auth/session`, which returns the CSRF token, and then calls the API as the admin.

**Fix:**
- For the MVP, the gateway rejects `*/proxy` subresource paths outright.
- Add `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox` to all proxied responses.
- If proxy access is needed later, serve it from a separate origin.

### S3 — HIGH — WebSocket upgrades need an `Origin` check (task-003)
Browsers apply neither CORS nor custom headers (the CSRF token) to WebSocket handshakes. `SameSite=Lax` blocks cross-*site* pages, but not same-site ones, such as another subdomain of the same domain. Without an `Origin` allowlist on `/ws/watch` and on `pods/exec` upgrades, such a page can open an exec shell as the victim.
- **Fix:** add the check to plan step 5 and to the security tests.

### S4 — HIGH — `CatalogRelease` is a confused deputy (task-005, in Phase 0 scope)
The controller renders templates with tenant-supplied values and applies the result with its own cluster-wide service account. "Don't leave the namespace or escalate" (plan step 1) would then be enforced by hand-written filters over rendered objects, which is fragile. For example, a RoleBinding to `cluster-admin` inside the namespace gives a `viewers` subject full namespace power if viewers can create releases.
- **Fix:** apply rendered objects while impersonating a ServiceAccount in the release's namespace (e.g. `akuma-catalog-deployer`, bound by the Tenant reconciler). RBAC and Pod Security then enforce the boundary, and cluster-scoped or cross-namespace objects fail on their own. This is the Flux and Argo CD pattern.

### S5 — MEDIUM — Login rate limiting is deferred to task-005 (task-003)
`/auth/login` exists from task-003 onward, and Argon2id is deliberately CPU-heavy. Until task-005 it is open to both brute force and CPU denial of service.
- **Fix:** move login rate limiting and the login audit log into task-003. This also removes task-005's edits to task-003's files.

### S6 — MEDIUM — The CA private key shares a namespace with credential Secrets (task-001/002/003)
The bootstrapper's CA key and all password-hash Secrets live in `platform-system`. The gateway (reads hashes) and the apiserver (writes them) need Secret access there, and RBAC cannot use `resourceNames` for dynamically named Secrets. As planned, both components could therefore read the CA key.
- **Fix:** put credential Secrets in a dedicated namespace (e.g. `akuma-credentials`). Keep the CA Secret readable only by its owner.
- **Gateway impersonation.** A compromised gateway is effectively cluster-admin. Limit its `impersonate` to `users` and `groups` (not `serviceaccounts`), alongside the `system:` deny from C1.

### S7 — MEDIUM — Revocation doesn't reach open WebSockets (task-003)
Logout, or disabling a user, must also close that user's open `/ws/watch` and exec sockets. Otherwise a disabled user keeps a live shell.
- **Fix:** subscribe to session deletion and close the matching connections. Add a test for it.

### S8 — MEDIUM — Two write paths for the same objects (task-002/005)
`User` and `CatalogRelease` can be written as CRDs through the Kubernetes API (via the gateway proxy, if RBAC allows) **and** through the aggregated endpoints. A check that lives only in an aggregated handler is bypassable.
- **Fix:** keep the rules in CRD CEL, admission or the controller, and treat the aggregated layer as a convenience. Better still, see D3 and section 4: drop the duplicate aggregated CRUD.

### S9 — LOW — Baseline NetworkPolicy and CNI (task-001)
- **Tenants can remove their own isolation.** Built-in `admin` and `edit` can delete or override NetworkPolicies, but only in the tenant's own namespaces, so tenants can only open their own door. That's acceptable if stated in the spec.
- **The CNI must enforce policies.** Kind's default CNI, kindnet, enforces NetworkPolicy, with its `-network-policy` flag defaulting to true. On kubeadm it depends on the CNI you install. AC2 should test real connectivity (team-b → team-a is blocked), not just that the objects exist.

### S10 — LOW — Uniqueness checks in a webhook race (task-001)
A webhook can't make "duplicate email" atomic: two concurrent creates both pass. With `metadata.name` as the username (C1), username uniqueness comes from etcd. Email uniqueness can be best-effort, or dropped for the MVP.

---

## 3. Design and correctness issues

- **D1 — Health probes vs required client certs (task-002).** If the TLS layer *requires* a client certificate, kubelet's HTTPS probes on `/healthz` and `/readyz`, which present none, fail. The pod is then never Ready, and the APIService never becomes Available. Use optional client auth at the TLS layer and enforce the front-proxy certificate per route, or serve health checks on a separate port.
- **D2 — Prefer CEL over webhooks (task-001).** On 1.37+, CRD `x-kubernetes-validations` and ValidatingAdmissionPolicy (GA since 1.30) cover most of the planned rules: immutable fields, name format, `system:` prefix, the `credentialSecretRef` namespace, and protected labels. They need no TLS or server, and they can't block the cluster if the controller crashes.
  - Keep a webhook only for checks that compare several objects. If none remain, the CA bootstrapper only has to serve the APIService.
  - If a webhook stays, scope it with an `objectSelector` on the managed label. That selector matches the old *or* the new object, so label removal is still caught. Then `failurePolicy: Fail` only affects platform-managed objects, instead of relying solely on excluding system namespaces.
- **D3 — `users` name collision (task-002).** `iam.akuma.io` (CRD) and `iam.api.akuma.io` (aggregated) both serve a resource called `users`, so `kubectl get users` becomes ambiguous. Recommendation: do user CRUD through the CRD only, and have the aggregated group expose only the password operation under a different name (e.g. `passwordchanges`, create-only).
- **D4 — The `Cargo.toml` hand-off blocks 002 ∥ 003 (process).** The spec makes `Cargo.toml` pass from task-001 to task-002 to task-003, one at a time, yet 002 and 003 are meant to run in parallel. Fix:
  - task-001 registers **all** workspace members (empty `platform-apiserver` / `platform-gateway` skeletons) and a `[workspace.dependencies]` table.
  - 002 and 003 then only edit their own crate's `Cargo.toml`.
  - `Cargo.lock` conflicts are fixed at merge by regenerating it, with one git branch per task.
- **D5 — Exec permission (task-004).** Since Kubernetes 1.35, kube-apiserver also requires `create` on the subresource for connection upgrades. The terminal button should be gated on `create pods/exec`, and logs on `get pods/log`.
- **D6 — `SelfSubjectRulesReview` limits (task-004).** It is per-namespace and can return `incomplete: true`. Use it only for hiding UI, never for security. Use `SelfSubjectAccessReview` for cluster-scoped checks, and treat the server's 403 as the source of truth.
- **D7 — CA bootstrapper start-up race (task-001).** Several replicas starting at once can each create a CA. Use create-if-absent on a fixed Secret name (on AlreadyExists, read it), with a single owner: the controller with leader election, or a Helm pre-install Job. State the CA lifetime, and that CA rotation is out of the MVP while serving-cert renewal and hot reload are in.
- **D8 — State the drop-in assumptions (spec).** "No kube-apiserver flag changes" assumes the cluster already has the aggregation layer configured (front-proxy CA / requestheader settings, which kubeadm and kind set up). It also assumes kube-apiserver can reach Service IPs. Write both down as prerequisites. A chart preflight can check that `kube-system/extension-apiserver-authentication` contains `requestheader-client-ca-file`.

---

## 4. MVP scope (updated with the user decisions)

| Phase 0 MVP | Phase 1 | Phase 2–3 |
| :--- | :--- | :--- |
| All 7 CRDs (catalog ones with Helm-shaped fields, 4b) + `Session` (C3) | OIDC login (keep `/auth/providers` returning `oidc: []`) | UI i18n |
| Tenant / IAM controller + admission (CEL first, D2) + `admin`/`admin` bootstrap | Non-admin `kubeconfig` download | |
| Aggregated `projects` (list/get/create), `me`, password operation | `projects?watch=true`; aggregated user CRUD (use the CRD) | |
| Gateway: **local login only**, sessions, CSRF, Origin check, rate limiting, impersonating proxy, logs, exec, `/ws/watch` | Other Tier-1 curated views (Networking, Storage, Nodes/Events) *(suggested)* | |
| Console in **English**: login, project switcher, Generic Explorer + YAML editor, Workloads (scale / logs / terminal), Tenants & Users admin, Catalog | | |
| Service Catalog with **Helm charts** (4b) | | |
| One Helm chart + cross-role E2E | | |

### 4b. Notes for a Helm-based Catalog

- **Rendering.** As far as I know there is no mature Helm renderer in Rust, so the controller image ships a pinned `helm` binary and runs `helm template` with `--namespace <release ns>` and `--kube-version`, against a chart pinned by version and digest. The controller then:
  - applies the output with server-side apply **while impersonating the namespace ServiceAccount** (S4)
  - records the applied objects in `status.deployedResources`
  - deletes objects that a chart upgrade no longer renders

  This is the Argo CD-style approach. It is declarative, corrects drift on its own, and fits a reconciler.
- **Limits to document.**
  - In template mode, Helm hooks render as ordinary objects, without hook ordering or delete policies.
  - `lookup` returns nothing in template mode.
  - Charts that need cluster-scoped objects (CRDs, ClusterRoles) fail under the namespace ServiceAccount. That is the intended boundary: the tenant catalog supports namespace-scoped charts only.
- **Alternative.** `helm upgrade --install --kube-as-user system:serviceaccount:<ns>:<sa>` gives full Helm behaviour (hooks, `helm list`, rollback) within the same RBAC boundary. But it is a long-running, imperative command inside a reconciler, and harder to make idempotent. For the MVP, I'd pick `helm template` plus server-side apply.
- **Sources.** Start with classic HTTP Helm repositories, whose `index.yaml` lists every chart and its digest. OCI registries have no chart index, so OCI charts would have to be declared one by one as templates; leave that for later.
- **Values form.** When a chart ships a `values.schema.json`, use it for the console's JSON Schema form. Otherwise fall back to a YAML values editor, since many charts have no schema.
- **No aggregated catalog API needed.**
  - `CatalogTemplate` is cluster-scoped, so a ClusterRole bound to `system:authenticated` can grant `get`/`list`/`watch` on it.
  - `CatalogRelease` is namespaced, so native RBAC already checks the target namespace. Add `aggregate-to-admin/edit` labels.
  - `catalog.api.akuma.io` can therefore be dropped: the console uses the CRDs through the gateway proxy, task-005 stops editing task-002's files, and S8's two-write-path problem disappears for releases.
- **CRD shapes can now be fixed.** Spec v3 should spell out the Helm-shaped fields so task-001a can define them. For example: `CatalogSource{url, type: helm-repo, authSecretRef, syncIntervalSeconds}`, `CatalogTemplate{source, chart, version, digest, valuesSchema?, …}`, and `CatalogRelease{templateRef, values, paused}`. These replace today's vague `artifactRef`.

---

## 5. Suggested task restructure

| Task | Scope | Starts after |
| :--- | :--- | :--- |
| **task-001a** Foundation | Workspace with **all** crate skeletons + `[workspace.dependencies]` (D4); all 7 CRD types (Helm-shaped catalog fields, 4b) + `Session` + `crdgen`; `platform-common` (tracing, client, password module, CA bootstrapper); Dockerfile(s), with `helm` in the controller image; Helm chart skeleton (C6); `deploy/dev` kind config | approval |
| **task-001b** Controller | Tenant / User / Group reconcilers (incl. Pod Security labels, S1), Session GC, `admin`/`admin` bootstrap, admission policies | 001a |
| **task-002** Aggregated API | `projects`, `me`, password operation, user-facing RBAC (C5), its Helm templates (no catalog API, 4b) | 001a |
| **task-003** Gateway | Local auth only, sessions, CSRF, Origin check, rate limit + audit, proxy (with `*/proxy` blocked), exec, watch, its Helm templates | 001a |
| **task-004** Console | English UI, MSW-first; can start **now** (fully isolated `web/`) | approval |
| **task-005** Catalog | Helm-repo sync, `CatalogRelease` reconciler (namespace-SA impersonation, S4), catalog ClusterRoles, `web/src/features/catalog/**` | 001b, 004 (003 for real-cluster testing) |
| **task-006** Packaging & E2E *(new)* | Chart preflight / values, least-privilege RBAC check, fresh-cluster E2E incl. catalog | all of the above |

```text
approval ─► 001a ─┬─► 001b ──┐
                  ├─► 002 ───┼──────────────────┐
                  └─► 003 ───┼──────────────────┤
approval ─► 004 (MSW) ───────┴─► 005 Catalog ───┴─► 006 Packaging & E2E
```

- **Splitting 001** shortens the critical path: 002 and 003 only need the types and `platform-common`, not the reconcilers.
- **Keeping the Catalog in task-005** while moving packaging and E2E to a new task-006 means the fewest existing files get renamed.

---

## 6. Antigravity's open decisions

| Plan | Question | Status | Answer |
| :--- | :--- | :--- | :--- |
| task-002 Q1 | `*.akuma.io` (CRDs) vs `*.api.akuma.io` (aggregated) | Suggestion | Keep it, it's clean. But fix the `users` collision (D3). |
| task-002 Q2 | `as=Table` for `projects` | Suggestion | Yes, it's small, and it makes `kubectl get projects` readable. |
| task-003 Q1 | Local `User` + optional OIDC | **Decided** | Local users only in Phase 0; OIDC in Phase 1. Reserve the `oidc:` username prefix now (C1). |
| task-003 Q2 | Non-admin `kubeconfig` download | Suggestion | Phase 1. It needs its own token-issuing design. |
| task-004 Q1 | UI language | **Decided** | English. i18n in Phase 2–3. |
| task-004 Q2 | Playwright for E2E | Suggestion | Yes (in task-006). |
| task-005 Q1 | Catalog engine | **Decided** | Helm charts; see 4b. |
| task-005 Q2 | Initial admin password | **Decided** | `admin` / `admin`, with no forced change on first login. |

---

## 7. Housekeeping

- **kind vs k3d.** You decided on `kind` or `kubeadm`, but `k3d` is still mentioned in: the task-001 plan Goal Summary, the task-002 and task-003 task files (Testing), and the task-005 plan (Mocks).
- **Outdated git note.** The task-001 task file's Blockers section still says "非 Git 目錄". The repo now exists but has no commits. Make an initial commit of `.agentic/` as the baseline, and add a `.gitignore` (`target/`, `web/node_modules/`, `web/dist/`).
- **`index.html` at the repo root.** It is a "CKS Markdown Reader & Indexer" and looks unrelated to Phase 0. Decide whether it belongs in this repo.
- **`k8s-openapi` version feature.** docs.rs currently lists up to `v1_36`. That's fine against a 1.37 cluster, since you only need APIs that already exist there. Don't block on a `v1_37` feature.
- **WSL2.** Builds are much faster with the working copy on the Linux filesystem (e.g. `~/src/VendorNightmare`) rather than under `/mnt/c/...`. Cargo builds and Vite's file watching are slow or unreliable across the Windows mount. At minimum, set `CARGO_TARGET_DIR` to a Linux path.

---

### Sources
- Kubernetes 1.35 now requires `create` for exec/attach/port-forward connection upgrades: https://metalbear.com/blog/kubernetes-1-35/
- kindnet NetworkPolicy support (`-network-policy`, default true): https://kindnet.sigs.k8s.io/docs/user/configuration/
- `k8s-openapi` supported version features: https://docs.rs/k8s-openapi/latest/src/k8s_openapi/lib.rs.html
