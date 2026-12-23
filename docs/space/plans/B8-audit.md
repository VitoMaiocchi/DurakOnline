# B8 audit: the space design (web client)

2026-12-23, branch `space-theme` at `a66ba69`, compared with where it left `transition-to-web-app` (`93c6240`). The game
server, its rules and its messages are unchanged, so cheating and server security are outside this audit. `gitleaks`
and `semgrep` are not installed here: the security sweep was done by searching and reading.

## Verdict

No security problem found. Downloads are within the limits set for them, and nothing keeps drawing during play. Two
limits are nearly full (served size, decoded memory on Lite), and battery and frame rate still need a phone.

## Security: pass

- `Server/`, `Networking/`, `deploy/` and the CSP are unchanged.
- The new code adds no `innerHTML`, `eval` or outside address; it fetches only its own files.
- Stored values are read with a fixed list of choices or inside `try`; a broken value means the default. The seen-rooms
  list is kept out of bug reports.
- Font preloads from `theme.json` or the cache must match `/fonts/<name>.woff2`.
- `?debug=1` (in shared code) only shows a count of CSP violations.
- No secrets in the branch's history; no names or device details in the files searched.

## Measured

Headless Chrome, cold cache, mock server without compression. MB = 1024 × 1024 bytes.

| What | Full | Lite | Limit |
| --- | --- | --- | --- |
| First visit to home, space files | 2.31 | 1.19 | 2.5 / 1.5 |
| Whole page, same visit | 3.38 | 2.26 | none |
| First room, home to walk, space files (added up from file sizes) | about 9.7 (laptop) | about 4.2 (upright) | none |
| Pictures decoded during the walk (worked out from their sizes) | about 82 | about 36 | 96 / 40 |
| Animations running in the game screen | 0 | 0 | |
| Space design served | 16.9 in all | | 17 |

Phones get Lite unless the player picks Full.

## Other designs: unchanged

60 screenshots (5 designs, 6 screens, laptop and phone), two runs each of the old and new code. All but three match
exactly; those three are animations caught at different moments (ASCII's background, the One Piece lobby).

## Findings

1. **Low: two picture groups missing from `CREDITS.md`** (`arrival/`, `walk/`). Own work. Fixed with this report.
2. **Low: the memory check does not see the walk as a whole.** `tools/test/space-assets.mjs` counts `arrival` and `walk`
   as separate screens, but the walk holds both, the game's ground and two composed pictures. It is within the limits
   today (table above) with little room on Lite.
3. **Low: 0.1 MB left of the 17 MB limit.** Any further picture needs something else to shrink. The head and card loops
   are already in `arrival/` but nothing in the game plays them: either use them or remove them.
4. **Info: the walk's pictures load in the lobby** (1.4 MB Full, 0.6 MB Lite) although the game may never start. That is
   the price of starting it without a wait; left as it is.

## Not measured here

Frame rate and battery on a real phone. The owner reported the landing and the walk as fine, apart from a slightly
laggy flag planting.
