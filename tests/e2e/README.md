# Phase 0 E2E

`tests/e2e/run.sh <command>` checks the Helm package, the ServiceAccount permissions and the behaviour of the
installed platform. Every command prints `PASS`/`FAIL` lines and its exit code.

## Without a cluster

```bash
tests/e2e/run.sh offline
```

Needs `helm`, `kubectl`, `node` 22+, `openssl` and `python3` with PyYAML. It runs helm lint and template, the preflight
script against a fake `kubectl` (configured, missing key, missing ConfigMap, access denied, unreachable, unusable Pod
credentials) and with the real `kubectl` against a local HTTPS API, the static RBAC matrix, and self-tests of the runner,
the client library and the fixture charts. Offline coverage also includes Ingress origins, cookies and install notes,
the Kubernetes 1.37/1.38 guards, the dev-owner example schema, and the Artifact Registry build script with fake tools.
The Rust workspace tests verify the example password and the controller's namespace RoleBindings.

It does **not** show that the platform works: only the commands below do.

## Against a cluster

The commands modify the cluster and leave test tenants, users and namespaces behind. Use a **fresh, disposable**
Kubernetes 1.37 or 1.38 cluster and throw it away afterwards. `install` refuses any other version, a cluster that is not fresh,
and a CNI that is not known to enforce NetworkPolicy. Your `KUBECONFIG` and current context are never used.

`browser` and `catalog` also need `npm ci` in `web/` and Chromium (`npx playwright install chromium` in `web/`, or
`CHROMIUM_PATH`).

### kind, created by the runner

Needs `kind` with a `kindest/node:v1.37.0` image, and access to Docker. Both local kind configurations use 1.37
while the official 1.38.0 node image is unavailable.

```bash
tests/e2e/run.sh cluster-up
tests/e2e/run.sh images        # builds the three platform images, pulls the two helper images, loads all
tests/e2e/run.sh all
tests/e2e/run.sh cluster-down  # deletes only the cluster made by cluster-up
```

### Any other cluster, for example kubeadm

Preload these images on every node (or make them pullable):

| Image | Build |
| --- | --- |
| `akuma/platform-controller:e2e` | `docker build -f docker/Dockerfile.controller` |
| `akuma/platform-apiserver:e2e` | `docker build -f docker/Dockerfile.rust --build-arg BIN=platform-apiserver` |
| `akuma/platform-gateway:e2e` | `docker build -f docker/Dockerfile.gateway --build-arg BUILD_WEB=true` |
| `$AKUMA_E2E_KUBECTL_IMAGE`, `$AKUMA_E2E_BUSYBOX_IMAGE` | pulled |

```bash
export AKUMA_E2E_KUBECONFIG=/path/to/kubeconfig
export AKUMA_E2E_CONTEXT=the-context
export AKUMA_E2E_DISPOSABLE=the-context   # the same name again: this cluster may be thrown away
tests/e2e/run.sh all
```

### Commands

| Command | Checks |
| --- | --- |
| `install` | One `helm install`, preflight and its cleanup, 3 Deployments, 3 APIServices, aggregated requests, Console, first login |
| `rbac` | The matrix in `rbac.py`, answered by the cluster's authorizer; the removed preflight hook has no access left; Secrets used by running Pods |
| `tenants` | Project visibility, admission policy on CREATE, UPDATE, `/status` and `/finalize`, Pod Security, NetworkPolicy by Pod IP |
| `gateway` | Login, CSRF, `*/proxy`, response headers, Origin checks, watch and exec revocation by logout and by disabling a user |
| `browser` | The real Console as admin and as alice, in separate browser contexts |
| `catalog` | Sync, install, upgrade with pruning and delete in the Console; cluster-scoped and cross-namespace charts are refused |

Run `install` first. The others can be repeated in any order. If `install` fails, start again with a new cluster.

### Settings

| Variable | Default |
| --- | --- |
| `AKUMA_E2E_KUBECTL_IMAGE` | `alpine/kubectl:1.38.0` (needs a shell and `grep`) |
| `AKUMA_E2E_BUSYBOX_IMAGE` | `busybox:1.37.0` |
| `AKUMA_E2E_PORT` | `9443`: the Console is served at `https://localhost:<port>`; keep it the same after `install` |
| `AKUMA_E2E_STATE` | `$TMPDIR/akuma-e2e-<uid>`, mode 0700 |

The state directory holds the generated test passwords, the certificate and, for kind, the kubeconfig. They are worth
nothing once the cluster is gone; delete the directory then. Passwords, cookies and tokens are redacted from the output.

## Why some RBAC questions are not asked with `kubectl auth can-i`

`can-i` resolves resource names through discovery. On this platform `users` and `groups` resolve to the CRDs
`users.iam.akuma.io` and `groups.iam.akuma.io`, so `kubectl auth can-i impersonate users --as <gateway>` answers `no`
although the gateway may impersonate core users. `rbac.py` sends a SubjectAccessReview for those rows.

## When the preflight fails

Helm prints the Job log. `this Pod has no usable connection to the Kubernetes API` means that the Pod lacks its
ServiceAccount token, the cluster CA or the `KUBERNETES_SERVICE_*` variables; the message names what is missing. After a
failed `install`, continue with a new cluster (`cluster-down`, `cluster-up`, `images`). The commands to read it again and to clean up are at the end of
`deploy/helm/platform-suite/templates/NOTES.txt`.
