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
   - **Portrait (upright)**, at least **400 × 730 px**. The window on the card is about 360 × 660 px, ratio 0.55.
   - The character's **face in the upper third**, nothing important at the far left or right
     (the picture is cropped to fill the window).
   - PNG or JPG, any file name without spaces, e.g. `law.png`.
   - No text or logos in the picture: they are unreadable on a card.
3. **Write the file names into `faces.json`**, e.g. `"king_of_hearts": "law.png"`.
   If the crop cuts off the face, add a focus point: `"king_of_hearts": { "file": "law.png", "focus": [0.5, 0.2] }`
   ([x, y] from 0 to 1; smaller y keeps more of the top of the picture).
   A watermark or signature at the edge: add `"zoom": 1.1` to crop 10% closer.
   Aces show a big suit symbol; to give an ace a picture too, add it the same way (`"ace_of_spades": "…"`).
4. **Build:** `python3 tools/card-art/build_cards.py onepiece` (needs Pillow: `pip install pillow`).
   It lists every face card that still has a placeholder.
5. **Check:** open `tools/card-art/preview.html` in a browser and pick `web/themes/onepiece/cards/`.
   Look at the 32 px hand and the beaten cards on the table.
6. **Try it in the game:** restart the server (it reads files only when it starts), then press Ctrl + Shift + R.

## Getting the cards onto the server your friends play on

The server only shows what is in its `web/` folder, and the cards are not in git. So once, and after every change:

1. Zip `web/themes/onepiece/cards/` and send it to whoever runs the server.
2. They unpack it to `web/themes/onepiece/cards/` in their copy of the repository (so the folder contains `ace_of_spades.jpg` …).
3. They rebuild and restart as usual (`docker compose up -d --build` in `deploy/`). The Docker build copies the
   whole `web/` folder, including the git-ignored cards.
