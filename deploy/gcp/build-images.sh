#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'HELP'
Usage: bash deploy/gcp/build-images.sh [--registry PATH] [--tag TAG] [COMPONENT...]
       bash deploy/gcp/build-images.sh --help

Components: controller, apiserver, gateway. Defaults to all three.
Registry path: asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma
Tag: dev

Builds local images and prints the Docker push and Helm commands for the selected
images. Uses Docker's default platform. Set DOCKER_DEFAULT_PLATFORM to build
for a different target architecture.
HELP
}

invalid() {
  printf 'error: %s\n' "$1" >&2
  exit 2
}

registry=asia-east1-docker.pkg.dev/festive-flight-519303-i1/akuma-dev/akuma
tag=dev
declare -A selected=()
while (( $# )); do
  case "$1" in
    --help)
      usage
      exit 0
      ;;
    --registry|--tag)
      option=$1
      (( $# >= 2 )) || invalid "$option requires a value"
      [[ -n $2 && $2 != -* && $2 != *[[:space:]]* ]] || invalid "$option requires a nonblank value"
      if [[ $option == --registry ]]; then registry=$2; else tag=$2; fi
      shift 2
      ;;
    controller|apiserver|gateway)
      selected[$1]=1
      shift
      ;;
    -*) invalid "unknown option: $1" ;;
    *) invalid "unknown component: $1" ;;
  esac
done
while [[ $registry == */ ]]; do registry=${registry%/}; done
[[ $registry =~ ^[a-z0-9][a-z0-9._:/-]*$ && $registry != *//* ]] || invalid "invalid registry path"
[[ $tag =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127}$ ]] || invalid "invalid image tag"

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
push_images=()
helm_args=()
for component in controller apiserver gateway; do
  if (( ${#selected[@]} )) && [[ ! ${selected[$component]+selected} ]]; then
    continue
  fi
  repository="$registry/platform-$component"
  image="$repository:$tag"
  build_args=()
  case "$component" in
    controller) dockerfile=Dockerfile.controller ;;
    apiserver)
      dockerfile=Dockerfile.rust
      build_args+=(--build-arg BIN=platform-apiserver)
      ;;
    gateway)
      dockerfile=Dockerfile.gateway
      build_args+=(--build-arg BUILD_WEB=true)
      ;;
  esac
  if ! docker build --file "$repo_root/docker/$dockerfile" --tag "$image" "${build_args[@]}" "$repo_root"; then
    printf 'error: build failed for %s (%s)\n' "$component" "$image" >&2
    exit 1
  fi
  push_images+=("$image")
  helm_args+=(
    --set-string "$component.image.repository=$repository"
    --set-string "$component.image.tag=$tag"
    --set "$component.image.pullPolicy=Always"
  )
done

printf '\n'
printf 'docker push %q\n' "${push_images[@]}"
printf '\nhelm upgrade --install platform-suite %q -n platform-system --create-namespace' "$repo_root/deploy/helm/platform-suite"
printf ' %q' "${helm_args[@]}"
printf '\n'
