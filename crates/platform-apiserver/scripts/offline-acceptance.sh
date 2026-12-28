#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-${TMPDIR:-/tmp}/akuma-target}"
cargo test -p platform-apiserver --test offline --locked --offline -- --nocapture

# Only a sandbox permission error selects the in-memory TLS transport above.
probe_status=0
python3 - <<'PY' || probe_status=$?
import socket
try:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
except PermissionError:
    raise SystemExit(77)
PY
case $probe_status in
    0) ;;
    77) echo 'Loopback is restricted. TLS/HTTP duplex checks passed. TCP/curl checks skipped.'; exit 0 ;;
    *) exit "$probe_status" ;;
esac

dir=$(mktemp -d)
pid=
cleanup() {
    if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
    rm -rf "$dir"
}
trap cleanup EXIT
openssl req -x509 -newkey rsa:2048 -nodes -subj /CN=test-ca -days 1 -keyout "$dir/ca.key" -out "$dir/ca.crt" 2>/dev/null
for cert in server proxy; do
    openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$cert" -keyout "$dir/$cert.key" -out "$dir/$cert.csr" 2>/dev/null
    if [[ $cert == server ]]; then
        printf '%s\n' 'subjectAltName=DNS:localhost' 'extendedKeyUsage=serverAuth' >"$dir/extensions"
    else
        echo 'extendedKeyUsage=clientAuth' >"$dir/extensions"
    fi
    openssl x509 -req -in "$dir/$cert.csr" -CA "$dir/ca.crt" -CAkey "$dir/ca.key" -CAcreateserial -days 1 -extfile "$dir/extensions" -out "$dir/$cert.crt" 2>/dev/null
done
cargo build --locked --offline -p platform-apiserver --example mock_server
"$CARGO_TARGET_DIR/debug/examples/mock_server" "$dir" "$dir/port" &
pid=$!
for ((i=0;i<100;i++)); do
    [[ -s $dir/port ]] && break
    kill -0 "$pid"
    sleep 0.1
done
url="https://localhost:$(cat "$dir/port")"
cert_args=()
check() {
    local expected=$1 method=$2 path=$3 user=$4 code
    shift 4
    code=$(curl -sS --noproxy '*' --max-time 10 --cacert "$dir/ca.crt" "${cert_args[@]}" -X "$method" \
        -H "X-Remote-User: $user" -H 'X-Remote-Group: akuma:team-a-dev' -H 'Content-Type: application/json' \
        -o "$dir/response" -w '%{http_code}' "$@" "$url$path")
    echo "$method $path as $user expected $expected received $code"
    [[ $code == "$expected" ]]
}
projects=/apis/tenancy.api.akuma.io/v1alpha1/projects
me=/apis/console.api.akuma.io/v1alpha1/me
password=/apis/iam.api.akuma.io/v1alpha1/passwordchanges
check 200 GET /healthz alice
check 200 GET /readyz alice
check 401 GET /apis alice
cert_args=(--cert "$dir/proxy.crt" --key "$dir/proxy.key")
check 200 GET /apis alice
check 200 GET "$projects" alice -H 'Accept: application/json;as=Table'
python3 -c 'import json,sys; t=json.load(open(sys.argv[1])); assert t["kind"]=="Table" and [r["cells"][0] for r in t["rows"]]==["team-a"]' "$dir/response"
project='{"apiVersion":"tenancy.api.akuma.io/v1alpha1","kind":"Project","metadata":{"name":"new-project"},"spec":{"tenant":"team-a"}}'
check 403 POST "$projects" alice -d "$project"
check 201 POST "$projects" team-a-admin -d "$project"
check 409 POST "$projects" team-a-admin -d "$project"
check 400 PUT "$me" alice -d '{"username":"bob","preference":{}}'
check 200 PUT "$me" alice -d '{"preference":{"theme":"dark"}}'
change='{"apiVersion":"iam.api.akuma.io/v1alpha1","kind":"PasswordChange","spec":{"username":"alice","newPassword":"changed","currentPassword":"initial"}}'
check 403 POST "$password" alice -d "${change/alice/bob}"
check 403 POST "$password" alice -d "${change/initial/wrong}"
check 201 POST "$password" alice -d "$change"
