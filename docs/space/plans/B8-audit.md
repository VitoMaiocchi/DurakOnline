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
- No secrets in the branch's history, and no personal details in the space design's files now. **Older commits of the
  branch still hold some** (in `DECISIONS.md`, before they were removed): squash before the first push.

## Measured

Headless Chrome, cold cache, mock server without compression. MB = 1024 × 1024 bytes.

| What | Full | Lite | Limit |
| --- | --- | --- | --- |
| First visit to home, space files | 2.31 | 1.19 | 2.5 / 1.5 |
| Whole page, same visit | 3.38 | 2.26 | none |
| First room, home to walk, space files (added up from file sizes) | about 9.7 (laptop) | about 4.2 (upright) | none |
| Pictures decoded during the walk, with the lobby's still (worked out from their sizes) | about 86 | about 38 to 40 | 96 / 40 |
| Animations running in a real game after the walk | 0 | not run | |
| Space design served | 16.9 in all | | 17 |

Phones get Lite unless the player picks Full.

## Other designs: unchanged

60 screenshots (5 designs, 6 screens, laptop and phone), two runs each of the old and new code. All but three match
exactly; those three are animations caught at different moments (ASCII's background, the One Piece lobby).
Settings, opened in Classic and One Piece at both sizes: the same text, nothing of the space design.

## Findings

1. **Low: three picture groups missing from `CREDITS.md`** (`arrival/`, `walk/`, `landing/`). Fixed with this report.
2. **Low: the memory check does not see the walk as a whole.** `tools/test/space-assets.mjs` counts `arrival` and `walk`
   as separate screens, but the walk holds both, the game's ground and two composed pictures. It is within the limits
   today (table above) with little room on Lite.
3. **Low: 0.1 MB left of the 17 MB limit.** Any further picture needs something else to shrink. The head and card loops
   are already in `arrival/` (0.26 MB Full, 0.16 MB Lite) but nothing in the game plays them: use them or remove them.
   Removed on 2026-12-25: the space design now serves 16.4 MB.
4. **Info: the walk loads in the lobby** (its own pictures, the arrival's layers and the ground: about 2.7 MB Full,
   1.4 MB Lite) although the game may never start. That is the price of starting it without a wait; left as it is.

## Not measured here

Only a phone can answer these:

- **Battery.** Baseline (step 0.5, `DECISIONS.md`): 10 minutes of ASCII's moving home screen, no change in the percentage;
  the space home passed the same way (A9). Still to do: a longer game in Classic and in Space.
- **Frame rate and graphics chip.** The laptop baseline of step 0.1 (31 to 49 fps on still Classic screens) says little,
  as Chrome draws few frames there, and headless Chrome cannot time the graphics chip. No GPU timings were taken. The
  game screen draws nothing by itself; the owner saw the landing and walk as fine, apart from a slightly laggy flag
  planting.
