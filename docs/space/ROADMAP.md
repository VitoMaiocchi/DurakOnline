# Space theme roadmap

Branch: `space-theme` · Started: 2026-12-18

This file is the single source of truth for building the space design. Claude Code reads it through the
`/space-guide` skill and walks you through it one step at a time. Tick a box only when the step's
**Done when** line is true. Decisions go to `docs/space/DECISIONS.md`, never only into chat.

Order: **Phase 0 (setup) → A (home sky) → B (the journey to the table: approach, landing, camp) → D (release) → E (space deck and later ideas).** Phase D comes before C on purpose: friends get a playable
design months earlier.
*2026-12-18 (D19): phase A uses real NASA pictures (no libraries, no server or CSP change); phase B's picture source is
decided in step BD after A8; the flight (B9) and phase C are frozen. Frozen steps keep their text for later.*
*2026-12-19 (BD): phase B uses layered pictures and includes the landing intro; see phase B.*
Time figures are *your* active hours, with Claude Code writing the code. Add 50 % when WebGL debugging goes badly.

---

## How to read a step

Every step has the same fields:

| Field | Meaning |
| --- | --- |
| **Who** | `CC` = Claude Code does it · `YOU` = only you can do it (look, decide, test on a phone, talk to friends) · `CC+YOU` = both |
| **Ships to** | Which devices get this feature: `LAPTOP`, `PHONE`, or `BOTH`. You always *work* on the laptop; this says who *sees* the result |
| **Test on** | Where it must be checked before ticking it off |
| **Needs** | Packages, tools or earlier steps it depends on |
| **Decide** | Decisions (D-numbers, see below) that must be made before or during the step |
| **Done when** | The checkable condition for ticking it off |
| **Model** | Suggested Claude Code model and effort (Pro limits: use Sonnet for routine work) |

---

## Words you'll meet, in plain terms

You know numerics, C++ and physics; this maps web-graphics words onto that.

| Word | What it is |
| --- | --- |
| **WebGL** | The browser's API to the graphics card (GPU). Like OpenGL ES, called from JavaScript. Your old desktop client used OpenGL, so the ideas are the same |
| **three.js** | A JavaScript library on top of WebGL: scenes, cameras, meshes, materials, loaders. Saves writing raw WebGL |
| **Shader** | A small program that runs on the GPU for every vertex or pixel (GLSL). The Moon's lighting model will be a shader |
| **Texture** | An image the GPU samples (Moon colour map, star background) |
| **Colour space (sRGB vs linear)** | Images are stored gamma-encoded (sRGB); lighting maths must happen in linear space. Mixing them up is the #1 reason scenes look washed out. Colour maps = sRGB, normal/height maps = no colour space. NASA's EXR files are linear |
| **KTX2 / Basis** | A texture format that stays compressed *on the GPU*. A 4k Moon map then needs ~4× less graphics memory than a JPEG. Needs a small decoder written in WebAssembly |
| **WebAssembly (wasm)** | Compiled code (from C/C++) that runs in the browser at near-native speed. The KTX2 decoder is wasm |
| **Web Worker** | A background thread in the browser. The KTX2 decoder runs in one so the page doesn't freeze |
| **glTF / .glb** | The standard 3D model format for the web (.glb = one binary file). Lander, Lunokhod, cosmonauts |
| **Draw call** | One "draw this" command to the GPU. Phones get slow with many of them (rule of thumb: keep under ~100 per frame) |
| **LOD (level of detail)** | Using coarse geometry far away and fine geometry close up, like adaptive mesh refinement |
| **Floating origin** | Keeping the camera near (0,0,0) and moving the world instead, so 32-bit floats don't lose precision at Earth–Moon distances. Same problem as cancellation error in numerics |
| **Logarithmic depth buffer** | A depth-buffer trick for scenes spanning metres to 384,000 km; avoids flickering surfaces (z-fighting) |
| **Tone mapping / exposure** | Turning physically bright values into screen values, like a camera's exposure. Why stars vanish next to a sunlit Moon |
| **WebGL context loss** | The browser can take the GPU away from the page (iPhone does this when memory runs out or after switching apps). The page must notice and rebuild, or the scene goes blank |
| **Vendoring** | Copying a library's files into your repo (`web/js/vendor/`) instead of loading from the internet. Your repo has no build step, so this is how libraries get in |
| **Import map** | A small `<script type="importmap">` block that tells the browser where `import 'three'` lives. Needed because three.js add-ons import `'three'` by name |
| **MIME type** | The label a server sends with each file ("this is JavaScript", "this is an image"). Your C++ server picks it from the file extension in `mimeType()`. Unknown extensions may be refused or mislabelled, and browsers refuse to run some files with the wrong label |
| **CSP (Content Security Policy)** | A header the server sends that tells the browser *which code is allowed to run* (only files from your own site, no `eval`, no inline scripts…). It protects players if someone manages to inject a malicious script (XSS). The README says your server has one. New graphics code may need a few narrow exceptions (see D3) |
| **`blob:` URL** | Code or data created in memory by the page itself. The KTX2 decoder starts its worker from one, which a strict CSP blocks unless `worker-src blob:` is allowed |
| **`'wasm-unsafe-eval'`** | A CSP exception that allows compiling WebAssembly *only*. It does **not** allow JavaScript `eval`. The broad `'unsafe-eval'` should stay off |

---

## Device plan

Features are switched by **capability**, not by "is it a phone": WebGL2 available, screen size, touch, and a
Settings switch the player can override. Start conservative; promote features to phones once they pass the
phone checks.

| Feature | LAPTOP | PHONE (first) | PHONE (later, if tests pass) |
| --- | --- | --- | --- |
| Glass UI + space colours | Yes | Yes | — |
| Home: live sky, Moon, stars | Full (4k maps, all stars, twinkle) | Lite (2k maps, stars to mag 5.5, slow or no twinkle) | — |
| Lobby: lunar orbit | Full terrain detail, slow motion | Lower-res tiles, capped at 30 fps | — |
| Screen changes | Fade through black; approach, landing and pan are phase B (B4, B7); flight frozen (B9) | Same, lighter pictures | Stills |
| Game: table on the Moon | Full shadows | Smaller shadow map | — |
| Landing intro | Full (C5) | Skip, or 4-second short version (C7) | Full |
| No WebGL / Animations off | One frame, then no redraws; without WebGL a dark background | same | — |

Note: the fade on phones is a deliberate change from the original wish ("one continuous flight, no cut"); phones get
the flight once it holds 30 fps there (B9). Record acceptance in `DECISIONS.md` with D4.

Settings → **3D graphics: Auto / Full / Lite / Off** (built in A9, for any 3D design). "Auto" picks Full or Lite from the device.

**Since D19 (2026-12-18), phase A uses pictures, not 3D.** The table above stays for the 3D parts if they are thawed;
for pictures this applies:

| Picture rule | Full | Lite | Off / Animations off |
| --- | --- | --- | --- |
| Home | Star crop ≤ 4096 px wide, Moon frame ≤ 1024 px, optional slow drift | Star crop ≤ 2560 px, Moon ≤ 512 px, no movement | Same images as the tier, still |
| One image (decoded = width × height × 4 bytes) | Longest side ≤ 4096 px, ≤ 16 MP (64 MB decoded) | Longest side ≤ 2560 px, ≤ 4 MP (16 MB decoded; safe for iOS decode limits) | as the tier |
| All images of one screen, decoded | ≤ 96 MB | **≤ 40 MB** | as the tier |
| Lobby, game (BD 2026-12-19) | Layered pictures and animation | Lighter pictures; short version if too heavy | Stills |
| Landing intro | frozen (D19) | frozen | — |

Movement uses only `transform` and `opacity` (the GPU recombines finished layers; nothing is redrawn). Images of
screens that are not shown are released. The Settings switch becomes **Graphics: Auto / Full / Lite / Off** (A9).

---

## Decisions

Make each one when its step comes up. `/space-guide` will ask you and write the answer to `DECISIONS.md`.

### D1 · How three.js gets into the page (needed in A3)
- **a) Import map + vendored ES modules.** Simplest, standard. *Consequence:* the import map is an inline `<script>`; if the CSP blocks inline scripts you need to add its hash to the CSP (a server or Caddy change, see D3).
- **b) Prebuilt single file.** Bundle three.js + the add-ons once with `esbuild` in `tools/space/` and commit the output. *Consequence:* no import map, no CSP change; but every three.js update means re-running the bundle script, and Node becomes a tool you need.
- **c) Vendored ES modules, imports rewritten.** Copy three.js and the add-ons used into `web/js/vendor/three/` and rewrite each add-on's `import … from 'three'` to a relative path (`'../three.module.js'`) with a small script in `tools/space/`. *Consequence:* no import map, no CSP change, no Node; re-run the script when updating three.js.
- *Found in 0.1:* the page CSP is `script-src 'self'` (`Networking/src/network_server.cpp:113`), so inline scripts are blocked, and an import map cannot be loaded from a file (browsers only accept inline ones). Option a therefore **always** needs a server change.
- **Recommended:** c.

### D2 · Texture format (needed in A4, revisit only if 3D is thawed)
- **a) JPEG/PNG in phase A, KTX2 from phase B.** (WebP is not served: unknown file types are skipped at server start, `network_server.cpp:464`.) *Consequence:* phase A needs **no** WebAssembly, **no** worker, **no** CSP or server change. Phone memory is fine for a few 2k maps. You learn the pipeline before adding the hard part.
- **b) KTX2 from the start.** *Consequence:* server and CSP changes happen in week 1, before you have anything to show; more to debug at once.
- **Recommended:** a.

### D3 · Server and security changes (old 3D plan; earlier only if D1 needs it) · *frozen (D19) unless B = 4 or C is thawed*
What changes: `mimeType()` in `Networking/src/network_server.cpp` learns `.glb`, `.ktx2`, `.wasm` (and `.ogg`/`.mp3` if you ever add sound); the CSP gains `worker-src 'self' blob:` and `'wasm-unsafe-eval'` in `script-src`, and `img-src` gains `blob:` (three.js's glTF loader shows the textures packed inside a `.glb` through `blob:` URLs; today `img-src 'self' data:` blocks them, so models would load without textures). Alternative to the `img-src` change: keep model textures as separate files. The CSP is set only in `buildSecurityHeaders()`, `Networking/src/network_server.cpp:103–116`; Caddy adds none.
- *Consequences:* touches the shared C++ server, so the server must be rebuilt and redeployed (not just `web/` files); your friends should agree. Security cost is small if you add exactly these and **never** `'unsafe-eval'`. If the stock three.js transcoder still needs `new Function` (0.1 checks), the choice is: allow `'unsafe-eval'` (no — real risk), use a CSP-safe transcoder build, or stay on JPEG/PNG (more phone memory, see D2).
- **Recommended:** batch all server changes into one small PR when 3D is thawed, reviewed by a friend.

### D4 · Device tiers (needed in A9, revisited in B8)
- **a) Same scene everywhere.** Consequence: either laptops look worse or phones crash.
- **b) Full/Lite tiers with Auto + Settings override** (the device plan above). Consequence: two quality paths to test; ~2 h extra in A9.
- **c) Phones get stills only.** Consequence: easy, but most of your friends probably play on phones.
- **Recommended:** b. Before deciding, ask friends which phones they use (0.2).

### D5 · Astronomy library (A5) · *frozen (D19): only needed for a live sky*
- **a) Astronomy Engine** (MIT, ~100 KB, verified, has libration). **b) SunCalc** (tiny, no libration, less precise). **c) Write Meeus yourself.**
- *Consequences:* a is bigger but correct; c teaches you the most but costs ~5 h and is easy to get subtly wrong.
- **Recommended:** a.

### D6 · Atmosphere seen from space (old 3D plan, frozen)
- **a) Simple rim-glow shader** written for this project. Consequence: ~2 h, looks good from far away, not correct close up.
- **b) `@takram/three-atmosphere`** (physically based). Consequence: needs the `postprocessing` package, an Earth-centred coordinate frame and more GPU; maybe laptop only.
- **Recommended:** a first; spike b in a throwaway page only if the flight (B9) needs it.

### D7 · How big the Moon looks on the home screen (first thing in A5, before final texture sizes)
A realistic Moon is 0.5° across. With a normal phone field of view (~70°) that is **about 3–5 pixels** on a phone — a dot.
- **a) True size, wide view.** Realistic but disappointing.
- **b) Telephoto framing** (field of view ~8–15°, horizon and trees in silhouette): the Moon is still true size relative to the sky, like a photo with a long lens. Consequence: fewer stars visible at once; the sky looks like real astrophotography.
- **c) Enlarged Moon.** Looks "game-like", breaks the realism goal.
- **Recommended:** b. Possibly a slightly wider view on laptops.
- *Found in the review (2026-12-18):* at 8–15° the Moon is only about 60–160 px wide, so a 1–2k Moon map is enough
  for the home screen (4k is wasted); only ~40–50 naked-eye stars fit in the view, and Orion (~20° tall) does not fit;
  a whole-sky 4k Milky Way looks blurry when zoomed in that far; and a real photo exposed for the Moon shows no stars.
  So the choice is also about **exposure**: like the eye (Moon and stars both visible) or like a camera. Decide with a
  quick test (a view-angle slider and an exposure setting) at the start of A5.

### D8 · Art for what no photo covers (B3)
- **Decided 2026-12-19:** Blender renders as flat pictures (`DECISIONS.md`). The options below are from the old 3D plan.
- **a) Free/NASA only** (Lunar Module from NASA 3D Resources, table and flags made in code). **b) Buy** Lunokhod / cosmonauts. **c) Make them in Blender** (Claude Code can script Blender via Python for simple shapes; realistic people need your hands).
- *Consequences:* b costs money and the files must **never** go into the public git repo (see D12); check the licence allows web use, because a `.glb` on a website can be downloaded by anyone. c costs the most hours.

### D9 · Hammer and sickle (B3, B5, important)
- **Decided 2026-12-19:** b, emblem with a Settings switch that hides it. **Replaced 2026-12-25:** no Soviet flag at all;
  the camp flies our own flag, the jester of the app icon on its red, and the switch is gone.
Public display of Soviet symbols is banned in Lithuania, Latvia and Ukraine (and restricted elsewhere); some players may find it offensive.
- **a) Keep it** (private site among friends). **b) Settings switch** to a version without the emblem. **c) Never show the emblem**; use СССР lettering and a pennant.
- Consequence: b adds ~1 h; c removes the decision forever.

### D10 · Pan to the table in ranked games (B7)
- **a) Same as casual.** **b) Off in ranked** (and for spectators, reloads, rematches).
- *Found in 0.1:* there is **no turn timer**. The timed things are the reshuffle offer at the start of a game (a countdown) and, in ranked games, the 60-second reconnect deadline.
- Consequence of a: a player watching the intro may miss the reshuffle countdown or be slow on the first attack while the others play; in a ranked game that is a fairness problem.
- **Recommended:** b.

### D11 · Where the big asset files are served from (old 3D plan, frozen)
`0.1` finds out whether the C++ server loads all of `web/` into memory (the 64 MB limit suggests it does).
- **a) Keep everything in the C++ server.** Consequence: space assets eat server RAM; budget ≤ 15 MB.
- **b) Let Caddy serve `web/themes/space/assets/` directly** (deploy config). *Only if the live site uses Caddy:* the
  Cloudflare-tunnel setup has none (ask in 0.2). Consequence: no RAM cost, bigger budget possible; local testing without Caddy must still work.
- **Recommended:** a while under budget; b only if you need more.

### D12 · Assets and git
- **a) Commit only final, compressed assets** (raw downloads in `tools/space/raw/`, git-ignored). Consequence: every re-commit of a changed 3 MB texture adds 3 MB to git history *forever* — iterate outside git, commit finals.
- **b) Git LFS.** Consequence: GitHub's free LFS quota is small and friends need LFS installed.
- **c) Paid models:** never in git; keep them in a private folder and copy at deploy.
- **Recommended:** a + c.

### D13 · Hide the unfinished theme (0.2)
- **a) Hidden until done:** the space design only appears in the picker with `?preview=space` (a general switch: any design marked `"hidden": true` in `web/themes/index.json` can be previewed this way). Consequence: you can merge work into the shared branch early without friends seeing half-finished screens.
- **b) Visible from the start.** Consequence: early feedback, but also early complaints and bug reports.
- **Recommended:** a until A10, then decide.

### D14 · Commit Claude Code skills to the repo? (0.4)
- **a) Yes** (`.claude/skills/` in git): friends' Claude Code sessions get them too. **b) No** (add `.claude/skills/` to `.gitignore`, or install globally).
- Consequence of a: third-party skill code becomes part of the shared repo — read each SKILL.md first.

### D15 · Merging with your friends' work
- `space-theme` starts from `origin/transition-to-web-app`. Friends keep pushing.
- **Recommended:** rebase on the latest upstream at the start of every phase; keep hooks in `app.js` and `style.css` tiny so conflicts stay small.

### D16 · Leaving the table (later; for now a fade)
After every game everybody goes back to the lobby: the camera must go table → orbit. Also leaving the room in the
middle of a game (table → home). Options: a lift-off (the ascent stage of the lander), a fade, a cut. The old 3D plan covered only
home → lobby → game → home. **Until decided: fade through black.**

### D17 · Game-over and durak screens (later; for now the default ones)
Stay at the table, or something of their own (e.g. the durak "stranded on the Moon", see `ideas.md`).
**Until decided: the default game-over and durak screens over the table scene.**

### D18 · Cards (decided 2026-12-18: a space deck will be made; 2026-12-25: star chart)
Card faces, card back and trump marking are the biggest things on the game screen and may look out of place on a
realistic Moon table. **Decided: a space deck (faces and back) will be made**, step E1.
**2026-12-25:** the owner chose the star chart style; that deck is built and is the design's default. Two more decks,
Space Pioneers and Retro, can be picked in Settings → Cards.

### D19 · Where the pictures come from (decided 2026-12-18 for phase A; B open until step BD; C frozen)
Realism of the pictures (stars, Moon, Moon surface) matters most; a live sky is nice but not required. As few external
libraries and server changes as possible, without making the site less secure or slower.
- **1) Real NASA images, no libraries, no server change.** Home: NASA SVS *Moon Phase and Libration 2027* frames
  (SVS 5691; hourly, NASA renders from LRO data, "the HD and higher resolution frames include an alpha channel"),
  ~30 frames (one per day of the cycle), today's frame picked from a small table of real new-moon times; a crop of
  NASA SVS *Deep Star Maps 2020*; our own horizon silhouette. Lobby: the LRO narrow-angle-camera oblique image of
  Taurus-Littrow (SVS 4302, from M192703697LR, ~4 m/pixel, the Apollo 17 descent stage's shadow centred, 9600 × 3240)
  with a slow pan. Game: an Apollo 17 Hasselblad photo, table area darkened. Screen changes: CSS fades.
  *Consequences:* the most realistic Moon (an expert's render of the same LRO data options 3/4 would use); ~150 lines of
  our own JS/CSS; no CSP or server change; nothing added for an outside attacker or for one who already runs script;
  ~5–7 MB for both tiers; low battery use if movement stays on `transform`/`opacity`. Lost: the Moon's live position
  in the sky and live libration (frozen at 2027 values after 2027), a sky that matches tonight's stars, twinkle, our own
  table, the flags, the Soviet camp, the continuous flight.
- **2) Offline renders + video** (Blender on the laptop, ship JPEG and MP4). *Consequences:* `.mp4` in `mimeType()` is
  not enough: the server has no byte-range support (Repo facts 11) and Safari plays MP4 only with `206` answers, so it
  needs **new HTTP parsing code in the network-facing C++ server** (a small but real risk from outside attackers;
  single range only, tested). No CSP change (`media-src` falls back to `default-src 'self'`). Videos sit in server RAM:
  portrait + landscape (+ one intro per player count) is 20–40 MB, over the 15 MB budget. Every change means a re-render.
  The SVS Taurus-Littrow flyover (SVS 4302) is a render of LOLA elevation data at ~60 m/pixel, not camera images.
- **3) Hand-written WebGL2, no three.js** (one sky shader, a ray-traced Moon sphere with Lommel-Seeliger lighting).
  *Consequences:* no library, no CSP change; live Moon position possible; ~500 lines of our own GLSL/JS; risk that it
  looks computer-made; not suitable for models or the landing intro.
- **4) Real-time 3D** (the plan before D19: three.js, Astronomy Engine, KTX2). *Consequences:* the most hours and risk;
  ~2 MB of vendored library code (supply chain: pinned versions, reviewed diffs); the CSP gains `'wasm-unsafe-eval'`,
  `worker-src blob:` and `img-src blob:` (D3) — no change for outside attackers, slightly more for one who already runs
  script (wasm and `blob:` workers); highest phone memory and battery use. Loses nothing.
- **Decided 2026-12-18:** **A = 1. B = open**, decided in step BD after A8 (if B = 4, thaw A3 first). **C (and B9) =
  frozen.** See `DECISIONS.md`.
- **Decided 2026-12-19 (BD):** **B = layered pictures** (option 1) with Blender renders for flags, table and
  cosmonauts.
- Licences: SVS content is public domain ("unless otherwise noted", SVS FAQ); credit NASA's Scientific Visualization
  Studio (Ernie Wright). LROC images: credit "NASA/GSFC/Intuitive Machines" (LROC terms, read 2026-12-19). Apollo photos: NASA, public domain;
  **stitched panoramas** (e.g. on the Apollo Lunar Surface Journal) are mostly volunteers' work with unclear copyright:
  use single `AS17-…` frames or stitch them ourselves. ESO photos are CC BY 4.0 but need a "clear and visible" credit
  next to the picture and marked changes: NASA material first. No NASA logos in a way that implies endorsement.

---

## Phase 0 · Set-up (about 4–5 h)

- [x] **0.1 Repo facts (read-only)** · Who: CC · Model: Sonnet, medium
  - Claude Code reads the code and fills in the **Repo facts** section at the end of this file:
    1. How `web/index.html` loads JavaScript (classic scripts or ES modules?).
    2. Where the CSP is set (C++ server headers? `deploy/` Caddy config? both?) and its exact current value. Does it allow inline scripts? `blob:` workers? wasm?
    3. `mimeType()`: the full list, and what happens with an unknown extension (refused? `application/octet-stream`?).
    4. The 64 MB limit: are `web/` files loaded into RAM at startup? Is the limit per file or total?
    5. Is there a service worker? (If yes, it may cache 15 MB of assets on every phone — matters for D11.)
    6. Cache headers and the `?v=` version scheme.
    7. How `effects.js` registers and loads an effect; how `ascii-backdrop.js` pauses when hidden.
    8. What `tools/screenshots/shoot.sh` and `tools/test/run.sh` do; does `shoot.sh` use `--disable-gpu`?
    9. Which three.js version is current, and whether its KTX2 transcoder still uses `new Function` (D3).
    10. **Baseline measurements** (before anything is added), written to the Measurements table in `DECISIONS.md`:
        frame rate and CPU use of the home, lobby and game screens in the current default design and in ASCII (its
        moving background is the closest comparison). (The phone battery test was moved to 0.5 on 2026-12-18.)
        B8's targets are compared against these.
  - Done when: the Repo facts section is filled in, the baseline is measured, and you've read it.

- [x] **0.2 Talk to your friends** · Who: YOU · 15 min
  - Ask: (0) Which setup runs the live site: `deploy/docker-compose.yml` (Caddy) or `deploy/docker-compose.tunnel.yml`
    (Cloudflare tunnel, `deploy/TUNNEL.md`; no Caddy)? This changes D11 b, the compression note in D1 and the watch list.
    (1) OK to change `mimeType()` and the CSP later (D3)? (2) OK to merge a hidden space design early (D13)? (3) Which phones do you play on? (iPhone/Android, roughly how old) → D4.
  - Done when: answers are in `DECISIONS.md`.

- [x] **0.3 Laptop tools for phase A** · Who: CC+YOU · 30 min
  - Check: `node -v` (≥ 18; needed for `npx skills` and maybe `esbuild`), `python3`, `pip install --user numpy imageio OpenEXR` (EXR reading), `stellarium` (apt or flatpak; for checking the sky).
  - Later phases (don't install yet): Blender (B3). GDAL, `toktx` and `@gltf-transform/cli` belong to the frozen 3D plan.
  - Done when: each command prints a version.
  - Result 2026-12-18 (WSL): node v22.23.2, Python 3.10.12, numpy 2.2.6, imageio 2.38.0, OpenEXR 3.5.2 (pip --user);
    Stellarium: the web version (stellarium-web.org), no install.

- [x] **0.4 Claude Code skills** · Who: CC+YOU · 20 min · Decide: D14
  - Use **`threejs`** (the owner's own skill, installed as a personal plugin; written for three.js r187): loading three.js
    under a strict CSP, phone budget, space scenes, render checks. It replaces `threejs-skills` (cloudai-x) and
    `three-best-practices`, which were reviewed (see "Discovered during work") but are not installed.
  - **`frontend-design`** (Anthropic) is installed as a personal plugin too; A2 uses it.
  - Before A3, paste the additions written on 2026-12-18 into `threejs`: option c loading (D1), drawing only when
    the picture changes (half-pixel rule), and context loss.
  - Install later: `transitions-dev` (A2 or D-phase polish), Anthropic `webapp-testing` (only if `shoot.sh` isn't enough).
  - Already have: `feature-plan`, `game-audit`, `skill-creator`.
  - Done when: `/skills` lists `threejs` and `frontend-design` in a fresh session and the additions are in `threejs`.
  - Result 2026-12-18: both listed after `/reload-plugins`; the additions merged into `threejs` and uploaded to
    the owner's account.

- [ ] **0.5 Phone test set-up** · Who: YOU (+CC for the debug console) · 1 h · Test on: PHONE
  - Phone on the same Wi-Fi: open `http://<laptop-LAN-IP>:42069`. (Find the IP with `ip addr`.)
  - **Android:** USB debugging + `chrome://inspect` on the laptop gives you the phone's console and performance tools. Works on Linux.
  - **iPhone:** Safari's Web Inspector needs a **Mac**. Without one, add an in-page console (Eruda, MIT licence, vendored) that loads only with `?debug=1`, and/or send WebGL errors through the existing `bug-report.js`. CC builds this.
  - Note: some features (phone tilt sensors) need HTTPS on iPhone; local HTTP is fine for everything in phase A.
  - Phone baseline (moved here from 0.1): ASCII home screen with Winter sunset, brightness ~50 %, auto-brightness off,
    10 minutes; battery % before and after, phone model, warm or not → Measurements in `DECISIONS.md`.
  - Done when: you can see a console log from your own phone and the phone baseline is in `DECISIONS.md`.

- [x] **0.6 Housekeeping** · Who: CC · 15 min
  - Commit the open `ideas.md` change; add the earlier ideas list (twilight colours, first-person glove, hammer-and-sickle warning marked important, table from lander parts, seated cosmonauts during play).
  - Rebase `space-theme` on the latest `origin/transition-to-web-app` (D15). Commit `docs/space/`.
  - Done when: `git status` is clean and the branch is up to date.

---

## Phase A · Home sky (about 18–24 h; since D19 about 11–13 h left after A2)

Goal: a live, realistic night sky with the real Moon on the home screen, on laptop and phone. Nothing else changes.
*Since D19 (2026-12-18): real NASA pictures, a real phase; no three.js, no library shipped, no server or CSP change.*

- [x] **A1 Hidden theme shell** · Who: CC · Ships to: BOTH · Test on: LAPTOP · 1.5 h · Model: Sonnet
  - Needs: 0.1 · Decide: D13
  - `web/themes/space/` with `theme.json` and `theme.css` (no `back.css` until the space deck, E1); plain black background.
  - **General hidden designs:** `"hidden": true` on an entry in `web/themes/index.json` keeps it out of the picker unless
    the address has `?preview=<id>`. Works for any future design, not only space.
  - An empty backdrop effect `space` registered in `effects.js`, its code in its own folder `web/js/space/`.
  - Done when: the design appears only with `?preview=space`; `run.sh` green; the other designs are pixel-identical.
  - Result 2026-12-18: done; `run.sh` green (348 smoke pages, 6 designs), picker checked in a browser, the other
    designs identical apart from animation frames and timing (see "Discovered during work").

- [x] **A2 Glass UI and font** · Who: CC+YOU · Ships to: BOTH · Test on: LAPTOP (phone check moved to A9) · 3 h · Model: Sonnet (`frontend-design`)
  - Dark glass panels, thin light outlines, an OFL font (WOFF2 in `web/fonts/`), space versions of the ★ hardcoded styles from the appendix of the plan.
  - Watch: `backdrop-filter` (the blur behind glass) is expensive on phones over a moving canvas, and Safari needs `-webkit-backdrop-filter`. Plan a cheaper solid-glass look for the Lite tier.
  - You: check readability on the laptop. The phone check (full brightness, dark room) moved to A9 on 2026-12-18:
    the phone can't reach the server in WSL until 0.5.
  - Done when: every screen is readable on the laptop.
  - Result 2026-12-18: Orbitron + JetBrains Mono + a suits cut of Noto Sans Symbols 2 (35 KB, `tools/space/fonts.sh`),
    steel and gold colours, glass panels with a solid Lite version, the shared light boxes made dark, a generic
    `"preload"` list in `theme.json`; `run.sh` green; other designs identical apart from timing and animation frames;
    the owner confirmed the fonts on the laptop.

- [x] **A3n Picture layers** *(new, D19)* · Who: CC · Ships to: BOTH · Test on: LAPTOP · 1 h · Model: Sonnet
  - Needs: A1
  - Fixed image layers behind the UI in `web/js/space/`, loaded only when the space design is active (nothing is
    fetched in the other designs). Movement and fades only with `transform` and `opacity`; `will-change` only on the
    layer that moves. A complete `stop()`: remove the layers and listeners, release the images (remove the `<img>`;
    its `src` is left alone, see "Discovered during work"), end any timer, remove the `data-scene` mark. Pause while the tab is hidden; still with Animations off / reduced motion.
  - Done when: switching designs 20 times leaves the page's memory flat; no CSP error in the console; `run.sh` green;
    the other designs are pixel-identical (see "Discovered during work", A1).
  - Result 2026-12-19: `web/js/space/pictures.js` (the layer list per screen group, empty until A4) and
    `backdrop.js` (decode, then fade with opacity; `data-scene="loading|ready"`; still and paused with Animations off or
    a hidden tab). With a temporary test picture over 100 Space ↔ Classic switches: Chrome's memory flat (446 → 458 MB,
    One Piece ↔ Classic 444 → 430 MB), DOM nodes and listeners flat, no image left over, no CSP or JS error; the owner saw
    the clean console and the drift stop with Animations off on the laptop. `run.sh` green; other designs untouched
    (no file they load changed, apart from a comment in `effects.js`).

- [ ] **A3 three.js in the page** · *frozen (D19): thawed only if step BD picks option 4 or phase C is thawed* · Who: CC · Ships to: BOTH · Test on: BOTH · 2 h · Model: Sonnet
  - Needs: 0.1, **0.5** (phone testing) · Decide: D1
  - Vendor one pinned three.js version into `web/js/vendor/three/` (only the files used). A test object renders behind the UI, only in the space design.
  - **Shared for any 3D design:** the vendored three.js and `web/js/three-view.js` (one renderer, drawing only on change,
    context loss, full cleanup; the starting code of the `threejs` skill). Only space-specific code goes in `web/js/space/`.
  - Built in from day one: pixel density capped at 2, pause when the tab is hidden, **context-loss handler** (rebuild on `webglcontextrestored`), draw only when something changes, and a complete **`stop()`** (the effect contract in `web/js/effects.js`): when the player picks another design, even in the middle of a flight, dispose every geometry, texture and render target, end the frame loop, remove listeners and the canvas, and remove the `data-scene` mark. Check: switch designs 20 times; GPU memory (`renderer.info`) and the page's memory stay flat.
  - **Without WebGL** the effect falls back quietly to the black background, with no console error. Needed from the
    first three.js commit: the smoke tests check the space design too (it is in `index.json`), and their headless
    Chrome has no graphics chip (`tools/screenshots/cdp.mjs`), on GitHub neither.
  - Done when: no CSP errors in the console on laptop and phone; switching apps on the phone and back doesn't leave a
    blank screen; `run.sh` green (space design without WebGL).

- [x] **A4 Asset pipeline v1** · Who: CC (+YOU to start downloads) · Runs on: LAPTOP · 2–3 h · Model: Sonnet
  - Needs: 0.3 · Decide: D2, D12
  - Texture sizes are provisional until D7 is decided in A5 (the home Moon probably needs no more than 2k).
  - `tools/space/fetch.sh` downloads into `tools/space/raw/` (git-ignored): NASA CGI Moon Kit colour + elevation, Deep Star Maps 2020 *Milky Way without bright stars* (4k EXR, 34 MB), Yale Bright Star Catalogue.
  - `tools/space/build.py` converts: linear EXR → sRGB JPEG (sizes: see D7 and A5), elevation → normal map, catalogue → small binary star list (~100 KB).
  - A size check in `tools/test/run.sh`: fail above 15 MB for `web/themes/space/`, and above **50 MB for all of `web/`**
    (the server's 64 MB limit counts every design together; past it files silently go missing).
  - The tests (`smoke.mjs` screenshots every design) run the space design in **Lite or Off** (a URL or localStorage switch), so software WebGL with 4k textures can't time out the smoke test. Full mode is only checked by hand and with `shoot.sh`.
  - Done when: one command rebuilds every asset from scratch; the size check passes.
  - **Since D19 (2026-12-18), A4 does this instead** (2.5 h; the texture and star-catalogue parts above are frozen):
    - `fetch.sh` downloads into `tools/space/raw/`: ~30 hourly frames of NASA SVS *Moon Phase and Libration 2027*
      (SVS 5691, the HD frames with alpha; one per day of a lunation), *Deep Star Maps 2020* Milky Way **16k** EXR
      (SVS 4851, 423 MB; the 4k map gives ~11 px per degree, too blurry for D7's telephoto view). Nothing is ever
      hotlinked: every file the page uses is served by our server.
    - `build.py` writes, per tier (device plan): the star crop (linear EXR → sRGB JPEG); each Moon frame as a JPEG on
      black (a CSS `mask-image` circle replaces the alpha channel: ~40 KB instead of ~150 KB per frame; the dark side
      still covers the stars, unlike `mix-blend-mode: screen`), with ~1–2 % of the full-moon frame baked under the dark
      side as earthshine; our own horizon silhouette drawn by the script (PNG, no licence needed); a **new-moon table
      2027–2040** (~2 KB JSON) calculated with the `astronomy-engine` pip package (MIT; runs only in `tools/`, never
      shipped). It strips all metadata (EXIF, XMP, comments) from every output and writes
      `web/themes/space/assets/manifest.json`: per file its size in pixels, tier, source address, licence and credit.
    - Raster images only (JPEG/PNG): no SVG from outside sources.
    - Checks in `tools/test/run.sh`: the size check above (space ≤ 15 MB, target ≤ 8 MB; `web/` ≤ 50 MB); the decoded
      limits of the device plan per image, tier and screen, read from the manifest; every file in `assets/` has a
      licence and credit in the manifest; no output file carries metadata; no `http` address in the space files.
    - Done when: one command rebuilds every asset from scratch and all these checks pass.
  - Result 2026-12-19 (plan: `docs/space/plans/A4.md`): `tools/space/fetch.sh` + `sources.txt` (addresses, SHA-256,
    licence, credit), `tools/space/build.py` (`build.py [moon|stars|horizon]` for single parts; 2 min 43 s from
    scratch) and `tools/test/space-assets.mjs` in `run.sh` (every check broken on purpose once: each failed with a clear
    message). New moons 2026-12 .. 2041 by Meeus ch. 49 (no `astronomy-engine`): 15 NASA times matched within 29 s.
    30 Moon frames cut from NASA's 2027 film (the single frames are no longer offered), Full 1024 / Lite 512 px,
    3.6 MB in all. Star crop and horizon are **provisional** (A5, A7). Space design 4.4 MB served, `web/` 28.8 MB.
    Only `new-moons.json` is committed; pictures and `manifest.json` stay git-ignored until final (D12).

- [x] **A5 Stars** · Who: CC · Ships to: BOTH · Test on: BOTH · 2–3 h · Model: Opus, medium
  - Needs: A3, A4 · Decide: D5, **D7 first** (a quick test: view-angle slider and exposure, see D7); then set the
    final texture sizes in `build.py`.
  - A debug switch in the address: `?at=<time>&lat=<deg>&lon=<deg>` fixes date and place, and `?fov=<deg>` widens the
    view. Makes A5's check and A8 repeatable.
  - Vendor Astronomy Engine. Stars as GPU points: brightness from magnitude, colour from the B−V index. Milky Way on a background sphere. Sidereal time from the clock; place guessed from the time zone (a small table of zone coordinates, ~10 KB).
  - Battery: the sky turns 0.25° per minute, so redraw about once a second, not 60 times.
  - Lite: stars to magnitude 5.5, 2k Milky Way.
  - Done when: with the wide debug view and a fixed date and place, Orion, the Big Dipper and the Milky Way are where
    Stellarium shows them for Zürich; and the stars inside the chosen view (D7) match Stellarium too.
  - **Since D19 (2026-12-18), A5 is "Star field crop"** (1 h; Needs: A3n, A4; Decide: D7). Astronomy Engine, GPU
    points, twinkle and the debug address are frozen. D7 becomes: which crop and how wide. Pick an area near the
    ecliptic (where the Moon really is) without a famous constellation, so a fixed sky does not stand out as wrong.
    Done when: the crop is sharp at the chosen view on laptop and phone (no visible blur or JPEG blocks) and within the
    tier limits.
  - Result 2026-12-19 (D7 in `DECISIONS.md`): 15° across the screen's longer side; the 64k map (182 px per degree), read
    in strips; crop RA 355°, Dec −2° (Pisces, on the ecliptic). Full 3277 px square over 18° (2.15 MB), Lite the
    central 16° at 2000 px (858 KB). Brightness chosen on a test page and baked in by `build.py`: stars ×3.14, Moon ×2.0
    (new) to ×1.0 (full); Moon frames now 256 / 128 px. One CSS rule sizes the layer in `vmax`; testing switch
    `?gfx=lite`. The owner checked Full and Lite **on the laptop** (sharp, brightness as on the test page); **the check on a
    real phone moves to A9** (its phone checklist), as 0.5's networking was not set up yet. The asset test now allows a
    listed picture to be missing while git ignores it (D12), so a fresh checkout passes.

- [x] **A5b Reference pictures** · Who: YOU (+CC to find public-domain ones) · Runs on: LAPTOP · 1 h
  - Collect, into the git-ignored `tools/space/references/`: a photo of tonight's Moon (your phone through binoculars is fine, or a public photo of the same phase), real night-sky photos over a hill or tree line, LRO pictures of Taurus-Littrow from orbit, Apollo 17 surface photos (NASA, public domain), Earth from lunar orbit (Apollo 8/17).
  - These are the fixed answer to "does it look real?" in A6, A7, A8, B4, B7 and B9.
  - Done when: at least one picture per item is in the folder.
  - Progress 2026-12-19: items 2–5 are in (17 pictures: NASA images library and public-domain / CC0 photos from Wikimedia
    Commons, licences in `LICENCES.txt` and `NASA-LICENCES.txt` there). **Open: item 1**, the owner's own Moon photo, into
    `tools/space/references/1-moon/`. Not found in NASA's library: the LROC oblique of Taurus-Littrow (M192703697LR,
    D19's lobby picture), on the LROC website; fetch it in B2.
  - Done 2026-12-19: item 1 is 5 CC0 photos of the Moon (crescent to gibbous) in `references/1-moon/`, found in A6;
    the owner's own photo was dropped (DECISIONS.md).

- [x] **A6 Moon** · Who: CC+YOU · Ships to: BOTH · Test on: BOTH · 3–4 h · Model: Opus, high
  - Needs: A5, A5b · Decide: D7
  - Sphere with the colour map and normal map; **Lommel-Seeliger shading** (no limb darkening, brighter near full); phase from the Sun direction (Astronomy Engine); libration; earthshine on the dark side.
  - You: compare with a photo of tonight's Moon. This is the step where realism is won or lost.
  - Done when: side by side with a real photo of the same phase, it looks like the same object.
  - **Since D19 (2026-12-18), A6 is "Moon phase frames"** (2 h; Needs: A4, A5, A5b). Today's frame comes from the
    new-moon table (A4) and the clock; north-up frame rotated 180° for time zones in the southern hemisphere (the same
    as the south-up SVS set); the frame's own size change (up to 14 % between perigee and apogee) kept. The sphere,
    shader and live libration are frozen. Done when: side by side with a real photo of the same phase it looks like
    the same object, and for 5 dates in 2027 and 2 later dates the phase matches Stellarium within one frame.
  - Result 2026-12-19 (started before A5b was done; checked against 5 CC0 photos in `references/1-moon/`, DECISIONS.md):
    `web/js/space/moon.js` picks the frame from the new-moon table and the clock (age / that lunation's length × 30),
    masks the disc with CSS, turns it 180° for ~90 southern time zones; one width (3.794 vmax, calibrated) keeps the true
    size. Landscape upper right (84 %, 20 %), portrait upper left above the panel. Testing switches `?at=` and `?tz=`.
    `tools/test/space-moon.mjs` in `run.sh`. Phase: 7 of 7 dates within one frame against PyEphem and Stellarium. The owner:
    the same object; earthshine kept as it is. The 60 frames (476 KB) are committed as final.

- [x] **A7 The sky from the ground** · Who: CC+YOU · Ships to: BOTH · Test on: BOTH · 2–3 h · Model: Opus, medium
  - Extinction (stars dimmer and redder near the horizon), twinkle, airglow, light pollution towards the horizon, a generic hills-and-trees silhouette, exposure and tone mapping, fewer stars around full moon.
  - Lite: twinkle off or at a low frame rate (constant animation = constant battery use).
  - Done when: it reads as a night photo, not a planetarium.
  - **Since D19 (2026-12-18)** (1.5 h): our horizon silhouette, a faint horizon glow (CSS gradient), exposure balance
    between Moon and stars baked in by `build.py`; optional on Full only: a very slow drift (one step per minute,
    `transform` only). Twinkle and extinction are frozen. Done when: it reads as a night photo, not a planetarium.
  - Result 2026-12-19 (plan: `docs/space/plans/A7.md`; decisions in `DECISIONS.md`): hills only, no trees (trees or a
    canyon are in `ideas.md`); `build.py horizon` draws two overlapping soft ridges, 0.6–1.45° above the bottom edge
    (raised once at the owner's request), 4096 × 640 / 2048 × 320 PNG (41 / 17 KB). A third home layer in `pictures.js`,
    100vmax wide (the 15° scale) and cropped at the sides on portrait screens. The faint warm town glow is that
    `<img>`'s own CSS background gradient, under the black hills (no bytes, fades with the layer). No drift. Exposure
    unchanged: checked at new moon, crescent, first quarter and full moon against the reference photos. The owner: reads as
    a night photo; glow and hills fine. The hill pictures are committed as final.

- [~] **A8 Check against reality** · *skipped 2026-12-19 (DECISIONS.md): the owner finds it real enough; A6 did the Stellarium phase check; the friends' test may come with A10* · Who: YOU (+CC) · Runs on: LAPTOP · 1.5 h · Model: Sonnet
  - Stellarium for 3 time zones × 3 dates (new moon, full moon, a southern-hemisphere city — the Moon appears flipped there).
  - **Stop-and-rethink test:** show friends a screenshot next to a real night photo. If they can't tell which is which at a glance, go on. If they can, fix shading and exposure before anything else.
  - Done when: both checks pass and the results are noted in `DECISIONS.md`.
  - **Since D19 (2026-12-18):** Stellarium is compared for the phase and the Moon's orientation (north-up, southern
    flip), not for star positions. The stop-and-rethink test stays.

- [ ] **A9 Tiers, fallbacks, phone pass** · Who: CC+YOU · Ships to: BOTH · Test on: BOTH · 2–3 h · Model: Sonnet
  - Decide: D4
  - Settings → **3D graphics**: Auto / Full / Lite / Off (general, for any 3D design). No-WebGL path. Reduced motion / Animations off → a still.
  - Stills are rendered by the engine itself through `shoot.sh` with WebGL enabled (SwiftShader; today `shoot.sh` passes `--disable-gpu`, which turns WebGL off: give it a switch instead of changing the default; recent headless Chrome probably also needs `--use-angle=swiftshader --enable-unsafe-swiftshader`, not yet tested here).
  - `tools/test/run.sh` keeps the space design in Lite or Off (see A4); check its run time stays about the same.
  - Phone checklist: Android and iPhone; iPhone **Low Power Mode** (caps to 30 fps); switch apps and come back; 10 minutes on the home screen (battery, heat).
  - **A2's phone check** (moved here 2026-12-18): home, lobby, game, chat and rules readable at full brightness and in a
    dark room; the gold marks (selected card, attacker seat) stand out from the steel ones; the status line on the
    game screen (two lines at 375 px) still leaves the hand fully visible.
  - Done when: the checklist passes on at least one Android and one iPhone.
  - **Since D19 (2026-12-18)** (1.5 h): the Settings switch is **Graphics: Auto / Full / Lite / Off** (still general for
    any design). Lite = the smaller images and no movement; Off = still. The no-WebGL path and the `shoot.sh` WebGL
    switch are frozen with A3. Extra checks, noted in the Measurements of `DECISIONS.md`: no CSP error on laptop and
    phone (a `securitypolicyviolation` counter shown with `?debug=1`); first visit to home ≤ 2.5 MB on Full and ≤ 1.5 MB on Lite (DevTools network,
    cache off; per tier since A5, the owner 2026-12-19); a moving layer drops no frames (Chrome's rendering stats on Android); **10 minutes on home on the
    phone: battery drop ≤ the ASCII baseline (0.5) + 1 percentage point, phone not warm**; `backdrop-filter` glass
    over a moving layer only if the frame check still passes (else the solid Lite glass).
  - Part done 2026-12-19 (plan: `docs/space/plans/A9.md`; D4 in `DECISIONS.md`): Settings → Graphics (`web/js/gfx.js`,
    for designs with `"graphics": true`), `?debug=1` CSP counter. **Open:** step 0.5, the phone checklist, battery,
    A2's phone check. **iPhone passed 2026-12-19** (checklist, battery, A2's check; DECISIONS.md); still open: the same
    on an Android, and 0.5's phone console. The first-visit limits count space's own files and pass (DECISIONS.md, 2026-12-19).
    Test run time about the same: smoke for ascii + space (space in Lite) 164 s, the other design pairs 156–157 s.

- [ ] **A10 Finish phase A** · Who: CC+YOU · 1 h
  - `/game-audit` (quick), credits line + `CREDITS.md`, merge or keep hidden (D13).
  - Done when: phase A is merged (hidden or visible) and friends have seen it.
  - Since D19: credits come from `manifest.json` (A4) into `CREDITS.md` and Settings (NASA's Scientific Visualization
    Studio, Ernie Wright; and any LROC or Apollo photo used later).
  - Part done 2026-12-19: quick audit, nothing to fix (no server, network or CSP change, no HTML injection;
    `run.sh` green); credits in `CREDITS.md` and at the end of Settings (`theme.json` `"credits"`, checked by
    `space-assets.mjs`). **Open:** the merge (later, DECISIONS.md), squashing the branch before its first push, and
    friends seeing it.

- [x] **BD Decide D19 for phase B** *(new, D19)* · Who: YOU (+CC) · 30 min · Needs: A7 (was A8; A8 skipped 2026-12-19, the owner's own judgement after A7 stands in for it)
  - With phase A's results (looks, hours, battery): pick B's picture source (D19 options 1–4, or a mix).
  - If 1: rewrite B4 (LRO oblique image of Taurus-Littrow, SVS 4302, with a slow pan) and B7 (a single Apollo 17
    Hasselblad frame or our own stitch, table area darkened, cards readable); freeze B1, B2, B3, B5.
    If 4: thaw A3 first, then B as written. If 2: plan and review the server change (`.mp4` + byte ranges) first.
  - Done when: the answer is in `DECISIONS.md` and the B steps are updated.
  - Result 2026-12-19: layered pictures with Blender renders (`DECISIONS.md`); phase B below rewritten.

---

## Phase B · The journey to the table (layered pictures; lengths set once the real pictures are in)

*Rewritten 2026-12-19 after BD. The earlier 3D steps (old B0–B10) are in git history (commit 9efbfd3).*

Goal, first person, in six beats. Opening the lobby: (1) zoom from the home screen's Moon to the Moon, (2) land,
looking straight down, (3) a gloved hand plants the US flag (tap to skip). Starting a game: (4) binoculars come up,
(5) the Soviet flag and the camp table appear in the distance, (6) walk to the table where cosmonauts play durak.
During the game you look down at the table. Lengths are chosen once the real pictures are in.

Rules for every step: flat JPEG/PNG layers moved only with `transform` and `opacity` (`web/js/space/pictures.js`);
real NASA pictures where they exist, Blender renders (laptop only) for the rest; no library, no server or CSP change;
size and decoded-memory limits of the device plan; credits and licence in the manifest; Animations off / reduced
motion = stills; no change to game logic or timing; the other designs stay identical.

- [x] **B1 Rough motion test** · Who: CC+YOU · Test on: LAPTOP
  - Placeholder pictures in `tools/space/motion-test.html` (opened as a file; never served).
  - Done when: the storyboard feels right and the landing version is chosen.
  - Result 2026-12-19: six beats; straight-down landing; phone view fine (`DECISIONS.md`). Lengths postponed.

- [x] **B2 Moon approach pictures** · Who: CC · Ships to: BOTH · Needs: B1
  - A chain of real NASA pictures seen straight down, cross-faded: whole Moon → region → landing site. Sources: NASA
    SVS 4720 (CGI Moon Kit colour map) and LRO mosaics from the PDS archive (public domain; credit NASA/GSFC and the
    camera team). Early in the zoom the home screen's phase cross-fades to a sunlit Moon. About 7 pictures first,
    judged in a test page; about 12 if it doesn't look good (`DECISIONS.md` 2026-12-20). Ends at the finest orbital
    picture; the ground at touchdown belongs to B4.
  - Done when: the approach is sharp enough to you on laptop and phone, within the limits.
  - Result 2026-12-20: 7 pictures accepted on laptop and phone (`tools/space/approach-test.html`); a slower zoom
    (9 s in the test page; B4 sets the length). Not wired into the game yet.

- [x] **B3 Blender set-up and flags** · Who: CC+YOU · Needs: B1
  - Install Blender; scripted scene in `tools/space/`: lunar ground, US flag, Soviet flag with and without the hammer
    and sickle (D9), the gloved hand with the flag, and the binoculars. No NASA logos.
  - **Stop-and-rethink test:** if the renders look fake next to the Apollo reference photos, reconsider the art source
    before building on it.
  - Done when: you accept the look.
  - Result 2026-12-20: `tools/space/blender.py` renders `ground`, `flag-us`, `flag-su`, `flag-su-plain`, `hand` and
    `binoculars` to `tools/space/raw/blender/` (git-ignored). Ground and flags accepted; glove version B; the hands on
    the binoculars still look odd and are kept for now.

- [x] **B4 Landing and flag planting** · Who: CC+YOU · Ships to: BOTH · Needs: B2, B3
  - First person, looking straight down (no window, no film clip), the lander's shadow and dust, then the gloved hand
    plants the flag; full screen, tap to skip, then the lobby panel over the still flag scene. For the planting only,
    a short picture sequence of the moving part (size to be measured; about 1 MB is an assumption).
  - **Hands check (added 2026-12-20):** judge the gloved hands in motion before building further on them (B3 kept
    them although they still look odd). If they look wrong: a free-licensed glove model or hand-modelling.
  - Done when: the arrival has the length you chose, skipping works, and a failed or slow picture load still shows the
    lobby at once, and you accept how the hands look in motion.
  - Part 1 done 2026-12-20 (`tools/space/landing-test.html`, look accepted, `DECISIONS.md`). Part 2 built 2026-12-20, **open:
    the owner's check in the real game** (laptop, then a phone): `web/js/space/landing.js` (own shader, D1 stays closed),
    hooked into `backdrop.js` on a change from the home group to the lobby group; the lobby group shows the still flag
    scene (`pictures.js`); `build.py landing` (Full 2.8 MB, Lite 0.9 MB); `tools/test/space-arrival.mjs` in `run.sh`
    (plays and ends, tap, Escape, game start, no WebGL, Off, 20 repeats). Lengths: zoom 5.5 s, landing 5.5 s, 16 s in all.

- [x] **B5 Settings** · Who: CC · Ships to: BOTH · Needs: B4
  - Landing: once per room (default) / every lobby visit / once per day / off. Switch to hide the hammer and sickle.
  - Done when: each choice behaves as named, also after a reload.

- [x] **B6 Table and cosmonauts** · Who: CC+YOU · Ships to: BOTH · Test on: BOTH, 2–8 players · Needs: B3
  - Camp table, cosmonauts and the Soviet flag in the distance rendered in Blender, with small idle loops; decide how the number of cosmonauts
    follows the number of players. During play: a look down at the table, cards readable.
  - Done when: cards are readable in portrait and landscape with every seat layout.
  - Done 2026-12-23: the owner's phone check of the game table passed. The separate arrival pictures are built but not yet
    accepted; they are committed when the owner has looked at them (needed by B7).
  - Later idea: a seated view facing the cosmonauts.

- [x] **B7 Binoculars, sighting, walk to the table** · Who: CC+YOU · Ships to: BOTH · Needs: B4, B6 · Decide: cards during the pan, D10
  - At game start: the binoculars come up, the Soviet flag and table are found through them, then the walk to the
    cosmonauts. Build it so that both can be tried: cards shown at once
    over the animation, or animation first. Fade back afterwards (D16 open).
  - Done when: you have chosen, and a reshuffle offer, a spectator, a reload and a rematch all behave sensibly.
  - Done 2026-12-23: the owner checked it ("everything looks fine").
  - Built 2026-12-23 (`plans/B7.md`; `tools/test/space-sighting.mjs` covers those cases). Note: the head and card loops chosen for B6 did not play
    anywhere in the game; removed on 2026-12-25 (16.4 of 17 MB used).

- [x] **B8 Phone, speed, size; finish** · Who: CC+YOU · Test on: BOTH · Needs: B5, B7
  - Phone checklist, frame rate, battery, first-load size per tier; if too heavy on phones, a short version.
    `/game-audit`, `run.sh`, pixel comparison of the other designs, credits.
  - Done when: all pass and the numbers are in `DECISIONS.md`.
  - 2026-12-23: audit, tests, comparison, credits and numbers done (`plans/B8-audit.md`). 2026-12-25: the owner's phone
    check passed (battery, warmth, stutter; DECISIONS.md).

---

## Phase D · Release (about 2 h)

Right after B8: the design is usable end to end and passes the phone checks. The space deck (E1) comes later as
an update; the continuous flight (B9) stays frozen.

- [x] **D-1** Unhide the design (D13) and merge. Done 2026-12-25: licences checked again at their sources.
- [ ] **D-2** Tell friends; ask for screenshots of anything broken (that's the iPhone debug path).
- [ ] **D-3** Watch bug reports for a week; decide D16 and D17 and move later ideas (twilight colours, seated cosmonauts during play, lander-part table) from `ideas.md` into phase E if you want them.

---

## Phase C · After release: the flight and the landing intro (about 35–50 h) · *frozen (D19)*

Goal: first the continuous flight (B9, laptop first), then: the first game in a room starts with touchdown, planting the US flag, spotting the Soviet camp, and walking to the table.
*2026-12-19: the landing intro (C0–C8) is replaced by phase B's picture version; this text is history only. The
flight (B9) stays frozen.*
*Frozen by D19 (2026-12-18): kept for later; thawing it brings back A3 (three.js) and the server/CSP change (D3).*

- [ ] **B9 Continuous flight (laptop only first)** · *frozen (D19)* · Who: CC+YOU · Ships to: LAPTOP · 8–12 h · Model: Opus, high
  - Ground → through the night atmosphere (airglow line ~100 km up) → Earth's night side below → time-lapse coast → lunar orbit; skip button; quick flight back when leaving; no visible detail pops.
  - Motion sickness: always skippable; off with reduced motion.
  - Promote to phones only if it holds 30 fps there.
  - Done when: a friend watches it on your laptop without saying "that's a game".

- [ ] **C0 Prepare phase C** · *frozen (D19)* · Who: YOU · 1 h · Decide: D8, D9, D10, D4 (intro on phones?)
  - Install `@gltf-transform/cli` (and Blender if D8 = make).

- [ ] **C1 Lunar Module** · *frozen (D19)* · Who: CC · 1 h · Model: Sonnet
  - NASA 3D Resources model (100k polygons) → about 15k with gltf-transform; KTX2 textures; no NASA logos on it.

- [ ] **C2 Flags in code** · *frozen (D19)* · Who: CC · 2 h · Model: Opus, medium
  - US flag with the top rod, swing that dies out slowly (no air); Soviet flag per D9.

- [ ] **C3 Lunokhod** · *frozen (D19)* · Who: YOU (+CC to adapt) · 2–4 h
  - Bought (licence for web use, never in git) or made in Blender.

- [ ] **C4 Cosmonauts** · *frozen (D19)* · Who: YOU (+CC scripting Blender) · 6–10 h
  - Seated, far away, gold visors down; placeholders first so C5 isn't blocked.

- [ ] **C5 Intro timeline (laptop first)** · *frozen (D19)* · Who: CC+YOU · Ships to: LAPTOP · 6–8 h · Model: Opus, high
  - Touchdown with dust in clean arcs (no billowing), plant the flag, the camp comes into view, walk at one sixth gravity with footprints, cosmonauts disappear at the table. First person; only your shadow visible. Tap to skip.

- [ ] **C6 Game integration** · *frozen (D19)* · Who: CC · 3 h · Model: Opus, medium
  - Hand playable from the first second; a reshuffle offer during the intro works; spectators, reloads, rematches and ranked games (D10) skip it; plays once per room.
  - Test: a real 3-tab game, a reshuffle during the intro, a spectator joining mid-intro.

- [ ] **C7 Phone version of the intro** · *frozen (D19)* · Who: CC+YOU · Ships to: PHONE · 2–3 h
  - Per D4: skip, or a 4-second version without the cosmonauts.

- [ ] **C8 Finish phase C** · *frozen (D19)* · Who: CC+YOU · 3–4 h
  - Credits, `CREDITS.md`, flag switch (D9), final size and phone pass, new stills, `/game-audit`.

---

## Phase E · Later (space deck and other ideas)

- [ ] **E1 Space card deck** · Who: CC+YOU · Ships to: BOTH · Test on: BOTH · Decide: D18 (style)
  - Faces built by a script like `tools/card-art/build_ascii_cards.py` (500 × 726, readable at 32 px wide,
    `tools/card-art/SPEC.md`); a card back in `web/themes/space/back.css` (+ `"back": "back.css"` in `index.json`);
    a `cardSets` entry in `theme.json`, with a `?v=` version tag.
  - Done when: the deck reads at 32 px on a phone and fits the Moon table next to the default deck.
  - 2026-12-25: **star chart deck built** (`tools/card-art/build_space_cards.py --game` → `web/themes/space/cards-stars/`,
    `back.css`; jacks comets, queens planets, kings nebulae, aces galaxies; credits in `CREDITS.md`). The other three
    styles of the owner's plan are not built (the photo deck is dropped). Open: the owner's check on the phone.
  - 2026-12-25: **Space Pioneers deck built** (`tools/card-art/pioneers/deck.py --game` →
    `web/themes/space/cards-pioneers/`, with its own back in `back.css`; courts and aces move once when played,
    `web/js/card-play.js`, test `tools/test/card-play.mjs`). Open: the owner's check on the phone, also for stutter.
  - 2026-12-25: **Retro deck built** (`tools/card-art/retro/dark_*.py`, then `deck_sheet.py --game` →
    `web/themes/space/cards-retro/`, own back, still cards). Open: the owner's check on the phone.

---

## Watch list: things that may come up

- *Since D19 the items about colour spaces in shaders, WebGL context loss, KTX2 and three.js updates apply only once
  three.js is thawed (step BD or phase C). Colour spaces still matter in `build.py` (EXR is linear, JPEG is sRGB).*
- **Colour-space mistakes** make the Moon look grey and flat. Colour maps sRGB, normal and height maps no colour space, EXR data linear.
- **iPhone drops WebGL** after app switches or when memory is short → the context-loss handler (A3) must work.
- **Old phones and blocked GPUs:** some browsers turn WebGL off on old drivers → the still-picture path.
- **`backdrop-filter`** over a canvas can halve the frame rate on phones.
- **Daylight-saving time and travel:** the time zone guess can be wrong; the sky is then slightly off. Acceptable.
- **Mobile data:** 15 MB on first visit. Load the home sky first; fetch the rest in the background.
- **Service worker** (if 0.1 finds one): it may keep old assets after you update them; bump versions.
- **Git history grows** with every re-committed binary (D12).
- **Merge conflicts** in `app.js` and `style.css` while friends work (D15).
- **Claude Pro limits** run out in long Opus sessions → Sonnet for routine steps.
- **Exams:** phase A is a clean stopping point.
- **SwiftShader screenshots** look slightly different from a real GPU; judge looks on real devices.
- **three.js updates** change APIs; stay on the pinned version until a phase is done.
- **Glass panels over a bright Moon** can fail contrast; check A2 again after A6.
- **Cloudflare in front of the site** (if the tunnel setup is live, 0.2): features such as Rocket Loader or email
  obfuscation add inline scripts, which the CSP blocks. They must stay off; compression comes from Cloudflare, not Caddy.
- **The 64 MB for all of `web/`:** past it the server silently stops loading files, in directory order, so any file can
  be missing, even core JavaScript. Every design shares it (today 26 MB; plus the space assets, the space deck and
  future designs; three.js 2.1 MB only if thawed, D19). Check: A4's size check over all of `web/`.
- **Decoded image size, not file size** (D19): width × height × 4 bytes. iPhones drop images or reload the tab when
  memory runs short. Keep to the device plan's limits; release images of screens not shown.
- **`backdrop-filter` over a moving picture** re-blurs every frame, like over a canvas: solid Lite glass on phones.
- **Stitched Apollo panoramas** (D19) are mostly volunteers' work with unclear copyright: single NASA frames, or our
  own stitch.
- **Credits that must be visible:** CC BY sources like ESO want the credit next to the picture, not only in Settings;
  prefer public-domain NASA material.
- **No SVG from outside sources** (it can carry scripts) and **no hotlinking** (privacy, CSP, broken links): A4 checks.
- **After 2027** the Moon frames' libration and size are 2027's; only the phase stays exact (new-moon table to 2040,
  extend it before then).

---

## Repo facts

*(Filled in by Claude Code on 2026-12-18 from `space-theme` at `origin/transition-to-web-app` 93c6240; items 9 and 10 still open.
Re-check after each rebase.)*

1. **Scripts:** `web/index.html` loads `/js/theme-init.js` as a classic script (sets the design before the first paint)
   and `/js/app.js` as an ES module (`type="module"`). Everything else is ES modules imported from `app.js`; effects
   are loaded on demand with `import()` (`web/js/effects.js`).
2. **CSP:** set only by the C++ server, `buildSecurityHeaders()` in `Networking/src/network_server.cpp:103–116`:
   `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' <extra>;
   object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`. No inline scripts, no `blob:` workers
   (`worker-src` falls back to `script-src 'self'`), no wasm compilation, no `blob:` images. A second policy
   (`buildSandboxHeaders()`, line 94–101, `script-src 'self' blob:`, no network) is only for the bot arena's test worker
   `/js/arena/test-worker.js`: a precedent for a narrow, per-file exception. `deploy/Caddyfile` adds only HSTS and gzip/zstd
   compression, no CSP. *The Cloudflare-tunnel setup (`deploy/docker-compose.tunnel.yml`) has no Caddy; which one is
   live is asked in 0.2.* Also sent: `Permissions-Policy: camera=(), microphone=(), geolocation=()` (no location: fits
   the time-zone guess).
3. **`mimeType()`** (`network_server.cpp:409`): `.html .css .js .json .webmanifest .txt .cpp .hpp` (no-cache) and
   `.png .jpg .jpeg .svg .ico .woff2 .ttf` (cacheable). An unknown extension returns `""` and the file is **skipped at
   load time** (line 464), so it is never served (404) and nothing warns about it. No `.webp .glb .bin .ktx2 .wasm`, audio or video.
4. **64 MB:** `MAX_STATIC_BYTES` (line 72) is a **total**: at start the server reads every served file of `web/` into
   RAM; past 64 MB it prints a warning and stops loading, so the remaining files are missing. `web/` is 26 MB today
   (ASCII 20 MB, One Piece 4.9 MB). The server must be restarted to see new or changed files.
5. **Service worker:** none (no `serviceWorker` anywhere in `web/`).
6. **Cache:** cacheable types get `Cache-Control: public, max-age=86400` (one day) plus an ETag; JS, CSS and JSON get
   `no-cache` (re-checked on every load). Changed pictures need a new `?v=N` in `theme.json` (e.g.
   `cards-neon/{key}.png?v=2`) or a new file name; see `tools/card-art/CLAUDE.md`.
7. **Effects:** `web/js/effects.js` maps `theme.json` `"effects": { kind: name }` (kinds `backdrop`, `decorate`, `play`)
   to modules loaded with `import()`; a module exports `start()` → `{ setScreen(name), stop() }`. `updateEffects(screen)`
   is called on every render (`login | lobby | game | gameover | durak`). `theme.json` `"backdrops"` lists choices for
   Settings → Background (stored per design in `localStorage` `durak.backdrop`). `ascii-backdrop.js` and `ascii-winter.js`:
   a fixed canvas at `z-index:-1` with `pointer-events:none`, pixel density capped at 2, a `visibilitychange` listener
   that stops the loop while hidden, `readMotion`/`onMotionChange` from `web/js/motion.js` for Settings → Animations and
   reduced motion, a strength per screen.
8. **Tests:** `tools/test/run.sh` (`all | --fast | --server`) builds and runs the C++ tests, then the JS checks in
   `tools/test/` (`static-check`, `contract`, `smoke` = every screen in every design, `e2e` = a real game, `fun-facts`,
   `server-limits`). `tools/screenshots/shoot.sh <out> <designs…>` uses a mock server and headless Chrome **with
   `--disable-gpu`**, so no WebGL today.
9. **three.js:** latest is **0.187.0** (npm, 2026-12-18): **pin this version.** Its `KTX2Loader`
   (`examples/jsm/loaders/KTX2Loader.js`) does **not** use `new Function` or `eval`: it fetches
   `libs/basis/basis_transcoder.js` + `.wasm`, glues them into a `Blob`, and starts workers from a `blob:` URL
   (line 342–347); the transcoder compiles the wasm with `WebAssembly.instantiate`. So KTX2 needs exactly
   `worker-src 'self' blob:` and `'wasm-unsafe-eval'` (D3), never `'unsafe-eval'`. Today both are blocked (no
   `worker-src`, so it falls back to `script-src 'self'`).
10. **Baseline:** laptop numbers in `DECISIONS.md` → Measurements (2026-12-18); the phone part is in step 0.5.
11. **No byte ranges** (checked 2026-12-18 for D19): the server never reads `Range`; every static file is answered
    `200` with the whole body from memory and `Connection: close` (`sendHttp()`, `network_server.cpp:373`; ETag →
    `304` at line 560). Safari plays MP4 only with `206` answers, so video needs new server code. Caddy only proxies
    (`reverse_proxy`) and as far as known passes the `200` through (not tested); Cloudflare's behaviour not checked.
    `media-src` is not set, so it falls back to `default-src 'self'`: our own video files need no CSP change. CSS blend
    modes, filters, masks and animations need none either; setting `el.style` from JS is allowed under
    `style-src 'self'` (only inline `style="…"` in HTML would be blocked).

---

## Discovered during work

*(Claude Code appends anything new here: surprises, new risks, new tasks. Date each entry.)*

- 2026-12-20 (B3): **hands are the weak point of scripted models.** Shapes welded from spheres got the ground,
  flags and binoculars accepted quickly, but the hands took many rounds and still look odd. Revisit before B4 and
  B7 build on them: judge them in motion first; otherwise a free-licensed glove model (check the licence) or
  hand-modelling. The flagpole hand still has curved fingers without joints.
- 2026-12-20 (B3): a grip has a handedness: check a new one from above (a left hand with the thumb up goes round the
  far side of the pole). From the player's viewpoint the pole hides most of those fingers.
- 2026-12-20 (B3): Blender 5.0 finds no graphics card for Cycles on the laptop and renders on the processor: about
  20 to 50 s per 1280 px shot.
- 2026-12-19 (B1): starting the zoom from the home screen's Moon means zooming into **today's phase**. The landing site
  (about 31° E) is sunlit only from about day 5 to day 20 of a lunation, so on other days the zoom would end in the
  dark; and south of the equator the home Moon is turned 180°, so the zoom target must turn with it. Open for B2.
- 2026-12-19 (BD): the SVS 4302 page moved to science.nasa.gov and still offers the Taurus-Littrow TIFs (9600 × 3240
  and 5760 × 3240). Licence: the SVS FAQ says its content is public domain unless noted; the LROC terms say images on
  the LROC site are copyrighted (schools and similar may use them with credit, commercial use needs permission), while
  products from the PDS archive are public domain. Settle in B2.
- 2026-12-19 (BD): a quick search of NASA's image API found no confirmed steep down-looking Apollo 17 frame without
  horizon; the ground under the table is expected to come from Blender.
- 2026-12-19 (BD): picture sequences are costly: scanned Apollo frames saved as JPEG (quality 75) are ~250–330 KB at
  1920 × 1080 and ~100–165 KB at 1280 × 720 (renders may be smaller). Keep sequences to small moving parts.

- 2026-12-18: `.gitignore` ignored all of `docs/`; changed to `docs/*` + `!docs/space/`. Ignored too:
  `tools/space/raw/`, `tools/space/references/`, `web/themes/space/assets/private/`. The `space-guide` skill is kept out of git
  locally (`.git/info/exclude`; D14 = b).
- 2026-12-18: the local build failed to link (`BugReports::…` undefined): `Server/CMakeLists.txt` collects sources
  with `file(GLOB …)`, which only runs at configure time, and `bug_reports.cpp` came in later. Fix: `cmake -S . -B build`
  before `cmake --build build` after pulling new files.
- 2026-12-18: the server runs inside WSL; its addresses (`172.24.x.x`) are reachable from Windows but **not from the
  phone**. Step 0.5 needs WSL mirrored networking (`networkingMode=mirrored` in `%UserProfile%\.wslconfig`, then
  `wsl --shutdown`) or a Windows port forward (`netsh interface portproxy`, as admin), plus a firewall rule for port 42069.
- 2026-12-18 (0.4): reviewed `CloudAI-X/threejs-skills` (MIT, written for r181–r186) and
  `emalorenzo/three-agent-skills` → `three-best-practices` (MIT per its SKILL.md, no LICENSE file in the repo; for
  0.182+). Nothing harmful found. Both use CDN import maps and WebP in their examples, which this repo can't use; a
  rule in `space-guide` says Repo facts win. The owner installs the skills themselves.
- 2026-12-18: phase A needs **no server or CSP change** if D1 = c and D2 = a (JPEG/PNG). Only D13 (hidden merge) needs
  the friends' OK before then.
- 2026-12-18 (A1): "pixel-identical" can't be checked with one screenshot run: two runs of the **same** code already
  differ in 15 of 60 screenshots (ASCII and One Piece animations, the moment the server connection is up). Compare
  before/after only for screenshots that don't differ between two "after" runs, and look at the rest by eye.
- 2026-12-18 (A2): the "★ hardcoded styles" appendix of the plan isn't in the repo. The list was rebuilt from
  `web/css/style.css`: the light boxes with fixed colours (coach, chat lines, speech bubbles, offline alert, stop vote,
  analysis and review, role icons), the Rules link's serif, and 67 rules with text under 14px. ASCII's `theme.css`
  covers the same list; a new shared light box needs a line in both.
- 2026-12-18 (A2): Orbitron has no tabular figures and its digits differ in width; numbers that tick (countdown,
  card counts, ratings) use JetBrains Mono. Neither font has the card suits.
- 2026-12-18 (A2): on the very first visit with a folder design (no cache yet) the page briefly uses Classic's font
  (Open Sans) until `theme.json` has loaded; true for every folder design, not new. From the second visit the fonts are
  preloaded.
- 2026-12-18 (A2): `tools/space/` now exists (`fonts.sh`); A4 adds `fetch.sh` and `build.py` next to it.
- 2026-12-18 (D19): the picture source was re-planned: phase A uses NASA pictures (no library, no server or CSP
  change); B is decided in the new step BD after A8; A3, B9 and phase C are frozen, not deleted. Checked while
  deciding: the server has no byte-range support (Repo facts 11), so iPhone video would need new C++ code; the SVS
  Taurus-Littrow flyover (SVS 4302) is a LOLA elevation render at ~60 m/pixel, not camera images; SVS 2027 frames vary
  in size (up to 14 %) and tilt; Deep Star Maps needs the 16k file for a sharp telephoto crop; ESO's CC BY wants a
  visible credit next to the picture; the Apollo Lunar Surface Journal panorama page now redirects to a landing page,
  so panorama sizes and their copyright were not checked.
- 2026-12-19 (A3n): **never empty an `<img>`'s `src` to free memory in Chrome; just remove the element.** Emptying it
  off the page keeps the whole element for the rest of the visit (a viewport listener of the document holds it); on
  the page it keeps a decoded copy of the picture: with a 1.4 MB test picture, Chrome's memory grew ~1.3 MB per design
  switch (456 → 590 MB over 100 switches). the owner's Task Manager numbers showed it first (37.5 → 44.5 → 48 MB over
  2 × 20 switches). Measured with headless Chrome and the processes' PSS; DevTools itself adds ~5 MB while open.
  Matters again for every picture step (A4–A7, B) and for any design that swaps pictures.
- 2026-12-19 (A4): NASA no longer offers SVS 5691's single hourly frames (old addresses give 404, the SVS JSON
  interface and Dial-a-Moon are gone after the move to science.nasa.gov) and the ProRes film with alpha is gone too:
  the frames are cut from the 4K H.264 film (`phases_2027_plain_2160p30.mp4`, frame n = hour n of 2027 UT, no alpha).
  NASA's frames **already show earthshine** (dark side grey ~5–25, bluish): A4's own earthshine was dropped; whether
  it is too bright is judged in A7 against the stars. A faint vertical seam in NASA's mosaic shows near full moon
  (the owner: fine).
- 2026-12-19 (A4): the plan's frame check ("darkest frame at hour 188") was wrong twice: 7 Jan 20:24 UT is hour 164.4,
  and the darkest frame is flat for a day around new moon (off by up to 19 h). The build checks the midpoint of the
  waning and waxing 5 %-brightness crossings instead (mean over 12 lunations −0.01 h).
- 2026-12-19 (A4): **the 16k star map is not sharp enough for D7's telephoto view**: 45.5 px per degree, while a
  1920 px screen at 15° needs 128 (2.8× stretch, stars become soft blobs; `raw/preview/stars-zoom.jpg`). D19 assumed
  16k was enough. Recommended for A5 (D7): the 64k map (182 px per degree, 4.0 GB download, in `sources.txt`;
  `build.py` must then read it in chunks of rows) with the telephoto view; alternatives: a ~40° view with the 16k map
  (Moon ~25 px) or the 32k map (still 1.4× stretched).
- 2026-12-19 (A4): at a 15° view the Moon is ~67 px on a 1920 px screen (~130 device px on phones and sharp laptops):
  the 1024/512 px Moon frames are far too big. Likely 256 / 128 px once D7 is decided in A5 (3.6 → ~0.4 MB).
- 2026-12-19 (A5): **two downloads of the same file must never run at once**: `fetch.sh` resumes with `curl -C -`,
  which appends, so two runs interleave their bytes. It happened here (another session was already downloading the 64k
  map); the file was cut back to its last known-good size and resumed. The finished file was checked by size
  (NASA's `content-length`) and a full read of all 32,768 rows (each ZIP block has a checksum), before its SHA-256 in
  `sources.txt` was trusted.
- 2026-12-19 (A5): the 64k map reads fast in strips: the 18° crop takes 17 s and 0.8 GB at most; a full read of the
  whole map 143 s.
- 2026-12-19 (A5): the owner's brightness (stars ×3.14) makes the faint stars visible, and they cost JPEG bytes: the Full star
  picture grew from 959 KB to 2.15 MB, over A9's 1.5 MB first-visit limit; JPEG quality barely helps (q70 ≈ 1.48 MB, with
  blocks). The limit became per tier (Full ≤ 2.5 MB, Lite ≤ 1.5 MB; DECISIONS.md).
- 2026-12-19 (A5): nothing set `<html data-gfx>` yet, so every device got Full. A testing switch `?gfx=lite|full`
  (in `backdrop.js`) now sets it; A9's Settings switch replaces it.
- 2026-12-19 (A5): the smoke test is not slowed by the Full star picture (468 s without the layer, 413 s with it).
- 2026-12-19 (A4): the horizon silhouette looks stylised (spiky conifers, round "lollipop" trees); redraw it in A7 from
  the A5b reference photos (ragged spruce shapes, smaller in the frame). It must be darker than the sky behind it:
  black for now; A7's horizon glow makes it readable.
- 2026-12-19 (A6): `shoot.sh` screenshots of the space home show neither stars nor Moon: `--virtual-time-budget` does
  not wait for the pictures' decode and fade. The pictures were checked through DevTools (`tools/screenshots/cdp.mjs`,
  wait, `Page.captureScreenshot`) instead. Matters for A9's stills and every later picture step.
- 2026-12-19 (A6): NASA's camera never zooms: every frame gives 0.569° per picture width (spread 0.4 %, against
  PyEphem's Moon size), so one CSS width (3.794 vmax) keeps the true size and the frame's own size change.
- 2026-12-19 (A6): side by side with public photos (`references/1-moon/`), **the earthshine is too strong past a thin
  crescent**: at 26 % and 45 % lit the dark side is still clearly blue-grey, while in photos it is gone by then. NASA's
  earthshine times D7's ×2.0 gain for young moons. The owner judged it not too strong; kept (DECISIONS.md).
- 2026-12-19 (A6): real Moons are tilted against the horizon (an evening crescent lies "on its back", the Tõrva first
  quarter has a horizontal terminator); our frames are always north-up (accepted with D19). Visible side by side; a
  fixed tilt per hemisphere could be an option later.
- 2026-12-19 (A6): Wikimedia Commons' Moon categories use a lowercase "moon" (`Category:Waxing crescent moon`); the
  capitalised names give 404. The Commons API returns each file's licence (`extmetadata`) and is rate-limited (429).
- 2026-12-19 (A6): in landscape the Moon at 84 % sits only ~13 px from the panel on an 844 × 390 phone.
- 2026-12-19 (A7): `mock_server.py` listens on 127.0.0.1 only, and Chrome on Windows did not reach it through
  `localhost` (a white page). A small forwarder in the scratchpad (0.0.0.0:47812 → 127.0.0.1:47811), opened through
  the WSL address (`hostname -I`), worked. Remember the design is stored per address: open `/set-theme/space` on the
  same address first (that page is blank on purpose).
- 2026-12-19 (A9): a first visit with a folder design also downloads Classic's Open Sans (0.44 MB of TTF), because the
  page starts with Classic's styles before the design's cache exists (noted in A2). It is the largest non-picture part.
  The other frame check ("a moving layer drops no frames") has nothing to test: no layer moves since A7.
- 2026-12-19 (A9, laptop check): **Lite shows visibly more stars than Full.** Same 16° region in the files: mean pixel
  value 5.1 (Lite) vs 3.1 (Full); on a 1280 px screenshot 4.7 vs 2.7, about twice the bright pixels. `build.py`
  resamples Lite in linear light, while the browser shrinks Full (182 px per degree) in sRGB values, which dims
  point-like stars. So Full's look also depends on the window size. Fixed the same day: Lite is now shrunk by nearest
  pixel to match Full (DECISIONS.md).
- 2026-12-20 (B2): SVS 4302 is a slanted view, so it doesn't fit the straight-down landing. The LROC terms (read again)
  say products from the PDS archive are public domain; images from the LROC website are copyrighted. PDS has Apollo 17
  orthophoto mosaics at 5, 2 and 1.2 m per pixel (100 MB to 4 GB) and narrow-camera mosaics to 0.5 m or so.
- 2026-12-20 (B2): the narrow camera's 5 m and 2 m mosaics are camera passes of very different brightness (rectangles
  with hard edges). `build.py` takes the tones from the 100 m wide camera map and only the detail (shapes under about
  150 m) from them. Hard vertical strips are still visible in the 33 km and 10 km pictures (fallback to check: the
  LROC controlled low-Sun mosaics NAC_ROI_APOLLO17LOA/B/C). Sun direction matches between wide and narrow camera
  (both lit from the west). The originals are about 3 GB.
- 2026-12-20 (B4): **an invisible layer is still drawn.** A Moon picture at opacity 0 kept growing with the zoom (scale
  22,000) and froze the page at about a third of the arrival. Hide faded layers with `visibility` and cap their scale;
  in part 2, check frame times during a real play, not only screenshots of frozen moments.
- 2026-12-20 (B4): the arrival is now two clips (zoom, short blink, landing seen from the window). The landing is a
  small WebGL shader on a rendered ground picture and horizon panorama (`blender.py -- landing`, packed by
  `tools/space/descent.py` because a page opened from a file may only hand WebGL pictures that are inside a script).
  Dust is modelled on the Apollo 11 landing film (reference frames in `tools/space/references/8-landing/`,
  git-ignored). Two cheats, both for the picture: the shadow is drawn 7 m further out than real so the legs stay in
  view, and in the phone frame the sun stands further south. Part 2: decide between this shader and three.js (D1),
  handle a lost or missing WebGL context, and measure frame times on a real phone (only software rendering so far).
- 2026-12-20 (B4): the test page's look is accepted. Possible later: a transition between the zoom and the landing
  instead of the short blink.
- 2026-12-20 (B4 part 2): **the arrival's hand-over order matters.** `backdrop.js` reads the home pictures before
  `show('lobby')` replaces them, and the check "still in the lobby after the await" must use the group, not
  `generation` (show() raises it at once, which silently cancelled every arrival: caught by the browser test).
- 2026-12-20 (B4 part 2): memory is kept low by phases: the zoom's 7 pictures are removed at the cut, the planting frames
  decode during the landing (Full 24 × 2 MB decoded, Lite 12 × 0.9 MB). The asset test counts them as the screens
  `arrival-landing` and `arrival-plant`. Not measured on a real phone yet; frame times from software rendering mean nothing.
- 2026-12-20 (B4 part 2): a reload straight into a room starts on the home group and then reaches the lobby, so it
  plays the arrival too (until B5's setting). The host starting the game, Escape, a tap, a hidden tab and a 24 s failsafe
  all end it at the lobby over its still.
- 2026-12-20 (B4 part 2): the space design now serves 10.4 MB (target 8, limit 15); the arrival's JPEGs are 3.7 MB of it.
- 2026-12-22 (B4, the owner's first check): with a real page load the arrival showed the lobby still first, then the home sky
  with no zoom, then only the landing. Cause: the Moon's place was read from the home picture after the arrival's pictures
  had decoded, by when `show()` had already removed it (zero size, so the zoom was all NaN). Fixed: backdrop.js measures and
  copies the home pictures before anything awaits, and the overlay now goes up at once (home sky) while its pictures
  decode. Test case "slow" (pictures delayed by 1.5 s) fails on the old code. The headless test missed it because its
  pictures decode in a few ms.
- 2026-12-22 (B4, the owner's first check): the arm looked "not human": the camera stood 1.8 m from the pole with a 0.55 m
  arm stub that ended at the frame edge, so it belonged to nobody. The planting frames were made again from first person
  at arm's reach (`tools/space/blender.py`: head 0.58 m from the pole, a forearm and an upper arm bending towards a shoulder
  out of frame, 75° view, looking 27° down). The tall-screen crop moved to the hand and pole (58 %). `mock_server.py` got
  the scene `home_lobby` (home screen; Create or Join opens the lobby) so the whole arrival can be tried without the server.
- 2026-12-22 (B4, the owner: "the hand looks crooked"): compared with a NASA photo of a suited hand gripping a rod
  (Apollo 17 frame AS17-134-20426, NASA, reference only, not kept in the repo). A real glove is a fat fist as wide as the cuff, the
  fingers touching and the tips tucked in; ours were thin, gapped sausages. `blender.py glove` renders the glove alone from
  six sides for such checks. Tried turning the grip round the pole (GRIP_TURN) so the back of the hand faces the head:
  the arm then points straight at the camera and the hand shows end-on like a stump, so it stays 0. Pictures cache tag `?v=3`.
- 2026-12-22 (B4, the owner's second check): the lobby showed for an instant before the arrival started, because the
  cover went up only after `import('./landing.js')` and the shader compile (slow on a real GPU). Now backdrop.js puts the
  cover (copies of the home sky) up in the same task that changes the screen and hands it to landing.js. The "slow" case
  of `space-arrival.mjs` checks it and fails on the old code. (The mock server sends `no-store`, so the owner was seeing the new pictures.)
- 2026-12-22 (B4, glove look): the owner's reference picture (cream quilted glove, four fingertips on the far side of the pole,
  thumb on top) replaced the grey glove. `blender.py`: `glove_materials(cream=True)`, `quilted()` (panels with sunk, darker,
  stitched seams, in object coordinates so the pattern moves with the glove; the old world-position weave slid over the glove
  while it moved), fingers of three padded segments with ringed joints and tip caps, a longer thumb apart from the first finger.
  The binoculars hands (B7) still use the old grey glove. Pictures cache tag `?v=4`.
- 2026-12-22 (B4 audit): the soft, blocky patches in the zoom were playback, not pictures: `will-change: transform` on a
  growing picture keeps a stale low-resolution raster.
- 2026-12-22 (B4 audit): the narrow camera's 5 m mosaic has an undeclared zero offset of about 147, which made its detail
  about 2.3 times too weak.
- 2026-12-22 (B4 audit): the planting had no moving ground shadows because they fell 2.6 to 5 m to the side, out of
  frame (low sun, camera looking north).
- 2026-12-22 (B6): on a short landscape screen (844 x 390) with seats around the table, the shared layout squeezes the
  table to a thin strip and seats cover cards, in Classic too. The space design draws a faint pane there instead of a
  solid table; the seats over the cards can only be changed in the shared styles.
- 2026-12-22 (B6): headless screenshots with a virtual clock (`shoot.sh`) sometimes miss the backdrop, at any window
  size. Check the space design with real-time captures that wait for `html[data-scene="ready"]`.
- 2026-12-22 (B6): a replay keeps the backdrop of the screen it was opened from (`app.js` returns before the effects
  are told), so one opened by its address shows the home sky.
