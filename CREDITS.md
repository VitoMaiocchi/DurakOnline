# Credits

Third-party files served with the game, their licences, and whether they need a credit. New entries go here when a
font, library, texture or model is added.

## Fonts (`web/fonts/`, licences in `web/fonts/licenses/`)

All fonts are under the SIL Open Font License 1.1: free to use and ship, no on-screen credit needed; the licence text
travels with the file.

| File | Font | Copyright | Used by |
| --- | --- | --- | --- |
| `orbitron-var.woff2` | Orbitron (cut to Latin by `tools/space/fonts.sh`) | 2018 The Orbitron Project Authors | Space |
| `jetbrains-mono-var.woff2` | JetBrains Mono (cut to Latin, without code ligatures) | 2020 The JetBrains Mono Project Authors | Space |
| `noto-sans-symbols-2-suits.woff2` | Noto Sans Symbols 2 (only ♠ ♥ ♦ ♣ and their outlines, ✓ ✕ ✗) | 2022 The Noto Project Authors | Space |
| `jetbrains-mono-500.woff2` | JetBrains Mono | 2020 The JetBrains Mono Project Authors | ASCII, Light blue (mono) |
| `hanken-grotesk-var.woff2` | Hanken Grotesk | see licence file | Light blue |
| `karla-var.woff2` | Karla | see licence file | Cards, One Piece |
| `libre-caslon-text-*.woff2` | Libre Caslon Text | see licence file | Cards, One Piece |
| `pirata-one.ttf` | Pirata One | see licence file | One Piece |

## Pictures of the space design (`web/themes/space/assets/`, per file in `manifest.json`)

NASA's pictures are public domain; the credit is shown at the end of Settings while the space design is chosen.

| Files | Source | Credit |
| --- | --- | --- |
| `moon/` | NASA SVS 5691, Moon Phase and Libration 2027 | NASA's Scientific Visualization Studio (Ernie Wright) |
| `stars/` | NASA SVS 4851, Deep Star Maps 2020 | NASA's Scientific Visualization Studio (Ernie Wright); Hipparcos, Tycho-2, UCAC3 (USNO), Gaia DR2 (Gaia team/ESA) |
| `approach/` | NASA SVS 4720, CGI Moon Kit; LRO Wide and Narrow Angle Camera mosaics (LROC PDS archive) | NASA's Scientific Visualization Studio (Ernie Wright); NASA/GSFC/Arizona State University |
| `horizon/` | drawn by `tools/space/build.py` | Durak Online contributors (own work) |
| `landing/` | ground near the site from NASA SVS 4720 and LRO data (`near.jpg`); stills and sky are our own scene (`tools/space/blender.py`); `plant-*.jpg` use the glove model below | NASA's Scientific Visualization Studio (Ernie Wright); NASA/GSFC/Arizona State University |
| `camp/` | rendered by `tools/space/camp.py`, table paint drawn by `tools/space/build.py` | Durak Online contributors (own work) |
| `arrival/` | rendered by `tools/space/camp.py`; the flag is drawn by `tools/space/build.py` | Durak Online contributors (own work) |
| `walk/` | rendered by `tools/space/camp.py` and `tools/space/blender.py` | Durak Online contributors (own work) |

## 3D models (used only to render pictures of the space design; the model file is not served or committed)

| Model | Author | Licence | Source | Changes | Pictures |
| --- | --- | --- | --- | --- | --- |
| "Apollo 11 Lunar Extravehicular Gloves" | Andriano Milanovic ([andriano82](https://sketchfab.com/andriano82)) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Sketchfab](https://sketchfab.com/3d-models/apollo-11-lunar-extravehicular-gloves-f7df16f14b6a44b49753ce349c2d646e) | Wrist and cuff narrowed; texture seams welded; fingers and wrist reposed round a flagpole; original thumb reduced and a new one added using the glove's textures and a copy of the middle finger's cap; small openings closed; cloth pressed clear of the pole; recoloured to cream and grey with the original normal maps kept; a sleeve added using the gauntlet's texture; rendered to still pictures | `landing/*/plant-*.jpg` |

Glove model: Andriano Milanovic (andriano82), CC BY 4.0.
