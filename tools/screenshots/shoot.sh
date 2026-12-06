#!/bin/bash
# Screenshots of every screen in one or more designs, at laptop and phone size (tools/README.md).
#   tools/screenshots/shoot.sh <out_dir> <design ids...>      e.g. tools/screenshots/shoot.sh /tmp/shots classic onepiece
# Options (environment):  SCENES="lobby game"  SIZES="1280,900 390,844 844,390"  CARD_SET=wanted
#                         CHROME=/path/to/chrome  REPO=/other/checkout
# Uses tools/screenshots/mock_server.py instead of the real server, and headless Chrome / Chromium.
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=${REPO:-$(cd "$HERE/../.." && pwd)}
OUT=$1; shift
if [ -z "$OUT" ] || [ $# -eq 0 ]; then sed -n 2,6p "$0"; exit 1; fi
if [ -z "$CHROME" ]; then
  CHROME=$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | tail -1)
  [ -z "$CHROME" ] && CHROME=$(command -v chromium || command -v chromium-browser || command -v google-chrome)
fi
[ -x "$CHROME" ] || { echo "No Chrome found: install Chromium or run 'npx playwright install chromium', or set CHROME=..."; exit 1; }
run() { "$CHROME" --headless=new --no-sandbox --disable-gpu --no-first-run "$@" >/dev/null 2>&1; }
mkdir -p "$OUT"
port=18100
for scene in ${SCENES:-login lobby game game_defend durak gameover}; do
  port=$((port + 1))
  python3 -I "$HERE/mock_server.py" "$REPO" $port $scene 2>/dev/null & pid=$!
  sleep 0.4
  for theme in "$@"; do
    for size in ${SIZES:-1280,900 390,844}; do
      profile=$(mktemp -d)
      # store the design in this fresh browser profile, then open the app
      run --user-data-dir="$profile" --virtual-time-budget=2000 --dump-dom "http://127.0.0.1:$port/set-theme/$theme"
      [ -n "$CARD_SET" ] && run --user-data-dir="$profile" --virtual-time-budget=2000 --dump-dom "http://127.0.0.1:$port/set-card-set/$theme/$CARD_SET"
      run --user-data-dir="$profile" --hide-scrollbars --window-size=$size --virtual-time-budget=6000 \
        --screenshot="$OUT/$scene-$theme${CARD_SET:+-$CARD_SET}-${size%%,*}.png" "http://127.0.0.1:$port/"
      rm -rf "$profile"
    done
  done
  kill $pid 2>/dev/null
done
echo "$(ls "$OUT" | wc -l) screenshots in $OUT"
