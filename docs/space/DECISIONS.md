# Space theme decisions

One row per decision, newest first. The options and their consequences are in `ROADMAP.md` (section "Decisions").
A changed decision gets a new row; the old row stays, so the history shows why things changed.

| Date | ID | Decision | Why | Consequences accepted |
| --- | --- | --- | --- | --- |
| 2026-12-25 | D9 (replaced) | **Our own flag at the camp:** the black jester of the app icon on its red, instead of the Soviet flag (both versions); the Settings switch is gone | The design is shown to everyone now, and Soviet symbols are banned or hurtful in some players' countries | The US flag of the landing stays; Gagarin, Tereshkova and Laika on the Pioneers cards wear no flag, the others keep theirs |
| 2026-12-22 | B4 (glove look) | **The owner's reference picture replaces version B:** light cream quilted cloth with stitched seams, four separate rounded fingertips on the far side of the pole, the thumb on top with a pale pad, no blue fingertips | The owner supplied a reference image and two tips (separate fingers, a visible thumb opposite them, padded construction, the same rigid hand in every frame) | The binoculars hands (B7) still use the old grey glove until they are redone to match |
| 2026-12-20 | B4 part 2 (drawing) | **The landing is drawn by our own small WebGL shader**, moved from the test page into `web/js/space/` | The owner picked the recommended option | No library, no CSP or server change (D1 stays closed); WebGL loss and failure are ours to handle |
| 2026-12-20 | B4 part 2 (Off) | **Graphics Off, Animations off or reduced motion: the still flag scene at once**, no zoom or landing | The owner picked the recommended option | The still picture is the lobby's background in those modes |
| 2026-12-20 | B4 part 2 (no WebGL) | **No WebGL or context lost: jump to the still flag scene** and the lobby panel | The owner picked the recommended option | Such devices never see the landing or the planting; one failure path to test |
| 2026-12-20 | B4 part 2 (Lite) | **Lite plays the same arrival with lighter pictures** (smaller sizes, fewer planting frames, 12 instead of 24); a short version only if a phone test shows it too heavy | The owner picked the recommended option (as decided on 2026-12-19 for phones) | Needs a phone test before B4 is ticked |
| 2026-12-20 | B4 (look accepted) | **The two-clip test page is accepted as it is:** zoom, cut, landing, flag planting. A transition between zoom and landing may come later | The owner: "now it looks good, maybe later we can add a transition between zoom and landing, but for now lets keep it this way" | The open hand and the hidden pole foot stay; next is wiring it into the game |
| 2026-12-20 | B4 (two clips) | **Two clips:** the zoom, a cut, then landing and flag from a different angle (forward and down, as from the lander window). Replaces the straight-down landing and the choice of view change | The owner: "I like the zoom but theres something off about the landing. Try splitting them into two clips" | One more viewpoint to get right; the landing needs WebGL |
| 2026-12-20 | B4 (zoom and shadow) | **The reworked zoom is liked**; the landing is not yet: the dust must look like dust, and the lander's shadow comes back, staged so that it slides in and grows | The owner: "I like the zoom but not the landing. The dust kicked up doesn't look like dust"; the shadow of a previous version was missing | The shadow is not physically where a straight-down view would have it (it would be out of frame) |
| 2026-12-20 | B4 (test feedback) | **The 15 s length is open again**, and the landing is to be improved | The owner: "zoom in is too long and doesn't look very good. A previous version had it better. Also landing doesn't look very good." | Lengths, view change, hands and frame count still to choose on the reworked test page |
| 2026-12-20 | B4 (hands) | **Motion test first:** rough frames of the planting in a test page; the hands are accepted or rejected in motion before anything is built on them | The owner picked the recommended option | If rejected, a free-licensed glove model or hand-modelling comes first and B4 takes longer |
| 2026-12-20 | B4 (length) | **About 15 s, full screen**, tap to skip; keeps the slower 9 s zoom. Replaces the "about 5 s" and "behind the panel if long" rows of 2026-12-19 | The owner's choice | Players wait up to 15 s for the lobby panel unless they tap |
| 2026-12-20 | B4 (view change) | **Build all three** (dust hides a cut, rendered tilt, plain cross-fade) in the test page and choose there | The owner wants to see them | Extra renders; two of the three are thrown away |
| 2026-12-20 | B3 (closed) | **B3 is done**: ground, flags, glove version B and binoculars; the hands stay as they are for now | The owner: the hands still look weird, but keep them like this for now | The hands may need another round before B4 and B7 use them |
| 2026-12-20 | B3 (glove) | **Version B:** grey woven-metal glove with pale blue fingertips and a white gauntlet, gripping the pole from above | The owner's choice from four versions | From the game's viewpoint most fingers are hidden behind the pole |
| 2026-12-20 | D9 (hidden version) | **With the emblem hidden the Soviet flag is red with a gold star** | The owner picked the recommended option in step B3 | The star is itself a Soviet symbol, restricted in some countries |
| 2026-12-20 | B2 (result) | **7 pictures look good; the zoom a bit slower** (test page default 9 s instead of 6; B4 sets the final length) | The owner, after trying the test page | Visible strips at 10-30 km and the short doubled image in the first cross-fade stay as they are |
| 2026-12-20 | B2 (sharpness) | **Judge from a test page:** start with about 7 pictures (each covers 4x less ground than the one before); switch to about 12 (2x) if it doesn't look good | The owner picked the test and named 7 as the first try | One extra round; soft edges while moving may remain; 12 pictures would take the theme to about 11 of 15 MB (estimate) |
| 2026-12-20 | B2 (source) | **Top-down orbital maps** replace the slanted SVS 4302 picture: NASA's global Moon colour map, then LRO mosaics from the PDS archive (public domain) | The owner picked the recommended option; the landing is seen straight down | About 1-2 GB of downloads on the laptop, not committed; sun direction must be matched between sources |
| 2026-12-20 | B2 (dark site) | **The zoom cross-fades early to a sunlit Moon** | The owner picked the recommended option; the site is dark about half of each month | The Moon changes phase during the first moment of the zoom |
| 2026-12-19 | B1 (closed) | **B1 is done**; lengths are set once the real pictures are in, replacing the earlier "about 5 s" | The owner approved the roadmap changes | B4 and B7 each have a length still to choose |
| 2026-12-19 | B1 (landing chosen) | **Straight down**; the window version is dropped; the phone view, small binocular circles included, is fine | The owner, after comparing both in the test page: "now it's better" | No window frame to draw and no film clip; the ground seen from above needs a sharp chain of pictures (B2) |
| 2026-12-19 | B1 (split) | **Lobby entry: zoom, landing, flag. Game start: binoculars, Soviet flag, walk to the table** | The owner picked the recommended option | The discovery happens when the game starts, so the cards question (B7) matters more |
| 2026-12-19 | B1 (landing) | **Build both and compare:** seen through the lander window, and looking straight down; a rendered film clip only if neither looks good | The owner's choice | Two landing versions in the test page, one is thrown away |
| 2026-12-19 | B1 (lengths) | **Decide later**, after the animations are finished | The owner wants the animations first | The test page uses roomy lengths with a speed slider; the 5 s decision of this date is open again |
| 2026-12-19 | B1 (storyboard) | **Six beats:** (1) zoom to the Moon, if possible starting at the home screen's Moon size; (2) a better landing; (3) a hand plants the US flag; (4) the astronaut takes out binoculars; (5) sees the Soviet flag in the distance; (6) approaches and arrives at the durak table | The owner, after the motion test: the first zoom is good; the rest feels rushed and unfinished; the orbit photo is dark on the right | B1 stays open; a hand and binoculars are new art; lengths and where the beats split are still open |
| 2026-12-19 | Game start (cards during the pan) | **Decide later**, once the finished animation's length is known | The owner's choice | The pan is built so both can be tried: cards over the animation, or animation alone first |
| 2026-12-19 | Landing (replay) | **Once per room by default**; Settings offers every lobby visit, once per day, or animations off | The owner's choice | A new setting to build and test |
| 2026-12-19 | D16 | **How to get back after a game or on leaving: decide later**, once the other parts are built and tested; fade until then | The owner's choice | Stays open |
| 2026-12-19 | D9 | **Hammer and sickle with a Settings switch** that hides it | The owner's choice | Two flag pictures and one setting; the emblem shows by default |
| 2026-12-19 | Art source (D8) | **Blender renders** (flat pictures, made on the laptop) for what no real photo covers: flags, table, cosmonauts | The owner's choice; other options are reconsidered if the result does not look good | Blender is a build tool only, nothing new ships to players; some learning time |
| 2026-12-19 | Landing (length) | **About 5 s, full screen**, then the lobby panel; tap to skip | The owner's choice | Approach, landing and flag planting get under 2 s each |
| 2026-12-19 | Cosmonauts | **Small idle movements** (a few looping pictures) | The owner's choice | They do not react to the game |
| 2026-12-19 | Game view | **Look down at the table** for now; a seated view facing the cosmonauts could be added later | The owner's choice | Cosmonauts are mainly seen during the zoom to the table |
| 2026-12-19 | D19 (phase B) | **Option 1 for now: layered pictures** moved, scaled and cross-faded with CSS, for the Moon approach, the landing and the pan to the table | The owner's choice; wants minimal server changes, efficient performance, and zero to no external libraries | Depth and perspective are faked; every picture has a zoom limit; the landing and cosmonaut scenes, frozen with phase C, come back in picture form; the roadmap is rewritten once the remaining questions are decided |
| 2026-12-19 | Landing (view) | **First person**: the viewer is the astronaut who lands and plants the US flag | The owner's choice | No astronaut figure to animate for the viewer |
| 2026-12-19 | Landing (timing) | **Full screen, then the lobby panel, if the animation is short; behind the panel if it is long**; the length is still open | The owner's choice | A full-screen version needs tap-to-skip and makes players wait a few seconds |
| 2026-12-19 | Phones | **Same animation with lighter pictures if possible; a short version if it is too heavy** | The owner's choice | Decided for real only after a phone test |
| 2026-12-19 | D13 (A10) | **Merge later**; the design stays hidden on `space-theme` | The owner's choice in step A10 | A10 stays open: friends have not seen phase A; the branch must be rebased on upstream again before the merge |
| 2026-12-19 | Public docs | **No names or device details in committed files** (the repo is public): "the owner", "iPhone" without model or battery health | The owner picked the recommended option in step A10 | The commits already on the branch still contain them: squash before the first push (ask first) |
| 2026-12-19 | A9 (Lite stars) | **Lite is rebuilt to match Full's look**: `build.py` shrinks it from Full's pixels by nearest pixel (no averaging), JPEG quality 90; Full unchanged | The owner: "rebuild Lite to match the Full look"; Full is the sky judged in A5–A7 | Bright-pixel counts within 2 % of Full at 1920 device px (mean 10 % lower); smaller windows still show fewer faint stars on Full than on Lite; Lite stars 0.88 → 1.07 MB (within 1.5 MB); Lite is a picture re-committed in git history |
| 2026-12-19 | Device plan (A9 limit, what counts) | **The first-visit limits count the space design's own files** (pictures, fonts, theme files), not the whole page | The owner picked the recommended option: space is reached by switching designs, with the app code already cached | No code or picture change; a true first visit downloads more (3.49 / 2.13 MB uncompressed), including Classic's Open Sans (0.44 MB) |
| 2026-12-19 | A9 (order) | **Build the code now, phone checks later**: A9 stays unticked until step 0.5 and the phone checklist are done | The owner picked the recommended option: 0.5 is open and the phone cannot reach the server in WSL | No phone test of the tiers until 0.5; the battery, heat and A2 phone checks stay open |
| 2026-12-19 | D4 | **b**: Full/Lite tiers with Auto and a Settings override | The owner picked the recommended option in step A9 | Two quality paths to test; decided without friends' phone models (0.2 open); the old note about phones getting a fade instead of the flight does not apply while B9 is frozen |
| 2026-12-19 | D4 (Off) | **Graphics = Off shows the Lite pictures, still** | the owner's choice in step A9, over no pictures | Today Off looks and downloads the same as Lite (nothing moves since A7); it differs only if movement is added later |
| 2026-12-19 | D4 (Auto) | **Auto: main pointer is touch = Lite, else Full** | The owner picked the recommended option in step A9 | Tablets, also strong ones, get Lite unless set to Full by hand; touch laptops with a mouse or trackpad as main pointer get Full |
| 2026-12-19 | A8 | **Skip A8 for now**: marked `[~]` in ROADMAP.md, its text kept; BD now needs A7 instead | The owner: after A7 it already looks real enough to them; A6 already compared the phase with Stellarium (7 of 7 within one frame) | No outside realism test (friends' screenshot test) before BD; the southern flip is tested by `space-moon.mjs` but not compared with Stellarium by eye; the friends' test can still come with A10 |
| 2026-12-19 | A7 (horizon) | **Low hills only, no trees**: our own soft ridge line, drawn by `build.py` | The owner: option 2; trees or another landscape (desert, canyon) noted in `ideas.md` for later | Plainer than the reference photos, but nothing that can look stylised at the 15° telephoto view; the A4 tree code is replaced |
| 2026-12-19 | A7 (glow) | **Faint warm town glow**: a CSS gradient, warm grey-orange low on the horizon, fading into the sky | The owner picked the recommended option: it matches most reference photos and makes the black hills readable | No extra picture or bytes; implies a town somewhere beyond the hills (not a dark-site sky) |
| 2026-12-19 | A7 (drift) | **No drift**: the home sky stays still on every tier | The owner picked the recommended option: a still photo, like the references | No battery or frame cost, nothing for A9 to test there; the 18° crop margin stays unused for now |
| 2026-12-19 | A5b (item 1) | **No own Moon photo**: the 5 CC0 photos in `tools/space/references/1-moon/` (crescent 4 % and 23 %, first quarter, gibbous 63 % and 96 %) are item 1, as the step allows ("or a public photo of the same phase"); A5b is done | The owner: skip the part where they provide their own photo | No photo of the Moon of a given night with their own eyes' exposure; the later realism checks (A7, A8) use these public photos; the A6 row's "reopen A6 if their photo differs" no longer applies |
| 2026-12-19 | A6 (earthshine) | **Keep NASA's earthshine as it is** (with D7's ×2.0 to ×1.0 gain); the Moon frames are final and committed with A6 (D12) | The owner, after the side-by-side with public photos (`references/1-moon/`): not too strong | The dark side stays visibly blue-grey up to about first quarter, brighter than in most photos; A7 may still balance it against the stars, which would mean re-committing the frames (+~0.4 MB history) |
| 2026-12-19 | A6 (placement, changed) | **Split by the screen's shape:** landscape 84 % across and 20 % down; portrait upper left, 15 % across and 36 px from the top (the strip above the panel) | The first spot (72 %, 22 %) touched the login panel's edge on a 1280 px laptop, and on a portrait phone it sat behind the panel (it covers ~90 % of the screen); the owner picked the recommended option | Phones and laptops show the Moon in different corners; one extra CSS rule (`orientation: portrait`) |
| 2026-12-19 | A6 (placement) | **The Moon sits upper right**, about 72 % across and 22 % down the screen, fine-tuned on the laptop and in a phone screenshot | The owner picked the recommended option in step A6: clear of the centred panel and the A7 horizon; the usual place for a Moon in night photos | No live sky position (as D19 already accepted); the same spot for every phase and hemisphere |
| 2026-12-19 | A6 (photo check) | **Start A6 before A5b item 1 (the owner's own Moon photo); check it against public-domain / CC0 photos of 2–3 phases** from Wikimedia Commons, put in `tools/space/references/1-moon/` with their licences. A6 can be ticked once that check passes | the owner's choice in step A6 (recommended option) | A5b stays open until their own photo is in; that photo is then an extra check, and if it shows a difference A6 is reopened |
| 2026-12-19 | Device plan (A9 limit) | **First visit to home: ≤ 2.5 MB on Full, ≤ 1.5 MB on Lite** (was 1.5 MB for all) | The owner picked the recommended option in step A5: keep the star brightness they chose; Full is for laptops, usually on broadband, and cached after the first visit | Laptops download ~1 MB more once; phones on mobile data keep the 1.5 MB limit |
| 2026-12-19 | D7 (exposure) | **Like the eye, chosen on the A5 test page:** 15° view; stars ×3.14 and the Moon from ×2.0 (new moon) to ×1.0 (full moon) in proportion to the lit share of the disc; both applied to the sRGB values like CSS `brightness()` and **baked into the pictures** by `build.py` (`STAR_SRGB_GAIN`, `MOON_GAIN_NEW/FULL`; each frame's factor in `manifest.json`) | The owner: looked best on the test page; baked so the page needs no CSS filter (no per-frame cost) | The bright star cores clip to white (as on the test page); NASA's earthshine on thin crescents is up to 2× brighter (judged in A7); the Full star picture grows from 959 KB to 2.15 MB (Lite 858 KB) |
| 2026-12-19 | D7 (framing) | **15° across the screen's longer side** (both orientations); star crop **Full 18° × 18° = 3276 px** square (room for A7's drift), **Lite the central 16° resampled to 2000 × 2000** (4 MP) | The owner picked the recommended options in step A5 | The Moon is always ~1/29 of the long side (~29 CSS px on a portrait phone); the star layer is sized in `vmax` by one CSS rule instead of `cover`; Lite is 1.35× stretched on 3× phones (judged in the phone check); Moon frames 256 / 128 px |
| 2026-12-19 | D7 (view) | **a/b of the roadmap: telephoto framing, ~15° view, with the 64k Deep Star Maps 2020 file** (182 px per degree); **exposure: decided on a throwaway test page with an exposure slider** once the 64k crop exists | the owner's choice in step A5 (realism first, D19); the 16k map is stretched 2.8× at this view (A4) | 4 GB download (`fetch.sh`; 235 MB were done); `build.py` reads the EXR in strips of rows; Moon ~67 px wide on a 1920 px screen, so the Moon frames shrink to ~256 / 128 px; only ~40–50 naked-eye stars in view, no famous constellation |
| 2026-12-19 | D12 | **a + c**: commit only final, compressed assets; raw downloads stay in `tools/space/raw/` (git-ignored); paid models never in git. A4 commits scripts, checks and the new-moon table, **no pictures**: each picture is committed by the step that makes it final (A5–A7) | The owner picked the recommended option in step A4 | Built pictures stay git-ignored until they are final; git history only grows by final versions; a re-commit of a changed picture still adds its size for good |
| 2026-12-19 | D2 | **a**: JPEG/PNG in phase A; KTX2 only if 3D is thawed later (D19) | The owner picked the recommended option in step A4; D19 already chose pictures for phase A | No wasm, no worker, no server or CSP change in phase A; phone memory is kept in check by the device plan's picture limits instead of GPU compression |
| 2026-12-18 | D19 | **A = 1** (real NASA pictures: SVS Moon Phase and Libration 2027 frames picked by a new-moon table, a Deep Star Maps 2020 crop, our own horizon silhouette); **B = open**, decided in step BD after A8; **C (and B9) = frozen** | Realism of the pictures matters most, a live sky is not required; as few libraries and server changes as possible without making the site less secure or slower. Option 1 adds no library, no CSP or server change and nothing for any attacker; video (2) would need byte-range code in the C++ server and breaks the 15 MB budget | The phase is real, but not the Moon's position in the sky or live libration (2027's after 2027); the stars are a fixed crop, no twinkle; A3 (three.js), D5 and the flight and landing intro are on hold (frozen, not deleted); credits for NASA SVS in `CREDITS.md` and Settings |
| 2026-12-18 | A2 | **Fonts: Orbitron** (headings, logo, buttons) **+ JetBrains Mono** (everything else), self-hosted from Fontsource and cut to Latin (`tools/space/fonts.sh`); suits and ✓ ✕ ✗ from a 4 KB cut of Noto Sans Symbols 2. **Colours:** pale steel `#c8d2e0` for the UI, warm gold `#e8c27a` only for highlight, trump, selected and attack | the owner's spec; steel + gold was the recommended option | 35 KB of fonts in all; JetBrains Mono without its code ligatures; text at least 14px (the phone game screen's status line can then take two lines; the table gives up the room); numbers that tick stay in JetBrains Mono, because Orbitron has no tabular figures; a generic `"preload"` list in `theme.json` (small hook in `theme.js` and `theme-init.js`) |
| 2026-12-18 | D18 | **A space deck (faces and back) will be made**, step E1; style and timing still open | The owner: definitely wanted | Until E1 the default cards; a `back.css` and a card script come with E1 |
| 2026-12-18 | D13 | **a**: hidden until done; the space design appears in the picker only with `?preview=space` (a general switch: `"hidden": true` in `index.json`, for any design) | Lets the work merge into the shared branch early without friends seeing half-finished screens; answered yes in step 0.2 ("Friends' answers") | One small hook in the shared `web/js/theme.js`; anyone who knows the flag can turn it on (the files are public anyway); decide again at A10 |
| 2026-12-18 | D14 | **b**: skills are not committed to the repo; `threejs` and `frontend-design` are personal plugins on the owner's account | `threejs` is the owner's own skill and lives with their account; no third-party skill code in the shared repo | Friends' Claude Code sessions don't get the skills; `space-guide` stays git-ignored (`.git/info/exclude`) as before |
| 2026-12-18 | D1 | **c**: vendor three.js 0.187.0 into `web/js/vendor/three/` and rewrite each add-on's `from 'three'` to a relative path with a small script in `tools/space/` | No server or CSP change (the CSP blocks the inline import map of option a); the files stay readable and an update shows a reviewable diff, unlike a minified bundle (b); no Node or esbuild needed | Many small module files, fetched in a chain (~3 steps) and re-checked on every visit (`.js` is `no-cache`); r187 ships **no minified builds**, so three.js is ~2.1 MB on disk and in server RAM (~420 KB gzip through Caddy; uncompressed on the local server); re-run the script when updating three.js. If B8 shows a slow first load on mobile data: `modulepreload` hints first, then minifying each file in place, then b |

## Vision (decided in the planning chat, 2026-12-18)

What the design should be. The technical decisions D1–D18 in `ROADMAP.md` serve these. Change a line here only
with a dated note below it.

**Overall**
- Everything as realistic as possible: real NASA data, real star positions, nothing cartoon-like or simplified.
- One journey across the screens: the ground on Earth (home) → low lunar orbit (lobby) → a table on the Moon (game).
- Renderer: WebGL; a still picture per screen without WebGL or with Animations off / reduced motion.
  *2026-12-18 (D19): the home screen uses real NASA pictures layered with CSS instead of WebGL; lobby and game are
  decided in step BD; the continuous flight and the landing intro are frozen.*
*2026-12-19 (phase B): the sections on the lobby, the game and the landing intro below are replaced by the
2026-12-19 rows above and phase B of `ROADMAP.md`: the landing plays when the lobby opens, the pan to the camp at
game start.*
- Main focus: home, lobby and game screen. UI style: dark glass panels (blur behind them), thin light outlines, a clean
  modern font, little colour.

**Home: the live sky**
- Seen from the ground on Earth at night: a dark horizon silhouette (generic hills and trees), a faint glow near the horizon.
- Live: real stars, real Moon position and phase for the player's time; the place is guessed from the device's time zone
  (no location pop-up, nothing sent anywhere).
- Always drawn as night, also in the afternoon (twilight colours: later, in `ideas.md`).
  *2026-12-18 (D19): the phase stays real (NASA frames, a new-moon table); the Moon's position in the sky, live
  libration and the real star positions are given up for real pictures. The southern flip is kept.*
- The Moon's phase is always real; when the Moon is below the horizon it is shown low in the sky instead. Near new moon:
  a thin crescent with earthshine.

**Lobby: lunar orbit**
- Low orbit over the Apollo 17 valley (Taurus-Littrow), the Moon slowly turning below.
- Entering from home: **one continuous flight, no cut**, from the ground to the orbit, about 6–8 s with a skip button;
  the lobby panel fades in on arrival. A reload or coming back from a game starts directly in orbit. Leaving the room
  flies quickly back down to the home sky. (Phones get a fade at first, see the device plan; to be accepted with D4.)
  *2026-12-18 (roadmap review): the release comes before the flight (phase D before C), so until B9 laptops get the
  fade between screens too; the flight follows as an update.*
- Assumed: a low morning Sun at the site (long shadows like the Apollo landings), not the real current Sun there.

**Game: a table on the Moon**
- Surface: 3D from NASA elevation data of the Apollo 17 site, plus a close-up dust and rock texture.
- While playing, only the cards, the table and the Moon's surface are visible (a steep look down at the table, no
  horizon). The normal seats, in the glass style.
- Table: a folding metal camp table (one from lander parts: later, in `ideas.md`).
- Default cards and default game-over and durak screens for now (D17, D18).
  *2026-12-18: a space deck will definitely be made (D18, step E1); default cards only until then.*

**The landing intro (first game in a room)**
- Touch down → plant the US flag, believing you are the first person on the Moon → in the distance the Soviet flag
  with the Lunokhod rover and the camp table, a deck of cards already on it, cosmonauts already sitting there (one per
  other player, gold visors down) → walk to the table → the cosmonauts disappear when the game starts.
- First person, only your own shadow is seen (a gloved hand: later, in `ideas.md`).
- About 10 s, tap to skip. **The hand is playable from the first second** (the server starts the game at once); the
  table and the seats fade in on arrival.
- Full intro only for the first game in a room; rematches start at the table. Spectators and reloads: no intro.
- The Soviet flag keeps the hammer and sickle for now (the warning is in `ideas.md`, marked important; D9).
- Seated cosmonauts during play: later (`ideas.md`).

**Sources**
- Pictures and data: real NASA data (public domain) where it exists.
- 3D models: a mix. Claude finds free-licensed ones (NASA, Smithsonian, Poly Haven, CC-BY with credits) and shows each
  before use; you make or buy what is missing (likely cosmonauts and the Lunokhod).

## Friends' answers (step 0.2)

- Which setup runs the live site? **Cloudflare tunnel** (`deploy/docker-compose.tunnel.yml`, no Caddy), per a friend (2026-12-19). So D11 b is not possible; compression comes from Cloudflare; Rocket Loader and email obfuscation must stay off (watch list)
- Server and CSP changes OK? **Yes** (the owner, 2026-12-19); any actual change to the server or CSP still gets its own OK when it comes
- Hidden design merged early OK? **Yes** (the owner, 2026-12-18). The other two questions: to ask when the friends are available.
- Phones used (model, iPhone/Android, age): **iPhones and Android phones, some on the newest versions** (the owner, 2026-12-19); exact models and ages not asked. Fits D4 (b): touch devices get Lite by Auto

## Measurements

| Date | What | Device | Result |
| --- | --- | --- | --- |
| 2026-12-18 | Baseline (0.1), Classic: home / lobby / game | Laptop, plugged in, Chrome on Windows (server in WSL) | 31.2 / 40.2 / 49.2 fps · CPU 0–0.1 % on all three |
| 2026-12-18 | Baseline (0.1), One Piece: home | same | 27 fps · CPU 0–0.1 % |
| 2026-12-18 | Baseline (0.1), ASCII with Winter sunset: home / lobby / game | same | 30 / 30 / 30 fps · CPU 0.8–2 % / 1 % / 1 % |
| 2026-12-19 | Baseline, phone (0.5): ASCII home with Winter sunset, 10 min, brightness ~50 %, auto-brightness off | iPhone, Safari, over Wi-Fi | **battery % unchanged** |
| 2026-12-19 | A6 phase check: frame picked by `moon.js` vs the illuminated fraction from PyEphem 4.x (independent of the Meeus new-moon table), 21:00 UT on 3 Feb, 20 Apr, 4 Jul, 15 Sep, 24 Dec 2027, 10 Aug 2031, 30 Nov 2039 | headless Chrome / Node | **7 of 7 within one frame**, waxing/waning right: frames 27, 14, 1, 15, 27, 23, 15; lit 0.059 / 0.993 / 0.004 / 0.997 / 0.059 / 0.345 / 0.997 vs PyEphem 0.069 / 0.998 / 0.009 / 0.999 / 0.089 / 0.415 / 1.000 (frames are ~24 h apart, so mid-phase the lit share differs most). Stellarium (the owner, stellarium-web.org, 21:00): the first four within 1 %; 24 Dec 2027 9 %, 10 Aug 2031 42 %, 30 Nov 2039 full: **7 of 7 within one frame** |
| 2026-12-19 | A9 first visit to home, cache off (limits: Full ≤ 2.5 MB, Lite ≤ 1.5 MB) | headless Chrome, mock server (no compression) | **Full 3.49 MB, Lite 2.13 MB: both over** as a whole page. Space assets alone: 2.29 / 0.93 MB (under). With text files gzipped (as Caddy would, computed): 2.97 / 1.61 MB. Classic's two Open Sans files (0.44 MB) load on the first visit although space does not use them. What the limit covers: space's own files (decision above): **both pass** |
| 2026-12-19 | A9 CSP check (`?debug=1` badge) | headless Chrome, mock server | **0 violations** on the space home in Auto, Full, Lite and Off; a provoked one counted 1. Phone open (0.5) |
| 2026-12-19 | A9 battery: space home, 10 min, same conditions | same iPhone | **battery % unchanged, phone stayed cool: passes** (≤ baseline + 1 point). The % readout is coarse: under ~1 point of difference would not show |
| 2026-12-19 | A9 phone checklist and A2's phone check: readable (home, lobby, game, chat, rules; bright and dark room), gold marks and whole hand visible, Low Power Mode, app switch, `?debug=1` | same iPhone | **all pass, CSP: 0**. Open: Android |

Notes on the baseline: Chrome's "frame rendering stats" counter and the Performance monitor's CPU usage, read after
~10 s per screen, one tab measured, game against one bot without playing. On still pages (Classic, One Piece) the fps
figure means little (few frames are drawn, the counter averages over them); CPU is the number that counts there.
The ASCII backdrop draws 12 pictures a second (`web/js/ascii-winter.js`), so its 1–2 % CPU is the cost of a moving
canvas background drawn on the CPU. The space scene will run mostly on the graphics chip, which this CPU figure barely
shows: compare it with the phone battery test and GPU timings in B8.

## 2026-12-22 · B4 after the audit: tracks A and B (the owner)

- **Glove:** decide without the owner: judge the pose against the reference, then materials and render; if it looks
  worse than the current cream glove, the current one stays. Before/after pictures in the morning.
- **Commits:** local only, on `space-theme`; nothing pushed. Old and new versions must stay comparable
  (tag `space-arrival-v1`).
- **Size:** try to stay near 10.5 MB; go up to 15 MB only for a substantial improvement that needs it.
- Plan and status: `plans/B4-audit.md`.

## 2026-12-22 · B4: choices made overnight, open for the owner's veto

- **Glove:** the posed CC BY glove replaces the quilted one (better cloth and arm; its thumb is weaker). Old one:
  `blender.py ... --glove quilted`.
- **Planting:** new camera (thrust, let go, step back; the whole flag at the end), the hand is smaller and farther
  than before. Fade into the lobby still replaces the black blink.
- **Size:** 10.5 → 12.2 MB; the extra is a separate planting set for upright phones (they saw about a quarter of the
  picture's width before). Each player loads one orientation.
- **Landing (track C):** done on the assistant's initiative after A and B; the landscape view looks less far down.
  A drawn window frame was prepared but left out (`audit/trackC/c4-camera-look.patch`, not in git).
- Saved states: `space-arrival-v1` (before), `space-audit-ab` (after tracks A and B), branch head (after C).

## 2026-12-22 · the owner's check of the night's work

- **B4 planting:** the new scene is better; the new flag planting is liked. Not yet checked on a phone, so B4 stays
  unticked.
- **B5:** the hammer and sickle switch stays visible although nothing shows it yet.

## 2026-12-22 · B6 and B7: the open decisions (the owner; `plans/B6.md`, `plans/B7.md`)

- **B6:** table only during play; one cosmonaut per other player; a Krechet-like suit made in Blender; small part-loops
  on two or three figures; a higher sun for the play view only.
- **Size:** the limit for the space design rises from 15 to **17 MB** (B6 about 3 MB, B7 about 1 MB or more on top of
  12.2). Change the limit in `tools/test/space-assets.mjs` with the first B6 pictures.
- **B7:** cards **after** the animation (replaces "hand playable from the first second"; the server's countdown does
  not wait, a reshuffle offer stays visible and clickable); length **short**; walk in **low-gravity hops**.
  As recommended: first game in a room only; off in ranked, for spectators, reloads and rematches; the cosmonauts
  vanish on arrival.

## 2026-12-22 · B6: the arrival picture

The owner accepted the landscape arrival picture (suit, poses, flag, table, boot prints) as the base to build on.
Known and accepted for now: modest head turns, small cards on the table, some lit patches clipping to white, no folds
or pockets on the suit. The upright-phone layout is not covered.
- **Loops:** heads and a card: one or two helmets turn slowly and one figure lifts and lays a card. The owner picked
  the recommended option.
- **Upright phones, arrival:** crop the landscape picture, no separate upright set. The owner's choice. Accepted: the
  outer cosmonauts are not seen there.

## 2026-12-23 · the owner's phone check

- **B6: done.** The game table "looks fine" on the phone. The arrival pictures (for B7) are still to be looked at.
- **B5:** with Moon landing off, no landing played. B5 stays unticked until B4 is.
- **B4: not yet ticked.** Runs well apart from a little stutter while the flag is planted, and one small jump in the
  zoom to the Moon, noticed on the third viewing.

## 2026-12-23 · B7 plan approved

The owner approved `plans/B7.md`, starting with the walk pictures and the test page. With it the separate arrival
pictures (B6) are accepted for use. Assumptions, not yet confirmed: a new-deal offer to this player skips to the table;
upright phones get a sweep of the binocular search; "Moon landing: Off" also turns this off.

## 2026-12-23 · B7: build it

The owner, after seeing the test page: "yes build it", and free to change or add what does not look right or what has a
better idea. Changed against the plan on that basis: the cosmonauts do not fade on their own at the end, the whole view
dissolves into the ground; the binoculars' gloves are the cream ones. Shared code still needs its own OK (D3).

## 2026-12-23 · B4, B5, B7 done

The owner, after the checklist for the walk (look, hops, phone upright and sideways, eyepieces, tap to skip) and the
question about the landing's hands and length: "everything looks fine". B4, B5 and B7 are ticked. Next: B8.

## 2026-12-23 · B8: measurements (audit in `plans/B8-audit.md`)

First visit to home: Full 2.31 MB (limit 2.5), Lite 1.19 MB (limit 1.5). First room, home to walk: about 9.7 MB
(laptop, Full) and 4.2 MB (upright, Lite). Decoded during the walk: about 86 / 40 MB at most (limits 96 / 40). Served: 16.9 of
17 MB. No security finding; the other five designs are unchanged; `run.sh` passed. Open: battery and frame rate on the
phone.

## 2026-12-25 · B8: battery on the phone

Measured by the owner in real games over Wi-Fi, local server. Classic: 15 minutes, 3 games, battery 84 % to 82 %.
Space: 12.5 minutes, 2 games, 82 % to 81 %. Per minute Space used no more than Classic. The percentage is coarse and the
runs differ in length, so a small difference would not show. No warmth in either run, and no
stutter or jumps seen in the zoom, landing, flag planting or walk (frame rate not measured, judged by eye). B8 done.

## 2026-12-25 · B6 loop pictures removed

The owner chose to remove the head and card loops, which nothing in the game played. This replaces the B6 "Loops"
choice above: each cosmonaut is one still picture. Served: 16.4 of 17 MB.

## 2026-12-25 · E1 (D18): the star chart card deck

The owner approved the star chart samples. Classic suits; J, Q, K and A show one kind of object per rank: comets,
planets, nebulae, galaxies (one per suit). Cards 2 to 10 show suit symbols (pictures may come later). One space card
back. The planned "photo archive" deck with the crew is dropped.

- **Size:** card decks count apart from the 17 MB of the space design, at most 2.2 MB per deck (this one: 1.7 MB;
  `space-assets.mjs`). The 50 MB limit for all of `web/` stays and includes them.
- **Licences:** NASA and JPL pictures, plus CC BY pictures from ESA/Hubble and Wikimedia Commons, and one CC BY-SA 4.0
  picture (comet NEOWISE), so the jack of hearts card is CC BY-SA 4.0 too. All listed in `CREDITS.md`.
- **Shared code:** the design credits shown at the end of Settings may now be up to 3000 characters (was 300, which
  already cut off the space design's text).

## 2026-12-25 · E1 (D18): a second deck, Space Pioneers

The owner approved the Space Pioneers style and its animation. It is a second deck of the space design, next to the star
chart, which stays the default. Courts are cosmonauts, astronauts and animals of early spaceflight, aces are
spacecraft; drawn by `tools/card-art/pioneers/deck.py` as SVG (1.0 MB with the moving versions, limit 2.2 MB).

- **Motion:** cards are still in the hand and on the table. A court card or ace that is played to the table moves once
  (2.5 s), then the still card shows. Only the newest card moves; it stops early when the round ends or another moving
  card is played. Not with Animations off, and not when the system asks for less motion.
- **Shared code:** a card set in `theme.json` can name moving pictures (`play`; the owner approved this change) and have
  a card back of its own (`back`, needed because the decks of a design shared one). No other deck uses either.
- **Detail view, open for the owner:** the brief also asked for the motion in an enlarged card on hover or long-press.
  The game has no such view. Left out for now: a long press and a tap on a hand card would compete, and hovering would
  move cards that should be still.
- **SVG:** `space-assets.mjs` now allows SVG files in the card decks only, as plain drawings without script, event
  handlers or references to other files.

## 2026-12-25 · E1 (D18): a third deck, Retro

The owner approved a dark retro deck with one style per suit: hearts are racing craft (cel painting), clubs a road on the
Moon (collage with NASA pictures), diamonds a lone observer on strange worlds (screen print), spades ringed giants. It has
its own back and does not move. Built by `tools/card-art/retro/dark_1.py`, `dark_2.py`, `dark_3.py` and `dark_5a.py`,
copied into the game by `deck_sheet.py --game` (limit 2.2 MB per deck). Star chart stays the default. Credits for the
NASA pictures: `CREDITS.md` and the end of Settings.
