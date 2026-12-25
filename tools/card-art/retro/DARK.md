# Retro space deck, round 2: dark designs

The first round (paper backgrounds) was rejected: it did not look "space" enough. The owner wants **dark
backgrounds** and pointed to references (pictures on their own
computer, not in the repository). Common to them: near-black sky thick with stars of mixed sizes, a few four-point
sparkles, huge planets and moons, saturated accents (red, rust, orange, teal, cream), print grain, something small
in the foreground that gives scale. Style only: every design is original, with no copied craft, characters, logos or
brand names (the references include film and anime material).

The owner's answers: references win over the old bans (stars, sparkles, ringed planets and grain are fine; still no
neon, lens flares, bevels, glossy 3D, rocket emoji shapes). Art may be drawn by script (SVG) or collaged from NASA
public-domain photos with grain (raster). Courts and aces may use spaceships, vehicle scenes, lone figures and huge
planets or moons.

Rules: 500 x 726. Corner index from `core.index` (JetBrains Mono), inside x 8-80, y 8-230, on calm near-black with
no stars or art behind it. Black suits are **cream**, red suits a clear **red/red-orange**: obvious at 32 px. No gold
on faces (it marks trump cards). 7 of spades: traditional countable pip layout (`core.pips`), static and calm behind
the pips. Each suit needs a concept that can carry J, Q, K and A. No real people.

Each design: a script `tools/card-art/retro/dark_<n>.py` writing queen_of_hearts, 7_of_spades and ace_of_clubs to
`tools/card-art/space/samples/retro-dark/<n>/` (SVG, or JPG for raster designs; cards at most 100 KB), and a sheet
`.../retro-dark/<n>.png` via `core.sheet` (large, 60 px, 32 px, overlapped hand). `core.save` allows only 4 colours:
write your own save. Do not edit core.py or other files. Do not commit.

NASA pictures already on disk, credits in their sources.json: `tools/card-art/space/pictures/stars/` (earth, mars,
saturn, venus, nebulae, galaxies; some are CC BY, check before using) and `web/themes/space/assets/moon/full/`.

## Round 3: one mixed deck, one style per suit

The owner likes designs 1, 2 and 3 and dropped design 4. Hearts = design 1 (cel fighters), clubs = design 2 (space
highway), diamonds = design 3 (lone observer), spades = a new design (samples first).

Shared by all four suits, so it reads as one deck:
- background near-black `#07080D`; black suits `#F2E6C9` (cream), red suits `#E8442E`;
- corner index from `core.index` only, on calm background; the same pip layout (`core.pips`) and pip size;
- a thin edge line `#5A6072`, 4 units wide, 4 units in from the border, so dark cards stay apart in a hand;
- no gold on faces; `trump_of_<suit>`: the suit large in the suit's style with gold `#D2A23C` (SPEC.md section 7).

Output: ALL 13 ranks (2..10, jack, queen, king, ace) plus `trump_of_<suit>` as 500 x 726 JPG (rasterise SVG designs)
in `tools/card-art/space/samples/retro-dark/full/`. Size budget: at most 38 KB per card on average (the whole deck
must fit 2.2 MB). Lower JPG quality or calm the grain to get there, and check the result by eye.
