# Phase 0 MVP Specification: Custom Kubernetes Management Suite (Stage 1)

- **Phase ID**: `phase-0-mvp`
- **Date / Version**: `2026-12-04` / `v3`（完整納入使用者 2026-12-03/04 裁決與 Claude 審查建議 C1–C6、S1–S10、D1–D8、4b）
- **Co-Authors**: Antigravity, Claude, Codex
- **Scope**: Stage 1 MVP — Multi-Tenant Management Control Plane for Traditional Kubernetes **1.37+** Clusters.
  - **In Phase 0 MVP**: 8 CRDs (`*.akuma.io` + `Session`), Tenant/IAM Controller (with Pod Security `baseline`, `admin`/`admin` bootstrap, CEL + `ValidatingAdmissionPolicy`), Rust Aggregated API Server (`projects`, `me`, `passwordchanges`), Local-Auth Impersonating Gateway (with `*/proxy` block, WebSocket `Origin` check, rate limit/audit, live WS revocation), English React Console (Generic Explorer + Workloads + Tenants/Users Admin + Catalog UI), Helm-chart Service Catalog (namespace-SA impersonation), Unified Helm Chart & Cross-Role E2E.
  - **Deferred to Phase 1**: OIDC login (keep `/auth/providers` returning `oidc: []` and reserve `oidc:` username prefix), non-admin `kubeconfig` download, `projects?watch=true`, additional Tier-1 curated views (Networking/Storage/Nodes/Events — covered by Generic Explorer in Phase 0).
  - **Deferred to Phase 2–3**: UI i18n (Phase 0 UI is English only) and Stage 2 cluster lifecycle (`cluster.akuma.io` / `infra.akuma.io` reserved; `/k8s/clusters/local/*` path hook preserved).

---

## 🎯 Phase Goals & Drop-In Prerequisites (D8)

- [ ] **K8s-Native Extensions Only**: CRDs (`apiextensions.k8s.io/v1` with CEL `x-kubernetes-validations`), `ValidatingAdmissionPolicy` (`admissionregistration.k8s.io/v1`), API Aggregation Layer (`apiregistration.k8s.io/v1`), Controller/Operator, RBAC + User Impersonation + `SubjectAccessReview`, Aggregated API Discovery (`apidiscovery.k8s.io/v2`).
- [ ] **All Data in etcd via CRDs**: Zero external database; all state stored in `*.akuma.io/v1alpha1` CRDs, with password hashes isolated in dedicated namespace `akuma-credentials` (templated by the chart with `helm.sh/resource-policy: keep`) and CA private key isolated in `platform-system` (**S6**, **M2**). `platform-system` is created via `helm install ... -n platform-system --create-namespace` (not templated by the chart), and `platform-controller` (`task-006`) reconciles `pod-security.kubernetes.io/enforce: restricted` labels onto `platform-system` at startup.
- [ ] **Zero External `cert-manager` Dependency**: Built-in race-safe Rust CA bootstrapper (`task-001`) creates `platform-system/akuma-ca` (10-year lifetime; CA rotation out of MVP; leaf cert renewal + hot reload in) and injects `caBundle` into `APIService` (**D2**, **D7**).
- [ ] **Drop-In Cluster Prerequisites (D8)**: Assumes the target Kubernetes 1.37+ cluster already has the Aggregation Layer enabled (`kube-system/extension-apiserver-authentication` contains `requestheader-client-ca-file`, true by default on `kind` and `kubeadm`) and `kube-apiserver` can reach Service ClusterIPs. Verified by Helm chart preflight in `task-007`.

---

## 🗺️ Architectural Overview & File Boundary Allocations (C6, D4)

```text
Browser (English React + TS Console — task-004 / task-005)
   │ HTTPS + Opaque HttpOnly Session Cookie / WS (/ws/watch, pods/exec; Origin-checked)
   ▼
platform-gateway (Rust / Axum, Namespace: platform-system — task-003)
   │ Strips client Impersonate-*/Authorization, blocks */proxy, injects Impersonate-User & akuma:* Groups
   ▼
kube-apiserver (K8s 1.37+ RBAC + CEL/VAP + Aggregation Layer + Impersonation) ◄──► etcd
   ├──► platform-apiserver (Rust / Axum + Optional-Client-Cert mTLS, APIService — task-002)
   └──► platform-controller (Rust / kube-rs + pinned helm binary — task-006 & task-005)
```

### File Boundary Allocations (Single-Writer Enforcement)

| Path / Directory | Owner Task | Parallelism & Handoff Rule |
| :--- | :--- | :--- |
| `Cargo.toml`, `.gitignore`, `crates/platform-api-types/**`, `crates/platform-common/**`, `deploy/crds/**`, `deploy/dev/**`, `docker/**`, `deploy/helm/platform-suite/{Chart.yaml,values.yaml,crds/**,templates/common/**}` | `task-001` | Registers **all** 5 workspace crates + `[workspace.dependencies]` up front (**D4**); creates per-component Helm template dirs (**C6**). Read-only for downstream tasks once merged. |
| `crates/platform-apiserver/**`, `deploy/helm/platform-suite/templates/apiserver/**` | `task-002` | Starts immediately after `task-001`; edits only its own crate `Cargo.toml` and `templates/apiserver/`. |
| `crates/platform-gateway/**`, `deploy/helm/platform-suite/templates/gateway/**` | `task-003` | Starts immediately after `task-001` (in parallel with `task-002` & `task-006`); owns login rate limiting & audit (**S5**). |
| `web/**` (excluding `web/src/features/catalog/**`) | `task-004` | Fully isolated from Rust crates; can start immediately with MSW mocks. |
| `crates/platform-controller/**` (Tenant/User/Group/Session/Bootstrap), `deploy/helm/platform-suite/templates/controller/**` | `task-006` | Starts immediately after `task-001` (in parallel with `task-002` & `task-003`); owns admission policies (`ValidatingAdmissionPolicy`) and `admin`/`admin` bootstrap. |
| `crates/platform-controller/src/reconcilers/catalog.rs`, `web/src/features/catalog/**`, `deploy/helm/platform-suite/templates/catalog/**` | `task-005` | Starts after `task-006` and `task-004` land; no edits to `platform-apiserver` (**4b**). |
| `deploy/helm/platform-suite/templates/preflight/**`, `tests/e2e/**` | `task-007` | Integration, preflight check (**D8**), least-privilege RBAC audit (**S6**), and fresh-cluster E2E. |

---

## 🔌 API & Module Contracts (Parallel Key)

### 1. Identity, Group & Namespace Naming Contract (C1, C2, S1, S6)

- **Username**: `User.metadata.name` **is** the canonical username (no `spec.username` field). Must match `^[a-z0-9]([-a-z0-9]*[a-z0-9])?$` (no `:`, no `system:` prefix — enforced by CRD CEL and hard-denied by Gateway before setting headers).
- **Reserved Future Prefix**: `oidc:` is reserved for Phase 1 external OIDC users so local `alice` and `oidc:alice` never collide.
- **Impersonated Groups**: Every platform `Group` CR named `<g>` is impersonated as `Impersonate-Group: akuma:<g>` (plus `system:authenticated`). A platform group can **never** become `system:masters`. Gateway hard-denies any `system:` user or group name and its ServiceAccount `impersonate` RBAC is limited strictly to `users` and `groups` (NOT `serviceaccounts`, **S6**).
- **Platform Admin Group**: Group `admins` → impersonated as `akuma:admins`, bound to `cluster-admin` by `deploy/helm/platform-suite/templates/common/`.
- **Tenant ↔ Namespace Single Source of Truth (C2)**:
  - The namespace label `tenancy.akuma.io/tenant=<tenant-name>` is the **sole** source of truth (`Tenant.spec.namespaces` is dropped).
  - `Tenant.status.managedNamespaces` reports all namespaces carrying that label.
  - `Tenant.spec.{admins, members, viewers}` use structured subjects: `Array<{ kind: "User" | "Group", name: string }>`.
  - Role mapping in every managed namespace: `admins` → `RoleBinding` to built-in `admin`, `members` → `edit`, `viewers` → `view` (group subjects are bound as `akuma:<name>`).
  - **Pod Security (S1)**: Tenant reconciler enforces `pod-security.kubernetes.io/enforce: baseline` (configurable to `restricted` via `Tenant.spec.podSecurityLevel`, never `privileged`) on every managed namespace. A `ValidatingAdmissionPolicy` blocks non-platform-admin users from modifying/removing `tenancy.akuma.io/tenant` or `pod-security.kubernetes.io/*` labels on managed namespaces (**D2**).
  - **NetworkPolicy (S9)**: Baseline namespace-isolation `NetworkPolicy` is reconciled. Note: Built-in `admin`/`edit` can modify NetworkPolicies inside their own namespace (can only open their own door, never another tenant's); CNI enforcement is verified in E2E (kindnet `-network-policy` defaults to true on `kind`).
  - **Catalog Deployer SA (S4)**: Tenant reconciler creates ServiceAccount `akuma-catalog-deployer` in every managed namespace with a `RoleBinding` to built-in `edit`.

### 2. Storage CRDs (`*.akuma.io/v1alpha1` — Stored in etcd via `kube-apiserver`)

All 8 CRDs live in `crates/platform-api-types` (`kube::CustomResource` + `schemars::JsonSchema` + CEL `x-kubernetes-validations`) and generate into `deploy/crds/` via `crdgen`:

1. **`iam.akuma.io/v1alpha1` — `User` (Cluster)**:
   - `metadata.name`: canonical username (CEL: no `:`, no `system:` / `oidc:` prefix).
   - `spec`: `{ displayName?: string, email?: string, disabled: bool, credentialSecretRef?: { namespace: "akuma-credentials", name: string } }` (CEL locks `credentialSecretRef.namespace == "akuma-credentials"`).
   - `status`: `{ phase: "Active" | "Disabled", conditions: Condition[], lastLoginTime?: string }`.
   - *Password Secret Format (C3, S6)*: Stored in namespace `akuma-credentials`, `type: akuma.io/credentials`, key `password-hash` containing an Argon2id PHC string produced/verified exclusively by `platform-common::password` (shared by `task-002`, `task-003`, `task-006`).
   - *Initial Admin (C3)*: On first startup, if zero `User` CRs exist, `platform-controller` (`task-006`) creates `User/admin` (password `admin` in `akuma-credentials/user-admin`) and `Group/admins` containing `admin`.
2. **`iam.akuma.io/v1alpha1` — `Group` (Cluster)**:
   - `metadata.name`: group name (impersonated as `akuma:<name>`; CEL rejects `:` and `system:`).
   - `spec`: `{ displayName?: string, description?: string, members: string[] }`.
   - `status`: `{ memberCount: u32, conditions: Condition[] }`.
3. **`iam.akuma.io/v1alpha1` — `Session` (Namespaced in `platform-system`, C3)**:
   - `metadata.name`: hex SHA-256 hash of the opaque random session cookie token (cookie value is NEVER stored raw).
   - `spec`: `{ username: string, expiresAt: string }` (CEL: `username` immutable).
   - Logout deletes the `Session` CR; disabling/deleting a `User` causes `platform-controller` to delete all that user's `Session` CRs; Gateway caches via informer (direct GET on miss) and closes active WebSockets on deletion (**S7**). Groups are resolved **per request** from `User`/`Group` informers, never frozen into `Session`.
4. **`tenancy.akuma.io/v1alpha1` — `Tenant` (Cluster)**:
   - `spec`: `{ displayName?: string, description?: string, admins: Subject[], members: Subject[], viewers: Subject[], podSecurityLevel: "baseline" | "restricted", defaultQuota?: Record<string, string>, defaultLimitRange?: { defaultCpu?: string, defaultMemory?: string, defaultRequestCpu?: string, defaultRequestMemory?: string }, networkIsolation: bool }` (**m4**).
   - `status`: `{ managedNamespaces: string[], conditions: Condition[] }`.
5. **`console.akuma.io/v1alpha1` — `UserPreference` (Cluster, `metadata.name == username`)**:
   - `spec`: `{ theme: "light" | "dark" | "system", pinnedResources: string[], defaultNamespace?: string, tablePreferences?: Record<string, string[]> }`.
6. **`catalog.akuma.io/v1alpha1` — `CatalogSource` (Cluster, 4b)**:
   - `spec`: `{ displayName: string, url: string, sourceType: "helm-repo", authSecretRef?: { namespace: "akuma-credentials", name: string }, syncIntervalSeconds: u64 }`.
   - `status`: `{ lastSyncTime?: string, templateCount: u32, conditions: Condition[] }`.
7. **`catalog.akuma.io/v1alpha1` — `CatalogTemplate` (Cluster, 4b)**:
   - `spec`: `{ sourceName: string, chart: string, version: string, digest: string, displayName: string, category?: string, description?: string, icon?: string, valuesSchema?: object }`.
   - ClusterRole bound to `system:authenticated` grants `get`/`list`/`watch` on `CatalogTemplate` (no aggregated catalog API needed, **4b**).
8. **`catalog.akuma.io/v1alpha1` — `CatalogRelease` (Namespaced, 4b & S4)**:
   - `spec`: `{ templateRef: { name: string }, values?: object, paused: bool }`.
   - `status`: `{ phase: "Pending" | "Ready" | "Failed", renderedDigest?: string, deployedResources: Array<{ apiVersion: string, kind: string, namespace: string, name: string }>, conditions: Condition[] }`.
   - `aggregate-to-admin` / `aggregate-to-edit` ClusterRoles allow tenant admins/members to manage `CatalogRelease` in their own namespaces; reconciler runs pinned `helm template` and Server-Side Applies while impersonating `system:serviceaccount:<ns>:akuma-catalog-deployer` (**S4**). Documented template-mode limits: no Helm hook ordering, `lookup` returns empty, namespace-scoped charts only.

### 3. Custom Aggregated APIs (`*.api.akuma.io/v1alpha1` — Served via `APIService`, C4, C5, D1, D3)

- **TLS & Probes (D1)**: `platform-apiserver` uses optional client cert verification at the TLS layer and enforces front-proxy client cert (`kube-system/extension-apiserver-authentication`) on `/apis/**` routes while allowing kubelet `/healthz` and `/readyz` probes cleanly (or serves health on a dedicated plain/non-mTLS port).
- **No `users` Collision (D3)** & **No Aggregated Catalog API (4b, S8)**: User CRUD uses `iam.akuma.io/v1alpha1/users` directly; Catalog uses `catalog.akuma.io/v1alpha1` directly.

| Group/Version | Endpoint | Schema & Authorization Contract |
| :--- | :--- | :--- |
| `tenancy.api.akuma.io/v1alpha1` | `GET /apis/tenancy.api.akuma.io/v1alpha1/projects` (supports `Accept: application/json;as=Table`; **no `watch` in Phase 0**), `GET .../projects/{name}`, `POST .../projects` | **Schema**: `Project { apiVersion, kind, metadata: { name, creationTimestamp }, spec: { tenant: string, displayName?: string }, status: { phase: string } }`. **Visibility (C4)**: If SAR `list namespaces` cluster-wide is allowed, return all namespaces; else return namespaces whose `Tenant` lists caller directly or via `akuma:*` groups (hand-written RoleBindings outside Tenants are documented as out of scope). **`POST` (C2)**: Must verify caller is in target `Tenant.spec.admins` (or cluster-admin) before creating labeled namespace; returns `409 Conflict` if namespace already exists. |
| `console.api.akuma.io/v1alpha1` | `GET/PUT /apis/console.api.akuma.io/v1alpha1/me` | **Schema**: `Me { apiVersion, kind, metadata: { name: username }, username: string, displayName?: string, groups: string[], preference: UserPreferenceSpec }`. Scoped strictly to caller's own identity. |
| `iam.api.akuma.io/v1alpha1` | `POST /apis/iam.api.akuma.io/v1alpha1/passwordchanges` (create-only, **D3**) | **Schema**: `PasswordChange { apiVersion, kind, spec: { username: string, newPassword: string, currentPassword?: string } }`. Admin (with `create passwordchanges` RBAC) can set any user's password; self-service requires matching `currentPassword`. Writes Argon2id PHC via `platform-common::password` to `akuma-credentials/user-<name>`. |

- **User-Facing RBAC (C5)** shipped by `task-002` in `templates/apiserver/`:
  - `ClusterRole/akuma:self-service` (`get`/`update` on `me`, `list`/`get`/`create` on `projects`, `create` on `passwordchanges` for self) bound to `system:authenticated`.
  - `ClusterRole/akuma:iam-admin` for `iam.akuma.io` CRDs and `passwordchanges`.

### 4. Console Gateway Contracts (`platform-gateway` ↔ React `web/`, S2, S3, S5, S7)

```typescript
// Auth Endpoints (Phase 0: Local users only; OIDC deferred to Phase 1)
// POST /auth/login       -> Req: { username: string; password: string } (rate-limited + audited, S5)
//                           Res: 200 { user: SessionUser; csrfToken: string } + Set-Cookie (opaque token; HttpOnly; Secure; SameSite=Lax)
// POST /auth/logout      -> Deletes Session CR (closes open WS connections, S7) & clears cookie
// GET  /auth/providers   -> Res: { local: true, oidc: [] }
// GET  /auth/session     -> Res: 200 { user: SessionUser; csrfToken: string } | 401

export interface SessionUser {
  username: string;
  displayName?: string;
  groups: string[]; // resolved live from informers, prefixed `akuma:<group>`
}

// K8s Proxy: ANY /k8s/clusters/local/{*path}
//   - Rejects ALL `*/proxy` subresource paths with 403 (S2)
//   - Adds `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox` to proxied responses (S2)
//   - Strips ALL incoming `Impersonate-*`, `Authorization`, `Cookie` headers
//   - Hard-denies any `system:` username/group (C1)
//   - Injects `Impersonate-User: <username>` and `Impersonate-Group: akuma:<g>` + `system:authenticated`
//   - Enforces `Origin` allowlist on `pods/exec` and `/ws/watch` WebSocket upgrades (S3)
//   - Closes open `/ws/watch` and `pods/exec` sockets immediately when matching `Session` CR is deleted (S7)

// Multiplexed Watch WebSocket: WS /ws/watch (Origin-checked, S3)
export type WatchClientMsg =
  | { action: 'subscribe'; id: string; path: string; resourceVersion?: string }
  | { action: 'unsubscribe'; id: string };

export interface WatchServerMsg {
  id: string;
  event: {
    type: 'ADDED' | 'MODIFIED' | 'DELETED' | 'BOOKMARK' | 'ERROR';
    object: Record<string, unknown>;
  };
}
```

### 5. Mocking Protocol

- **Rust Mocks**: `task-001` tests CA bootstrapper race & password hashing offline; `task-002` mocks `AuthzEvaluator` & `StoreBackend`; `task-003` spawns a mock upstream testing header stripping, `*/proxy` rejection, `Origin` checks, rate limits, and WS teardown on session deletion; `task-006` mocks `kube::Client` for reconcilers.
- **React MSW Mocks (`web/src/mocks/`)**: Models two personas (`admin` in `akuma:admins` with sample third-party CRD `widgets.demo.io`, and `alice` in `akuma:team-a-dev` scoped to `team-a`). Console gates Terminal on `create pods/exec` and Logs on `get pods/log` (**D5**); uses `SelfSubjectRulesReview` for UI hiding only and `SelfSubjectAccessReview` for cluster-scoped checks (**D6**).
- **Rule**: Mock tests never replace real-cluster integration or user acceptance.

---

## 📋 Task Breakdown & Agents Assignment (Section 5 Restructure, Numeric IDs for `acps-status.js`)

```text
approval ─► task-001 (Foundation) ─┬─► task-006 (Controller & Admission) ──┐
                                   ├─► task-002 (Aggregated APIServer) ────┼─────────────┐
                                   └─► task-003 (Gateway & Proxy) ─────────┼─────────────┤
approval ─► task-004 (React Console, MSW) ─────────────────────────────────┴─► task-005 (Helm Catalog) ─► task-007 (Packaging & E2E)
```

| Task ID | Component / Scope | Task File | Primary Agent | Reviewer Agent | Status | Dependencies |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `task-001` | Foundation: Workspace + all 5 crate skeletons, 8 CRDs (`*.akuma.io` + `Session` + CEL) + `crdgen`, `platform-common` (password/identity/CA bootstrapper), Dockerfiles, Helm chart skeleton, `deploy/dev` (`kind`/`kubeadm`), `.gitignore` | [task-001](tasks/task-001-foundation-and-crds.md) | **Antigravity** | **Claude** | `CLOSED (DONE)` (`fa64a6b`) | None |
| `task-002` | Rust Aggregated API Server (`projects`, `me`, `passwordchanges`, optional-mTLS probes, user-facing RBAC, `templates/apiserver/`) | [task-002](tasks/task-002-rust-aggregated-apiserver.md) | 待使用者指派 | 待使用者指派 | Pending Approval | `task-001` |
| `task-003` | Auth & Impersonating Gateway (local auth, `Session` CRD, CSRF, `Origin` check, `*/proxy` block, rate limit/audit, WS revocation, `templates/gateway/`) | [task-003](tasks/task-003-auth-and-impersonating-gateway.md) | 待使用者指派 | 待使用者指派 | Pending Approval | `task-001` |
| `task-004` | English React Console (MSW-first, Dynamic Discovery, RBAC `<Can>`, Generic Explorer, Workloads + Logs/Terminal, Tenants & Users Admin) | [task-004](tasks/task-004-react-web-console.md) | 待使用者指派 | 待使用者指派 | Pending Approval | None (MSW early; `001`–`003` for live cluster) |
| `task-005` | Service Catalog (Helm HTTP repo sync, `CatalogRelease` reconciler impersonating `akuma-catalog-deployer` SA, `web/src/features/catalog/**`, ClusterRoles) | [task-005](tasks/task-005-service-catalog-helm.md) | 待使用者指派 | 待使用者指派 | Pending Approval | `task-006`, `task-004` (`task-003` for live cluster) |
| `task-006` | Platform Controller & Admission Policies (Tenant reconciler + PSA `baseline` + `akuma-catalog-deployer` SA, User/Group + Session GC + `admin`/`admin` bootstrap, `ValidatingAdmissionPolicy`, `templates/controller/`) | [task-006](tasks/task-006-platform-controller.md) | 待使用者指派 | 待使用者指派 | Pending Approval | `task-001` |
| `task-007` | Packaging, Preflight & Cross-Role E2E (Helm chart preflight D8, least-privilege RBAC audit S6, fresh-cluster `kind`/`kubeadm` E2E incl. NetworkPolicy connectivity & Catalog) | [task-007](tasks/task-007-packaging-and-e2e.md) | 待使用者指派 | 待使用者指派 | Pending Approval | `task-001`–`task-006` |
