# One Piece cards

The 56 card faces of the One Piece design (52 + 4 trump cards) are built by a script from parts:
parchment, a wooden frame, the corner index, suit symbols and **12 character pictures** for the face cards.
Number cards and aces need no pictures.

The pictures come from the web, so they and the finished cards are **kept out of git** (see `.gitignore`):

| What | Where | In git? |
|---|---|---|
| Which picture goes on which card | `tools/card-art/onepiece/faces.json` | yes |
| The pictures | `tools/card-art/onepiece/pictures/` | **no** |
| The finished cards | `web/themes/onepiece/cards/` | **no** |
| The build script | `tools/card-art/build_cards.py` | yes |

Without the `cards/` folder the One Piece design simply uses the default card faces.

## Making the cards

1. **Pick 12 characters**, one each for jack, queen and king of the four suits.
   Which character goes where is up to you; the suits are the classic ♥♠♦♣, there is no grouping by crew.
2. **Collect one picture per character** and put them in `tools/card-art/onepiece/pictures/`:
   - At least **400 px wide**; head and shoulders work best. Square pictures are fine.
   - A **plain or simple background** cuts out most cleanly.
   - PNG or JPG, any file name without spaces, e.g. `law.png`.
   - A PNG that is **already transparent** (background removed) is used as it is, without rembg: the cleanest result.
   - No text or logos in the picture: they are unreadable on a card.
3. **Write the file names into `faces.json`**, e.g. `"king_of_hearts": "law.png"`.
   The design cuts every character out of its picture (`"_settings": { "cutout": true }`) and puts them all on the
   same sky-and-sea background, with the top of the head at the same height. Two more settings change that
   background: `"rank_moods": true` gives each rank its own colours (kings gold sunset, queens rose dusk, jacks blue
   night; `MOODS` in `build_cards.py`), `"rays": true` adds manga sun rays in the sky. Fine-tuning per card:

   | Option | What it does | Default |
   |---|---|---|
   | `"face": [0.36, 0.20, 0.60, 0.31]` | **where the face is in the picture** (x0, y0, x1, y1 as fractions: cheek to cheek, forehead to chin). Every face then gets the same size and height on the card (`face_width` and `face_top` in `_settings`). Measure it once per picture; this is what makes the cards match. | – |
   | `"whole": true` | show the **whole cut-out figure** instead of placing by the face: it fits into the window, standing on its bottom edge (used for the jacks) | – |
   | `"scale": 1.2` | with `face`: make this character a bit bigger (e.g. a close-up picture that would end too high); without `face`: the character's width as a share of the window | `1.0` |
   | `"y": 0.05` / `"x": 0.45` | move the character (share of the window; without `face`: top of the head / horizontal centre) | `0.08` / `0.5` |
   | `"erase": [[0, 0.9, 0.4, 1]]` | blank out boxes the cut-out kept by mistake (fractions of the picture: x0, y0, x1, y1), e.g. a watermark | – |
   | `"erase_colour": { "colour": [192, 21, 57], "tolerance": 30, "box": [0.24, 0, 0.76, 0.16] }` | blank out one leftover background colour inside a box | – |
   | `"keep": [[[0.3, 0.49], [0.66, 0.49], [1, 1], [0, 1]]]` | show the **original picture, fully solid** inside these areas (a box `[x0, y0, x1, y1]` or a polygon of `[x, y]` points, fractions of the picture), for clothes the cut-out made see-through (a light shirt). Runs before `erase`. | – |

   Example: `"jack_of_hearts": { "file": "law.jpg", "face": [0.36, 0.20, 0.60, 0.31] }`.
   Aces show a big suit symbol; to give an ace a picture too, add it the same way (`"ace_of_spades": "…"`).

   **Pictures that work best:** head and chest (not a close-up of the face), a plain or simple background.
4. **Build:** the cut-outs need rembg (an AI model that removes backgrounds, runs offline). Set it up once (about 1 GB):
   ```
   python3 -m venv tools/card-art/.venv && tools/card-art/.venv/bin/pip install "rembg[cpu]" pillow
   ```
   Then build with `tools/card-art/.venv/bin/python tools/card-art/build_cards.py onepiece`.
   The first run downloads the model (170 MB); each picture is cut out once and cached in `pictures/.cutouts/`.
   The script lists every face card that still has a placeholder.
5. **Check:**
   - At a glance: the build also writes **`tools/card-art/onepiece/overview.jpg`** (and `overview-wanted.jpg`) with all
     12 face cards in a grid (git-ignored). Open it in any picture viewer.
   - As in the game: open `tools/card-art/preview.html` in a browser (on Windows: `\\wsl.localhost\<distro>\home\…\tools\card-art\preview.html`)
     and click **One Piece: Portraits** or **One Piece: Wanted posters**. Look at the 32 px hand and the beaten cards on the table.
   - Or browse the card folders in Windows Explorer with **View → Extra large icons**.
6. **Raise the version tag** in `web/themes/onepiece/theme.json` (`cardSets`: `?v=2` → `?v=3`, for the deck you
   rebuilt). Browsers keep card pictures for a day; a new tag makes them load the new ones at once.
7. **Try it in the game:** restart the server (it reads files only when it starts).

## The wanted-poster deck

A second card set: every face card is a whole wanted poster. Players switch under **Settings → Cards** ("One Piece: Wanted posters", with the One Piece back).

1. Put the posters in `tools/card-art/onepiece/pictures/wanted/` (git-ignored).
2. Say which poster goes on which card in `tools/card-art/onepiece/wanted.json`, e.g. `"king_of_hearts": "wanted/luffy.jpg"`.
   The paper of every poster is tinted to the same colour (`paper` in `_settings`). The photo area keeps its colours;
   if a poster's photo sits elsewhere than the usual x 0.1–0.9, y 0.12–0.62, give it its own `"photo": [x0, y0, x1, y1]`.
3. Build: `python3 tools/card-art/build_cards.py onepiece wanted` (writes `web/themes/onepiece/cards-wanted/`, git-ignored).

## Getting the pictures onto the server your friends play on

The server only shows what is in its `web/` folder, and the cards and the Durak's wanted poster
(`web/themes/onepiece/img/wanted-durak.jpg`) are not in git. So once, and after every change:

1. Zip `web/themes/onepiece/cards/`, `web/themes/onepiece/cards-wanted/` and the poster and send them to whoever runs the server.
2. They unpack them to the same places in their copy of the repository (each folder contains `ace_of_spades.jpg` …).
   A server without `cards-wanted/` simply doesn't offer the wanted deck; without the poster the end screen shows the drawn pictures.
3. They rebuild and restart as usual (`docker compose up -d --build` in `deploy/`). The Docker build copies the
   whole `web/` folder, including the git-ignored cards.
