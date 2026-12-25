# Durak Online: ideas and to-dos

Everything planned for Durak Online, grouped by theme. The biggest part is the One Piece design (custom cards, a sea
and ship board, a Trafalgar Law lobby "ROOM", and a template so anyone can build a design from images). Target: the
web client (`web/`) on `origin/transition-to-web-app`. Must work on laptop and phone.

**How to make a design, and how the One Piece one was made, step by step:** [`tools/README.md`](tools/README.md).

- `[ ]` open, `[x]` finished. Finished items move to [Done](#done) at the next clean-up.
- Items without a box are ideas that are not started yet.

*Last updated: 2026-12-10 (regrouped by theme; checked against the code of `live-analysis`, which contains
everything of `origin/transition-to-web-app`).*

**Contents**
1. [One Piece design](#1-one-piece-design): the Law lobby (current work), getting it to the friends, cards, pictures,
   effects, easter eggs
2. [Designs for everyone](#2-designs-for-everyone): the theme engine, ASCII and space designs, animations, sound
3. [Game screens and layout](#3-game-screens-and-layout)
4. [Analysis, replays and fun facts](#4-analysis-replays-and-fun-facts)
5. [Performance, battery and page load](#5-performance-battery-and-page-load)
6. [Security](#6-security)
7. [Testing](#7-testing)
8. [Done](#done) and [Reference](#reference): decisions, ground rules, how the client works, the checklist

---

## 1. One Piece design

Design only: **no changes to the game logic** (see [Ground rules](#ground-rules)).

### Current work: Law creates the ROOM (lobby intro, laptop)
**What it does.** The first time you enter a room in a browser tab, Trafalgar Law rises in at the bottom left with a
small ROOM sphere in his hand. The sphere flares, grows out of his hand into the big ROOM, and the lobby panel fades in
as it passes (about 2 s). After that Law and the ROOM keep breathing: chest, head and arm move a little, each slightly
later than the one before. Coming back from a game or reloading skips the intro. Phones (under 1000 × 600 px) and
servers without the pictures keep the old ROOM. Reduced motion: no movement.

**Where it is** (merged upstream with PR #4; the late-load fix `1db1bc8` is on `OnePieceTheme` and `live-analysis`):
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
- **The Polar Tang** (committed 2026-12-11): the Heart Pirates' submarine at night behind the ROOM
  (`img/heart/polar-tang.svg`, drawn for this design), with the Heart Pirates Jolly Roger on its hull (black lines,
  orange face; right of the panel, because Law's hand would hide it on the left). Fixed to the window like Law and the
  ROOM: only the panel scrolls.
- **Also 2026-12-11:** Law stands at the left edge on wide screens (his picture's left side is a straight cut), the
  ROOM grows out of his hand as one circle, stays in front of him (under the panel) and is bigger on laptops
  (`--room-size`); the panel is more solid; the ready button has the standard labels again.
- **In progress, not committed (2026-12-10):** the Heart Pirates crew around Law in the lobby decor (Shachi,
  Penguin, Ikkaku, Bepo, Uni, Clione, Jean Bart): about 70 lines in `theme.css` and the pictures in
  `web/themes/onepiece/img/heart/` (except the ship). Left out of the lobby for now: to show them again, put the decor
  parts `crew-*` back into `theme.json`, before the `law-*` parts.

**Try it:** start the server, press Ctrl+Shift+R (browsers keep pictures for a day), Settings → Design → One Piece,
then open a new room or a new tab. Frames without players: `tools/screenshots/frames.mjs` (see `tools/README.md`,
section 8).

**Saved versions** (annotated git tags plus a picture folder in `Pictures\Durak_Online_Theme\OnePiece\`):

| Tag | What | Pictures |
|---|---|---|
| `law-room-v1` | first version, placeholder layers | `Law_Room_v1` |
| `law-room-v2` | fingertips painted, hole in the palm filled, canvas 1230 × 721 | `Law_Room_v2` |
| `law-room-v3` | + falls back to the old ROOM when the pictures are missing (= the commit) | `Law_Room_v3` |
| `law-room-v4` | + the intro starts from the beginning when the design loads late (invite links) | `Law_Room_v4` (same as v3) |

Compare: `git diff law-room-v3 law-room-v4 -- web/`, or frames of two versions on one sheet (`tools/screenshots/sheet.py`).
Restore: `git checkout law-room-v1 -- web/`, then copy that version's pictures to `web/themes/onepiece/img/law/`.

**Next steps, in order** (step 1, the hardening, is done: see [Done](#done)):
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
5. [ ] **Ship** (the push and the PR with the decor engine and the Law intro are done, PR #4):
   - [ ] instructions for Friend 2: Law pictures in the zip or in git
   - [ ] deploy and test

### Get it to the friends
- [ ] **Deploy and a test game on the real server.** The design is merged upstream (PR #4); the cards reach the
  server through the card zip (`Downloads\onepiece-cards.zip` and `onepiece-cards-INSTRUCTIONS.md`).

### Cards (main theme, portrait deck)
- [ ] **Big Mom:** her splash art keeps glow and lightning around her after the cut-out. A calmer picture would help.
- [ ] **Law:** his picture is cropped at both sides and the waist, so as a whole figure he fills the window and fades
  out at the sides. A picture with his whole figure (head to at least the hips, nothing cut off) would match Zorro and
  Sanji. Hancock's new picture is an anime screenshot and a little soft; a sharper one would be better.

  For each new picture: put it in `MainTheme`, then measure its face box (or use `"whole": true`) and rebuild
  (`tools/card-art/onepiece/README.md`).
- **Card backgrounds, maybe change later.** Today: a colour mood per rank plus sun rays (picked "for now"). Other
  options from the sample sheet: only the rank colours without rays, only rays on the blue sky, or an illustrated scene
  (cartoon clouds, an island, waves with foam; mostly hidden behind the figures, needs more work). Also possible: a
  faint crew Jolly Roger behind each character (more logos to redraw), or one painted background picture (not in git).
  Tuning is cheap: colours in `MOODS`, ray count and strength in `sun_rays()` in `build_cards.py`, then rebuild.
- **AI-generated pictures** for the face cards, in one consistent style, instead of pictures from the web.
  Still possible with the existing script (cut-out + face box), and the result could go into the public repo if
  the pictures are your own.
- **Make trump cards stand out in your own hand.** Today they only get a thin yellow outline.
  Tried on 2026-12-07 and rejected: a small Gomu Gomu no Mi (`Pictures\...\OnePiece\Logos\gomugomunomi.jpg`) on each
  trump, at the picture's center, lower center, top edge, or the center of the visible part. Keep in mind:
  - on phones the cards overlap, so only the left strip with rank and suit is visible on most cards
  - anything on the picture covers the characters' faces
- Smaller card files: see [Performance](#5-performance-battery-and-page-load).

### Screens
- [ ] **One Piece look for the game analysis (replays, `web/js/replay.js`, `replay-analysis.js`).** Added upstream
  after this design was made; it already shows the chosen card deck, but has no One Piece styling yet (checked
  2026-12-10: `theme.css` has no rules for it). Ideas: the move list as a ship's log on parchment, the replay table as
  the same deck as in the game, the controls as wooden or brass buttons. Check it at laptop and phone size, and that
  Classic, Cards and Light blue stay unchanged. The live analysis panel next to the game (on `live-analysis`) uses
  the same styles.
- [ ] **Durak wanted poster: test the rating with real accounts** (the mock server has none, so only the 1200
  fallback was seen). The poster itself is done (see [Done](#done)). Drafts: `Pictures\...\OnePiece\Durak_Poster_Drafts\`;
  the empty poster is made by `tools/card-art/onepiece/make_wanted_poster.py`.
- **Rating changes as a Big News Morgans newspaper.** After a ranked game, show the changes in rating and in the
  rankings as a front page of the World Economy News Paper (Big News Morgans' paper): a headline about the Durak,
  everyone's rating change (+/−), and who moved up or down in the rankings. Needs the ratings after the game from
  Durak Ranked (like the bounty on the wanted poster, `web/js/end-poster.js`), so only for signed-in players.
- **Game screen background.** Today: blue gradient with drawn waves, plain wooden table. A sample sheet (2026-12-06)
  with a sea-and-sky scene with a distant ship, a faint sea chart with a compass, a lawn deck, planks with nails and a
  rope rim, and a faint Jolly Roger on the table was rejected ("not satisfied"). Start again from something else.
- **A living character beside the table (laptop only at first).** *Started 2026-12-07 as the Law lobby intro, see
  "Current work" above. The notes below are the original analysis; the decoration lives inside the rebuilt screen and
  uses the `--clock` / `--first-since` marks instead of a separate element.* The user makes the character (Blender,
  Krita, ...), delivered as **separate transparent PNG layers of the same size** (body, head, arms, eyelids, maybe hair
  or coat). Claude animates it with CSS: breathing (chest scales from the waist, head follows), blinking, a slight sway.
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

### One Piece effects (old Phase 6)
The card motion they need exists now (`web/js/motion.js`); the hooks for designs do not yet (see
[Animations](#animations-old-phase-5-the-rest)).
- **Ambient:** moving waves along the bottom, a waving Jolly Roger near the deck, drifting clouds (desktop only).
- **Events:** a splash or slash when a card is played, a "clash" flash when an attack is beaten, cards pulled in
  when the defender picks up, a trump reveal at the start.
- **Game over:** a wanted-poster moment for the Durak after the 4-second "Game over" pause; a crown or straw hat for
  everyone else.

### Easter eggs
- Straw Hat avatars for players with matching names (like the existing `AVATARS` map in `app.js`).
- A Gear 5 effect when someone beats an attack with a trump 2.

### Rights
- [ ] **Logos out of git?** The two redrawn logos (Straw Hat and Heart Pirates Jolly Rogers,
  `web/themes/onepiece/img/straw-hat-jolly-roger.svg`, `heart-pirates.svg`) are in the public repo. Low risk, but they
  are symbols of a trademarked series; they could be kept out of git like the cards.

---

## 2. Designs for everyone

### Theme engine
- [ ] **Theme template (old Phase 7).** Done: the guide (`tools/README.md`, Part 1), the screenshot tools, the card
  tools, card sets. Still open:
  - `web/themes/_template/` with a documented `theme.json` and placeholder images
  - a checker for designs (`tools/check-theme.mjs` or Python): `theme.json` valid, all card files there with the right
    sizes, total size within budget, text contrast
- [ ] **Warning when the card folders are missing:** the cards are not in git; a server built without them silently
  shows the default cards. A line in the deploy checklist and/or a warning when the server starts.
- **Room-wide design:** the room host picks a design for everyone in the room; each player's own setting stays the
  default. Needs one extra field in `ROOM_UPDATE` (`message.hpp`, `message.cpp`, `msg_handler.cpp`, `protocol.js`):
  a protocol change, not a game logic change.
- **Upload a design in the browser:** pictures or a zip picked in the app, stored only on that device (IndexedDB).
  Pictures must be shown as `data:` URLs (the CSP blocks `blob:`), or the CSP has to be widened.
  Could be combined with the repo folders that exist now.
- **`.webp` support:** one line in `mimeType()` (`Networking/src/network_server.cpp`); card files 30–50% smaller.

### ASCII design (branch `ascii-theme`)
Done (commit `f353e83`): look, six decks (Neon, Typewriter, Matrix, each with the owner's J/Q/K pictures or with
faces drawn in code), winter sunset background (`winter-bright` in use), lobby suit, extras, card animations
(play dissolves, pick-up swirls in, beaten cards burn). The J/Q/K pictures are the owner's own.
Settings → Background (theme.json `backdrops`): Winter sunset (default, `web/js/ascii-sunset.js`), Drifting suits, saved per
device and design; the ASCII decks (and One Piece's) are only offered while their design is chosen.
Ocean waves and Han river sunset (`web/js/ascii-ocean.js`, `ascii-hanriver.js`, drawn by `ascii-scene.js`): ports of
Python animations by @leo.code.art (credit kept, see `CREDITS.md`); waiting for the owner's verdict.
- [ ] **Real game and phone test (step 8):** how the animations feel, readability of the winter background, battery.
- [ ] **Small leftovers:**
  - `winter-bright`: the big tree stands out less against the dense sky than in `winter`; make it stronger
  - Typewriter and Matrix photo decks: a few cards slightly over the 100 KB guideline (up to 112 KB); fewer colours
    or a smaller picture area for those
  - end of a round: new cards fly in from the deck while the beaten cards are still burning; check in a real game
    whether it feels busy, else start the drawing after the burning
- **Improved background** (`web/js/ascii-backdrop.js`; today: suits drift upwards, dust twinkles, half strength in
  the game):
  - reacts to the game: the trump suit leads during a game, a played card sends a ripple through the characters,
    a pick-up pulls the suits down, the end of a round makes them scatter (needs the event hooks below)
  - depth: two or three layers at different speeds and sizes (parallax), some suits turning slowly in 3D (the same
    code as the lobby suit)
  - smoother motion: suits fade in and out at the page edges instead of wrapping, positions finer than one cell
  - follows the deck: green code rain behind the Matrix deck, ink on paper for Typewriter
  - reacts to the pointer / touch: suits drift away from the finger
  - phones: fewer suits and frames when the battery saver is on
- **Scene backgrounds from a picture or GIF** (asked 2026-12-15, e.g. a snowy winter night): a still picture turned
  into characters once (build script), the motion made in code on top (falling snow, twinkling stars, smoke,
  drifting clouds), so it loops forever and stays small; a GIF's frames turned into character frames instead when the
  motion itself is the point. Same canvas and Settings → Animations rules as the suits.
- **More moving backgrounds to choose from:** flowers (petals drifting, stems swaying), an ocean (rolling waves of
  `~`). Settings → Background exists: add the effect to `web/js/effects.js` and a line to `backdrops` in theme.json;
  each one calm enough to play in front of. Maybe small previews in the Background list.
- **ASCII cards for when the pictures don't load:** today a card picture that fails falls back to the default card
  pictures (`theme.js`), so the design suddenly shows non-ASCII cards. Instead: cards typed as text in the browser
  (rank, suit and frame in characters, no picture file), so the look holds on a slow or broken connection.
- **"Basic" ASCII deck without pictures for J, Q, K:** the face cards drawn only with characters (a big letter J / Q / K
  and the suit, maybe a simple crown or hat made of characters), no photo or poster. Small files, no question about
  where the pictures come from, so it can always go into git.

### Space design (branch `space-theme`, ideas from 2026-12-18)
Planets, spaceships, the universe. Main focus: **lobby and game screen**. Design only, no game logic changes. Being
built step by step from `docs/space/ROADMAP.md` (progress = its ticked boxes; on 2026-12-18 the hidden shell A1 and the
glass UI and fonts A2 are done, open with `?preview=space`). The items below are ideas. ★ = the more unusual ones.

**Main idea that ties it together (recommended): the table is a small solar system.**
- **The deck is a star:** it shrinks and dims as cards are drawn; when the deck runs out it collapses into a white
  dwarf. A timer you can see for the whole game.
- **The beaten pile is a black hole:** beaten cards spiral in and stretch as they fall; the black hole grows as the
  game goes on.
- **The trump suit is a planet:** each suit has its own planet; when the trump is shown, that planet rises behind the
  table and gives the table the trump's colour.
- **The players are ships** parked in orbit around the table.

**Lobby (room)**
- **Docking ring:** every player who joins is a ship flying in and docking at a ring station; Ready lights up the
  ship's engines; when the host starts: countdown, then a warp jump straight into the game screen. (Recommended,
  together with the name planets below.)
- **Mission control:** green telemetry screens, crew badges for the players, a "GO / NO-GO" check where Ready becomes
  **GO**; the host is the Flight Director.
- ★ **Room code as a constellation:** the 4 letters drawn as stars joined by lines ("meet me at constellation XKTR").
- ★ **A planet made from each player's name:** the same name always gives the same planet (colour, rings, moons,
  craters); used as the avatar on every screen.
- **Radio telescope:** players who join appear as signals rising out of the noise on a waveform.

**Game screen**
- **Attack:** the card flies in like a comet with a short glowing trail.
- **Defence:** a shield bubble flashes where the defending card covers the attacker.
- **Pick-up:** a tractor beam pulls all table cards into the hand.
- **Floating hand:** the cards in the hand drift slightly, as in zero gravity.
- ★ **Doppler colours:** cards coming toward you slightly blue, cards moving away slightly red (real physics, still
  visible on a phone).
- ★ **Lensing around the trump card:** the stars behind it bend, like light around something very heavy.
- **Whose turn:** a radar sweep or a comet pointing at the attacker.
- **A player runs out of cards:** their ship jumps to warp and leaves the table ("escaped").
- ★ **Tilting the phone:** the starfield shifts in layers, so it looks deep (iPhones ask for permission once).
- **Table surface:** the dark side of a planet seen from orbit, with city lights, while the line between day and night
  slowly moves across it.

**Cards (2–3 decks, like the ASCII decks)**
- ★ **Pips as moons:** the suit symbol is a planet and a 7 has 7 moons orbiting it; the ace is a sun.
- **Star chart:** dark blue blueprint style, the pips are stars connected into constellations.
- **Mission patches:** each card looks like an embroidered round mission patch.
- **1950s pulp sci-fi:** ray guns, round rockets, poster colours.
- Face cards: jack = pilot / astronaut, queen = alien queen or ship's AI, king = captain or emperor. Drawn by the owner
  or made by a script, not taken from existing art.
- Card back: a spiral galaxy, or a gold disc in the spirit of the Voyager Golden Record.

**Other screens**
- **Home:** in orbit above a planet; the tabs become places on a star map: Puzzles = an asteroid field of "missions",
  History = the ship's log, Records = a hall of fame, Rankings = a galaxy map, Friends = radio contacts, Profile = an
  astronaut ID card.
- **Winners:** a safe landing or re-entry.
- ★ **Loser (durak):** "LOST IN SPACE": the loser drifts away in a spacesuit, with a newspaper-style headline poster
  ("Signal lost: [name] stranded").
- **Replays:** the ship's black box recorder.
- **Settings:** a panel of toggle switches.
- **Connecting:** "Establishing contact…" with radio static; toasts are short radio calls.

**More unusual extras ★**
- **The real sky:** the background shows today's actual moon phase, worked out on the device (no outside data).
- **Rare events:** now and then a satellite slowly crosses the table; a comet passes in December.
- **Hidden supernova:** tap the star (the deck) 10 times and it explodes.
- **Time-delay joke:** cards from far-away seats arrive with a tiny "light-speed" delay and trail (visual only).
- **Moving between screens:** a short hyperspace jump with streaking stars.

**Later (from the planning on 2026-12-18; the plan is `docs/space/ROADMAP.md`)**
- **Important: the hammer and sickle.** Showing Soviet symbols in public is banned in Lithuania, Latvia and Ukraine
  (restricted elsewhere) and may offend players. For now the Soviet flag keeps it; decide in roadmap D9: a Settings
  switch, or "СССР" lettering and a pennant instead of the emblem.
- **Twilight colours on the home sky:** around the real sunset and sunrise the horizon glows in real twilight colours
  and the stars fade in (for now the sky is always drawn as night).
- **First person with a glove:** in the landing intro, your gloved hand holds the flag pole (from a real 3D scan of an
  Apollo suit, Smithsonian, CC0). For now only your shadow is seen.
- **A table made from lander parts:** improvised from a Soviet lander's foil-wrapped panels and struts, instead of the
  folding camp table.
- **Cosmonauts at the table during play:** one per other player, gold visors down, sitting around the table while
  the game is played (for now they disappear when the game starts).
- **A richer home horizon** (2026-12-19, A7): a distant tree line on the hills, or another landscape such as desert
  mesas or a canyon rim. For now the silhouette is low hills only. At the 15° telephoto view (D7) any trees must look
  far away and small.

**How it fits the engine:** a folder design `web/themes/space/` with `theme.json` hooks (effects, backgrounds, decks per
design; the "backdrops" list and per-design decks are on `ascii-theme`, not yet upstream) and a card-building script
like `tools/card-art/build_ascii_cards.py`.

### Animations (old Phase 5): the rest
The card motion is done and merged (`web/js/motion.js`, PR #13, see [Done](#done)). Still open from the plan:
- **Persistent layer:** a `#scene` element next to `#app` in `index.html` that `render()` never rebuilds,
  for ambient effects that must not restart on every move.
- **Event hooks for designs:** the event detector exists inside `motion.js`; designs can't hook their own effects
  onto its events yet (card played, attack beaten, defender picked up, cards discarded, cards drawn, trump revealed,
  game over).
- **Settings:** always follow `prefers-reduced-motion` (done); an "Effects: on / reduced / off" switch in Settings,
  next to Design (today: Animations on/off).
- **Performance:** animate only `transform` and `opacity`, no animated full-screen blur, 60 fps on a mid-range phone.

### Sound and music (old Phase 8)
- Needs a small server change (file serving only, not game logic): `.mp3` / `.ogg` in `mimeType()` in
  `Networking/src/network_server.cpp`.
- Audio starts only after the first tap (browser rules), mute switch per device, short effects on the animation
  events, optional quiet music. Small files (the server's 64 MB limit is shared).

---

## 3. Game screens and layout

- [x] **Card slots overlap on the round table at about 1000 px wide** (seen 2026-12-10, with and without the live
  analysis): the six empty slots are drawn over each other. From the round table's own layout (`.fit`), not from a
  design. *Fixed 2026-12-16: the table cards were at least as big as the hand cards (`max(var(--fit-card), …)`), which
  beat the limit of 8 cards across; now the width limit wins (also at 1280 and 1920 px, where it happened too).*
- [ ] **Phone sideways, row layout:** the game used to scroll on phones in landscape (wider than 720 px but very
  short). Fixed for the default seats around the table (`.fit`: the game always fits the screen). Still to check: the
  row layout (Settings → Seats: row), which doesn't use `.fit`. *Checked 2026-12-23 (mock server): it still scrolls. At
  844 × 390 the page is 703 px high and the hand is completely below the screen; at 1246 × 638 it is 761 px high.*
- [x] **Easier on phones** (2026-12-23, after playing at phone sizes against bots): "I'm ready" stays on the screen,
  larger Done / Pick up right above the cards, the screen stays on during a game (Wake Lock), a refused move says why, a
  second tap plays a card that has only one spot, and cards that can't beat the attack are darker (Settings, Card help).
- **Big hands on phones:** with 18 cards each one shows a strip of about 20 px. Slide a finger over the cards: the one
  below it grows, letting go selects it.
- **Profile pictures** (asked 2026-12-16): every player shows a picture they chose. Today the picture comes from
  the typed name: a few names have one in `AVATARS` (`web/js/app.js`, files in `Client/resources/skins`), everyone
  else gets the default. Ideas, from cheap to more work:
  - pick one of a set of built-in pictures (any design can bring its own set), kept with the Durak Ranked account
    (a column in `profiles`), so it is the same in both apps and on every device; guests keep the default
  - upload your own: needs storage (Supabase Storage), a size limit and shrinking to a small square, and a way to
    remove bad pictures. The CSP only allows images from the game server itself (`img-src 'self' data:`,
    `Networking/src/network_server.cpp`): serve them through the server, or add the storage address there.
- **A spectators' island** next to the table, with everyone who is watching. (Players around the table, also for
  spectators, is done.) Some of this may only fit on laptop; on phones the table fills almost the whole screen.

---

## 4. Analysis, replays and fun facts

### Live analysis (branch `live-analysis`), follow-ups
- [ ] **Ranked pause only tested on the server.** The live analysis pauses in ranked rooms while a player hides their
  cards; only `Test/test_room.cpp` covers it, not a browser (the real-game test uses a casual room with bots).
- **A replay with part of its analysis done opens with the panel closed.** It could open with the analysis on and
  compute only the missing moves.
- [x] **A "Watch replay" button in the lobby** for people who watched the game (2026-12-16: on the "Last game"
  card, also when the game had no fun facts).

### End-of-game fun facts
- [ ] **Tune the thresholds** (constants at the top of `web/js/fun-facts.js`). In 10 test games against bots:
  "held 7 of the 13 trumps" appeared in 3, probably too often with 3 players (almost the whole deck passes through the
  hands; 8 would be rarer). *2026-12-16: raised to 8; check again after some real games.* The deal-luck fact (+10 for the Durak, −15 for a player who got out) never appeared.
- The fun facts only use what is cheap: counts from the recording, the luck of the deal and the streaks in the room.
  Left for later:
  - **Blunders, accuracy, great moves** ("Nami made 3 blunders", "Zoro played at 94% accuracy"): wait until the move
    grades (`web/js/analysis.js`) are reworked. They need the whole analysis: about 10 s on a PC, longer on phones.
  - **Comebacks** ("Luffy was 85% likely to be the Durak after move 20 and still got out"): needs the Durak chance
    after every move (the review's graph), roughly 5–10× the work of the deal luck.
  - **Ranked streaks across rooms and days** ("Zoro hasn't lost a ranked game in 7 games"): needs a new function in
    the Durak Ranked project that returns the current streak of every player of a game by user id. The web client can
    only read the signed-in player's own history (`rpc/my_game_history`).

### Records (branch `records`, 2026-12-11)
- **Built:** the Records tab on the start page (`web/js/records-tab.js`) with 13 records of ranked games (most trumps at
  once, trump collector, Durak with the most trumps, biggest hand, biggest hand without losing, pick-ups, reflects,
  longest 2-player endgame, biggest comeback in it, win and loss streaks, wins without trumps / with at most one). Everyone tied holds a record; "Watch" opens the replay at the moment
  (`?replay=<id>&step=<n>`). The game server keeps them (`Server/src/records.cpp`): `records.json` (public, served as
  `/records.json`) and `records-state.json` (private: user ids, running streaks) next to the replays; record replays
  are never deleted. Only ranked games count (signed in, no bots); counting starts with this version.
- [x] **A notice on the end screen when a game sets or ties a record** (2026-12-23), also on the watchers' "Last game"
  card: `recordsOfGame` in `records-tab.js` looks for the game's replay id in `/records.json`.
- **Ideas:** more records (biggest pick-up, longest game); the fun fact "hasn't lost a ranked game in 7 games" (the server now knows ranked streaks across rooms).
- [ ] **Recover older ranked games** (one-time import on the live server): records only count games from the version
  that added them, because no single place has both moves and accounts: Durak Ranked has the accounts of every game
  (`game_ref`, players, Durak, start) but no moves; the replay files have every move but only typed names, and are
  deleted after 120 days. Both use the same id (`game_ref` = replay id), so the last 120 days could be imported:
  match each replay to its Durak Ranked game, replay them in date order (for the streaks) through `Records::update`.
  Open question first: does Durak Ranked keep the players in the order the server sends them (by seat, the same
  order as in the replay)? If not, seats can only be matched by username, which fails when people typed another
  name in the room. Check that in the Durak Ranked project before writing the import.

---

## 5. Performance, battery and page load

From the check on 2026-12-06 (portrait deck 2.0 MB, wanted deck 2.4 MB, default cards 4.3 MB, the rest of the
design ~75 KB, server memory ~16 of 64 MB) and the audit of 2026-12-10 (on `origin/transition-to-web-app`).
In order of what they bring:
- [x] **Draw once per frame, not once per message (phones: battery, smoothness).** *Done 2026-12-10 on
  `audit-efficiency-security` (`scheduleRender` in `app.js`): in a whole game the screen is now rebuilt about 0.2 times
  per server message instead of 1.05 (109 instead of 653 times). A new screen is still drawn at once (so the deal
  flies), and callouts wait for the redraw. `e2e.mjs` fails if it goes above 0.6.* A single move sends about 3
  messages (cards, roles, buttons: `CARD_UPDATE`, `BATTLE_STATE_UPDATE`, `AVAILABLE_ACTION_UPDATE`). Each one
  rebuilds the whole game screen in `render()` (`web/js/app.js`, end of `handleMessage`), measures where every card is
  (`captureScene` in `motion.js`, forced layout) and starts the card animations. Fix: collect the messages that arrive
  together and draw once in `requestAnimationFrame`. About two thirds less work per move, and the cards fly once
  instead of starting over. Touches every screen: needs the full test run.
- [x] **JS and CSS are downloaded in full on every visit (page load).** *Done 2026-12-10 on
  `audit-efficiency-security`: every static file has an `ETag` (the start of its SHA-1); a file the browser already
  has comes back as `304 Not Modified` with 0 bytes instead of ~99 KB for `app.js`. Checked by
  `tools/test/server-limits.mjs` and the `HttpCaching` tests.* They are sent with `Cache-Control: no-cache`
  but without an `ETag` or `Last-Modified` (`sendHttp` in `Networking/src/network_server.cpp`), so the browser can't
  ask "has it changed?" and loads all 23 modules and the CSS again every time. The server already holds every file
  in memory (`loadStaticFiles`): give each a hash as `ETag` and answer `If-None-Match` with `304 Not Modified`.
  Repeat visits then download almost nothing; `no-cache` stays, so updates still arrive at once.
- [ ] **Smaller card images: 300 × 436 instead of 500 × 726** (all decks, also the default cards in
  `Client/resources/cards`, up to 285 KB each). Browsers unpack every card at full size (~1.45 MB of memory each, up
  to ~80 MB for a whole deck) although a card is never shown wider than about 110 px (≈ 300 real pixels on a sharp
  phone screen). At 300 × 436: about 64% less memory and roughly half the file size, no visible difference.
  - One Piece decks: change `W`/`H` in `build_cards.py`, the size check in `preview.html` and `SPEC.md` (the ratio
    stays the same), then raise `?v=` in `theme.json`.
  - Default cards and end screens: resize once. `durak_end.png` and `king_end.png` in `Client/resources/icons` are
    1172 × 1566 and 1.1 MB each; the avatars in `Client/resources/skins` up to 510 KB.
  - Together with `.webp` support (see [Theme engine](#theme-engine)) even smaller.
- [ ] **Lobby animation stops after a while:** the ROOM sphere "breathes" endlessly while someone waits in the lobby
  (`op-room-breathe … infinite` in `theme.css`). Cheap (graphics chip only), but it never stops; e.g. stop after a
  few breaths.
- [ ] **Sea background on its own layer:** `background-attachment: fixed` on the page (`background: … fixed` at the
  top of `theme.css`) makes desktop
  browsers redraw it while scrolling the home screen. Move it to a fixed layer (e.g. `body::before`) instead.
- **Server: each message is turned into text once per recipient.** The battle sends the same update to every player
  and serialises it each time (`Server/src/battle.cpp`, the `BattleStateUpdate` loops). Server CPU is low anyway;
  only worth doing together with other server work.

---

## 6. Security

From the audit of 2026-12-10 (on `origin/transition-to-web-app`). Checked and fine: message size and rate limits,
the limits on sign-ins, invites, chat, uploads and room code guessing; no HTML from outside (`dom.js`, only text
nodes); the content security policy; replay file names (32 hex characters only); hidden hands (only sent when a player
shows them); sign-in tokens never logged; the bot arena (no network, Node permission model, no imports, frozen
between moves, C++ includes and inline assembly checked); the Docker setup (read-only, no capabilities, own user).
- [x] **The deal can be worked out from your own cards (cheating, ranked).** *Fixed 2026-12-10 on
  `audit-efficiency-security`: seeded with 256 bits from `SecureRandom`. Test `ShuffleSecurity` (300,000 deals, none
  repeated; with the old seed it found 8).* `CardManager::shuffleCards`
  (`Server/src/card_manager.cpp`) seeds `std::mt19937` with a single 32-bit `random_device` value, so there are only
  about 4 billion possible decks. A player who knows their 6 cards and the trump card can try every seed and recover
  everyone's hands and the draw order: hours on one core, minutes with more. Fix: seed with 256 bits
  (`std::seed_seq` of 8 `random_device` values) or shuffle with `SecureRandom`. A few lines, nothing visible changes;
  a C++ test can check that two games never share a deal.
- [x] **The server can be filled up from a few machines (taking it down).** *Fixed 2026-12-10 on
  `audit-efficiency-security`: IPv6 counts by /64, at most 8 waiting sessions per address (the oldest ends early,
  logged), and the limit table forgets only addresses whose limit has fully recovered (new addresses are refused only
  above 100,000). Kept on purpose: 32 open connections per address (decided 2026-12-10, so groups behind one router
  never notice), which means about 13 different addresses can still fill the 512 places; a smaller limit per address
  or more places would be the next step if that ever happens. Tests: `AddressLimits`, `server-limits.mjs`. Not
  tested: the limit table above 10,000 addresses.* Original finding: A dropped connection's session waits 90 s
  for a reconnect and still counts towards the limit of 512 (`attachSession`, `Networking/src/network_server.cpp`).
  One address can open about 28 such sessions in 90 s (10 at once, then one every 5 s), so about 20 addresses fill
  the server and everyone else sees "server full". With IPv6 one machine has millions of addresses, and all
  per-address limits treat each one separately. And when 10,000 addresses have been seen, the whole table of
  new-connection limits is cleared (`handshake_buckets.clear()`), which resets everyone's limit. Fix:
  - count IPv6 addresses by their /64 block;
  - limit waiting (dormant) sessions per address, or drop the oldest waiting session when the server is full;
  - remove the oldest entries of the limit table instead of clearing it.
### Second audit (2026-12-10, on `transition-to-web-app` at `5fb1d1d`: with live analysis, fun facts, puzzles)
Ranked by priority. Tried against a local release build and blocked: attacking with cards you don't hold ("Illegal
move: those cards are not in your hand", `Room::validatePlayCard`) and playing one card twice (placed once, the cards
arrive as a set, `message.hpp:200`). No keys in the code or in any of the 813 commits of history.

1. [ ] **Puzzle XP is whatever the browser says (cheating, puzzles). Do this first.**
   - *Problem:* when a puzzle is solved, the browser works out the XP and sends it:
     `rpc('record_puzzle_solve', { p_puzzle, p_xp })` (`web/js/puzzles.js:310`, `:321`). Any signed-in friend can
     call it from DevTools with `p_xp: 99999` and jump to the end of the road, where all their friends see it. Even
     with a correct value they can mark every puzzle solved without playing it, because only the browser checks the
     solution.
   - *Why fix it:* the road with your friends only means something if the XP is real. It takes one line in DevTools
     and needs no skill. Not verified: the SQL function is in the Durak Ranked project
     (`202612100001_puzzle_xp.sql`), so it may already limit the value.
   - *How:* in Durak Ranked, `record_puzzle_solve` decides the XP itself:
     - look up the puzzle's level (a small table of puzzle id → level, filled from `web/puzzles/bank.json`) and
       ignore `p_xp`, or at least cap it at 80 (level 5 × 2 for the daily puzzle);
     - accept each puzzle once per user (a unique key on user + puzzle);
     - refuse unknown puzzle ids.

     Claiming a solve without solving can only be stopped by checking the moves on a server, which isn't worth it for
     a friends' leaderboard. Check: a call with `p_xp: 99999` stores at most 80. Effort: small, in the other project.
2. [x] **A missing card crashes the server instead of being refused (robustness).** *Done 2026-12-23: `attackCard` and
   `defendCard` check it themselves, change nothing and return `false`; also an attack on a full table. Test
   `CardsThatCanNotBePlayedChangeNothing` (with the old code it crashes).*
   - *Problem:* `CardManager::attackCard` (`Server/src/card_manager.cpp`) only checks "is this card in the hand"
     with `assert`. The release build (`-DNDEBUG`, Dockerfile) removes asserts, so if the card were missing,
     `erase(end())` would corrupt memory and crash the server, ending every room at once.
   - *Why fix it:* today nothing reaches it, because `Room::validatePlayCard` checks the hand first (both attacks
     above failed). But it's one forgotten check away: a new path that plays cards (puzzles on the server, a bot, a
     refactor of `battle.cpp`) would turn a cheat attempt into a crash for everyone.
   - *How:* replace the assert with an `if` that logs and returns `false` (the same for the full-table case, where
     `free_slot` stays −1 and `middle_[-1]` is written). A C++ test calls `attackCard` with a card that isn't in the
     hand and checks the hand and table are unchanged. Effort: small.
3. [ ] **Hidden ranked hands reach watchers afterwards (hidden information, ranked).**
   - *Problem:*
     - (a) A ranked player who hides their cards and later shows them gives watchers the whole game so far,
       including their hands from the hidden part: the live analysis sends the full recording on (re)start
       (`Room::syncLiveAnalysis`). A misclick on "show" is enough, as long as everyone else shows at that moment.
     - (b) Since the live analysis, watchers get the replay id at the end of every game, and the replay holds every
       hand of the whole game.
   - *Why fix it:* it doesn't help anyone win (only past cards, never future draws), but it breaks what "hide my
     cards" promises. Lower priority than 1 and 2.
   - *How:*
     - for (b), send watchers the replay id only in casual games, or when every player showed until the end;
     - for (a), in ranked rooms start the live analysis from the moment everyone shows: send only the steps after
       that, and the graph starts there.

     A `test_room.cpp` case covers both. Effort: small.
   - *Looked at 2026-12-23, not small:* (a) the analysis plays the recording from the deal on (`Game.replayStates` in
     `web/js/engine.js`), so it can't start in the middle of a game yet: the engine first has to start from a position.
     (b) ranked hands are hidden by default, so most watchers would lose "Watch replay" and the fun facts: decide first.
4. [ ] **Watchers can coach players through the chat (cheating, by design, minor).**
   - *Problem:* people watching and players who are out can chat to everyone during the game. In casual rooms they
     see all hands, and with the live analysis they see each player's Durak chance, so they can tell a player
     "Zoro has two trumps" or "you're at 80% to lose".
   - *Why fix it:* only if it actually happens. Among friends that's a social question more than a technical one,
     and the analysis never suggests a move.
   - *How:* while a game runs, chat from people watching goes to "watchers only" by default (the quiet chat that
     already exists); they can still switch it. Effort: small.
- [x] **Cloudflare tunnel: read the client address from `CF-Connecting-IP`** (minor). *Done 2026-12-17:
  `DURAK_PROXY_HEADER` names the header; the tunnel setup sets it to `CF-Connecting-IP` (`WsUtil::proxiedAddress`).* With `DURAK_TRUST_PROXY` the
  server takes the last `X-Forwarded-For` entry. Behind Caddy that is right; behind the tunnel it should be too, but
  `CF-Connecting-IP` is the header Cloudflare documents for it. A one-line change for the tunnel setup only
  (`deploy/docker-compose.tunnel.yml`).

---

## 7. Testing

The core and a real game end to end are done (`tools/test/`, see its README).
- [ ] **Real phone:** play a round from a phone (`http://<your-ip>:42069`). Under WSL the phone needs a Windows port
  proxy first; the commands are in `tools/README.md`, Part 1, section 8. So far the phone layout was only checked in
  headless Chrome. If possible also on an **older Android phone**: that is where card memory and animations would
  show problems first.
- **JS unit tests** (about 1 h for a small set): `node --test` for the card ↔ number mapping and messages of
  `protocol.js` and a few rules of `engine.js` (beating, reflecting, who attacks next). (`contract.mjs` already checks
  that the client's and the server's numbers match; `fun-facts.mjs` on `live-analysis` is the first unit test.)
- **ESLint via `npx`** (about 30 min, no `package.json`): `no-use-before-define`, `no-undef`, unused variables,
  without running the code. Mostly overlaps with the smoke tests, but also covers code paths no scene reaches.

---

## Done

Everything built on the branch `OnePieceTheme` and merged upstream with PRs #3 and #4; how and why:
[`tools/README.md`](tools/README.md), Part 2.

- **New cards for everyone** (2026-12-11): who is dealt 5 or more cards of one suit can ask for a new deal (new hands,
  new trump) before the first move. Only then the server holds the first move (`Room::deal`), for 15 seconds at most;
  the others see that somebody may ask, not who. No limit on repeats, casual and ranked; bots never ask. In Learn
  to play there are 60 seconds (the introduction covers the table) and the coach explains it. Only the deal that is played is recorded.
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
- **Card polish** (2026-12-06):
  - **Jacks show their whole figure:** `"whole": true` in `faces.json` fits the whole cut-out into the card window
    instead of placing it by the face, so Law's sword, Ace's necklace and Zorro's swords are on the card.
  - **One background per rank:** kings on a gold sunset, queens on a rose dusk, jacks on a blue night, each with manga
    sun rays in the sky ("A + B" of a sample sheet with five options). `"rank_moods": true` and `"rays": true` in
    `_settings` of `faces.json`; colours in `MOODS` in `build_cards.py`.
  - **New pictures from `Backups`:** Hancock, Robin, Whitebeard, Shanks, Ace. Hancock and Shanks were cropped out of
    bigger scenes before the cut-out; Robin's light shirt came out see-through (fixed with the new `keep` option,
    buildings removed with `erase`); Ace: first a transparent close-up, then replaced by `Ace2.jpg`, a waist-up figure
    on white, so he is a whole figure like the other jacks (`scale` 1.25; Zorro got 1.2 too, both were smaller than
    Law and Sanji).
  - **Version tag on the card pictures:** `theme.json` → `cardSets` uses `cards/{key}.jpg?v=2`. Browsers keep card
    images for a day; a test run showed Hancock's old placeholder until three refreshes. **After every card rebuild,
    raise `v=`** (2 → 3) in `theme.json` and commit it, so every browser loads the new cards at once. The server
    ignores everything after `?`; `theme.js` accepts only `?v=<letters, digits, dots, dashes>`.
- **Every card at 32 px** checked in `tools/card-art/preview.html` (2026-12-06), for both decks (`cards/` and
  `cards-wanted/`), opened with the preview's one-click buttons and rendered at phone pixel
  density (3×); all 56 files found, all 500 × 726; every rank and suit readable in the 32 px hand, also on the wanted
  deck's tabs.
- **Getting it to the friends** (2026-12-06/07): synced with the web app branch, pushed, PR `OnePieceTheme` →
  `transition-to-web-app` merged (PR #4, with the decor engine and the Law intro). Card zip + instructions for Friend 2:
  `Downloads\onepiece-cards.zip` and `onepiece-cards-INSTRUCTIONS.md` (unpack into `web/themes/onepiece/`, rebuild;
  `tools/README.md`, Part 1, section 7).
- **Decor engine** (2026-12-07): `theme.json` → `"decor"` adds empty elements to a screen for the design's CSS
  (left out when the pictures it `needs` are missing), and `.room-first` marks the first visit of a room.
  Used by the Law lobby intro.
- **Law ROOM hardening** (2026-12-07, `law-room-v4`, commit `1db1bc8`):
  - **Late theme load:** on a direct invite link the lobby can show before `theme.json` and the picture check are
    done; the intro then started as the old ROOM and switched to Law halfway. Now the intro starts again from the
    beginning when the decor appears within 1 s of entering the room (`web/js/screen-marks.js`, `LATE_DECOR_MS`).
  - ~~Stale cached JS~~ and ~~a version tag for `theme.css`~~: **not needed.** The server sends `.js`, `.css` and
    `.json` with `Cache-Control: no-cache`, so browsers always load them fresh. Only pictures and fonts are kept for a
    day (hence the `?v=` tags for cards).
- **Durak end screen: a wanted poster** (2026-12-07, merged with PR #4). Everyone sees a wanted poster of the Durak:
  Robin's poster from `Pictures\...\OnePiece\Wanted\Robin.jpg` with her photo, name and bounty erased, the
  `durak_end.png` drawing in the frame (bigger, cut off at the bottom). The name and the bounty are written on it by
  `web/js/end-poster.js`: the bounty is the Durak's Total rating, or 1200 for guests, bots, players who are not signed
  in, or when Durak Ranked can't be reached. Files: `img/wanted-durak.jpg` (+ `-mask.png`, `ink-mask.png`), CSS block
  "The Durak's wanted poster" in `theme.css`. The poster picture is only on the server since
  2026-12-24, not in git.
- **Card motion** (2026-12-09, merged with PR #13): `web/js/motion.js`. Cards fly hand/seat → table, table →
  defender or off the table, deck → players in the server's draw order (first attacker, around the table, defender
  last), and the deal at the start. Settings → Animations (on/off, off by default with reduce motion). What a player
  did stays on the seat while it counts (server: `done` and `picked_up` in BATTLE_STATE_UPDATE), plus a short callout
  ("✓ Done", "Picks up!", "↪ Reflects").
- **Players around the table** (PRs #10–#12): seats around the table in playing order, also for spectators (who
  joined late or finished early), checked with 2 to 6 players at laptop and phone size; the game fits the screen
  without scrolling (also on phones held sideways).
- **Animation tools** (2026-12-07): `tools/screenshots/frames.mjs` (frames in real time), `inspect.mjs` (computed
  styles), `sheet.py` (frames or versions side by side).
- **Tools and docs:**
  - `tools/README.md`: the guide for new designs and how this design was made
  - `tools/screenshots/`: mock server and screenshots of every screen, also per card set (`CARD_SET=wanted`)
  - `tools/card-art/`:
    - spec and build script (cut-outs, face boxes, whole figures, poster mode)
    - an `overview.jpg` of the 12 face cards after every build
    - `preview.html` with one-click buttons for the default cards and both One Piece decks
  - `tools/test/`: static check, protocol contract, smoke tests of every screen, C++ tests, a real game end to end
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
| Tests | `Test/`, `tools/test/` | C++ tests, plus the web tests (`tools/test/run.sh`: static check, contract, smoke tests of every screen in every design, a real game). Screenshots for designs: `tools/screenshots/` and the checklist below. |

### Checklist for every change
- [ ] Classic, Cards and Light blue unchanged (screenshots before and after).
- [ ] Laptop (≥ 1280 px), tablet (~800 px), phone (360–430 px), phone sideways.
- [ ] Every screen: home tabs, player sheet, lobby, game (all roles), game-over pause, game over, Durak, toasts, banner, bubbles.
- [ ] Touch works (no hover-only features); keyboard focus visible; text contrast ≥ 4.5 : 1.
- [ ] `prefers-reduced-motion` works.
- [ ] No console errors and no CSP violations in the browser console.
- [ ] Total static files well below 64 MB.
- [ ] `git diff origin/transition-to-web-app -- Server/src/game.cpp Server/src/battle.cpp Server/src/card_manager.cpp` is empty.
