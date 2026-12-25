# Making a design for Durak Online

A **design** (theme) changes how the web client looks: colours, fonts, the table, the card faces, the card back, the lobby,
pictures and some labels. It never changes the game itself: no file in `Server/` or `Networking/` is touched.

Working on a design with Claude Code? [`web/themes/CLAUDE.md`](../web/themes/CLAUDE.md) has the rules, the questions to
ask and the files to read; each design can have its own (e.g. [`web/themes/onepiece/CLAUDE.md`](../web/themes/onepiece/CLAUDE.md)).

This guide has two parts:

1. **[How to make a new design](#part-1-how-to-make-a-new-design)**: everything you need, what to look out for, which tools to use.
2. **[How the One Piece design was made](#part-2-how-the-one-piece-design-was-made)**: every step, tool and decision, as a worked example.

| Tool | What it is for |
|---|---|
| [`card-art/SPEC.md`](card-art/SPEC.md) | the rules for card images (sizes, the corner index, budget) |
| [`card-art/preview.html`](card-art/preview.html) | checks a folder of card images and shows them overlapped as in the game, at phone and laptop size; one-click buttons for the card sets in this repository (add new ones to `DECKS` in the file) |
| [`card-art/build_cards.py`](card-art/build_cards.py) | builds all 56 card faces from parts (frame, index, suit symbols, character pictures), plus an `overview.jpg` of the 12 face cards |
| [`card-art/onepiece/`](card-art/onepiece/) | the One Piece settings for that script (`faces.json`) and its how-to (`README.md`) |
| [`screenshots/shoot.sh`](screenshots/shoot.sh) + [`mock_server.py`](screenshots/mock_server.py) | screenshots of every screen of a design at laptop and phone size, without three players |
| [`screenshots/frames.mjs`](screenshots/frames.mjs), [`inspect.mjs`](screenshots/inspect.mjs), [`sheet.py`](screenshots/sheet.py) | animations: frames at given milliseconds, computed styles of the running app, frames side by side (e.g. two versions) |

---

## Part 1: How to make a new design

### 1. How designs work

- Every player picks a design for their own device under **Settings → Design**. It is saved in the browser.
- The three built-in designs (Classic, Cards, Light blue) live in `web/css/style.css` and `web/js/theme.js`.
- **Every other design is a folder** `web/themes/<id>/`, listed in `web/themes/index.json`. The client code that loads
  it is `web/js/theme.js`, which also explains the format at the top.
- **Anything a design leaves out falls back to the default look and images.** A design can start with a few colours and
  grow step by step. A theme image that fails to load is replaced by its default, so a half-finished design never shows a broken image.
- The game server keeps all files in memory and reads them **only when it starts**: restart it after adding or changing files.

### 2. The smallest possible design

1. Make a folder `web/themes/pirates/` (the id: lowercase letters, digits and `-`, at most 32 characters).
2. In it, `theme.json`:
   ```json
   { "vars": { "--bg": "#0d3b66", "--text": "#fdf6e3", "--accent": "#b3202a", "--table": "#7a4e24", "--table-deep": "#4e3016" } }
   ```
3. Add it to `web/themes/index.json`:
   ```json
   [ { "id": "pirates", "name": "Pirates", "description": "Shown as a tooltip", "color": "#0d3b66", "swatch": ["#0d3b66", "#b3202a"] } ]
   ```
   `color` is the browser's theme colour (address bar on phones), `swatch` the two halves of the circle in the picker,
   `"back": "back.css"` (optional) the design's card back (see section 3).
4. Restart the server, open **Settings** (the ⚙ button at the top right) and pick **Pirates**.

### 3. Everything a design can contain

```
web/themes/<id>/
  theme.json     colours, fonts, images the client uses, labels         (required)
  theme.css      anything else: backgrounds, the lobby…                 (optional, "css": "theme.css" in theme.json)
  back.css       the card back                                          (optional, "back": "back.css" in index.json)
  img/           pictures and SVGs for theme.css and theme.json
  cards/         card faces (optional, often kept out of git, see section 7)
```

**`theme.json`**

| Key | What | Example |
|---|---|---|
| `css` | the design's stylesheet | `"theme.css"` |
| `vars` | CSS variables: colours, fonts, corner radii, shadows. The full list with comments is at the top of `web/css/style.css` (`--bg`, `--surface`, `--text`, `--muted`, `--accent`, `--table`, `--on-table`, `--highlight`, `--attack`, `--defend`, `--back-a`, `--font`, `--font-display`, `--radius`, …). **No `url()`** here; images go in `theme.css`. | `"--accent": "#b3202a"` |
| `assets.cards` | card faces, `{key}` = `2_of_clubs` … `ace_of_spades` | `"cards/{key}.jpg"` |
| `assets.trump` | the 4 trump cards shown once the draw pile is empty, `{key}` = `clubs`, `spades`, `diamonds`, `hearts` | `"cards/trump_of_{key}.jpg"` |
| `assets.end` | game over pictures. With `poster`, everyone sees a wanted poster of the Durak instead: the picture is the empty poster, and `web/js/end-poster.js` writes the name (`.end-poster-name`, `--len` = letters) and the bounty (`.end-poster-bounty`: the Durak's Total rating from Durak Ranked, else 1200) on it; `theme.css` places them. A server without the poster picture (kept out of git) shows `durak` / `king` | `{ "durak": "img/wanted.svg", "king": "img/king.svg", "poster": "img/wanted-durak.jpg" }` |
| `assets.icons` | role icons on the seats | `{ "attack": …, "defend": …, "watch": … }` |
| `assets.avatars` | `default`: picture of players without their own avatar; or one per lowercase player name | `{ "default": "img/avatar.svg" }` |
| `cardSets` | several card decks to choose from: `[{ "id": "portraits", "name": "Portraits", "cards": "cards/{key}.jpg", "trump": "cards/trump_of_{key}.jpg" }, …]`. The first is the design's default. Each set becomes a **deck** (its faces + the design's card back) under **Settings → Cards**, offered only while this design is chosen (the three built-in decks are offered with every design), saved per device. A set whose cards are not on the server is left out. Use it instead of `assets.cards` / `assets.trump`. Optional in a set: `"back": true` (a card back of its own, in `back.css` with `<id>:<set id>` as data-back) and `"play"` (SVGs shown once when a card of these ranks is played, `web/js/card-play.js`). | see the One Piece `theme.json` |
| `effects` | pieces made in code, by name (the list is in `web/js/effects.js`): `backdrop` (moving background), `decorate`, `play` (how cards move). A design only names them. | `{ "decorate": "ascii", "play": "dissolve" }` |
| `backdrops` | several backgrounds (names from `effects.js` → `backdrop`) the player picks from under **Settings → Background**, shown when there are two or more; the first is the default. The choice is saved per device and per design. Use it instead of `effects.backdrop`. | see the ASCII `theme.json` |
| `decor` | empty elements for `theme.css` to draw on, per screen: `{ "lobby": { "parts": ["law-body", …], "needs": ["img/law/body.png", …] } }` → `.theme-decor > i.decor-law-body` inside the screen, plus `.has-decor` on the screen. If a file in `needs` is missing on the server, the screen gets no decor (write the CSS so the plain look still works). They never take clicks. | see the One Piece `theme.json` |
| `strings` | labels. Keys: `ready`, `readyDone`, `done`, `pickUp`, `reflect`, `youDurak`, `otherDurak` (with `{name}`), `draw`. Texts sent by the server are never changed. | `{ "ready": "ROOM!" }` |

**`theme.css`** rules:

- Start **every** selector with `:root[data-theme='<id>']`. That keeps the design from touching the other designs,
  and makes its rules win over `style.css`.
- `url()` paths are relative to the design folder: `url('img/waves.svg')`.
- Fonts: add your own `@font-face` with a file in `web/fonts/` (see section 6).
- The card back is the element `.card-back`, but it goes in **`back.css`**, not `theme.css`: the deck previews in
  Settings → Cards show it before the design is applied, so `back.css` is loaded for every design. Picking a design picks its
  default deck. Use the two selectors of `web/themes/onepiece/back.css` (`:root[data-back='<id>'] .card-back:not([data-back])`
  for the game, `.card-back[data-back='<id>']` for the preview in Settings) and set `background`, `border-color`,
  `color`. It shows the number of cards left in the middle, so keep the centre calm. A design without `back.css` keeps
  the striped back in its `--back-a` / `--back-b` / `--back-border` colours; its card sets are offered with that back.
- The table is `.table`, the lobby `.screen.lobby`, the game `.screen.game`, the seats `.seat`, the panels `.panel`.
- Ready-made marks for animations that don't restart when the screen updates (`web/js/screen-marks.js`):
  `.screen-enter` + `var(--since)` on the first moments of a screen, `.row-joined` / `.row-ready` + `var(--join-since)` /
  `var(--ready-since)` on lobby rows. Use them as `animation-delay`.
  `var(--clock)` keeps endless animations in step. `.room-first` + `var(--first-since)` on the lobby the first time
  this browser tab is in a room (not again after a game or a reload), for intros.
- Wrap every animation in `@media (prefers-reduced-motion: reduce)` so it can be switched off.

### 4. What to look out for

**Phones**
- The phone game screen (≤ 720 px wide) fits exactly one screen: the card size is calculated from the screen height.
  **Never add height there** (no borders that take space, no extra rows). Use `box-shadow: inset …` instead of borders.
- Cards are as small as **32 px wide** on small phones. Anything that must be readable on a card has to survive that
  ([`card-art/SPEC.md`](card-art/SPEC.md)).
- Background images: keep them small (SVG or a few hundred KB). Phones download them on every first visit.

**Readability**
- Text contrast at least 4.5 : 1. Watch places where light and dark backgrounds meet: in the One Piece design the page is
  dark sea, but the panels are light parchment, so the text colour is switched for `.panel`, `.seat`, … (see its `theme.css`).
- Try every screen: home and its tabs, the player sheet, lobby, game as attacker, defender and watcher, game over,
  Durak, notices (toasts), the reconnect banner, chat bubbles.

**The rest of the game stays as it is**
- Built-in designs must look exactly as before. Compare screenshots before and after (section 8).
- No changes outside `web/` and `tools/` for a design.

**The server and the browser**
- Only `.png .jpg .jpeg .svg .woff2 .ttf .json .css .js` are served. **No `.webp`, no audio.**
  The Content-Security-Policy allows only files from the server itself: no Google Fonts, no images from other websites.
- All files of all designs together must stay well under **64 MB** (the server stops loading there; about 10 MB are used).
- Browsers keep pictures for a day. After changing a picture press **Ctrl + Shift + R**. So players see it too, give
  the path a **version tag** in `theme.json` and raise it on every change (`"cards/{key}.jpg?v=3"`; any path may have
  one), or give the file a new name. The stylesheet itself is never cached.

**Copyright**
- Pictures, logos and fonts belong to someone. Official art, screenshots and fan art can be fine in a private game,
  but **not in a public repository**. Keep them out of git (section 7) and only use fonts with a free licence
  (e.g. SIL Open Font License; put the licence into `web/fonts/licenses/`).

### 5. Card faces

Read [`card-art/SPEC.md`](card-art/SPEC.md) first. The most important rules:

- 57 files (52 faces, 4 trump cards, 1 back), **500 × 726 px**, PNG/JPG/SVG, ≤ 100 KB each, ≤ 6 MB together.
- Rank and suit in the **top-left corner, inside x 8–80, y 8–230**. Cards overlap in the hand and on the table, and that
  corner is all that stays visible.

Two ways to make them:

- **Built from parts (recommended):** [`card-art/build_cards.py`](card-art/build_cards.py) draws all faces from a frame,
  the corner index, suit symbols and one picture per face card. You only provide the pictures. The One Piece design
  does this; see Part 2 and [`card-art/onepiece/README.md`](card-art/onepiece/README.md). For a new design, copy
  `card-art/onepiece/` to `card-art/<id>/`, adjust colours (`STYLE` at the top of the script) and pictures, and run
  `python3 tools/card-art/build_cards.py <id>`.
- **Finished pictures as whole cards** (e.g. wanted posters): the same script with `"mode": "poster"` crops each picture to
  the card shape, tints all papers to one colour and puts the index on a parchment tab. See Part 2, step 7.
- **Each card individually:** draw or collect 57 images that follow the spec, put them in `web/themes/<id>/cards/`.

A design can offer **several decks** (`cardSets` in `theme.json`): build each into its own folder
(`build_cards.py <id> <set>` reads `tools/card-art/<id>/<set>.json` and writes `web/themes/<id>/cards-<set>/`).

Either way: **check them in [`card-art/preview.html`](card-art/preview.html)**. Open it in a browser (no server needed),
click a card set (or pick a folder), look at the 32 px hand and the beaten cards on the table.
A link like `preview.html#onepiece-wanted` opens a set directly; `#default-cards` shows the default cards for comparison.
For a new design, add its folders to the `DECKS` list near the end of `preview.html`. `build_cards.py` also writes
`tools/card-art/<id>/overview.jpg` with the 12 face cards side by side, for a quick look after each build.

### 6. Tools for images

| Task | Tool | Notes |
|---|---|---|
| Crop, resize, erase a spot by hand | [GIMP](https://www.gimp.org) (free), [Photopea](https://www.photopea.com) (free, in the browser), Windows Paint / Photos for simple crops | For card pictures you usually don't need this: `build_cards.py` crops and places them itself. |
| Remove a background | **rembg** (offline AI, used for One Piece, set-up below) or [remove.bg](https://www.remove.bg) (website, one picture at a time) | rembg's `isnet-anime` model is best for anime and cartoon art. |
| Find where something is in a picture | draw a 10% grid over it with Pillow (see Part 2, step 6) | Used to measure the face boxes. |
| Icons, emblems, patterns, card backs | SVG: write it by hand or with a script, or draw it in [Inkscape](https://inkscape.org) (free) | Sharp at every size, tiny files. An SVG used as a CSS background can't load other files: layer them in CSS instead. |
| Compress PNG / JPG | [Squoosh](https://squoosh.app) (browser), `pngquant --quality 70-90`, `oxipng -o 4`, or JPG quality ~85 | Budget: ≤ 100 KB per card. |
| Fonts | [Google Fonts on GitHub](https://github.com/google/fonts) (`ofl/` folder: free licence) | Download the font file and its `OFL.txt`; never link to Google Fonts (the CSP blocks it). |
| Batch work with pictures | Python + **Pillow** (`pip install pillow`) | `build_cards.py` and every check in Part 2 use it. |

Setting up rembg once (about 1 GB, stays in `tools/card-art/.venv/`, git-ignored):

```
python3 -m venv tools/card-art/.venv
tools/card-art/.venv/bin/pip install "rembg[cpu]" pillow
```

The first run downloads the model (170 MB) to `~/.u2net/`.

### 7. Keeping art out of git, and getting it to the server

The repository on GitHub is public. Pictures you didn't make yourself stay out of it:

- `.gitignore` already ignores `web/themes/*/cards/` (built card faces), `tools/card-art/*/pictures/` (collected
  pictures) and `tools/card-art/.venv/`.
- For anything else, add its path to `.gitignore` **before** the first commit. A file that was ever pushed stays in the git history.
- The server only shows what is in its `web/` folder. Whoever runs it needs the ignored files: zip the folder, send it
  to them, they unpack it in the same place and rebuild (`docker compose up -d --build` in `deploy/`; the Docker build
  copies the whole `web/` folder, ignored files included).
- A design without its cards on a server falls back to the default card faces. Nothing breaks.

### 8. Testing

**Automatic tests:** `tools/test/run.sh` (or `--fast` without the server build) checks every JS file, the
numbers shared with the server, every screen (with Settings, replays and the Durak Ranked tabs) in every design at laptop and phone size, runs the C++
server tests and plays a real game against two server bots. GitHub runs it on every push and pull request. Details: [`test/README.md`](test/README.md).

**Play it (best test).** Run the real server with accounts switched off: every room is a casual guest room, no
account is needed and **no rating (Elo) can change**.

```
git clone https://github.com/Tencent/rapidjson Networking/rapidjson      # once
git -C Networking/rapidjson checkout 24b5e7a8b27f42fa16b96fc70aade9106cf7102f   # the version the repo pins
cmake -S . -B build -DDURAK_BUILD_TESTS=OFF && cmake --build build -j    # once, and after server changes
cd build && env -u DURAK_SUPABASE_URL -u DURAK_SUPABASE_KEY ./Server/DurakServer
```

- Open `http://localhost:42069` in **three tabs**: every tab is its own player, a casual game needs at least two, a
  ranked one three. Create a room in one, open the invite link in the others, press ready in all three.
- **On a phone:** `http://<your computer's IP>:42069`. If the server runs in WSL on Windows, the phone can't reach it
  directly. In an admin PowerShell (replace the address by the one `ip -4 addr show eth0` shows in WSL):
  ```
  netsh interface portproxy add v4tov4 listenport=42069 listenaddress=0.0.0.0 connectport=42069 connectaddress=172.24.235.118
  New-NetFirewallRule -DisplayName "Durak test" -Direction Inbound -LocalPort 42069 -Protocol TCP -Action Allow
  ```
  Undo with `netsh interface portproxy delete v4tov4 listenport=42069 listenaddress=0.0.0.0` and
  `Remove-NetFirewallRule -DisplayName "Durak test"`.

**Screenshots of every screen** (no players needed). Needs Python 3 and Chrome/Chromium; it finds a Playwright
Chromium on its own, or set `CHROME=`:

```
tools/screenshots/shoot.sh /tmp/shots classic cards blue <id>
SIZES="390,844 844,390" SCENES="lobby game" tools/screenshots/shoot.sh /tmp/shots <id>   # phone, phone sideways
CARD_SET=wanted SCENES="game" tools/screenshots/shoot.sh /tmp/shots <id>                  # with another card set
```

It runs [`screenshots/mock_server.py`](screenshots/mock_server.py), a stand-in for the game server with the real
security rules. It sends scripted messages for the scenes `login`, `lobby`, `game`, `game_defend`, `durak` and
`gameover`. Take screenshots of the built-in designs before and after your change: they must not change.

**Animations, frame by frame** (Node 22, no npm packages). With the mock server running
(`python3 tools/screenshots/mock_server.py . 18100 lobby`):

```
node tools/screenshots/frames.mjs http://127.0.0.1:18100 <id> .screen.lobby /tmp/f1 100,600,1200,4000          # first visit
node tools/screenshots/frames.mjs http://127.0.0.1:18100 <id> .screen.lobby /tmp/f2 100,600,1200,4000 --twice  # second visit
python3 tools/screenshots/sheet.py /tmp/compare.jpg /tmp/f1 /tmp/f2      # one row per folder
node tools/screenshots/inspect.mjs http://127.0.0.1:18100 <id> 'document.querySelector(".screen").className'
```

The times count from the moment the selector appears. Two versions of a design compare well this way: take frames
of each (for example after `git stash` or `git checkout <tag> -- web/`) and put both folders on one sheet.

**Checklist**
- [ ] Every screen at laptop (1280 px), phone (390 px) and phone sideways (844 × 390) width.
- [ ] Built-in designs unchanged.
- [ ] Cards readable in `preview.html` at 32 px.
- [ ] No errors in the browser console (F12), in particular no "Content Security Policy" messages.
- [ ] With reduced motion switched on (dev tools → Rendering → `prefers-reduced-motion`), nothing moves.
- [ ] Nothing copyrighted in `git status` before committing.

---

## Part 2: How the One Piece design was made

Built in December 2026 on the branch `OnePieceTheme` (based on `transition-to-web-app`). The plan, the decisions and
what is still open are in [`ideas.md`](../ideas.md).

### Step 1: The theme engine

The client had three designs built into the code. To add designs without touching the game code, a few small hooks were added:

- `web/js/theme.js` loads `web/themes/index.json` and each design's `theme.json`, sets its variables, adds its
  stylesheet, resolves images (`themeAsset()`) and labels (`t()`), and swaps any image that fails to load back to its default.
- `web/js/theme-init.js` applies the saved design before the page is drawn (no flash of the wrong colours).
  It runs after `style.css` so a design's stylesheet always comes later.
- `web/js/screen-marks.js` adds the animation marks (section 3), because `app.js` rebuilds the screen on every message from the server.
- About 15 one-line hooks in `app.js` and `protocol.js`: card images, avatars, role icons, end pictures, labels.

**Check:** screenshots of the three built-in designs before and after were compared pixel by pixel with Pillow. They are
identical except for the design picker, which shows the new option.

### Step 2: The look

| Part | How |
|---|---|
| Colours | Sea blue page `#0d3b66`, parchment panels `#f4e4bc` with dark ink `#2b1a0e`, Straw Hat red `#b3202a`, gold `#f2c14e`, wooden table `#7a4e24` → `#4e3016`. All in `theme.json` → `vars`. |
| Fonts | Headings: **Pirata One** (SIL Open Font License), downloaded from the Google Fonts GitHub repository as `.ttf` (no woff2 converter was installed; the server serves `.ttf` too), licence in `web/fonts/licenses/pirataone-OFL.txt`. Text: **Karla**, already in the project. |
| Page | CSS gradient plus `img/waves.svg` along the bottom. |
| Table | Only CSS: plank lines from `repeating-linear-gradient`, the rim as `inset` shadows (keeps the phone layout's exact size). |
| Card back | `img/card-back.svg` (sea chart with compass ring) with the Straw Hat Jolly Roger layered on top in CSS. |
| Straw Hat Jolly Roger | `img/straw-hat-jolly-roger.svg`, used as the logo on the home screen and on the card back. Redrawn as a vector from a reference picture (`Logos\Strwahats.jpg`), the same way as the Heart Pirates emblem (step 3): measured, drawn, then laid semi-transparently over the reference to correct the proportions. The reference itself is not in the repo. |
| Pictures | `img/avatar.svg` (straw hat, default avatar), `img/wanted.svg` (game over for the Durak), `img/king.svg` (everyone else). All hand-written SVG, original drawings. |
| Panels | Parchment gradient with a brown border. Text colours switched to dark ink inside `.panel`, `.seat`, `.sheet`, `.chat-input`. |
| Labels | the ready button keeps the standard "I'm ready" / "Ready ✓" (it said "ROOM!" / "Shambles ✓" at first); game over: "WANTED: {name}, the Durak!" (`strings`). |

**Fixes found by screenshots:** your own seat had light text on parchment (unreadable), and the "Pick up" button was
dark red on the dark sea on phones. Both fixed in `theme.css`.

### Step 3: The lobby as Trafalgar Law's ROOM

All in `theme.css` under `.screen.lobby`:

- Heart Pirates colours: black panel `#16191d`, yellow `#f5c400`. The room code is a glowing "OPERATING ROOM" sign.
- The **ROOM sphere**: a `::before` circle with a radial gradient. It spreads out when you enter (`.screen-enter` +
  `--since`), then breathes endlessly (`--clock`).
- **Shambles**: a player who joins swings into the list (`.row-joined`). Ready tags carry a heartbeat line
  (`img/heartbeat.svg`) that jumps when a player becomes ready (`.row-ready`).
- **The Heart Pirates Jolly Roger** in the corner:
  1. Reference image: `Heart_Pirates_Logo.jpg` (980 × 980) from the Windows `Pictures\Durak_Online_Theme\OnePiece` folder.
     It was only looked at, never copied into the repo.
  2. Proportions measured from it: face circle, eyes, nose, five teeth, six outer arcs on short bars, line width.
  3. A Python script wrote the SVG from those numbers (`img/heart-pirates.svg`), yellow on a dark disc.
  4. Rendered next to the reference in headless Chrome to compare, then at its real size (68 px) in the lobby.
  5. The file got a new name (`heart-jolly.svg` → `heart-pirates.svg`) because browsers still showed the cached old picture.

### Step 4: Testing without three players

The real server couldn't be built at first, so [`screenshots/mock_server.py`](screenshots/mock_server.py) was written:
it serves `web/` with the real Content-Security-Policy and plays scripted lobby and game scenes.
[`screenshots/shoot.sh`](screenshots/shoot.sh) opens each scene in headless Chromium (from a Playwright install) at
1280 × 900, 390 × 844 and 844 × 390.

Pillow compared the screenshots, and the browser log was searched for Content-Security-Policy errors. A small Node
test with a fake page checked that the lobby animations continue instead of restarting.
Later the real server was built and played with three tabs on a laptop (guest mode, no Elo).

### Step 5: Card faces from parts

1. [`card-art/SPEC.md`](card-art/SPEC.md) was written from the game's CSS: card sizes on screen (32–96 px), how far cards
   overlap in the hand (78%) and on the table (10 / 16 px and 8°). From that follows the index box x 8–80, y 8–230.
2. [`card-art/preview.html`](card-art/preview.html) shows cards exactly as the game overlaps them. Opened on the default
   cards, it showed that their index is barely readable at 32 px.
3. [`card-art/build_cards.py`](card-art/build_cards.py) (Python + Pillow) draws every card at double size and
   shrinks it for smooth edges:
   - parchment background with darker edges, a wooden frame with a gold line around the middle
   - the index in **Open Sans ExtraBold** (`Client/resources/fonts/`), 88 px tall; "10" drawn with its digits closer
     together and narrowed
   - suit symbols as vector shapes: hearts and spades from the classic heart curve, clubs from circles, diamonds as a polygon
   - classic pip layouts with the lower half upside down; aces and trump cards show a big suit over a compass rose
   - saved as JPG quality 85: all 56 cards together are about 1.8 MB
4. The theme uses them via `"cards"` / `"trump"` in `theme.json`. `theme.js` checks once whether the `cards/` folder
   exists on the server, so a server without it shows the default faces.

### Step 6: The character pictures

**Collecting.** Pictures collected from the web, saved in the Windows folder `Pictures\Durak_Online_Theme\OnePiece\MainTheme`,
then copied to `tools/card-art/onepiece/pictures/` with lowercase names. That folder is git-ignored.

| Card | ♥ | ♦ | ♠ | ♣ |
|---|---|---|---|---|
| King | Luffy | Shanks | Roger | Whitebeard |
| Jack | Law | Ace | Zorro | Sanji |
| Queen | Hancock | Nami | Robin | Big Mom |

**The problem.** The first build cropped each picture to fill the window. The cards looked like a mix of different
decks: every picture had another background (sky, white, street, grey) and another framing (close-ups next to half-body shots).

**Options considered:**
- one shared sepia colour treatment
- matching pictures only
- cutting out the characters onto one shared background
- one picture source for all

The cut-out was chosen because it keeps the colours and fixes both problems with the existing pictures.

**Cutting out** with **rembg**:
1. Three models were tried on the four kings. `isnet-anime` was best. `isnet-general-use` erased Roger's scarf and most of
   Whitebeard, and `birefnet-general-lite` ran out of memory in WSL.
2. Cut-outs are cached in `pictures/.cutouts/` (about 1.6 s per picture on the CPU).
3. Clean-up in the script:
   - half see-through pixels become solid (Shanks' coat)
   - `erase` boxes remove leftovers (the artist's watermark under Whitebeard)
   - `erase_colour` removes one colour inside a box: the crimson background strip behind Roger's hat, colour
     `[192, 21, 57]` sampled from the picture
4. Where a picture cuts the character off at an edge, the script lets that edge fade out softly.

**Placing.** All characters stand in front of the same scene: sky over the sea with a soft light behind the head,
drawn by the script.

Sizes still differed, because each picture is framed differently. So every picture got a **face box**:
1. A 10% grid was drawn over each picture with Pillow.
2. The face (cheek to cheek, forehead to chin) was read off the grid and written into `faces.json`,
   e.g. Law `[0.36, 0.20, 0.60, 0.31]`.
3. The script scales every picture so the face is **50% of the window wide** with its top at **22% of the window height**
   (`face_width` / `face_top` in `_settings`).
4. Close-up pictures (Luffy, Shanks, Whitebeard) get a `scale` of 1.1–1.45 so their bust doesn't end too high.
5. Later the jacks switched to `"whole": true`: instead of the face, the whole cut-out figure is fitted into the
   window, standing on its bottom edge, so Law's sword, Ace's necklace and Zorro's swords are on the card.

**The queens** showed two more lessons:
- Full-body pictures have small faces. Measure them on a zoomed crop with a 2% grid; a rough box makes the face far too
  big or too small. Hancock's face is only about 60 px wide in her picture, so it gets enlarged about 3× and looks soft.
- Splash art with effects (Big Mom: fire, glow, lightning) does not cut out cleanly: rembg keeps the effects as part of
  her. An `erase` box removed the fire on the left; the thundercloud in front of her stays.

**Result:** all 12 face cards look like one deck. Two pictures could still be better: Whitebeard (a tight close-up,
his bust ends at two thirds of the window) and Big Mom (busy background). A picture from the chest up on a plain
background would fix each.

**Later, five pictures were replaced** (Hancock, Robin, Whitebeard, Shanks, Ace):
- **Scenes:** Hancock (a group scene with Law and her snake) and Shanks (full body on his ship) were cropped to the
  character with Pillow first, so rembg only sees one person. The face box is measured on the crop.
- **See-through clothes:** rembg made Robin's light purple shirt half see-through with both models. The new `keep`
  option shows the original picture solid inside a polygon traced around her shirt; `erase` boxes remove the buildings.
- **Transparent PNG:** Ace's new picture already had no background. rembg still removed the orange top of his hat, so
  the script now uses such PNGs as they are.
- **Close-up jack:** Ace's first new picture was a close-up, not a full figure. As `"whole": true` it filled the window
  and faded at the sides; smaller, the faded edges floated in the sky. Placed by his face it worked, but looked unlike
  the other jacks, so it was replaced again by a waist-up picture (`Ace2.jpg`) shown as a whole figure.
- **Wide whole figures look small:** a picture with swords or arms reaching the sides is fitted to the window width,
  so the figure ends up smaller. Zorro and Ace got a `scale` of 1.2 and 1.25 to match Law and Sanji.

### Step 7: A second deck: wanted posters

Twelve finished wanted posters (Windows folder `Pictures\Durak_Online_Theme\OnePiece\Wanted`) became a second card
set that players can switch to under **Settings → Cards**. Portraits stay the default.

| Card | ♥ | ♦ | ♠ | ♣ |
|---|---|---|---|---|
| King | Luffy | Shanks | Roger | Whitebeard |
| Queen | Hancock | Bonney | Robin | Big Mom |
| Jack | Law | Doflamingo | Zorro | Usopp |

- **Decisions:**
  - the poster fills the whole card, and the index sits on a parchment tab over its top-left corner (covering part of the "W")
  - cast by role: the four women are the queens
  - number cards, aces and trump cards are the same as in the portrait deck
- **Poster mode** in `build_cards.py` (`"mode": "poster"` in `tools/card-art/onepiece/wanted.json`):
  - The posters had different papers (dark brown, light beige, yellow) and shapes (ratio 1.33–1.49).
  - The script measures each poster's paper colour outside the photo box (`photo`, default x 0.1–0.9, y 0.12–0.62),
    ignoring the dark ink, and tints it to one shared colour (`paper`, `[222, 200, 156]`). The photo keeps its colours.
  - Each poster is then cropped to the card shape: a taller one loses a little of its bottom, so "WANTED" stays; a wider one loses its sides.
- **Card sets in the engine:** `theme.js` reads `cardSets` from `theme.json`, checks which sets are on the server,
  and swaps the card pictures when a player picks another set. The picker shows the "Cards" row only when there is a choice.
- **Out of git** like the other art: the posters live in `tools/card-art/onepiece/pictures/wanted/`, the built cards in `web/themes/onepiece/cards-wanted/`.
- **Build:** `python3 tools/card-art/build_cards.py onepiece wanted` (Pillow only, no rembg needed).

### Still open

See the TODO section in [`ideas.md`](../ideas.md#todo):
- possibly new pictures for Whitebeard (chest up) and Big Mom (plain background)
- a test on a real phone
- getting the cards to the server your friends play on (Part 1, section 7)
