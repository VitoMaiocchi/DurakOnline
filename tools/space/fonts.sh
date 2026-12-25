#!/bin/bash
# Builds the space design's fonts into web/fonts/ (docs/space/ROADMAP.md, step A2). Needs npm, pyftsubset and brotli
# (pip install --user fonttools brotli). All three fonts are SIL OFL 1.1; licences in web/fonts/licenses/.
#   orbitron-var.woff2               Orbitron, weights 400-900 (headings, logo, buttons)
#   jetbrains-mono-var.woff2         JetBrains Mono, weights 100-800, without its code ligatures (everything else)
#   noto-sans-symbols-2-suits.woff2  the card suits and the ticks ✓ ✕ ✗, which neither font has
# Cut to Latin + Latin-1 (umlauts) + the punctuation and arrows the client uses.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
cd "$WORK"
npm pack --silent @fontsource-variable/orbitron@5.3.1 @fontsource-variable/jetbrains-mono@5.3.1 @fontsource/noto-sans-symbols-2@5.3.1 >/dev/null
for f in *.tgz; do mkdir "${f%.tgz}"; tar xzf "$f" -C "${f%.tgz}"; done
LATIN="U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+2013-2014,U+2018-201E,U+2022,U+2026,U+2039-203A,U+20AC,U+2122,U+2190-2193,U+2212"
OUT=$REPO/web/fonts
pyftsubset fontsource-variable-orbitron-*/package/files/orbitron-latin-wght-normal.woff2 \
  --unicodes="$LATIN" --layout-features=kern --flavor=woff2 --output-file="$OUT/orbitron-var.woff2"
pyftsubset fontsource-variable-jetbrains-mono-*/package/files/jetbrains-mono-latin-wght-normal.woff2 \
  --unicodes="$LATIN" --layout-features=kern --flavor=woff2 --output-file="$OUT/jetbrains-mono-var.woff2"
pyftsubset fontsource-noto-sans-symbols-2-*/package/files/noto-sans-symbols-2-symbols-400-normal.woff2 \
  --unicodes="U+2660-2667,U+2713,U+2715,U+2717" --flavor=woff2 --output-file="$OUT/noto-sans-symbols-2-suits.woff2"
ls -l "$OUT"/orbitron-var.woff2 "$OUT"/jetbrains-mono-var.woff2 "$OUT"/noto-sans-symbols-2-suits.woff2
