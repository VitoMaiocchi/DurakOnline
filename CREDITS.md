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
| `arrival/` | rendered by `tools/space/camp.py`; the flag shows our jester (`web/icons/jester.png`) | Durak Online contributors (own work) |
| `walk/` | rendered by `tools/space/camp.py` and `tools/space/blender.py` | Durak Online contributors (own work) |

## Card pictures of the space design (`web/themes/space/cards-stars/`, star chart deck)

The J, Q, K and ace cards show the pictures below; the other cards and the back are drawn by
`tools/card-art/build_space_cards.py`. Not all are public domain: CC BY pictures need their credit and a note of the
changes, and the **jack of hearts (NEOWISE) card is itself licensed CC BY-SA 4.0**. No endorsement by any of the
named authors or agencies is implied. The credits are also shown at the end of Settings.

| Card | Picture | Credit | Licence | Source | Changes |
| --- | --- | --- | --- | --- | --- |
| Jack of spades | Comet Hale-Bopp over Merritt Island, 9 March 1997 | NASA/KSC | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | [source](https://images.nasa.gov/details/KSC-97pc472) | cropped or resized, black level, faded at the edges |
| Jack of hearts | Comet NEOWISE (C/2020 F3), Quebec, 21 July 2020 | David Rousseau (Davrou), via Wikimedia Commons | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) | [source](https://commons.wikimedia.org/wiki/File:2020-07-21_-_Neowise_-_D_Rousseau.jpg) | cropped, rotated, sky background removed, brightened, faded at the edges |
| Jack of diamonds | Comet Lovejoy from the International Space Station | NASA/Dan Burbank | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | [source](https://images.nasa.gov/details/iss030e015491) | cropped, sky background removed, brightened, faded at the edges |
| Jack of clubs | Comet C/2022 E3 (ZTF) | castro.pic (Carsten Frenzl), via Wikimedia Commons | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) | [source](https://commons.wikimedia.org/wiki/File:C2022_E3_(ZTF)_-_52694202250.jpg) | cropped (signature in the corner not shown), sky background removed, brightened, faded at the edges |
| Queen of spades | Saturn ... Four Years On | NASA/JPL/Space Science Institute | [JPL image use policy](https://www.jpl.nasa.gov/jpl-image-use-policy) | [source](https://images.nasa.gov/details/PIA11141) | cropped or resized, black level, faded at the edges |
| Queen of hearts | Global Color Views of Mars | NASA/JPL/USGS | [JPL image use policy](https://www.jpl.nasa.gov/jpl-image-use-policy) | [source](https://images.nasa.gov/details/PIA00407) | cropped or resized, black level, faded at the edges |
| Queen of diamonds | Venus from Mariner 10 | NASA/JPL-Caltech | [JPL image use policy](https://www.jpl.nasa.gov/jpl-image-use-policy) | [source](https://images.nasa.gov/details/PIA23791) | cropped or resized, black level, faded at the edges |
| Queen of clubs | Earth seen by Apollo 17 | NASA | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | [source](https://images.nasa.gov/details/as17-148-22727) | cropped or resized, black level, faded at the edges |
| King of spades | Horsehead Nebula in infrared | NASA, ESA, and the Hubble Heritage Team (AURA/STScI) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [source](https://esahubble.org/images/heic1307a/) | cropped or resized, black level, faded at the edges |
| King of hearts | Orion Nebula | NASA, ESA, M. Robberto (Space Telescope Science Institute/ESA) and the Hubble Space Telescope Orion Treasury Project Team | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [source](https://esahubble.org/images/heic0601a/) | cropped or resized, black level, faded at the edges |
| King of diamonds | Ring Nebula (Messier 57) | NASA, ESA, and C. Robert O’Dell (Vanderbilt University) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [source](https://esahubble.org/images/heic1310a/) | cropped, rotated, black level, faded at the edges |
| King of clubs | Crab Nebula | NASA, ESA and Allison Loll/Jeff Hester (Arizona State University). Acknowledgement: Davide De Martin (ESA/Hubble) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [source](https://esahubble.org/images/heic0515a/) | cropped, rotated, black level, faded at the edges |
| Ace of spades | Sombrero Galaxy | NASA/ESA and The Hubble Heritage Team (STScI/AURA) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [source](https://esahubble.org/images/opo0328a/) | cropped, rotated, black level, faded at the edges |
| Ace of hearts | Whirlpool Galaxy (M51) and companion | NASA, ESA, S. Beckwith (STScI), and The Hubble Heritage Team (STScI/AURA) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [source](https://esahubble.org/images/heic0506a/) | cropped, rotated, black level, faded at the edges |
| Ace of diamonds | Antennae Galaxies | NASA, ESA, and the Hubble Heritage Team (STScI/AURA)-ESA/Hubble Collaboration. Acknowledgement: B. Whitmore (Space Telescope Science Institute) and James Long (ESA/Hubble) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [source](https://esahubble.org/images/heic0615a/) | cropped or resized, black level, faded at the edges |
| Ace of clubs | Barred spiral galaxy NGC 1300 | NASA, ESA, and The Hubble Heritage Team (STScI/AURA) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [source](https://esahubble.org/images/opo0501a/) | cropped, rotated, black level, faded at the edges |

## Card pictures of the space design (`web/themes/space/cards-pioneers/`, Space Pioneers deck)

All cards, their moving versions and the back are drawn by `tools/card-art/pioneers/deck.py`: Durak Online contributors
(own work). The cards name real pioneers of spaceflight, their missions and years as a tribute; the faces are invented
cartoon faces, not portraits. No agency logos or insignia are used, and no endorsement is implied.

## Card pictures of the space design (`web/themes/space/cards-retro/`, Retro deck)

Hearts, spades, diamonds and the back are drawn by `tools/card-art/retro/dark_1.py`, `dark_5a.py` and `dark_3.py`: Durak
Online contributors (own work). The clubs (`dark_2.py`) are collages of our own drawings with the NASA pictures below. No
endorsement by NASA is implied.

| Cards | Picture | Credit | Licence | Source | Changes |
| --- | --- | --- | --- | --- | --- |
| 2 to 10, jack, queen, king and ace of clubs | Earth seen by Apollo 17 | NASA | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | [source](https://images.nasa.gov/details/as17-148-22727) | cut out, recoloured in few inks, shaded, grain added |
| 2 to 10 and jack of clubs | View looking north showing Mount Hadley photographed during Apollo 15 EVA | NASA | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | [source](https://images.nasa.gov/details/as15-90-12187) | cut out, recoloured in few inks, shaded, grain added, camera measuring crosses filled in |
| Queen, king, ace and trump card of clubs | View of Hadley Delta from top hatch of Apollo 15 Lunar Module after landing | NASA | [NASA media guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/) | [source](https://images.nasa.gov/details/as15-87-11748) | cut out, recoloured in few inks, shaded, grain added |

## 3D models (used only to render pictures of the space design; the model file is not served or committed)

| Model | Author | Licence | Source | Changes | Pictures |
| --- | --- | --- | --- | --- | --- |
| "Apollo 11 Lunar Extravehicular Gloves" | Andriano Milanovic ([andriano82](https://sketchfab.com/andriano82)) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [Sketchfab](https://sketchfab.com/3d-models/apollo-11-lunar-extravehicular-gloves-f7df16f14b6a44b49753ce349c2d646e) | Wrist and cuff narrowed; texture seams welded; fingers and wrist reposed round a flagpole; original thumb reduced and a new one added using the glove's textures and a copy of the middle finger's cap; small openings closed; cloth pressed clear of the pole; recoloured to cream and grey with the original normal maps kept; a sleeve added using the gauntlet's texture; rendered to still pictures | `landing/*/plant-*.jpg` |

Glove model: Andriano Milanovic (andriano82), CC BY 4.0.

## Animations ported to JavaScript (backgrounds of the ASCII design)

Python originals, Copyright (c) 2026 leo.code.art: "You may use and modify this code in your projects. Please credit
@leo.code.art in posts and commercial work." The credit is also shown at the end of Settings while the design is chosen.

| File | Background | Original by |
| --- | --- | --- |
| `web/js/ascii-ocean.js` | Ocean waves | @leo.code.art |
| `web/js/ascii-hanriver.js` | Han river sunset | @leo.code.art |
| `web/js/ascii-canal.js`, `web/themes/ascii/canal/` (made by `tools/ascii-backdrops/build_canal.py` from `canal_city.py`) | Canal City | @leo.code.art |
