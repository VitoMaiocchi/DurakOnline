# One Piece Theme – Open Ideas

Options and plan for the One Piece theme. Design only: **no changes to game logic**.
Target: the web client (`web/`) on `origin/transition-to-web-app`. Must work on laptop and phone.

**How to make a design, and how this one was made, step by step:** [`tools/README.md`](tools/README.md).

## Already decided

- **Theme scope:** per device, like the existing Classic / Cards / Light blue themes.
- **Law room:** inside the One Piece theme, the lobby (called "room" in the app) is themed after Trafalgar Law's Operating Room ("ROOM").
- **Artwork source (2026-12-06):** cards built from parts by a script; classic suits with a One Piece look; characters
  only on the face cards; pictures collected from the web, **kept out of git** (copyright, the repo is public).
- **Consistent pictures:** characters cut out with rembg and placed on one shared sky-and-sea background, every face the
  same size and height ("face boxes"). Considered and not chosen: a shared sepia look, only matching pictures, one source.

## Theme scope: later to-do

- [ ] **Room-wide theme:** the room host picks a theme and everyone in the room sees it. Each player's own device setting stays the default; the host can optionally override it for the room.
  - Needs one extra field in `ROOM_UPDATE` (a protocol change, game logic untouched).

## Making your own theme (template system)

How other people could add their own themes:

- [ ] **Folder in the repo:** `web/themes/<name>/theme.json` plus images (card faces, card back, board, lobby background, avatars, icons). Redeploy and it shows up in the design picker for everyone.
  - Simple and safe, and works with the strict CSP (`'self'` only).
  - Note: the server loads static files into memory at startup (restart needed), has a 64 MB cap, and only serves png/jpg/svg/woff2/ttf/json.
- [ ] **Upload in the browser:** players pick images or a zip inside the app. Stored only on their device (IndexedDB), so only they see it. No server changes.
- [ ] **Both:** repo themes for everyone plus local uploads for personal themes.

## Artwork source (decided)

- [x] **Composited from parts:** a script builds all cards from a frame, suit icons, character pictures for the face cards. ✅ chosen
- [ ] ~~Full custom per card~~
- [ ] ~~AI-generated~~ (still an option for the pictures themselves, not for whole cards)

## Animations and polish

- [ ] **Card motion:** cards slide and flip between hand, table and deck, and get swept away when a battle ends.
  - Note: `render()` rebuilds the whole screen on every server message, so this needs a FLIP layer (remember positions, then animate the difference).
- [ ] **Animated board:** sea and waves, a waving Jolly Roger, drifting clouds.
- [ ] **Event effects:** the Law "ROOM" sphere when a card is played, a wanted poster for the Durak at game end, a trump reveal moment.
- [ ] **Sound and music:** sound effects and background music.
  - Note: the server's MIME list has no audio types yet (mp3/ogg would need to be added).

All animations must respect `prefers-reduced-motion`.

---

## Roadmap

A One Piece theme for Durak Online: custom cards, a sea and ship board, a Trafalgar Law lobby ("ROOM"),
animations, and a template system so anyone can build a theme from images.

**Ground rules**
- **Design only.** No changes to the game logic (`Server/src/game.cpp`, `battle.cpp`, `card_manager.cpp`).
- **Laptop and phone.** Every phase is tested at desktop width and at the phone layout (`max-width: 720px`).
- **The existing themes stay pixel-identical.** Classic, Cards and Light blue must not change.
- **Keep merges painless.** `app.js` and `style.css` change often on `transition-to-web-app`. Put theme code in
  **new files** and add only small hooks to the shared ones.

Open decisions are tracked in the sections above. Each phase below says which decision it needs.

---

### How the client works today (facts the plan is built on)

| Area | Where | What it means for theming |
|---|---|---|
| Themes | `web/js/theme.js`, `web/js/theme-init.js`, `web/css/style.css` | `<html data-theme="…">` + CSS variables, chosen per device (`localStorage durak.theme`). The theme ids are duplicated in `theme-init.js`. |
| Theme picker | `themePicker()` in `app.js` | Grid hard-coded to 3 columns; swatches are hard-coded CSS classes (`.swatch-classic`, …). |
| Card images | `cardImage()` / `trumpImage()` in `protocol.js` | Fixed paths `/assets/cards/{rank}_of_{suit}.png`, 500×726. 52 faces + 4 `trump_of_*` cards. |
| Card back | `.card-back` in `style.css` | Pure CSS stripes (`--back-a`, `--back-b`), shows the draw-pile count as text. |
| Board / table | `.table` in `style.css` | Radial gradient from `--table` / `--table-deep`. No image. |
| Avatars | `AVATARS` + `avatarFor()` in `app.js` | Name → image map, fallback `durak.png`. |
| Role icons | `ROLE_ICON` in `app.js` | `/assets/icons/attack.png`, `defend.png`, `watch.png`. |
| Game over | `buildGameOver()` in `app.js` | `durak_end.png` / `king_end.png`. |
| Logo | `logo()` in `app.js` | `ДУРАК` text (classic) or ♠ brand mark (other themes). |
| Rendering | `render()` in `app.js` | Rebuilds the whole screen with `replaceChildren` on **every** server message. CSS animations inside `#app` restart on every move. |
| Phone layout | `@media (max-width: 720px)` | The game fits one screen: `--card-w` = 32–72 px, from the screen height. **Card art must read at 32 px wide.** |
| Server texts | `SEND_POPUP` | `"X pressed done."` is parsed by a regex in `app.js` (keep it working). |
| Static files | `Networking/src/network_server.cpp` | Loaded into memory at startup (restart to add files). 64 MB cap in total (~9 MB used). Only `.png .jpg .svg .woff2 .ttf .json .css .js` are served: no `.webp`, `.mp3` or `.ogg`. |
| Security | CSP in `network_server.cpp` | `default-src 'self'`, `img-src 'self' data:`. No external fonts or images; no `blob:` images. `el.style.setProperty` is fine; inline `<style>` is not. |
| Deployment | `Dockerfile` | `COPY web` deploys everything in `web/`, so **theme folders go in `web/themes/`** and need no Dockerfile change. |
| Tests | `Test/` | C++ only. There are no web tests, so each phase ends with a manual checklist. |

---

### Phase 0 – Groundwork ✅ (mostly done)

- [x] `OnePieceTheme` branch based on `origin/transition-to-web-app`.
- [x] Run locally (README "Play locally"): open 3 tabs at `http://localhost:42069`. Played on the laptop 2026-12-06, looks fine.
- [ ] On a real phone: `http://<your-ip>:42069` (under WSL the phone needs a Windows port proxy: `netsh interface portproxy add v4tov4 listenport=42069 listenaddress=0.0.0.0 connectport=42069 connectaddress=<WSL ip>` plus a firewall rule).
- [x] **Baseline screenshots** of every screen in all 3 themes, at desktop and phone width (done 2026-12-06 with headless Chrome and a mock server; still worth a check on a real phone):
  - home with the Play / History / Rankings / Friends / Profile tabs
  - player sheet dialog
  - lobby
  - game: attacker, defender, watcher; with selected cards; with a full table; at game end ("Game over" pause)
  - game over and Durak screens
  - toasts, the reconnect banner, chat bubbles

  These are the reference that Phase 1 must not change.
- [ ] Before each phase, sync with the web app branch: `git fetch && git rebase origin/transition-to-web-app`.

### Phase 1 – Theme engine (refactor, nothing visible changes) ✅ done 2026-12-06

Built as planned: `web/js/theme.js` (registry, loader, `themeAsset()`, `t()`, image fallback), `web/js/theme-init.js`
(cached folder theme before the first paint), `web/js/screen-marks.js` (animation marks that survive `render()`),
`web/themes/index.json`. The built-in themes stay in `theme.js` and `style.css`; `index.json` lists only folder themes.
Checked: classic, cards and blue are pixel-identical to before, except the design picker, which now has a 4th option.


Goal: a theme can replace any image and any colour without touching `app.js` again.

1. **Theme registry.** `web/themes/index.json` lists the themes. Each theme has `web/themes/<id>/theme.json`.
   The built-in themes (classic, cards, blue) are registered the same way, with no images: they keep today's defaults.
2. **Asset resolver.** A new `web/js/theme-assets.js` provides `card(card)`, `trump(suit)`, `back()`, `roleIcon(role)`,
   `avatar(name, seat)`, `endImage(isDurak)` and `logo()`. Each returns the theme's image or falls back to today's
   `/assets/...` file. `protocol.js` and `app.js` call these instead of building paths.
3. **CSS hooks:**
   - variables for images: `--board-image`, `--page-image`, `--lobby-image`, `--card-back-image`
   - the card back uses `background-image` when the theme sets one, otherwise the stripes as today
   - stable class names to target (`.screen.lobby`, `.screen.game`, `.table`, `.deck`, `.slot`, `.hand`; most exist already)
4. **Theme picker:** a grid with `auto-fit` so it takes any number of themes. Swatch colours come from `theme.json`
   instead of hard-coded classes.
5. **`theme-init.js`:** it can't fetch before the first paint. It also stores the chosen theme's colour in `localStorage`, so the
   first paint stays flicker-free for themes that aren't built in. An unknown or deleted theme falls back to classic.
6. **Text overrides (optional):** `theme.json` can rename a few labels (e.g. "I'm ready", "Pick up", "Durak").
   Server texts are never changed, so the `"pressed done."` parsing keeps working.

**Done when:** the Phase 0 screenshots are unchanged, and a test theme that only contains `cards/` shows its cards
everywhere: hand, table, trump card and the trump card once the pile is empty.

### Phase 2 – One Piece theme v1 (placeholders) ✅ done 2026-12-06

`web/themes/onepiece/` (theme.json, theme.css, original placeholder SVGs in img/), heading font Pirata One (`web/fonts/pirata-one.ttf`, OFL).
Card faces are still the default ones (Phase 4). Landscape phones still scroll on the game screen, as in every design.


Goal: the full theme without final art, so layout, colours and phone fit are settled before the art is made.

- **Palette:** deep sea blue, Straw Hat red, gold and parchment. Contrast ≥ 4.5:1 for text, including on the table.
- **Fonts:** self-hosted `.woff2` with an OFL licence in `web/fonts/licenses/` (e.g. a pirate-style display font for
  headings plus a readable body font). No official One Piece logo font.
- **Board:** an ocean page background and a ship-deck table (wood planks) with a rope or wood border.
  Use CSS or SVG first: small, sharp at every size, nothing to download.
- **Placeholders:** card back (a simple Jolly Roger made in SVG), parchment panels, wanted-poster frame for game over.
- **Covers every screen:** home and tabs, the rating chart (`--chart-bg`, `--peak`), the player sheet,
  lobby (until Phase 3), game, game over, toasts, banner, chat bubbles.
- **Phone:** the phone game layout must still fit one screen. Add no vertical decoration there, and keep background images light.
- **Also check:** phone in landscape (wider than 720 px but very short). This is an existing gap in the layout; at least make sure the theme doesn't make it worse.

**Done when:** the whole game is playable in the One Piece theme on a laptop and a phone, and every screen is themed.

### Phase 3 – Trafalgar Law lobby ("ROOM") ✅ done 2026-12-06

Heart Pirates colours, "OPERATING ROOM" sign, ROOM sphere (spreads out on entering, then breathes), Shambles swap-in for
new players, heartbeat on ready. The ready button says "ROOM!" / "Shambles ✓". Everything stops with reduced motion.


Only inside the One Piece theme, on the lobby screen (`.screen.lobby`).

- **Look:** Heart Pirates colours (yellow and black), a dark operating-room background, and a translucent blue
  "ROOM" sphere around the player list. A smiley-style Jolly Roger, drawn originally.
- **Details:**
  - room code shown as an operating-room sign
  - "I'm ready" → a themed label through the Phase 1 text overrides
  - ready / not ready tags styled as heartbeat lines
- **Motion:**
  - the sphere expands when you enter the lobby
  - a "Shambles" swap effect when a player joins or becomes ready (detected by comparing the player list and the ready list)
- **Constraint:** the lobby is also rebuilt on every message. Run the sphere animation only on the **first** render of the
  lobby, not on every update (see Phase 5, "persistent layer").
- `prefers-reduced-motion`: show the end state without animation.

**Done when:** the lobby looks like the ROOM on laptop and phone; chat bubbles, the friend invite list and the copy
link button still work.

### Phase 4 – Card art and assets

**In progress.** How it works and how it was done: [`tools/README.md`](tools/README.md), Part 2, steps 5 and 6;
the how-to for the pictures: [`tools/card-art/onepiece/README.md`](tools/card-art/onepiece/README.md).

- [x] Spec sheet and preview page (`tools/card-art/SPEC.md`, `preview.html`).
- [x] Build script `tools/card-art/build_cards.py`: all 56 faces from parts, number cards, aces and trump cards finished.
- [x] Pictures and built cards kept out of git; the theme falls back to the default faces when the cards are missing on a server.
- [x] Cut-outs with rembg (`isnet-anime`) on one shared background, faces placed by face boxes (`faces.json`).
- [x] Kings: ♥ Luffy, ♦ Shanks, ♠ Roger, ♣ Whitebeard. Jacks: ♥ Law, ♦ Ace, ♠ Zorro, ♣ Sanji.
- [x] Queens: ♥ Hancock, ♦ Nami, ♠ Robin, ♣ Big Mom. All 12 face cards done (2026-12-06).
- [ ] Maybe better pictures for **Whitebeard** (chest up; his close-up ends at two thirds of the window) and
  **Big Mom** (plain background; her splash art keeps glow and lightning around her).
- [x] **Second deck: wanted posters** (2026-12-06), switchable under Design → Cards, portraits stay the default.
  Kings Luffy/Shanks/Roger/Whitebeard, queens Hancock/Bonney/Robin/Big Mom, jacks Law/Doflamingo/Zorro/Usopp.
  How it was done: `tools/README.md`, Part 2, step 7.
- [ ] Check every card in `preview.html` at 32 px, and on a real phone.
- [ ] Send the `web/themes/onepiece/cards/` and `cards-wanted/` folders to whoever runs the server (`tools/README.md`, Part 1, section 7).

Original plan:

- **Spec sheet** ✅ written 2026-12-06: [`tools/card-art/SPEC.md`](tools/card-art/SPEC.md), with a check and preview page
  [`tools/card-art/preview.html`](tools/card-art/preview.html) (open it in a browser, pick the card folder). Summary:
  - Size 500×726 px (same ratio as today; the CSS uses `aspect-ratio: 500 / 726`). PNG with transparent rounded corners.
  - **Big corner index** (rank + suit) inside x 8–80, y 8–230: must be readable at 32 px wide on a phone. Test every card at 32, 52 and 96 px.
  - Safe zone: the top-left corner is always visible when cards overlap in the hand (`--overlap` covers up to 78%).
  - Four suits that are clearly distinguishable by **colour and shape**: red and black suits stay red and black.
  - The 4 `trump_of_{suit}` cards (shown when the draw pile is empty), plus 1 back.
- **File list:** 52 faces + 4 trump cards + 1 back = **57 images**. Also:
  - avatars (crew members as the default avatar, e.g. picked by seat)
  - 3 role icons (attack, defend, watch)
  - 2 end images (wanted poster for the Durak, crowned "King of the Pirates" for everyone else)
  - logo, lobby background
- **Budget:** ≤ 8 MB per theme (aim for ~60 KB per card; compress with `oxipng` or `pngquant`).
- **Optional pipeline:** a script that composes cards from parts (frame + suit + rank portrait). It lives outside `web/`, for example in `tools/`.
- **Copyright:** One Piece belongs to Eiichiro Oda / Shueisha / Toei. Official or traced art is fine for a private game with friends,
  but the repo and the server are public and rooms can be open. Use original fan art, or keep that art out of the public repo
  (e.g. a git-ignored `web/themes/onepiece/` that is copied in at deploy time).

**Done when:** all placeholders are replaced and every card reads clearly on the smallest phone.

### Phase 5 – Animation foundation (generic, works for every theme)

**Needs a decision from the section above, "Animations and polish".**

1. **Persistent layer:** a `#scene` element next to `#app` in `index.html` that `render()` never rebuilds.
   It holds ambient effects (sea, flag, clouds), so they don't restart on every move.
2. **Card motion (FLIP):** before `render()` replaces the screen, save the on-screen position of every card (keyed by
   card id). After rendering, animate each card from its old position to its new one with `element.animate()`
   (allowed by the CSP). This covers: hand → table, a defence landing on top, deck → hand when drawing, and table →
   away when a battle ends.
3. **Event detector:** compares the state before and after each `CARD_UPDATE` / `BATTLE_STATE_UPDATE` and reports
   events such as "card played", "attack beaten", "defender picked up", "cards discarded", "cards drawn",
   "trump revealed" and "game over".
   It runs only in the client and doesn't change the protocol. Themes hook their effects onto these events.
4. **Settings:**
   - always follow `prefers-reduced-motion`
   - an "Effects: on / reduced / off" switch next to the theme picker (saves battery on phones)
5. **Performance:**
   - animate only `transform` and `opacity`
   - no animated full-screen blur
   - test on a mid-range phone; aim for 60 fps on the game screen

**Done when:** cards move smoothly in every theme, nothing restarts or flickers when a message arrives, and "off" turns
everything off.

### Phase 6 – One Piece effects

- **Ambient:**
  - waves along the bottom of the page
  - a waving Jolly Roger near the deck
  - drifting clouds on desktop only (phones get a lighter version)
- **Events:**
  - card played: small splash or slash
  - attack beaten: a "clash" flash
  - defender picks up: the cards are pulled in
  - trump reveal at game start
- **Game over:** a wanted poster with the Durak's name and a made-up "bounty"; a crown or straw hat for everyone else.
  It appears after the existing 4-second "Game over" pause.
- Everything respects the effects switch and reduced motion.

### Phase 7 – Theme template for everyone

**Partly done:** the guide exists ([`tools/README.md`](tools/README.md), Part 1), and so do the screenshot tools
(`tools/screenshots/`) and the card tools (`tools/card-art/`). Still open: a `web/themes/_template/` folder and a checker for `theme.json`.

**Needs a decision from the section above, "Making your own theme".** The plan below covers the recommended repo-folder option.

- `web/themes/_template/` contains:
  - `theme.json` with every key documented
  - a `README.md` with the file list, sizes and the card naming (`{rank}_of_{suit}.png`, ranks `2…10, jack, queen, king, ace`, suits `clubs, spades, diamonds, hearts`)
  - placeholder images
- **Minimal theme = just images.** Every missing key falls back to the default, so a folder with only `cards/` already works.
  Adding `theme.json` colours, a board image, avatars or a `theme.css` is optional.
- `THEMES.md` guide: copy the template → add images → add the id to `themes/index.json` → restart the server → pick it.
- A validator script (`tools/check-theme.mjs`, Node, outside `web/` so it isn't served) checks:
  - all 57 card files exist, with the right sizes and file types
  - total size within budget
  - `theme.json` is valid
  - the text colours have enough contrast
- The One Piece theme itself is built as a theme pack, which proves the template works.

### Phase 8 – Sound and music (optional)

**Needs a decision from the sections above.**

- **Server change** (static file serving only, not game logic): add `.mp3` / `.ogg` to `mimeType()` in `network_server.cpp`.
- **Audio manager:**
  - starts only after the first tap or click (browser autoplay rules)
  - mute switch remembered per device
  - short sound effects hooked onto the Phase 5 events
  - optional quiet background music
- Keep the files small (the 64 MB server cap is shared by everything).

### Phase 9 – Later

- **Room-wide theme:** the host picks a theme for everyone in the room. Each player's device setting stays the default.
  Needs one extra field in `ROOM_UPDATE` (`message.hpp`, `message.cpp`, `msg_handler.cpp`, `protocol.js`).
  This touches the protocol, not the game logic.
- **Upload a theme in the browser:** stored on the device (IndexedDB). Images must be shown as `data:` URLs because the
  CSP blocks `blob:`, or the CSP has to be widened.
- **`.webp` support:** one line in `mimeType()`; makes card files about 30–50% smaller.
- **Easter eggs:**
  - Straw Hat avatars for players with matching names (like the existing `AVATARS` map)
  - a Gear 5 effect when someone beats an attack with a trump 2

---

### Checklist for every phase

- [ ] Classic, Cards and Light blue unchanged (compare with the Phase 0 screenshots).
- [ ] Laptop (≥ 1280 px), tablet (~800 px) and phone (360–430 px), plus phone in landscape.
- [ ] Every screen: home tabs, player sheet, lobby, game (all roles), game-over pause, game over, Durak, toasts, banner, bubbles.
- [ ] Touch works: no hover-only features; buttons ≥ 44 px where there is room.
- [ ] Keyboard focus is visible and text contrast is ≥ 4.5:1.
- [ ] `prefers-reduced-motion` and the effects switch work.
- [ ] No console errors and no CSP violations in the browser console.
- [ ] Server memory: total static files well below 64 MB.
- [ ] `git diff origin/transition-to-web-app -- Server/src/game.cpp Server/src/battle.cpp Server/src/card_manager.cpp` is empty.
