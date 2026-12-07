# One Piece Theme

A One Piece design for Durak Online: custom cards, a sea and ship board, a Trafalgar Law lobby ("ROOM"), and a
template so anyone can build a design from images. Design only: **no changes to the game logic**.
Target: the web client (`web/`) on `origin/transition-to-web-app`. Must work on laptop and phone.

**How to make a design, and how this one was made, step by step:** [`tools/README.md`](tools/README.md).

- [TODO](#todo): being worked on, small fixes, things that are half done (finished items are checked off and stay
  until the next clean-up; everything finished is also listed under Done)
- [Ideas](#ideas): not started yet
- [Done](#done) and [reference](#reference): decisions, ground rules, how the client works, the test checklist

*Last updated: 2026-12-06.*

---

## TODO

### Get it to the friends
- [ ] **Sync with the web app branch** before opening the PR: `git fetch && git rebase origin/transition-to-web-app`
  (your friend changes `app.js` and `style.css` often; the sooner it is merged, the fewer conflicts).
- [ ] **Push** the branch: `git push -u origin OnePieceTheme` (Claude's shell has no SSH key; push yourself).
- [ ] **Pull request** into `transition-to-web-app`, with screenshots (`tools/screenshots/shoot.sh`).
- [ ] **Send the card folders** to whoever runs the server: zip `web/themes/onepiece/cards/` and `cards-wanted/`,
  they unpack them in the same place and rebuild (`tools/README.md`, Part 1, section 7). They are not in git.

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
Recommended next big step: it makes the game feel alive in every design.

1. **Persistent layer:** a `#scene` element next to `#app` in `index.html` that `render()` never rebuilds,
   for ambient effects that must not restart on every move.
2. **Card motion (FLIP):** before `render()` replaces the screen, save where every card is on screen (by card id);
   afterwards animate each card from its old place to the new one with `element.animate()` (allowed by the CSP).
   Hand → table, a defence landing on top, deck → hand when drawing, table → away when a battle ends.
3. **Event detector:** compares the state before and after each `CARD_UPDATE` / `BATTLE_STATE_UPDATE`:
   card played, attack beaten, defender picked up, cards discarded, cards drawn, trump revealed, game over.
   Only in the client, no protocol change. Designs hook their effects onto these events.
4. **Settings:** always follow `prefers-reduced-motion`; an "Effects: on / reduced / off" switch next to the design picker.
5. **Performance:** animate only `transform` and `opacity`, no animated full-screen blur, 60 fps on a mid-range phone.

### One Piece effects (old Phase 6), needs the animations first
- **Ambient:** moving waves along the bottom, a waving Jolly Roger near the deck, drifting clouds (desktop only).
- **Events:** a splash or slash when a card is played, a "clash" flash when an attack is beaten, cards pulled in
  when the defender picks up, a trump reveal at the start.
- **Game over:** a wanted-poster moment for the Durak after the 4-second "Game over" pause; a crown or straw hat for
  everyone else.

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
- **AI-generated pictures** for the face cards, in one consistent style, instead of pictures from the web.
  Still possible with the existing script (cut-out + face box), and the result could go into the public repo if
  the pictures are your own.

### Easter eggs
- Straw Hat avatars for players with matching names (like the existing `AVATARS` map in `app.js`).
- A Gear 5 effect when someone beats an attack with a trump 2.

### Testing (later)
The core is done (`tools/test/`, see its README): static check, protocol contract, browser smoke tests,
C++ tests, GitHub Actions. Worth adding next, most useful first:
- **A real game end-to-end** (about 2–3 h for Claude): the real C++ server in guest mode, one headless browser
  and 2 server bots (`RoomEdit.ADD_BOT`, always ready) play a whole game; the browser plays a simple legal
  policy until the end screen. Then open the game's replay (loads the analysis worker) and run
  `tools/check-replays.mjs` on the recording. Catches what the mock server can't: client and server disagreeing
  about a message's fields, a game that gets stuck, the end screen and replays with real data, the rules
  engine drifting from the server.
- **JS unit tests** (about 1 h for a small set): `node --test` for the card ↔ number mapping and messages of
  `protocol.js` and a few rules of `engine.js` (beating, reflecting, who attacks next).
- **ESLint via `npx`** (about 30 min, no `package.json`): `no-use-before-define`, `no-undef`, unused variables,
  without running the code. Mostly overlaps with the smoke tests, but also covers code paths no scene reaches.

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
