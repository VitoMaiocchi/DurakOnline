#!/bin/bash
# All tests of Durak Online in one command (tools/test/README.md).
#
#   tools/test/run.sh           everything: JS checks, browser smoke tests, C++ server tests, a real game
#   tools/test/run.sh --fast    without the server build (about a minute)
#   tools/test/run.sh --server  only the server half: C++ tests and a real game (GitHub Actions runs the halves in parallel)
#
# Environment: BUILD_DIR (C++ build folder, default build_test), CHROME=/path/to/chrome, SMOKE_OUT / E2E_OUT
# (screenshots and logs of failures). Every step runs even if an earlier one failed; exit code 1 if any step failed.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT" || exit 1
MODE=${1:-all}
case "$MODE" in all|--fast|--server) ;; *) sed -n 2,9p "$0"; exit 2 ;; esac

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
  # all of ctest's output only when something failed (it names the failed tests and shows their output)
  (cd "$BUILD_DIR" && ctest --output-on-failure -j"$(nproc)" > ctest.log 2>&1) && tail -3 "$BUILD_DIR/ctest.log" \
    || { cat "$BUILD_DIR/ctest.log"; return 1; }
}

if [ "$MODE" != --server ]; then
  step "static check (syntax, imports)" node tools/test/static-check.mjs
  step "protocol contract (client vs server numbers)" node tools/test/contract.mjs
  step "fun facts (end of game)" node tools/test/fun-facts.mjs
  step "space design files (size, licences, metadata)" node tools/test/space-assets.mjs
  step "space Moon (phase frame, hemisphere)" node tools/test/space-moon.mjs
  step "space graphics (Full / Lite tiers)" node tools/test/space-gfx.mjs
  step "space arrival (zoom, landing, flag; skip, abort, no WebGL)" node tools/test/space-arrival.mjs
  step "space sighting (the walk to the camp at game start)" node tools/test/space-sighting.mjs
  step "moving picture of a card just played" node tools/test/card-play.mjs
  step "decks of 36 and 52 cards (analysis)" node tools/test/deck.mjs
  step "languages (every text translated)" node tools/test/languages.mjs
  step "move help (compared with the rules engine)" node tools/test/move-help.mjs
  step "select a card and take it back (mouse, finger)" node tools/test/select-card.mjs
  step "design details (chat, reactions, end screen, phone lobby)" node tools/test/design-details.mjs
  step "new players (first game, casual by default, daily puzzle)" node tools/test/new-players.mjs
  step "browser smoke tests" node tools/test/smoke.mjs ${SMOKE_OUT:+--out "$SMOKE_OUT"}
fi
if [ "$MODE" != --fast ]; then
  step "C++ server tests" cpp_tests
  step "server limits (HTTP caching, waiting sessions)" node tools/test/server-limits.mjs --server "$BUILD_DIR/Server/DurakServer"
  step "slow client (does not hold up the others)" node tools/test/slow-client.mjs --server "$BUILD_DIR/Server/DurakServer"
  step "room limit per address" node tools/test/room-limit.mjs --server "$BUILD_DIR/Server/DurakServer"
  step "bot rooms of closed tabs" node tools/test/bot-room.mjs --server "$BUILD_DIR/Server/DurakServer"
  step "saved ranked results (survive a restart)" node tools/test/saved-results.mjs --server "$BUILD_DIR/Server/DurakServer"
  step "a real game, end to end" node tools/test/e2e.mjs --server "$BUILD_DIR/Server/DurakServer" ${E2E_OUT:+--out "$E2E_OUT"}
fi

echo
echo "=== summary"
printf '%s\n' "${results[@]}"
exit $failed
