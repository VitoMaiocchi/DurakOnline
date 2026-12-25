# CLAUDE.md: making a design (theme) for Durak Online

Instructions for Claude (and the person working with it) when creating or changing a **design**: colours, fonts,
table, card faces, card back, lobby, pictures, labels. For a specific design, also read its own `CLAUDE.md`
(e.g. [`onepiece/CLAUDE.md`](onepiece/CLAUDE.md)).

**This file is not served to players:** the game server only delivers the file types on its list, and `.md` isn't one.

## Scope: design only

- A design **never changes the game**. Do not touch `Server/`, `Networking/` or the game rules.
  Check before every commit: `git diff origin/transition-to-web-app -- Server Networking` must be empty.
  (One exception people may ask for: adding a file type to the server's list, e.g. audio. That is a file-serving
  change, not game logic; say so and ask first.)
- Work happens in `web/themes/<id>/`, `web/fonts/`, `tools/` and, only for small hooks, `web/js/` and `web/css/style.css`.
- `web/js/app.js` and `web/css/style.css` are changed often by other people. Keep changes there to a few lines
  (hooks), put everything else into new files. Fewer merge conflicts.
- The three built-in designs (Classic, Cards, Light blue) must look exactly the same afterwards.

## Read these first

| File | Why |
|---|---|
| [`tools/README.md`](../../tools/README.md) | **The guide.** Part 1: how designs work, every option, tools, what to look out for, testing. Part 2: a complete worked example (One Piece). |
| [`web/js/theme.js`](../js/theme.js) (comment at the top) | The format of `theme.json`, card sets, how images and labels are resolved, fallbacks. |
| [`web/themes/index.json`](index.json) | The list of folder designs shown in the picker. |
| [`onepiece/theme.json`](onepiece/theme.json), [`onepiece/theme.css`](onepiece/theme.css) | A complete design to copy patterns from (parchment panels on a dark page, lobby animations, card back). |
| [`web/css/style.css`](../css/style.css) (variables at the top, phone rules `@media (max-width: 720px)`) | Every CSS variable a design can set, and the phone layout that must not get taller. |
| [`web/js/screen-marks.js`](../js/screen-marks.js) | Animation marks that survive the screen being rebuilt on every server message. |
| [`tools/card-art/CLAUDE.md`](../../tools/card-art/CLAUDE.md) | **The version-tag rule:** after any change to card pictures, raise `?v=` in `theme.json`. |
| [`tools/card-art/SPEC.md`](../../tools/card-art/SPEC.md) | Rules for card images: 500 × 726, corner index in x 8–80 / y 8–230, readable at 32 px, budget. |
| [`tools/card-art/build_cards.py`](../../tools/card-art/build_cards.py) (docstring) | Builds whole decks from parts: frame, index, suit symbols, pictures (cut-out, face box, whole figure, poster mode). |
| [`tools/card-art/onepiece/README.md`](../../tools/card-art/onepiece/README.md) | Step-by-step how-to for the pictures of a deck; every `faces.json` option. |
| [`ideas.md`](../../ideas.md) | Open TODOs and ideas of the current design work; reference facts about the client. |

## Questions to ask before starting

Ask these (multiple choice with a recommendation works well) and write the answers down, e.g. in `ideas.md`.
Don't start building until the big ones are answered.

**The concept**
1. What is the design about? Mood, colours, a reference (series, game, place)? Any pictures or logos to use?
2. Which screens should change: only colours, or also the table, card back, card faces, lobby, game over, logo?
3. Special touches for single screens (like the One Piece lobby as Law's "ROOM")? Which labels should change
   ("I'm ready", "Durak", …)? Server texts can't be changed.

**The cards**

4. New card faces at all? If yes:
   - **How are they made?** Built from parts by `build_cards.py` (recommended: consistent, readable index), each card
     made by hand, or finished pictures as whole cards (poster mode).
   - **Who goes on which card?** Classic suits with characters only on J/Q/K, or something else?
   - **Where do the pictures come from?** The user's own art, AI-generated, or collected from the web.
     This decides question 5.
5. **Can the art go into the public repository?** Only if the user made it or may share it. Otherwise keep it
   out of git (see below). Ask the user, don't assume.
6. More than one deck (card sets the player can switch between)? Which one is the default?

**Practical**

7. Who runs the server the players use, and how will the files that aren't in git get there?
8. How important are phones? (They should always work; the question is how much polish.)
9. Animations? Keep them small until the generic animation layer exists (see `ideas.md`).
10. Where are the user's pictures? On Windows with WSL they are usually under `/mnt/c/Users/<name>/…`:
    ask for the folder, then copy pictures into the git-ignored folders, never link to the originals.

**Questions the user should think about** (tell them early): Will friends see it too (per device, everyone picks
their own)? Is it OK if the design falls back to default cards on a server without the card files? Do they want
separate commits per change?

## Building a design in secret

Mark its entry in `web/themes/index.json` with `"hidden": true`: it stays out of Settings → Design unless the address
has `?preview=<id>` (or the device already uses it), so it can be merged before it is finished. Remove the flag to
release it. The smoke test still checks it like any other design.

## Hard rules (things that break otherwise)

- **CSS:** every selector in `theme.css` starts with `:root[data-theme='<id>']`. `url()` is relative to the design folder.
  The card back is the exception: it goes in `back.css` with the selectors of `onepiece/back.css` (Settings → Cards
  shows it in the deck previews; a design's decks are only offered while that design is chosen).
- **`theme.json` → `vars`:** colours, fonts, sizes only. **No `url()`** (it would resolve against the page); images go in `theme.css`.
- **Security policy (CSP):** only files from the server itself. No Google Fonts links, no images from other websites,
  no inline `<style>` or `<script>`. Fonts: download the file (OFL licence) into `web/fonts/`, licence into `web/fonts/licenses/`.
- **File types the server serves:** `.png .jpg .jpeg .svg .woff2 .ttf .json .css .js` (+ html, txt, ico, webmanifest).
  **No `.webp`, no audio.** Anything else is silently not delivered.
- **64 MB** for all served files together (the server stops loading there); today ~26 MB are used (2026-12-18), shared by every design.
- **Phone game screen** (≤ 720 px) fits exactly one screen: never add height there (use `box-shadow: inset` instead of borders).
- **Cards must read at 32 px wide.** Rank + suit inside the index box. Check with `tools/card-art/preview.html`.
- **An SVG used as a CSS background can't load other files**; layer images in CSS instead.
- **Restart the server** after adding/changing files (it reads them only at start). Browsers keep images for a day:
  after changing a picture, raise its **version tag** in `theme.json` (`"cards/{key}.jpg?v=3"`) or give it a **new file
  name**; Ctrl + Shift + R only fixes your own browser.
- **Copyright:** pictures from the web, screenshots, fan art, posters never go into the public repo. Use the
  git-ignored folders (`tools/card-art/*/pictures/`, `web/themes/*/cards*/`, `tools/card-art/*/overview*.jpg`).
  Run `git status` before every commit and make sure no such file is staged. A file once pushed stays in the history.

## How to work

1. Read the files above, ask the questions, write a short plan (a planning skill such as `/feature-plan` helps, if
   available), and get a yes before building.
2. **Baseline screenshots** of the built-in designs before changing anything shared:
   `tools/screenshots/shoot.sh /tmp/before classic cards blue`
3. Build in small steps; after each: screenshots of the new design at laptop and phone size
   (`tools/screenshots/shoot.sh /tmp/shots <id>`, add `SIZES="390,844 844,390"` for phone and phone sideways),
   and compare the built-in designs pixel by pixel with Pillow (`ImageChops.difference(...).getbbox()`).
4. Cards: `python3 tools/card-art/build_cards.py <id> [set]`, then look at `tools/card-art/<id>/overview.jpg` and
   `tools/card-art/preview.html` (add the deck to its `DECKS` list).
5. Let the user play it: the real server in guest mode (no accounts, no Elo):
   `cd build && env -u DURAK_SUPABASE_URL -u DURAK_SUPABASE_KEY ./Server/DurakServer`, three browser tabs.
   Building the server first: `tools/README.md`, Part 1, section 8.
6. Update `ideas.md` (TODO / Ideas / Done) and the docs; commit only when the user asks.

## Tips that saved time

- **Show, don't describe.** Render what you made (headless Chrome screenshots, Pillow contact sheets) and look at it
  before reporting. Most problems were found that way: unreadable text on the wrong background, a button that
  disappeared on the dark page, a cached old picture.
- **Measure, don't guess.** Draw a 10% grid (or 2% on a zoomed crop) over a picture with Pillow to read positions,
  e.g. face boxes. Rough guesses made faces far too big or too small.
- **Redrawing a logo** as SVG from a reference picture: draw in the reference's own coordinates, then lay your drawing
  semi-transparently over the reference and fix the differences. Don't copy the reference into the repo.
- **Pictures from different sources never match by themselves:** different backgrounds and framing. Options that
  worked: cut out with rembg (`isnet-anime` model for anime/cartoons; `birefnet` ran out of memory in WSL) on one
  shared background, placed by face box or whole figure; or a uniform colour treatment. Best input: head and chest,
  plain background, face not tiny.
- **Finished posters / cards:** poster mode tints all papers to one colour and crops to the card shape.
- **Everything optional falls back:** a design with only colours works; missing card files show the default cards.
  Use that to build step by step.
- **Separate commits per change** are easy to review. When one file holds two changes, stage hunks with
  `git apply --cached` on a filtered `git diff` (interactive `git add -p` is not available to Claude).
- **Things Claude often can't do here:** push over SSH (no key in its shell: the user runs `! git push`), and some
  network or clone commands may be blocked by the permission check. Ask the user to run them.
