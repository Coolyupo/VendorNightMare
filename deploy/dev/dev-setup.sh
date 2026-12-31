#!/usr/bin/env bash
# WSL2-friendly dev helper supporting both `kind` and `kubeadm` K8s 1.37 and 1.38 clusters (m8).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-/tmp/akuma-target}"
export CARGO_TARGET_DIR

CRD_NAMES=(
  crd/users.iam.akuma.io
  crd/groups.iam.akuma.io
  crd/sessions.iam.akuma.io
  crd/tenants.tenancy.akuma.io
  crd/userpreferences.console.akuma.io
  crd/catalogsources.catalog.akuma.io
  crd/catalogtemplates.catalog.akuma.io
  crd/catalogchartdetails.catalog.akuma.io
  crd/catalogreleases.catalog.akuma.io
)

cmd="${1:-help}"
case "${cmd}" in
  crdgen)
    cargo run --manifest-path "${REPO_ROOT}/Cargo.toml" -p platform-api-types --bin crdgen -- \
      --out "${REPO_ROOT}/deploy/crds" \
      --helm-out "${REPO_ROOT}/deploy/helm/platform-suite/crds"
    ;;
  apply-crds)
    kubectl apply -f "${REPO_ROOT}/deploy/crds/"
    kubectl wait --for=condition=Established --timeout=60s "${CRD_NAMES[@]}"
    ;;
  kind-up)
    kind create cluster --config "${REPO_ROOT}/deploy/dev/kind-config.yaml"
    ;;
  load-images)
    cluster="${2:-akuma-dev}"
    kind load docker-image --name "${cluster}" \
      akuma/platform-controller:dev \
      akuma/platform-apiserver:dev \
      akuma/platform-gateway:dev
    ;;
  seed-alice)
    kubectl apply -f "${REPO_ROOT}/deploy/dev/seed-alice.yaml"
    ;;
  set-password)
    username="${2:-}"
    password="${3:-}"
    if [ -z "${username}" ] || [ -z "${password}" ]; then
      echo "Usage: $0 set-password <username> <password>" >&2
      exit 1
    fi
    kubectl get namespace akuma-credentials >/dev/null 2>&1 || kubectl create namespace akuma-credentials
    printf '%s' "${password}" | cargo run --quiet --manifest-path "${REPO_ROOT}/Cargo.toml" \
      -p platform-common --bin seed-password -- "${username}" --password-stdin \
      | kubectl apply -f -
    ;;
  *)
    cat <<EOF
Usage: $0 <command>
  crdgen                            Regenerate all 9 *.akuma.io CRD YAMLs (deploy/crds & Helm chart)
  apply-crds                        Apply all 9 CRDs and wait for Established=True (kind or kubeadm)
  kind-up                           Create a local K8s 1.37 kind cluster (1.38 node image is not yet available)
  load-images [cluster]             Load dev Docker images into a kind cluster (default: akuma-dev)
  seed-alice                        Apply the Team A / alice development fixture
  set-password <username> <pass>    Create/update akuma-credentials/user-<username> with Argon2id hash
EOF
    ;;
esac
