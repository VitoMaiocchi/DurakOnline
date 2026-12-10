# One Piece Theme

A One Piece design for Durak Online: custom cards, a sea and ship board, a Trafalgar Law lobby ("ROOM"), and a
template so anyone can build a design from images. Design only: **no changes to the game logic**.
Target: the web client (`web/`) on `origin/transition-to-web-app`. Must work on laptop and phone.

**How to make a design, and how this one was made, step by step:** [`tools/README.md`](tools/README.md).

- [TODO](#todo): being worked on, small fixes, things that are half done (finished items are checked off and stay
  until the next clean-up; everything finished is also listed under Done)
- [Ideas](#ideas): not started yet
- [Done](#done) and [reference](#reference): decisions, ground rules, how the client works, the test checklist

*Last updated: 2026-12-07.*

---

## TODO

### Current work: Law creates the ROOM (lobby intro, laptop) ← start here tomorrow
**What it does.** The first time you enter a room in a browser tab, Trafalgar Law rises in at the bottom left with a
small ROOM sphere in his hand. The sphere flares, grows out of his hand into the big ROOM, and the lobby panel fades in
as it passes (about 2 s). After that Law and the ROOM keep breathing: chest, head and arm move a little, each slightly
later than the one before. Coming back from a game or reloading skips the intro. Phones (under 1000 × 600 px) and
servers without the pictures keep the old ROOM. Reduced motion: no movement.

**Where it is** (merged upstream with PR #4):
- Engine, usable by any design:
  - `theme.json` → `"decor"`, checked in `web/js/theme.js` (`cleanDecor`, `checkDecor`, `themeDecor`)
  - `web/js/screen-marks.js` → `.theme-decor > i.decor-<name>`, `.has-decor`, `.room-first` + `--first-since`
  - documented in `tools/README.md`, Part 1, section 3
- One Piece: `web/themes/onepiece/theme.json` (decor + needed files), and `theme.css` block "Law creates the ROOM"
  (`--law-*` / `--orb-*` geometry, intro and breathing keyframes).
- **Placeholder pictures** `web/themes/onepiece/img/law/{body,head,arm}.png`:
  - cut from an anime still, so they must **never be committed**
  - excluded only locally in `.git/info/exclude`
  - the script that makes them: `Pictures\Durak_Online_Theme\OnePiece\Law_Room_v2\make_layers.py`
  - reference pictures: `Pictures\Durak_Online_Theme\OnePiece\References\`

**Try it:** start the server, press Ctrl+Shift+R (browsers keep CSS and JS for a day), Settings → Design → One Piece, then open a
new room or a new tab. Frames without players: `tools/screenshots/frames.mjs` (see `tools/README.md`, section 8).

**Saved versions** (annotated git tags plus a picture folder in `Pictures\Durak_Online_Theme\OnePiece\`):

| Tag | What | Pictures |
|---|---|---|
| `law-room-v1` | first version, placeholder layers | `Law_Room_v1` |
| `law-room-v2` | fingertips painted, hole in the palm filled, canvas 1230 × 721 | `Law_Room_v2` |
| `law-room-v3` | + falls back to the old ROOM when the pictures are missing (= the commit) | `Law_Room_v3` |
| `law-room-v4` | + the intro starts from the beginning when the design loads late (invite links) | `Law_Room_v4` (same as v3) |

Compare: `git diff law-room-v3 law-room-v4 -- web/`, or frames of two versions on one sheet (`tools/screenshots/sheet.py`).
Restore: `git checkout law-room-v1 -- web/`, then copy that version's pictures to `web/themes/onepiece/img/law/`.

**Next steps, in order:**
1. [x] **Hardening** (2026-12-07, saved as `law-room-v4`):
   - [x] **Late theme load.** On a direct invite link the lobby can show before `theme.json` and the picture check
     are done; the intro then started as the old ROOM and switched to Law halfway. Now the intro starts again from
     the beginning when the decor appears within 1 s of entering the room (`web/js/screen-marks.js`,
     `LATE_DECOR_MS`); later than that it just continues.
   - [x] ~~Stale cached JS~~ and ~~a version tag for `theme.css`~~: **not needed.** The server sends `.js`, `.css`
     and `.json` with `Cache-Control: no-cache` (`Networking/src/network_server.cpp`, `mimeType`), so browsers
     always load them fresh. Only pictures and fonts are kept for a day (hence the `?v=` tags for cards).
2. [ ] **Your own Law** (replaces the placeholders):
   - **Layers:** transparent PNGs, **all on the same canvas**, about 2× the size shown (the placeholder canvas is
     1230 × 721, Law about 420–800 px wide on screen):
     - `body.png`: torso, coat, collar, the hand holding the sword
     - `head.png`: head with hat
     - `arm.png`: the outstretched arm with an **open hand** (the sphere starts above the palm)
     - optional: `eyes-closed.png` (blinking), `sword.png` (slight sway)
   - Leave a little room around the figure, so nothing is cut off at the canvas edge (that was the placeholder's
     problem).
   - Claude measures the hand, neck and shoulder points and updates `--law-*`, `--orb-*` and the transform-origins in
     `theme.css`.
   - **Decide then:** own art goes into git (remove the line in `.git/info/exclude`), or stays out like the cards
     (in the zip for Friend 2).
3. [ ] **Polish:**
   - blinking, sword and coat sway, a glow on the hand while casting
   - timing tuned together, each version compared with the saved ones
4. [ ] **Phone:** choose a version (hidden as now, a small Law at the bottom, or only the hand with the sphere), then
   test on a real phone.
5. [ ] **Ship:**
   - push
   - PR description: add the decor engine and the Law intro
   - instructions for Friend 2: Law pictures in the zip or in git
   - deploy and test

### Get it to the friends
- [x] **Sync with the web app branch** (2026-12-06: rebased onto `origin/transition-to-web-app` with replays).
- [x] **Push** the branch (you push; Claude's shell has no SSH key).
- [x] **Pull request** `OnePieceTheme` → `transition-to-web-app` is open; description written 2026-12-06.
- [x] **Card zip + instructions** for Friend 2: `Downloads\onepiece-cards.zip` and `onepiece-cards-INSTRUCTIONS.md`
  (unpack into `web/themes/onepiece/`, rebuild; `tools/README.md`, Part 1, section 7).
- [ ] **Friend 2 merges and deploys**, then a test game on the real server.
- [ ] **Later pushes:** the commits of 2026-12-07 (Law intro, tools, notes) are local; push them after the hardening.

### Testing
- [ ] **Real phone:** play a round from a phone (`http://<your-ip>:42069`). Under WSL the phone needs a Windows port
  proxy first; the commands are in `tools/README.md`, Part 1, section 8. So far the phone layout was only checked in
  headless Chrome. If possible also on an **older Android phone**: that is where card memory and animations would
  show problems first.
- [x] **Every card at 32 px** in `tools/card-art/preview.html`, for both decks (`cards/` and `cards-wanted/`).
  Done 2026-12-06: both decks opened with the preview's one-click buttons, rendered at phone pixel density (3×).
  All 56 files found, all 500 × 726; every rank and suit readable in the 32 px hand, also on the wanted deck's tabs.

### Card polish (main theme, portrait deck)
- [x] **Jacks show their whole figure** (2026-12-06): `"whole": true` in `faces.json` fits the whole cut-out into the
  card window instead of placing it by the face, so Law's sword, Ace's necklace and Zorro's swords are on the card.
- [x] **One background per rank** (2026-12-06): kings on a gold sunset, queens on a rose dusk, jacks on a blue night,
  each with manga sun rays in the sky ("A + B" of a sample sheet with five options). `"rank_moods": true` and
  `"rays": true` in `_settings` of `faces.json`; colours in `MOODS` in `build_cards.py`.
- [x] **New pictures from `Backups`** (2026-12-06): Hancock, Robin, Whitebeard, Shanks, Ace.
  - Hancock and Shanks were cropped out of bigger scenes before the cut-out
  - Robin's light shirt came out see-through: fixed with the new `keep` option, buildings removed with `erase`
  - Ace: first a transparent close-up (placed by his face), then replaced by `Ace2.jpg`, a waist-up figure on white,
    so he is a whole figure like the other jacks (`scale` 1.25; Zorro got 1.2 too, both were smaller than Law and Sanji)
- [ ] **Big Mom:** her splash art keeps glow and lightning around her after the cut-out. A calmer picture would help.
- [ ] **Law:** his picture is cropped at both sides and the waist, so as a whole figure he fills the window and fades
  out at the sides. A picture with his whole figure (head to at least the hips, nothing cut off) would match Zorro and
  Sanji. Hancock's new picture is an anime screenshot and a little soft; a sharper one would be better.

  For each new picture: put it in `MainTheme`, then measure its face box (or use `"whole": true`) and rebuild
  (`tools/card-art/onepiece/README.md`).

### New screens from upstream
- [ ] **One Piece look for the game analysis (replays, `web/js/replay.js`).** Added upstream after this design was
  made; it already shows the chosen card deck, but has no One Piece styling yet. Ideas: the move list as a ship's log on
  parchment, the replay table as the same deck as in the game, the controls as wooden or brass buttons. Check it at
  laptop and phone size, and that Classic, Cards and Light blue stay unchanged.

### Half done
- [ ] **Theme template (old Phase 7).** Done: the guide (`tools/README.md`, Part 1), the screenshot tools, the card
  tools, card sets. Still open:
  - `web/themes/_template/` with a documented `theme.json` and placeholder images
  - a checker for designs (`tools/check-theme.mjs` or Python): `theme.json` valid, all card files there with the right
    sizes, total size within budget, text contrast

### Performance, battery and updates (from the check on 2026-12-06)
Measured: portrait deck 2.0 MB, wanted deck 2.4 MB (default cards: 4.3 MB), the rest of the design ~75 KB,
server memory ~16 of 64 MB. Fine overall; these are the improvements worth making:
- [ ] **Smaller card images: 300 × 436 instead of 500 × 726.** Browsers unpack every card at full size (~1.45 MB of
  memory each, up to ~80 MB for a whole deck) although a card is never shown wider than 96 px (≈ 288 real pixels
  on a sharp phone screen). At 300 × 436: about 64% less memory and roughly half the file size, no visible difference.
  Change `W`/`H` in `build_cards.py`, the size check in `preview.html` and `SPEC.md` (the ratio stays the same).
- [x] **Version tag on the card pictures** (2026-12-06): `theme.json` → `cardSets` now uses `cards/{key}.jpg?v=2`.
  Browsers keep card images for a day; a test run showed Hancock's old placeholder until three refreshes. **After
  every card rebuild, raise `v=`** (2 → 3) in `theme.json` and commit it, so every browser loads the new cards at once.
  The server ignores everything after `?`; `theme.js` accepts only `?v=<letters, digits, dots, dashes>`.
- [ ] **Lobby animation stops after a while:** the ROOM sphere "breathes" endlessly while someone waits in the lobby.
  Cheap (graphics chip only), but it never stops; e.g. stop after a few breaths.
- [ ] **Sea background on its own layer:** `background-attachment: fixed` on the page makes desktop browsers redraw
  it while scrolling the home screen. Move it to a fixed layer (e.g. `body::before`) instead.
- [ ] **Warning when the card folders are missing:** the cards are not in git; a server built without them silently
  shows the default cards. A line in the deploy checklist and/or a warning when the server starts.
- [ ] **Logos out of git?** The two redrawn logos (Straw Hat and Heart Pirates Jolly Rogers) are in the public repo.
  Low risk, but they are symbols of a trademarked series; they could be kept out of git like the cards.

### Minor fixes
- [ ] **Phone sideways:** the game screen scrolls on phones in landscape (wider than 720 px but very short). This was
  there before the theme and is the same in every design; the One Piece design doesn't make it worse.

---

## Ideas

### Animations (old Phase 5): generic, for every design
**Done (2026-12-09, not committed yet):** `web/js/motion.js`. Cards fly hand/seat → table, table → defender or off the
table, deck → players in the server's draw order (first attacker, around the table, defender last), and the deal at the
start. Settings → Animations (on/off, off by default with reduce motion). What a player did stays on the seat while it
counts (server: `done` and `picked_up` in BATTLE_STATE_UPDATE), plus a short callout ("✓ Done", "Picks up!", "↪ Reflects").
Still open from the plan below: the persistent `#scene` layer for ambient effects, and hooks for designs on these events.

1. **Persistent layer:** a `#scene` element next to `#app` in `index.html` that `render()` never rebuilds,
   for ambient effects that must not restart on every move.
2. **Card motion (FLIP):** before `render()` replaces the screen, save where every card is on screen (by card id);
   afterwards animate each card from its old place to the new one with `element.animate()` (allowed by the CSP).
   Hand → table, a defence landing on top, deck → hand when drawing, table → away when a battle ends.
3. **Event detector:** compares the state before and after each `CARD_UPDATE` / `BATTLE_STATE_UPDATE`:
   card played, attack beaten, defender picked up, cards discarded, cards drawn, trump revealed, game over.
   Only in the client, no protocol change. Designs hook their effects onto these events.
4. **Settings:** always follow `prefers-reduced-motion`; an "Effects: on / reduced / off" switch in Settings, next to Design.
5. **Performance:** animate only `transform` and `opacity`, no animated full-screen blur, 60 fps on a mid-range phone.

### One Piece effects (old Phase 6), needs the animations first
- **Ambient:** moving waves along the bottom, a waving Jolly Roger near the deck, drifting clouds (desktop only).
- **Events:** a splash or slash when a card is played, a "clash" flash when an attack is beaten, cards pulled in
  when the defender picks up, a trump reveal at the start.
- **Game over:** a wanted-poster moment for the Durak after the 4-second "Game over" pause; a crown or straw hat for
  everyone else.

### Screen changes
- [x] **Change the Durak end screen** (2026-12-07, not committed yet). Everyone now sees a wanted poster of the Durak:
  Robin's poster from `Pictures\...\OnePiece\Wanted\Robin.jpg` with her photo, name and bounty erased, the
  `durak_end.png` drawing in the frame (bigger, cut off at the bottom). The name and the bounty are written on it by
  `web/js/end-poster.js`: the bounty is the Durak's Total rating, or 1200 for guests, bots, players who are not signed
  in, or when Durak Ranked can't be reached. Files: `img/wanted-durak.jpg` (+ `-mask.png`, `ink-mask.png`), CSS block
  "The Durak's wanted poster" in `theme.css`. The user chose to keep the poster in git.
  - [ ] Test the rating with real accounts (the mock server has none, so only the 1200 fallback was seen).
  - Drafts: `Pictures\...\OnePiece\Durak_Poster_Drafts\`; the empty poster is made by
    `tools/card-art/onepiece/make_wanted_poster.py`.
- **Change the layout of the players.** How the players are placed around the table in the game. Check it with 2 to 6
  players, at laptop and phone size.
  - **Spectator view: players in a circle around the boat.** When spectating (joined late or finished early), the
    players are shown in a line along the top today. Instead, place them in a circle around the boat, in playing
    order, so the circle shows who comes after whom.
  - **Later: a spectators' island** next to the boat, with everyone who is watching.
  - Some of this may only fit on laptop; on phones the table fills almost the whole screen.
- **Make trump cards stand out in your own hand** (One Piece only). Today they only get a thin yellow outline.
  Tried on 2026-12-07 and rejected: a small Gomu Gomu no Mi (`Pictures\...\OnePiece\Logos\gomugomunomi.jpg`) on each
  trump, at the picture's center, lower center, top edge, or the center of the visible part. Keep in mind:
  - on phones the cards overlap, so only the left strip with rank and suit is visible on most cards
  - anything on the picture covers the characters' faces
- **Rating changes as a Big News Morgans newspaper.** After a ranked game, show the changes in rating and in the
  rankings as a front page of the World Economy News Paper (Big News Morgans' paper): a headline about the Durak,
  everyone's rating change (+/−), and who moved up or down in the rankings. Needs the ratings after the game from
  Durak Ranked (like the bounty on the wanted poster, `web/js/end-poster.js`), so only for signed-in players.

### Sound and music (old Phase 8)
- Needs a small server change (file serving only, not game logic): `.mp3` / `.ogg` in `mimeType()` in
  `Networking/src/network_server.cpp`.
- Audio starts only after the first tap (browser rules), mute switch per device, short effects on the animation
  events, optional quiet music. Small files (the server's 64 MB limit is shared).

### Designs for everyone
- **Room-wide design:** the room host picks a design for everyone in the room; each player's own setting stays the
  default. Needs one extra field in `ROOM_UPDATE` (`message.hpp`, `message.cpp`, `msg_handler.cpp`, `protocol.js`):
  a protocol change, not a game logic change.
- **Upload a design in the browser:** pictures or a zip picked in the app, stored only on that device (IndexedDB).
  Pictures must be shown as `data:` URLs (the CSP blocks `blob:`), or the CSP has to be widened.
  Could be combined with the repo folders that exist now.
- **`.webp` support:** one line in `mimeType()`; card files 30–50% smaller.

### Pictures
- **Card backgrounds, maybe change later.** Today: a colour mood per rank plus sun rays (picked "for now"). Other
  options from the sample sheet: only the rank colours without rays, only rays on the blue sky, or an illustrated scene
  (cartoon clouds, an island, waves with foam; mostly hidden behind the figures, needs more work). Also possible: a
  faint crew Jolly Roger behind each character (more logos to redraw), or one painted background picture (not in git).
  Tuning is cheap: colours in `MOODS`, ray count and strength in `sun_rays()` in `build_cards.py`, then rebuild.
- **Game screen background.** Today: blue gradient with drawn waves, plain wooden table. A sample sheet (2026-12-06)
  with a sea-and-sky scene with a distant ship, a faint sea chart with a compass, a lawn deck, planks with nails and a
  rope rim, and a faint Jolly Roger on the table was rejected ("not satisfied"). Start again from something else.
- **A living character beside the table (laptop only at first).** *Started 2026-12-07 as the Law lobby intro, see TODO
  "Current work". The notes below are the original analysis; the decoration lives inside the rebuilt screen and uses
  the `--clock` / `--first-since` marks instead of a separate element.* The user makes the character (Blender, Krita, ...),
  delivered as **separate transparent PNG layers of the same size** (body, head, arms, eyelids, maybe hair or coat).
  Claude animates it with CSS: breathing (chest scales from the waist, head follows), blinking, a slight sway.
  - **Most performance-friendly option:** only `transform` and `opacity` (graphics card, almost no processor), 4–6
    layers, about 100–300 KB, slow loops with slightly different timings, still with reduced motion.
  - **Laptop only:** the image paths sit inside `@media (min-width: 1000px)`, so phones don't even download them.
    Mobile later: loosen the rule and find a place (the table fills almost the whole phone screen).
  - **Outside the rebuilt screen:** `render()` rebuilds the DOM on every message and would restart the animation, so
    `theme.js` adds one decoration element once, next to the app (generic, every design can use it).
  - **Alternatives, checked and heavier:** sprite sheets from Live2D, Spine or Blender (smoother deformation, but all
    frames in memory, 1–2 MB files); Live2D, Spine or Rive running live in the browser (JavaScript/WebGL every frame,
    extra library, Rive's `.riv` would need a server change). The server only serves PNG, JPG and SVG images.
  - **Copyright:** an own character can go into git; a recognisable One Piece character stays out, like the cards.
    Replacing a picture later needs a new file name or version tag (one-day browser cache).
- **AI-generated pictures** for the face cards, in one consistent style, instead of pictures from the web.
  Still possible with the existing script (cut-out + face box), and the result could go into the public repo if
  the pictures are your own.

### Easter eggs
- Straw Hat avatars for players with matching names (like the existing `AVATARS` map in `app.js`).
- A Gear 5 effect when someone beats an attack with a trump 2.

### Testing (later)
The core and a real game end to end are done (`tools/test/`, see its README). Worth adding next:
- **JS unit tests** (about 1 h for a small set): `node --test` for the card ↔ number mapping and messages of
  `protocol.js` and a few rules of `engine.js` (beating, reflecting, who attacks next).
- **ESLint via `npx`** (about 30 min, no `package.json`): `no-use-before-define`, `no-undef`, unused variables,
  without running the code. Mostly overlaps with the smoke tests, but also covers code paths no scene reaches.

### End-of-game fun facts, later
The fun facts on the end screen (`web/js/fun-facts.js`) only use what is cheap: counts from the recording, the luck
of the deal and the streaks in the room. Left for later:
- **Blunders, accuracy, great moves** ("Nami made 3 blunders", "Zoro played at 94% accuracy"): wait until the move
  grades (`web/js/analysis.js`) are reworked. They need the whole analysis: about 10 s on a PC, longer on phones.
- **Comebacks** ("Luffy was 85% likely to be the Durak after move 20 and still got out"): needs the Durak chance
  after every move (the review's graph), roughly 5–10× the work of the deal luck.
- **Ranked streaks across rooms and days** ("Zoro hasn't lost a ranked game in 7 games"): needs a new function in the
  Durak Ranked project that returns the current streak of every player of a game by user id. The web client can
  only read the signed-in player's own history (`rpc/my_game_history`).

---

## Done

Everything built on the branch `OnePieceTheme`; how and why: [`tools/README.md`](tools/README.md), Part 2.

- **Theme engine** (old Phase 1): designs as folders in `web/themes/`, `theme.json` + `theme.css`, image fallbacks,
  labels, animation marks, card sets. Built-in designs unchanged.
- **One Piece look** (old Phase 2): sea, wooden deck table, parchment panels, Pirata One headings, card back, wanted
  poster and crown for game over, Straw Hat Jolly Roger as logo and on the card back (redrawn from your logo).
- **Trafalgar Law lobby** (old Phase 3): Heart Pirates colours, "OPERATING ROOM" sign, ROOM sphere, Shambles, heartbeat,
  Heart Pirates Jolly Roger (redrawn from your logo), "ROOM!" button.
- **Cards** (old Phase 4): spec + preview page (`tools/card-art/`), build script, number cards, aces, trump cards.
  - Portrait deck: kings ♥ Luffy, ♦ Shanks, ♠ Roger, ♣ Whitebeard; queens ♥ Hancock, ♦ Nami, ♠ Robin, ♣ Big Mom;
    jacks ♥ Law, ♦ Ace, ♠ Zorro, ♣ Sanji. Cut out with rembg, one shared background; kings and queens placed by
    face boxes, jacks show their whole figure (`"whole": true`).
  - Wanted-poster deck: kings Luffy, Shanks, Roger, Whitebeard; queens Hancock, Bonney, Robin, Big Mom; jacks Law,
    Doflamingo, Zorro, Usopp. Paper tinted to one colour. Players switch under Settings → Cards; portraits are the default.
  - Pictures and built cards kept out of git; a server without them shows the default cards.
- **Tools and docs:**
  - `tools/README.md`: the guide for new designs and how this design was made
  - `tools/screenshots/`: mock server and screenshots of every screen, also per card set (`CARD_SET=wanted`)
  - `tools/card-art/`:
    - spec and build script (cut-outs, face boxes, whole figures, poster mode)
    - an `overview.jpg` of the 12 face cards after every build
    - `preview.html` with one-click buttons for the default cards and both One Piece decks
- **Decor engine** (2026-12-07): `theme.json` → `"decor"` adds empty elements to a screen for the design's CSS
  (left out when the pictures it `needs` are missing), and `.room-first` marks the first visit of a room.
  Used by the Law lobby intro (TODO "Current work").
- **Animation tools** (2026-12-07): `tools/screenshots/frames.mjs` (frames in real time), `inspect.mjs` (computed
  styles), `sheet.py` (frames or versions side by side).
- **Checked:**
  - played on the laptop with the real server in guest mode (no accounts, no Elo)
  - every card of both decks readable at 32 px

---

## Reference

### Decisions
- **Design per device**, like Classic / Cards / Light blue. A design the host picks for the room is an idea (above).
- **The lobby** (called "room" in the app) is Trafalgar Law's Operating Room ("ROOM"), inside the One Piece design.
- **Cards built from parts** by a script; classic suits with a One Piece look; characters only on the face cards.
- **Pictures from the web are kept out of git** (copyright; the repo is public). They reach the server separately.
- **Consistent pictures:** cut-out characters on one shared background, every face the same size and height;
  the jacks show their whole figure instead.
  Considered and not chosen: a shared sepia look, only matching pictures, one picture source.
- **Wanted-poster deck:** posters fill the card, index on a parchment tab, cast by role (the four women are the
  queens), number cards as in the portrait deck, same paper tone for all, portraits are the default deck.

### Ground rules
- **Design only.** No changes to the game logic (`Server/src/game.cpp`, `battle.cpp`, `card_manager.cpp`).
- **Laptop and phone.** Everything is tested at desktop width and at the phone layout (`max-width: 720px`).
- **The built-in designs stay pixel-identical.** Classic, Cards and Light blue must not change.
- **Keep merges painless.** `app.js` and `style.css` change often on `transition-to-web-app`: theme code goes into
  new files, only small hooks in the shared ones.

### How the client works (facts the plan is built on)

| Area | Where | What it means for designs |
|---|---|---|
| Designs | `web/js/theme.js`, `theme-init.js`, `web/themes/` | `<html data-theme="…">` + CSS variables; folder designs with `theme.json`, chosen per device. |
| Rendering | `render()` in `app.js` | Rebuilds the whole screen on **every** server message: CSS animations inside `#app` restart, unless they use the marks of `screen-marks.js`. |
| Phone layout | `@media (max-width: 720px)` | The game fits one screen; cards are 32–72 px wide. **Card art must read at 32 px.** |
| Server texts | `SEND_POPUP` | `"X pressed done."` is parsed by a regex in `app.js` (keep it working). |
| Static files | `Networking/src/network_server.cpp` | Loaded into memory at startup (restart to add files), 64 MB in total. Only `.png .jpg .jpeg .svg .woff2 .ttf .json .css .js`. |
| Security | CSP in `network_server.cpp` | Only files from the server itself: no external fonts or images, no `blob:` images. |
| Deployment | `Dockerfile` | `COPY web` deploys everything in `web/`, including git-ignored files that are present when building. |
| Tests | `Test/` | C++ only. For the web: screenshots (`tools/screenshots/`) and the checklist below. |

### Checklist for every change
- [ ] Classic, Cards and Light blue unchanged (screenshots before and after).
- [ ] Laptop (≥ 1280 px), tablet (~800 px), phone (360–430 px), phone sideways.
- [ ] Every screen: home tabs, player sheet, lobby, game (all roles), game-over pause, game over, Durak, toasts, banner, bubbles.
- [ ] Touch works (no hover-only features); keyboard focus visible; text contrast ≥ 4.5 : 1.
- [ ] `prefers-reduced-motion` works.
- [ ] No console errors and no CSP violations in the browser console.
- [ ] Total static files well below 64 MB.
- [ ] `git diff origin/transition-to-web-app -- Server/src/game.cpp Server/src/battle.cpp Server/src/card_manager.cpp` is empty.
