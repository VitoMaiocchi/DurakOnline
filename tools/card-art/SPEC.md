# Card art spec

What a set of card images must look like to work in Durak Online on a phone and a laptop. It applies to any
design (`web/themes/<id>/`), whoever makes the art: drawn by hand, built from parts, or AI-generated.

Check a set with [`preview.html`](preview.html): open it in a browser and pick the folder with the images.

All measurements are in **source pixels of a 500 × 726 image**, unless they say "CSS px" (the size on screen).

---

## 1. Files

| What | File name | Count |
|---|---|---|
| Card faces | `{rank}_of_{suit}.png`. Ranks: `2 3 4 5 6 7 8 9 10 jack queen king ace`. Suits: `clubs spades diamonds hearts`. Example: `10_of_hearts.png`, `queen_of_spades.png` | 52 |
| Trump cards (shown instead of the trump card once the draw pile is empty) | `trump_of_{suit}.png` | 4 |
| Card back | `back.png` (any name works; it is set in the design's `theme.css`) | 1 |
| **Total** | | **57** |

- **Size:** exactly **500 × 726 px** (ratio 1 : 1.452). The game draws every card in that ratio (`aspect-ratio: 500 / 726` in `style.css`).
  A different ratio gets stretched.
- **Format:** **PNG** or **JPG**. Use the same extension for all faces, because the file pattern in `theme.json` has one fixed extension.
  SVG works too. **WebP and AVIF don't**: the game server only serves `.png .jpg .jpeg .svg`.
- **Colour:** sRGB, 8 bits per channel.
- **Folder layout** of a design: `web/themes/<id>/cards/…`, plus in `theme.json`:
  ```json
  "assets": { "cards": "cards/{key}.png", "trump": "cards/trump_of_{key}.png" }
  ```
  Any card missing from the folder automatically shows the default card, so you can add cards one at a time.

## 2. Size budget

- **≤ 100 KB per card**, aim for ~60 KB. **≤ 6 MB for all 57.**
  The game server keeps every file in memory and stops loading at 64 MB in total; about 9 MB is used today.
  On a phone, 57 cards × 300 KB would also mean a 17 MB download.
- Compress PNGs with `pngquant --quality 70-90` or `oxipng -o 4`.
  JPG at quality 85 is fine for painted art with no transparency.

## 3. How big a card is on screen

| Where | Card width on screen |
|---|---|
| Laptop | 52–96 CSS px (9% of the window width) |
| Tablet / small window (≤ 720 px) | 40–70 CSS px |
| Phone, game screen | **32–72 CSS px**, set by the screen height. Small phones get **32 px** |

At 32 CSS px wide, the whole 500 px card is shrunk to **6.4%**. A phone has 2–3 device pixels per CSS px, so that's
64–96 real pixels. **Everything below is about staying readable at that size.**

## 4. The corner index: the one part that must always be visible

Cards overlap in two places, and both leave only the **top-left corner** visible:

- **In the hand**, each card covers up to **78%** of the card before it, so only the **left 22% (110 px)** of most cards shows.
- **On the table**, the defending card lies on top of the attacking card, shifted 10 CSS px right and 16 CSS px down and
  turned 8°. Only a **band at the top** (about 50 px of the source) and a **strip down the left side** of the attacking
  card stay visible. The strip narrows going down: about 100 px wide at the top and 80 px at y 230.

So:

- **Index box: x 8–80, y 8–230.** The rank and the suit symbol must be **completely inside** this box, and nothing else
  important may be there.
- **Rank** (2…10, J, Q, K, A): **at least 80 px tall**, very heavy weight, no thin serifs. The default cards use about 70 px,
  and `preview.html` shows that they are barely readable on a small phone; bigger is better. `10` must fit in 72 px of
  width: use narrow digits, or let them touch.
- **Suit symbol** under the rank: **at least 64 px tall**, a solid filled shape (no outline-only symbols).
- **Contrast:** dark ink on a light background, or the reverse. **No artwork, gradients or textures behind the index**:
  give it a plain backing.
- Keep **8 px clear** from the edge: the game rounds the card corners by 6 CSS px and would cut it off.
- **Letters for face cards:** J, Q, K, A, or your own consistent set (e.g. a symbol per rank), as long as all 52 are different at 32 px.
- A **mirrored index** at the bottom right is optional; the game never shows that corner on its own.

## 5. Suits

- The four suits must be distinguishable **by shape alone** at 32 px: no two suits as similar silhouettes.
- **Colours:** keep the classic split, hearts and diamonds red, clubs and spades black. Players read the colour before the shape.
  A 4-colour deck (e.g. diamonds blue, clubs green) is easier on phones; decide that for the whole set, not per card.
- The game marks trumps in the hand with a thin gold outline (2 px inside the edge). Don't put a gold frame right at the edge,
  or that mark disappears.

## 6. The rest of the card (free for art)

- Everything outside the index box is yours: characters, scenes, a frame.
- **Number cards (2–10)** should still show their value at a glance at laptop size, e.g. the right number of suit symbols,
  or one big symbol with a big number.
- **Face cards (J, Q, K)** and aces: these are the natural place for characters. Which character goes on which card is an open
  choice (the One Piece cast is in `ideas.md`, "Done").
- **Edges:** fill the card to the edges (full bleed) or use a light border. The game draws a white background behind the card,
  rounds the corners and adds a shadow. Don't add your own rounded corners or a shadow in the image.
- **No text besides the index:** names or captions are unreadable at 32–96 px and only add noise.

## 7. Trump cards (`trump_of_{suit}.png`)

Shown on the table once the draw pile is empty, with "Trump: Hearts ♥" written under it.
**One big suit symbol in the middle** (at least 60% of the card width) on a calm background, in the same frame style as the faces.
No rank.

## 8. Card back

- Shown only as the draw pile, at the same sizes as the faces.
- **The number of cards left is printed in the middle**, in white with a dark shadow. Keep the centre (a circle of about
  45% of the card width) calm and dark enough for white text.
- Same for all 52 cards; it may be symmetric.

## 9. Tips for each way of making the art

- **Built from parts (recommended for consistency):** one frame, 4 suit symbols, 13 rank glyphs and the character
  portraits, combined by a script. The index is then pixel-perfect on all 52 cards.
- **AI-generated:** let the AI make **only the picture** (portrait or scene, no text, no symbols). AI tools are bad at
  letters and suit symbols. Add frame and index with the same script as above.
- **Drawn by hand:** draw at 2× (1000 × 1452) and shrink, and use a template layer with the index box from section 4.

**Copyright:** official One Piece art (screenshots, manga panels, traced art) must not go into this public repository.
Use original fan art, or keep the images out of git (see `tools/README.md`, Part 1, section 7).

## Checklist for a finished set

- [ ] 57 files, names exactly as in section 1, all 500 × 726, PNG/JPG/SVG.
- [ ] Each ≤ 100 KB, all together ≤ 6 MB.
- [ ] In `preview.html`: every card readable at **32 px** in the "phone hand" and "table" rows.
- [ ] No two cards look the same at 32 px (check the "all cards" grid at 32 px).
- [ ] Trump cards: suit clear at 52 px. Card back: the number readable.
