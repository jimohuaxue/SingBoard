#!/usr/bin/env bash
set -euo pipefail
# Test how the bootstrap resolves the base, without a network pull or a build.
function docker() {
    case $1 in
        image) printf '%s\n' "${STUB_ID:?}" ;;
        compose) printf '%s\n' "${SINGBOARD_BASE:-registry}" ;;
        *) return 2 ;;
    esac
}
export -f docker
unset SINGBOARD_BASE
export STUB_ID=sha256:3a32f4af1bf84a92fa2a44972643caa90d4d2a7926ff36b93285ea49f646c166
[[ $(bash singboard build) == singboard-upstream:locked ]] || { echo 'FAIL: verified offline image not selected'; exit 1; }
export STUB_ID=untrusted
[[ $(bash singboard build) == registry ]] || exit 1
[[ $(SINGBOARD_BASE=explicit bash singboard build) == explicit ]] || exit 1
echo 'PASS: only exact local manifest selected automatically'
