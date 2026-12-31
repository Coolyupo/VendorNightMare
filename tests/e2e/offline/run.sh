#!/usr/bin/env bash
# Everything that can be verified without a cluster. The parts are independent and run in parallel.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

for tool in helm kubectl node openssl python3; do
  command -v "$tool" >/dev/null || { echo "error: $tool is not on PATH" >&2; exit 2; }
done
python3 -c 'import yaml' || { echo "error: python3 needs PyYAML" >&2; exit 2; }

syntax() {
  bash -n run.sh
  bash -n offline/run.sh
  bash -n ../../deploy/gcp/build-images.sh
  for file in live/*.mjs offline/*.mjs; do node --check "$file"; done
  python3 -B -c 'import ast, sys; [ast.parse(open(f).read(), f) for f in sys.argv[1:]]' ./*.py offline/*.py
  echo "PASS script syntax"
}

work="$(mktemp -d)"
trap 'rm -rf -- "${work:?}"' EXIT
names=() pids=()
part() {
  local name="$1"
  shift
  "$@" >"$work/$name.log" 2>&1 &
  names+=("$name")
  pids+=("$!")
}
part syntax syntax
part chart python3 -B offline/chart_test.py
part rbac python3 -B rbac.py static
part rbac-live python3 -B offline/rbac_live_test.py
part guards python3 -B offline/guards_test.py
part client node offline/client_test.mjs
part examples python3 -B offline/examples_test.py
part build-images python3 -B offline/build_images_test.py

failed=0
for i in "${!pids[@]}"; do
  code=0
  wait "${pids[$i]}" || code=$?
  echo "== ${names[$i]}"
  cat "$work/${names[$i]}.log"
  echo "== ${names[$i]}: exit $code"
  [ "$code" -eq 0 ] || failed=1
done
exit "$failed"
