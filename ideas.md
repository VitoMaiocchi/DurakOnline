# One Piece Theme

A One Piece design for Durak Online: custom cards, a sea and ship board, a Trafalgar Law lobby ("ROOM"), and a
template so anyone can build a design from images. Design only: **no changes to the game logic**.
Target: the web client (`web/`) on `origin/transition-to-web-app`. Must work on laptop and phone.

**How to make a design, and how this one was made, step by step:** [`tools/README.md`](tools/README.md).

- [TODO](#todo): being worked on, small fixes, things that are half done
- [Ideas](#ideas): not started yet
- [Done](#done) and [reference](#reference): decisions, ground rules, how the client works, the test checklist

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
  headless Chrome.
- [ ] **Every card at 32 px** in `tools/card-art/preview.html`, for both decks (`cards/` and `cards-wanted/`).

### Card polish (main theme, portrait deck)
- [ ] **One background per rank:** a different uniform background for each rank, one for all jacks, one for all
  queens, one for all kings (today all 12 share the same sky and sea). Drawn by `build_cards.py` (`scene()`),
  chosen per rank.
- [ ] **Redo the queen pictures that look off:**
  - Hancock: her face is only ~60 px wide in the current picture and gets enlarged ~3×, so it looks soft.
  - Big Mom: her splash art keeps glow and lightning around her after the cut-out.
  - Check Nami and Robin next to them once the new pictures are in.
- [ ] **Whitebeard:** a picture from the chest up. His close-up ends at two thirds of the card window.

  For each new picture: put it in `MainTheme`, then measure its face box (or use `"whole": true`) and rebuild
  (`tools/card-art/onepiece/README.md`).

### Half done
- [ ] **Theme template (old Phase 7).** Done: the guide (`tools/README.md`, Part 1), the screenshot tools, the card
  tools, card sets. Still open:
  - `web/themes/_template/` with a documented `theme.json` and placeholder images
  - a checker for designs (`tools/check-theme.mjs` or Python): `theme.json` valid, all card files there with the right
    sizes, total size within budget, text contrast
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
- **AI-generated pictures** for the face cards, in one consistent style, instead of pictures from the web.
  Still possible with the existing script (cut-out + face box), and the result could go into the public repo if
  the pictures are your own.

### Easter eggs
- Straw Hat avatars for players with matching names (like the existing `AVATARS` map in `app.js`).
- A Gear 5 effect when someone beats an attack with a trump 2.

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
    Doflamingo, Zorro, Usopp. Paper tinted to one colour. Players switch under Design → Cards; portraits are the default.
  - Pictures and built cards kept out of git; a server without them shows the default cards.
- **Tools and docs:** `tools/README.md` (guide + how this design was made), `tools/screenshots/` (mock server and
  screenshots), card tools.
- **Played** on the laptop with the real server in guest mode (no accounts, no Elo).

---

## Reference

### Decisions
- **Design per device**, like Classic / Cards / Light blue. A design the host picks for the room is an idea (above).
- **The lobby** (called "room" in the app) is Trafalgar Law's Operating Room ("ROOM"), inside the One Piece design.
- **Cards built from parts** by a script; classic suits with a One Piece look; characters only on the face cards.
- **Pictures from the web are kept out of git** (copyright; the repo is public). They reach the server separately.
- **Consistent pictures:** cut-out characters on one shared background, every face the same size and height.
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
