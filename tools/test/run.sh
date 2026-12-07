#!/bin/bash
# All tests of Durak Online in one command (tools/test/README.md).
#
#   tools/test/run.sh          everything: JS checks, browser smoke tests, C++ server tests
#   tools/test/run.sh --fast   without the C++ build (about a minute)
#
# Environment: BUILD_DIR (C++ build folder, default build_test), CHROME=/path/to/chrome, SMOKE_OUT (screenshots
# of failed pages). Every step runs even if an earlier one failed; exit code 1 if any step failed.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT" || exit 1
FAST=0
[ "${1:-}" = "--fast" ] && FAST=1

RAPIDJSON_COMMIT=24b5e7a8b27f42fa16b96fc70aade9106cf7102f # the same pin as the Dockerfile
BUILD_DIR=${BUILD_DIR:-build_test}
results=()
failed=0

step() { # step <name> <command...>
  local name=$1; shift
  echo
  echo "=== $name"
  local start=$SECONDS
  if "$@"; then
    results+=("✓ $name ($((SECONDS - start)) s)")
  else
    results+=("✗ $name ($((SECONDS - start)) s)")
    failed=1
  fi
}

cpp_tests() {
  if [ ! -f Networking/rapidjson/include/rapidjson/document.h ]; then
    echo "rapidjson is missing: cloning it at the pinned commit"
    git clone --quiet https://github.com/Tencent/rapidjson.git Networking/rapidjson \
      && git -C Networking/rapidjson checkout --quiet "$RAPIDJSON_COMMIT" || return 1
  fi
  mkdir -p "$BUILD_DIR"
  cmake -S . -B "$BUILD_DIR" -DDURAK_BUILD_TESTS=ON -DCMAKE_BUILD_TYPE=Release > "$BUILD_DIR/cmake.log" 2>&1 \
    || { cat "$BUILD_DIR/cmake.log"; return 1; }
  cmake --build "$BUILD_DIR" -j"$(nproc)" 2>&1 | grep -E "error|warning: unused|Error" ; [ "${PIPESTATUS[0]}" -eq 0 ] || return 1
  (cd "$BUILD_DIR" && ctest --output-on-failure -j"$(nproc)" 2>&1 | tail -4; exit "${PIPESTATUS[0]}")
}

step "static check (syntax, imports)" node tools/test/static-check.mjs
step "protocol contract (client vs server numbers)" node tools/test/contract.mjs
step "browser smoke tests" node tools/test/smoke.mjs ${SMOKE_OUT:+--out "$SMOKE_OUT"}
[ $FAST -eq 0 ] && step "C++ server tests" cpp_tests

echo
echo "=== summary"
printf '%s\n' "${results[@]}"
exit $failed
