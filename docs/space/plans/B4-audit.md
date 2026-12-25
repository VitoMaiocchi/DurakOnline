# B4 after the audit: tracks A and B

Saved baseline: tag `space-arrival-v1` (plus renders and captures in `tools/space/raw/snapshots/arrival-v1/`).
Audit: `audit/REPORT.md` (kept out of git). B4 stays unticked until the owner has checked on laptop and phone.

## Files and order
- Track A: `tools/space/build.py` approach `compose()` (R1 seams, R22 soft patches, R21 last-picture coverage), then
  R19 halo in `web/js/space/landing.js`. Define blend widths in ground metres; keep the six hand-overs clean.
- Track B: `tools/space/blender.py`, `glove_pose.py`. Camera framing first (R13, R10, R14, R9 together), glove in
  parallel (max about 3 critic rounds, switch old/new), then weight/contact, ground shadows, frame spacing (R12:
  uneven spacing of the same 24 frames), surface quality; one final render pass after a critic accepts previews.
- Edits to `landing.js`, landing packing, picture version tags and commits: the main session only.
- Out of scope: track C (R3-R6, R15-R17), server, CSP, other designs.

## Finish
Fresh auditors judge new captures (landscape, portrait, Lite) against v1 per R-number; arrival test, run.sh, size
check; side-by-side sheets, a v2 snapshot next to v1, and a way to play both versions.

## Status
- [x] A: zoom pictures
- [x] B: glove
- [x] B: framing and motion
- [x] B: final render
- [x] Audit and comparison

## Added the same night (the owner: "all three"), separate files, own commits
- [x] B6 prep: model shortlist, references, `tools/space/camp.py` block-out, `plans/B6.md`
- [x] B7 motion test: `tools/space/sighting-test.html`, `plans/B7.md`
- [x] B5 settings (also fixes R15); for old/new comparison set "every lobby visit"

## Still open after the night
- R1: one straight detail edge in approach picture 5 (about 4.7 to 5.2 s): improved, not solved.
- R12: **worse by the numbers** (median change per picture 12 to 31, because the camera moves more). If it looks choppy,
  add pull-back pictures (there is room under 15 MB).
- Track C had no independent audit.
- R14: the lobby card still covers the flag (fully on upright phones): a layout choice.
- Glove fingertips look like plain grey beads; a fix needs a 75 minute re-render.
- Track C leftovers: R2, R7, R8, R18; not judged on a real phone.
