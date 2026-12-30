#!/usr/bin/env bash
# Only the private Unix socket bridges this netns to the disposable Xboard HTTP port.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
: "${SINGBOARD_STATE:?}" "${TMPDIR:?}" "${SINGBOARD_PORT:?}"
[[ -f $SINGBOARD_STATE/TEST-ONLY && ${COMPOSE_PROJECT_NAME:-} == sbaccept* ]]
[[ $SINGBOARD_PORT =~ ^[0-9]+$ ]]
sock=$(mktemp -d "$TMPDIR/wire.XXXXXXXX")
printf '127.0.0.1 localhost origin.test\n' > "$sock/hosts"
setsid socat UNIX-LISTEN:"$sock/p",fork,mode=0600 TCP4:127.0.0.1:"$SINGBOARD_PORT" &
relay=$!
trap 'kill -- -"$relay" 2>/dev/null || :; rm -f "$sock/p" "$sock/hosts"; rmdir "$sock"' EXIT
args=()
if [[ ${1:-} != reference ]]; then args+=(--ro-bind "$PWD/bin/xboard-node" /node); fi
bwrap --die-with-parent --new-session --unshare-all --ro-bind /usr /usr --symlink usr/bin /bin \
    --symlink usr/lib /lib --symlink usr/lib /lib64 --dev /dev --proc /proc --tmpfs /etc \
    --ro-bind "$sock/hosts" /etc/hosts --ro-bind "$PWD/tests" /checks --ro-bind "$sock" /bridge \
    --ro-bind "$SINGBOARD_STATE" /fixture --tmpfs /work --chdir /work "${args[@]}" \
    --clearenv --setenv PATH /usr/bin --setenv HOME /work --setenv TMPDIR /work \
    --setenv SINGBOARD_PORT "$SINGBOARD_PORT" --setenv SINGBOARD_STATE /fixture \
    --setenv COMPOSE_PROJECT_NAME "$COMPOSE_PROJECT_NAME" /usr/bin/python3 -Bu /checks/wire.py "${1:-managed}"
