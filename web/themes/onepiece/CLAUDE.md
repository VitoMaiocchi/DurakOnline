# CLAUDE.md: the One Piece design

Handover notes for continuing work on the One Piece design. Read [`../CLAUDE.md`](../CLAUDE.md) (general rules for
designs) first, then this file, then the TODO section of [`ideas.md`](../../../ideas.md).
The full story of how everything was built is in [`tools/README.md`](../../../tools/README.md), Part 2.

## Where things stand (2026-12-06)

- **Branch `OnePieceTheme`**, based on `origin/transition-to-web-app` (commit `bb46731`), 16+ commits ahead.
  **Not pushed yet, no pull request yet.** The user pushes (Claude's shell has no SSH key); a PR into
  `transition-to-web-app` is planned. Before it: `git fetch && git rebase origin/transition-to-web-app`
  (another person changes `web/js/app.js` and `web/css/style.css` almost daily).
- **Done:** theme engine (folder designs, card sets), the One Piece look, the Trafalgar Law lobby, two complete decks
  (portraits and wanted posters), tools and docs. Played on a laptop with the real server; every card checked at 32 px.
- **Not done:** test on a real phone, sending the card folders to whoever runs the server, card polish, performance
  TODOs. All in [`ideas.md`](../../../ideas.md), section TODO.

## How the user likes to work

- **Ask before starting** anything bigger: explain the options with a recommendation, ask a few multiple-choice
  questions, then build. The user said "ask me questions to find out what I really want before starting" for new features.
- **Commit only when asked**, and **one commit per change** (the user asked for separate commits). Clear messages.
- **Show results:** screenshots / contact sheets of what changed, before and after, laptop and phone.
- Keep **`ideas.md`** up to date: TODO (active, minor fixes, half done) vs. Ideas (not started), finished items
  checked off with a short note and listed under Done.
- When the user wants to look at something: start the server in guest mode (below) and stop it when they say so.
- The user provides pictures in a **Windows folder** (ask for the exact path; under WSL it is
  `/mnt/c/Users/<name>/Pictures/Durak_Online_Theme/OnePiece/`):
  - `MainTheme/`: pictures for the portrait deck
  - `Wanted/`: wanted posters
  - `Logos/`: logos to redraw (Straw Hat, Heart Pirates)
  - `Backups/`: ignore

  The user may move or replace pictures there. Compare with the local copies (`cmp`) before rebuilding.

## Map of the design

| What | Where | In git? |
|---|---|---|
| Colours, fonts, labels, card sets, end pictures, default avatar | `web/themes/onepiece/theme.json` | yes |
| All styling (sea page, parchment panels, wooden table, Law lobby with ROOM sphere, Shambles, heartbeat) | `web/themes/onepiece/theme.css` | yes |
| The card back (loaded with every design for the Settings preview; the One Piece decks are only offered with this design) | `web/themes/onepiece/back.css` | yes |
| Original SVGs: card back, waves, avatar, wanted poster, king, heartbeat; **Straw Hat Jolly Roger** (logo + card back) and **Heart Pirates Jolly Roger** (lobby badge), both redrawn from the user's logos | `web/themes/onepiece/img/` | yes |
| **The Durak's wanted poster** on the end screen: Robin's wanted poster with her photo, name and bounty erased and the `durak_end.png` drawing in the frame (`img/wanted-durak.jpg`, `-mask.png`, `ink-mask.png`; made by `tools/card-art/onepiece/make_wanted_poster.py`) | `web/themes/onepiece/img/` | **yes, the user's choice** (see Decisions) |
| Heading font Pirata One (OFL) | `web/fonts/pirata-one.ttf`, licence in `web/fonts/licenses/` | yes |
| Built portrait deck (56 JPG) | `web/themes/onepiece/cards/` | **no** |
| Built wanted deck (56 JPG) | `web/themes/onepiece/cards-wanted/` | **no** |
| Which picture on which card (portraits) | `tools/card-art/onepiece/faces.json` | yes |
| Which poster on which card | `tools/card-art/onepiece/wanted.json` | yes |
| The pictures (copies from the Windows folder, lowercase names) | `tools/card-art/onepiece/pictures/*.jpg`, `pictures/wanted/*.jpg` | **no** |
| Cached cut-outs (rembg) | `tools/card-art/onepiece/pictures/.cutouts/` | **no** |
| Overview of the 12 face cards after each build | `tools/card-art/onepiece/overview.jpg`, `overview-wanted.jpg` | **no** |
| rembg environment (~800 MB) and model (~170 MB, `~/.u2net/`) | `tools/card-art/.venv/` | **no** |

Shared pieces built for this design but generic: `web/js/theme.js` (loader, card sets, fallbacks), `web/js/theme-init.js`,
`web/js/screen-marks.js`, small hooks in `app.js` / `protocol.js` / `style.css`, `tools/card-art/` (spec, build
script, preview), `tools/screenshots/` (mock server + screenshots).

## The decks

**Portraits** (default; `faces.json`, `"_settings": { "cutout": true, "model": "isnet-anime", "face_width": 0.5, "face_top": 0.22, "rank_moods": true, "rays": true }`)

| | ♥ | ♦ | ♠ | ♣ |
|---|---|---|---|---|
| King | Luffy | Shanks | Roger | Whitebeard |
| Queen | Hancock | Nami | Robin | Big Mom |
| Jack | Law | Ace | Zorro | Sanji |

- **All characters** are cut out with rembg and placed on a sky-and-sea background drawn by the script (`scene()`):
  one colour mood per rank (kings gold sunset, queens rose dusk, jacks blue night) with manga sun rays. The user
  picked this "for now"; other options are listed in `ideas.md` (Ideas, Pictures).
- **Kings and queens** are placed by a **face box** (`"face": [x0, y0, x1, y1]`, measured on a grid), so every face has the same size and height.
- **Close-ups** get a `scale` (Luffy 1.25, Shanks 1.1, Whitebeard 1.2, Robin 1.15; Hancock 0.7 to match Nami).
- **Jacks** show their **whole figure** (`"whole": true`); Zorro (`scale` 1.2) and Ace (`scale` 1.25, picture `Ace2.jpg`)
  are enlarged so all four heads have the same size (their pictures are wide, so the fit shrank them).
- **Clean-ups:** Roger's red background strip is removed with `erase_colour` (`[192, 21, 57]`), Big Mom's fire, Shanks'
  flag and the buildings behind Robin with `erase` boxes. Robin's light shirt, which rembg made see-through, is kept
  solid with a `keep` polygon.
- **Pictures replaced from `Backups/`** (Hancock, Robin, Whitebeard, Shanks, and Ace from `Ace2.jpg`). Hancock and Shanks were cropped out
  of bigger scenes with Pillow before the cut-out; the local copy in `pictures/` is the crop.

**Wanted posters** (`wanted.json`, `"mode": "poster"`, `"paper": [222, 200, 156]`, photo box `[0.1, 0.12, 0.9, 0.62]`)

| | ♥ | ♦ | ♠ | ♣ |
|---|---|---|---|---|
| King | Luffy | Shanks | Roger | Whitebeard |
| Queen | Hancock | Bonney | Robin | Big Mom |
| Jack | Law | Doflamingo | Zorro | Usopp |

- **Cast by role:** the four women are the queens.
- **Each poster** fills the card. Its paper is tinted to one colour and the photo keeps its colours. Rank and suit sit on a parchment tab in the corner.
- **Number cards, aces and trump cards** are the same as in the portrait deck.
- **Switching:** players pick the deck under **Settings → Cards** (the ⚙ button): "One Piece: Portraits" and "One Piece:
  Wanted posters", both with the One Piece back, offered only while One Piece is the design (`cardSets` in `theme.json`). A server without
  `cards-wanted/` leaves the wanted deck out.

## Commands

```
# portrait deck (needs rembg: tools/card-art/.venv)
tools/card-art/.venv/bin/python -W ignore tools/card-art/build_cards.py onepiece
# wanted deck (Pillow only)
python3 tools/card-art/build_cards.py onepiece wanted
# look at them: tools/card-art/onepiece/overview.jpg, or open in a browser:
#   tools/card-art/preview.html#onepiece   /   #onepiece-wanted   (Windows: \\wsl.localhost\<distro>\home\…)
# screenshots of every screen (mock server, no players needed)
tools/screenshots/shoot.sh /tmp/shots onepiece
CARD_SET=wanted SCENES="game" tools/screenshots/shoot.sh /tmp/shots onepiece
# real server, guest mode (no accounts, no Elo), already built in build/
cd build && env -u DURAK_SUPABASE_URL -u DURAK_SUPABASE_KEY -u DURAK_RANKED_RESULT_SECRET ./Server/DurakServer
```

- **After rebuilding cards, raise the version tag** in `theme.json` → `cardSets` (`?v=2` → `?v=3`) and commit it
  (the rule in [`tools/card-art/CLAUDE.md`](../../../tools/card-art/CLAUDE.md); the build script reminds you);
  without it, browsers show the old cards for up to a day (Hancock showed her old placeholder in a test run).
- **Restart the server** after rebuilding cards; it reads files only at start.
- **The phone test** under WSL needs a Windows port proxy (commands in `tools/README.md`, Part 1, section 8).
- **rapidjson** is already cloned in `Networking/rapidjson` at the pinned commit (`24b5e7a8…`). The first time,
  the clone was blocked by the permission check, and the user approved it later.

## Decisions (and why)

- **The Durak's wanted poster is in git** (2026-12-07), although it is made from a One Piece wanted poster
  (`Wanted/Robin.jpg`) and the general rule keeps such pictures out of the public repo. The user decided this
  explicitly. It is an exception for this one file, not a change of the rule: other posters and pictures still stay
  out of git.
- **Design per device**, like the built-in designs. A design the host picks for the whole room is only an idea.
- **The lobby** (the app calls it "room") is Trafalgar Law's Operating Room "ROOM", inside the One Piece design.
- **Cards built from parts**, classic suits with a One Piece look, characters only on J/Q/K.
- **Pictures collected from the web, kept out of git:** the repo is public. They reach the server as a zip of
  `cards/` and `cards-wanted/`, unpacked into the same place before the Docker build.
- **Cut-out on one shared background:** chosen over a sepia treatment, matching pictures only, or one source,
  because it keeps colours and fixes both background and size differences with the existing pictures.
- **Logos are redrawn as SVG** from the user's reference pictures (`Logos/`). The reference images are never copied
  into the repo. Laying the drawing over the reference made the proportions match.
- **Renamed files** when a picture changes (`heart-jolly.svg` → `heart-pirates.svg`, `jolly-roger.svg` → `straw-hat-jolly-roger.svg`):
  browsers kept showing the cached old picture.

## Next steps (details in `ideas.md`, TODO)

1. **Get it to the friends:** rebase, push (the user), PR with screenshots, send the two card folders.
2. **A real phone test**, ideally also an older Android phone.
3. **Card polish (portraits):**
   - Law: a picture with his whole figure (today cropped at the sides, it fades out there)
   - Big Mom: a calmer picture; Hancock: maybe a sharper one
4. **Performance:**
   - build cards at **300 × 436** (64% less memory on phones)
   - stop the endless lobby animation after a while
   - the sea background on its own layer
   - a warning when the card folders are missing on a server
   - maybe keep the redrawn logos out of git
5. **Half done:** the theme template (`web/themes/_template/` and a checker).
6. **Ideas, not started:**
   - card animations (recommended next big step)
   - One Piece effects, sound
   - a design for the whole room, uploading a design in the browser
   - WebP, easter eggs

## Pitfalls we hit (don't repeat them)

- **The whole screen is rebuilt** on every server message (`render()` in `app.js`), so CSS animations restart.
  Use the marks of `web/js/screen-marks.js` (`--since`, `--clock`).
- **`theme-init.js` must stay after `style.css`** in `index.html`, so the design's stylesheet comes later.
- **Measure picture positions on a grid.** Rough face boxes made Hancock and Big Mom far too big or too small.
  Measure small faces on a zoomed crop with a 2% grid.
- **rembg cut-outs:**
  - the general model erased clothes, and `birefnet` ran out of memory in WSL: use `isnet-anime`
  - splash art keeps its effects (Big Mom), and half see-through spots are made solid by the script
- **Square close-ups** end high on the card. Head-and-chest pictures on a plain background work best.
- **A close-up as a whole figure** (`"whole": true`) fills the window and fades at the sides. Making it smaller only
  shows the faded edges in mid-air: use a face box for close-ups, or get a full-figure picture.
- **rembg on an already transparent PNG** removed the top of Ace's hat. The script now skips rembg for such PNGs.
- **Erase boxes can cut hair:** check the card zoomed in after adding one. The overview is too small to judge.
- **In the mock server**, `'gameover'.startswith('game')` once picked the wrong scene. Scenes are now matched exactly.
- **Staging part of a file** for separate commits: filter `git diff -U1 <file>` by hunk and `git apply --cached --recount`.
