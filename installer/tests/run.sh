#!/bin/bash
# No writable host mounts. Never fall back to running an installer on the host.
set -eu
src=$(cd "$(dirname "$0")/.." && pwd -P)
mounts=(--ro-bind /usr /usr --tmpfs /usr/local)
for d in /bin /sbin /lib /lib64; do
    if [[ -L $d ]]; then mounts+=(--symlink "$(readlink "$d")" "$d")
    elif [[ -d $d ]]; then mounts+=(--ro-bind "$d" "$d"); fi
done
if [[ -n ${SINGBOARD_TEST_BIN:-} ]]; then
    mounts+=(--ro-bind "$SINGBOARD_TEST_BIN" /local-build)
fi
exec bwrap --unshare-all --die-with-parent --new-session --uid 0 --gid 0 \
    --clearenv --setenv HOME /root --setenv PATH /mock:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin \
    --setenv LANG C.UTF-8 --setenv TERM dumb --setenv TMPDIR /tmp --setenv OPENSSL_CONF /dev/null \
    "${mounts[@]}" --proc /proc --dev /dev --tmpfs /etc --tmpfs /root --tmpfs /tmp \
    --tmpfs /lib/systemd/system --setenv ip 127.0.0.1 \
    --tmpfs /var --tmpfs /run --tmpfs /mock --tmpfs /bundle --ro-bind "$src" /source \
    --chdir /bundle /usr/bin/python3 -IB /source/tests/integration.py "$@"
