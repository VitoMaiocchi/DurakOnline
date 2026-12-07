# CLAUDE.md: card pictures

**Rule: whenever card pictures change, raise the version tag in the design's `theme.json`.**

Browsers keep card images for a whole day and never ask the server whether they changed. Without a new tag,
players (and the user testing) keep seeing the old cards, e.g. a placeholder that was replaced hours ago.

This applies to any change to the built cards, by the user, by a friend or by Claude:

- rebuilding a deck (`build_cards.py <design> [set]`): the script prints a reminder at the end
- a new or replaced picture, a changed `faces.json` / `wanted.json`, a change to `build_cards.py` that changes how cards look
- hand-made card files copied into `web/themes/<design>/cards*/`

How:

1. In `web/themes/<design>/theme.json` → `cardSets`, find the deck that changed. For One Piece: `portraits` uses
   `cards/`, `wanted` uses `cards-wanted/`.
2. Raise `?v=` by one in both its `cards` and its `trump` path, e.g. `"cards/{key}.jpg?v=2"` → `"cards/{key}.jpg?v=3"`.
   Only `?v=` followed by letters, digits, dots or dashes is accepted (`web/js/theme.js`, `SAFE_PATH`).
3. Commit it with the card change (the tag is in git; the card files themselves are not), and remind the user that
   whoever runs the server needs the new card folders and a restart.

More about card pictures: [`SPEC.md`](SPEC.md), [`../README.md`](../README.md),
[`onepiece/README.md`](onepiece/README.md), and the design guides in [`../../web/themes/CLAUDE.md`](../../web/themes/CLAUDE.md).
