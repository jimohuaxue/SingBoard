#!/bin/bash
# Bundle an existing local build. Do not fetch, compile or run either binary here.
set -euo pipefail
[[ $# == 1 && $1 == *.tar.gz ]] || { echo '用法: bash installer/package.sh 文件.tar.gz' >&2; exit 2; }
out=$1
[[ $out == /* ]] || out=$PWD/$out
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
files=(
    bin/xboard-node bin/xbctl
    installer/{install.sh,package.sh,sing-box.sh,README.md,LICENSE}
    installer/src/{bbr,caddy,core,dns,download,help,import,init,log,systemd}.sh
    installer/src/{panel.py,singboard-node.service}
)
for f in "${files[@]}"; do
    [[ -f $f && ! -L $f && -s $f ]] || { echo "缺少本地整包文件或不允许符号链接: $f" >&2; exit 1; }
    [[ $f != bin/* || -x $f ]] || { echo "本地构建不可执行: $f" >&2; exit 1; }
done
tmp=$(mktemp "${out}.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
tar --owner=0 --group=0 --numeric-owner -czf "$tmp" -- "${files[@]}"
mv -T -- "$tmp" "$out"
sha256sum -- "$out"
