#!/usr/bin/env bash
# WSL2-friendly dev helper supporting both `kind` and `kubeadm` K8s 1.37+ clusters.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-/tmp/akuma-target}"
export CARGO_TARGET_DIR

cmd="${1:-help}"
case "${cmd}" in
  crdgen)
    cargo run --manifest-path "${REPO_ROOT}/Cargo.toml" -p platform-api-types --bin crdgen -- \
      --out "${REPO_ROOT}/deploy/crds" \
      --helm-out "${REPO_ROOT}/deploy/helm/platform-suite/crds"
    ;;
  apply-crds)
    kubectl apply -f "${REPO_ROOT}/deploy/crds/"
    kubectl wait --for=condition=Established --timeout=60s crd -l app.kubernetes.io/part-of=akuma-platform-suite 2>/dev/null || \
      kubectl get crd | grep 'akuma\.io'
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
  *)
    cat <<EOF
Usage: $0 <command>
  crdgen          Regenerate all 8 *.akuma.io CRD YAMLs (deploy/crds & Helm chart)
  apply-crds      Apply CRDs to the current kubeconfig context (kind or kubeadm)
  kind-up         Create a local K8s 1.37 kind cluster (deploy/dev/kind-config.yaml)
  load-images     Load dev Docker images into a kind cluster (default: akuma-dev)
  seed-alice      Apply the Team A / alice development fixture
EOF
    ;;
esac
