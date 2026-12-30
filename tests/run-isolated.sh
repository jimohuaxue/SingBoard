#!/usr/bin/env bash
# Fresh disposable instance. Does not reuse .state, public ports, real users, or production tokens.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
: "${TMPDIR:?set a private writable TMPDIR}"
export SINGBOARD_STATE=$(mktemp -d "$TMPDIR/sbaccept.XXXXXXXX")
export COMPOSE_PROJECT_NAME=sbaccept$(python3 -c 'import secrets;print(secrets.token_hex(6))')
export SINGBOARD_PORT=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
export ADMIN_ACCOUNT=smoke@example.test
project=$COMPOSE_PROJECT_NAME
export SINGBOARD_IMAGE="$project:check"
cleanup() {
    [[ $project == sbaccept* && $COMPOSE_PROJECT_NAME == "$project" ]] || return 1
    docker compose -p "$project" -f compose.yaml down -v
    python3 -c 'import os,pathlib,shutil; p=pathlib.Path(os.environ["SINGBOARD_STATE"]);assert p.name.startswith("sbaccept.") and p.parent.resolve()==pathlib.Path(os.environ["TMPDIR"]).resolve() and (p/"TEST-ONLY").is_file();shutil.rmtree(p)'
}
touch "$SINGBOARD_STATE/TEST-ONLY"
trap cleanup EXIT
./singboard init
./singboard up
./singboard test
python3 tests/accept.py
node tests/reassign.cjs
python3 tests/matrix.py
bash tests/wire.sh reference
if [[ ${1:-} != --panel-only ]]; then bash tests/wire.sh; fi
if [[ -n ${SINGBOARD_CHROME:-} ]]; then node tests/user.cjs; node tests/admin.cjs; fi
./singboard backup
