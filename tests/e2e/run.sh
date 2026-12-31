#!/usr/bin/env bash
# Phase 0 packaging, RBAC and cross-role E2E runner. See README.md.
set -euo pipefail

E2E="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$E2E/../.." && pwd)"
export AKUMA_E2E_STATE="${AKUMA_E2E_STATE:-${TMPDIR:-/tmp}/akuma-e2e-$(id -u)}"
export AKUMA_E2E_PORT="${AKUMA_E2E_PORT:-9443}"
export AKUMA_E2E_KUBECTL_IMAGE="${AKUMA_E2E_KUBECTL_IMAGE:-alpine/kubectl:1.38.0}"
export AKUMA_E2E_BUSYBOX_IMAGE="${AKUMA_E2E_BUSYBOX_IMAGE:-busybox:1.37.0}"
CLUSTER=akuma-e2e
# Non-empty while a kind cluster created by this runner exists.
OWNED="$AKUMA_E2E_STATE/kind-cluster"

die() { echo "error: $*" >&2; exit 2; }

usage() {
  cat <<'EOF'
Usage: tests/e2e/run.sh <command>

No cluster needed:
  offline       helm lint/template, preflight cases, static RBAC matrix, script and fixture self-tests

Disposable kind cluster (optional, see README.md for other clusters):
  cluster-up    create the kind cluster "akuma-e2e" with its own kubeconfig
  images        build and pull all images and load them into that cluster
  cluster-down  delete the cluster created by cluster-up

Against a disposable Kubernetes 1.37 or 1.38 cluster, in this order:
  install       single `helm install` on a fresh cluster, preflight, Deployments, APIServices
  rbac          effective ServiceAccount permissions
  tenants       project visibility, admission policy, Pod Security, NetworkPolicy
  gateway       login, CSRF, proxy rules, WebSocket origin checks and revocation
  browser       Playwright in the real Console as admin and alice
  catalog       chart sync, install, upgrade, delete, out-of-scope charts
  all           everything from install to catalog
EOF
}

private_state() {
  umask 077
  mkdir -p "$AKUMA_E2E_STATE"
  [ -O "$AKUMA_E2E_STATE" ] || die "$AKUMA_E2E_STATE belongs to another user"
  chmod 700 "$AKUMA_E2E_STATE"
}

# The caller's KUBECONFIG and current context are never used: a cluster must be named explicitly.
select_cluster() {
  unset KUBECONFIG
  if [ -z "${AKUMA_E2E_KUBECONFIG:-}" ] && [ -s "$OWNED" ]; then
    AKUMA_E2E_KUBECONFIG="$AKUMA_E2E_STATE/kubeconfig"
    AKUMA_E2E_CONTEXT="kind-$CLUSTER"
    AKUMA_E2E_DISPOSABLE="$AKUMA_E2E_CONTEXT"
  fi
  [ -n "${AKUMA_E2E_KUBECONFIG:-}" ] || die "set AKUMA_E2E_KUBECONFIG, or run cluster-up first"
  [ -f "$AKUMA_E2E_KUBECONFIG" ] || die "AKUMA_E2E_KUBECONFIG is not a file"
  [ -n "${AKUMA_E2E_CONTEXT:-}" ] || die "set AKUMA_E2E_CONTEXT to the context to test"
  [ "${AKUMA_E2E_DISPOSABLE:-}" = "$AKUMA_E2E_CONTEXT" ] \
    || die "set AKUMA_E2E_DISPOSABLE to the same context name to confirm that this cluster may be modified and thrown away"
  export AKUMA_E2E_KUBECONFIG AKUMA_E2E_CONTEXT AKUMA_E2E_DISPOSABLE
}

certificate() {
  local cert="$AKUMA_E2E_STATE/tls-cert.pem" key="$AKUMA_E2E_STATE/tls-key.pem"
  if ! openssl x509 -in "$cert" -noout -checkend 7200 >/dev/null 2>&1; then
    openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj /CN=localhost \
      -addext subjectAltName=DNS:localhost,IP:127.0.0.1 -keyout "$key" -out "$cert" 2>/dev/null
  fi
  export NODE_EXTRA_CA_CERTS="$cert"
}

live() {
  select_cluster
  private_state
  certificate
  if [ "$1" = rbac ]; then
    node "$E2E/live/fixtures.mjs"
    python3 -B "$E2E/rbac.py" live
  else
    node "$E2E/live/$1.mjs"
  fi
}

cluster_up() {
  command -v kind >/dev/null || die "kind is not on PATH"
  private_state
  local existing
  existing="$(kind get clusters 2>/dev/null)"
  if grep -qx "$CLUSTER" <<<"$existing"; then die "a kind cluster named $CLUSTER already exists"; fi
  # Recorded first, so that cluster-down can remove a half-created cluster.
  echo "$CLUSTER" >"$OWNED"
  : >"$AKUMA_E2E_STATE/state.json"
  kind create cluster --name "$CLUSTER" --config "$E2E/kind-config.yaml" \
    --kubeconfig "$AKUMA_E2E_STATE/kubeconfig" --wait 180s
}

cluster_down() {
  command -v kind >/dev/null || die "kind is not on PATH"
  [ -s "$OWNED" ] || die "no cluster created by this runner is recorded in $AKUMA_E2E_STATE"
  kind delete cluster --name "$CLUSTER" --kubeconfig "$AKUMA_E2E_STATE/kubeconfig"
  : >"$OWNED"
  : >"$AKUMA_E2E_STATE/state.json"
}

images() {
  [ -s "$OWNED" ] || die "images only loads into the cluster made by cluster-up; preload other clusters as described in README.md"
  local image
  docker build -f "$ROOT/docker/Dockerfile.controller" -t akuma/platform-controller:e2e "$ROOT"
  docker build -f "$ROOT/docker/Dockerfile.rust" --build-arg BIN=platform-apiserver -t akuma/platform-apiserver:e2e "$ROOT"
  docker build -f "$ROOT/docker/Dockerfile.gateway" --build-arg BUILD_WEB=true -t akuma/platform-gateway:e2e "$ROOT"
  for image in "$AKUMA_E2E_KUBECTL_IMAGE" "$AKUMA_E2E_BUSYBOX_IMAGE"; do
    docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
  done
  kind load docker-image --name "$CLUSTER" \
    akuma/platform-controller:e2e akuma/platform-apiserver:e2e akuma/platform-gateway:e2e \
    "$AKUMA_E2E_KUBECTL_IMAGE" "$AKUMA_E2E_BUSYBOX_IMAGE"
}

# Each step is its own process, so `set -e` stays effective inside it.
step() {
  local code=0
  bash "$E2E/run.sh" "$1" || code=$?
  results+=("$1=$code")
  return "$code"
}

[ "$#" -le 1 ] || die "expected a single command"
command="${1:-help}"
case "$command" in
  offline | cluster-up | cluster-down | images | install | rbac | tenants | gateway | browser | catalog | all)
    trap 'echo "== $command: exit $?"' EXIT
    ;;
esac
case "$command" in
  offline) bash "$E2E/offline/run.sh" ;;
  cluster-up) cluster_up ;;
  cluster-down) cluster_down ;;
  images) images ;;
  install | rbac | tenants | gateway | browser | catalog) live "$command" ;;
  all)
    results=()
    failed=0
    if step install; then
      for name in rbac tenants gateway browser catalog; do step "$name" || failed=1; done
    else
      failed=1
    fi
    echo "== summary: ${results[*]}"
    exit "$failed"
    ;;
  -h | --help | help) usage ;;
  *) usage >&2; die "unknown command: $command" ;;
esac
