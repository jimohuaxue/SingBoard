#!/bin/bash
# Modified for SingBoard, 2026-12-30. Based on 233boy/sing-box; see LICENSE.

# Handle machine commands before init.sh touches standalone state or Caddy.
set +x
if [[ ${1-} == panel ]]; then
    shift
    helper=/usr/local/lib/singboard-node/panel.py
    if [[ ! -f $helper ]]; then
        script=$(readlink -f -- "${BASH_SOURCE[0]}") || exit 1
        helper=${script%/*}/src/panel.py
    fi
    [[ -f $helper ]] || { echo '请先从本地整包安装 SingBoard。' >&2; exit 1; }
    exec /usr/bin/python3 -I "$helper" panel "$@"
fi
# The coexistence command never delegates non-panel operations to a legacy script.
if [[ ${0##*/} == singboard || ! -f /etc/sing-box/sh/src/init.sh ]]; then
    echo '用法: sb panel {status|nodes|logs [-f]|sync|unbind --yes|export}'
    [[ ${1-} == help || ${1-} == --help || $# == 0 ]] && exit 0
    exit 1
fi

args=$@
is_sh_ver=v1.20

. /etc/sing-box/sh/src/init.sh