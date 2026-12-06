#!/usr/bin/env python3
"""Builds a full card set (52 faces + 4 trump cards) from parts, following tools/card-art/SPEC.md.

    python3 tools/card-art/build_cards.py onepiece

Reads   tools/card-art/<design>/faces.json   which picture goes on which card (committed)
        tools/card-art/<design>/pictures/    the pictures themselves (git-ignored)
Writes  web/themes/<design>/cards/           {rank}_of_{suit}.jpg and trump_of_{suit}.jpg (git-ignored)

Every card is drawn the same way, so the corner index is always in the safe box of SPEC.md:
  * corner index (rank + suit) top left, in x 8-80, y 8-230
  * a framed window in the middle: suit symbols (2-10), a big suit symbol (aces, trump cards)
    or a picture (cards listed in faces.json; without a picture a placeholder is drawn)
Needs Python 3 and Pillow (pip install pillow).
"""
import json
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[2]
FONT = ROOT / 'Client/resources/fonts/OpenSans-ExtraBold.ttf'

W, H = 500, 726          # final card size (SPEC.md section 1)
S = 2                    # everything is drawn at 2x and scaled down, for smooth edges
RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'jack', 'queen', 'king', 'ace']
SUITS = ['clubs', 'spades', 'diamonds', 'hearts']
LETTER = {'jack': 'J', 'queen': 'Q', 'king': 'K', 'ace': 'A'}
RED = {'hearts', 'diamonds'}

# One Piece look: parchment card, a dark wooden frame with a gold line around the middle
STYLE = {
    'paper': (246, 236, 212), 'paper_edge': (232, 214, 176),
    'window': (251, 245, 228), 'chart_line': (222, 206, 172),
    'wood': (78, 48, 22), 'gold': (233, 196, 106),
    'red': (200, 16, 46), 'black': (27, 27, 27),
    'placeholder': (13, 59, 102),
}
WINDOW = (96, 24, 476, 702)   # x0, y0, x1, y1 of the framed middle (right of the index box)
QUALITY = 85                  # JPEG quality: ~40-90 KB per card (SPEC.md section 2)


def s(v):
    return round(v * S)


# ---------- suit symbols (vector shapes, so they are sharp at every size) ----------

def heart_points(scale, shift):
    """The classic heart curve, 1 tall (times scale), centred; y grows downwards. shift moves it down."""
    pts = []
    for i in range(120):
        t = 2 * math.pi * i / 120
        x = 16 * math.sin(t) ** 3
        y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        pts.append((x, -y))                       # the curve has y upwards
    ys = [y for _, y in pts]
    mid, height = (max(ys) + min(ys)) / 2, max(ys) - min(ys)
    return [(x / height * scale, (y - mid) / height * scale + shift) for x, y in pts]


def suit_shape(draw, suit, cx, cy, size, fill, flip=False):
    """Draws a suit symbol `size` tall, centred on cx, cy (2x coordinates). flip: upside down."""
    k = -1 if flip else 1
    def p(dx, dy):
        return (cx + dx * size, cy + k * dy * size)
    def circle(dx, dy, r):
        x, y = p(dx, dy)
        draw.ellipse((x - r * size, y - r * size, x + r * size, y + r * size), fill=fill)
    if suit == 'diamonds':
        draw.polygon([p(0, -0.5), p(0.36, 0), p(0, 0.5), p(-0.36, 0)], fill=fill)
    elif suit == 'hearts':
        draw.polygon([p(x, y) for x, y in heart_points(1.0, 0.0)], fill=fill)
    elif suit == 'spades':  # an upside-down heart (84% size, moved up) on a stem
        draw.polygon([p(x, -y) for x, y in heart_points(0.84, 0.09)], fill=fill)
        draw.polygon([p(0, 0.1), p(-0.17, 0.5), p(0.17, 0.5)], fill=fill)
    elif suit == 'clubs':
        circle(0, -0.25, 0.22)
        circle(-0.25, 0.06, 0.22)
        circle(0.25, 0.06, 0.22)
        circle(0, -0.02, 0.14)
        draw.polygon([p(0, -0.02), p(-0.16, 0.5), p(0.16, 0.5)], fill=fill)


# ---------- corner index (SPEC.md section 4) ----------

def rank_image(rank, colour):
    """The rank glyph, cap height 88 px (176 at 2x), at most 72 px (144) wide."""
    font = ImageFont.truetype(str(FONT), s(123))
    text = LETTER.get(rank, rank)
    parts = list(text) if text == '10' else [text]
    glyphs = []
    for part in parts:
        box = font.getbbox(part)
        img = Image.new('L', (box[2] - box[0] + s(4), s(180)), 0)
        ImageDraw.Draw(img).text((-box[0] + s(2), 0), part, font=font, fill=255)
        glyphs.append(img.crop((0, 0, img.width, s(180))))
    gap = -s(10) if len(glyphs) > 1 else 0
    width = sum(g.width for g in glyphs) + gap * (len(glyphs) - 1)
    mask = Image.new('L', (width, s(180)), 0)
    x = 0
    for g in glyphs:
        mask.paste(g, (x, 0), g)
        x += g.width + gap
    top = font.getbbox('K')[1]           # cap top: every rank starts at the same height
    mask = mask.crop((0, top, mask.width, mask.height))
    if mask.width > s(72):               # e.g. "10": narrower, same height
        mask = mask.resize((s(72), mask.height), Image.LANCZOS)
    glyph = Image.new('RGBA', mask.size, colour + (255,))
    glyph.putalpha(mask)
    return glyph


def draw_index(card, draw, rank, suit, colour):
    glyph = rank_image(rank, colour)
    x = s(44) - glyph.width // 2         # centred in the index box (x 8-80)
    card.alpha_composite(glyph, (x, s(14)))
    tail = 22 if rank in ('queen', 'jack') else 0   # Q and J reach below the line
    suit_shape(draw, suit, s(44), s(14 + 88 + 12 + tail + 32), s(64), colour)


# ---------- card parts ----------

def paper():
    card = Image.new('RGBA', (s(W), s(H)), STYLE['paper'] + (255,))
    # slightly darker towards the edges, like old paper
    edge = Image.new('L', (s(W), s(H)), 0)
    ImageDraw.Draw(edge).rectangle((s(30), s(30), s(W - 30), s(H - 30)), fill=255)
    edge = edge.filter(ImageFilter.GaussianBlur(s(40)))
    dark = Image.new('RGBA', card.size, STYLE['paper_edge'] + (255,))
    return Image.composite(card, dark, edge)


def window_frame(card, fill=None):
    draw = ImageDraw.Draw(card)
    x0, y0, x1, y1 = (s(v) for v in WINDOW)
    draw.rounded_rectangle((x0, y0, x1, y1), radius=s(14), fill=STYLE['wood'])
    draw.rounded_rectangle((x0 + s(6), y0 + s(6), x1 - s(6), y1 - s(6)), radius=s(10), fill=STYLE['gold'])
    inner = (x0 + s(9), y0 + s(9), x1 - s(9), y1 - s(9))
    draw.rounded_rectangle(inner, radius=s(8), fill=fill or STYLE['window'])
    return inner


def sea_chart(card, inner):
    """Faint chart lines and a compass ring in the window of number cards and aces."""
    draw = ImageDraw.Draw(card)
    x0, y0, x1, y1 = inner
    for y in range(y0 + s(60), y1, s(120)):
        draw.line((x0, y, x1, y), fill=STYLE['chart_line'], width=s(2))
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    for r in (s(150), s(138)):
        draw.ellipse((cx - r, cy - r, cx + r, cy + r), outline=STYLE['chart_line'], width=s(3))
    for a in range(0, 360, 45):
        rad = math.radians(a)
        draw.line((cx + math.cos(rad) * s(138), cy + math.sin(rad) * s(138),
                   cx + math.cos(rad) * s(170), cy + math.sin(rad) * s(170)), fill=STYLE['chart_line'], width=s(3))


# classic pip positions (column, row) inside the pip area; row > 0.5 is drawn upside down
PIPS = {
    2: [(.5, 0), (.5, 1)],
    3: [(.5, 0), (.5, .5), (.5, 1)],
    4: [(0, 0), (1, 0), (0, 1), (1, 1)],
    5: [(0, 0), (1, 0), (.5, .5), (0, 1), (1, 1)],
    6: [(0, 0), (1, 0), (0, .5), (1, .5), (0, 1), (1, 1)],
    7: [(0, 0), (1, 0), (.5, .25), (0, .5), (1, .5), (0, 1), (1, 1)],
    8: [(0, 0), (1, 0), (.5, .25), (0, .5), (1, .5), (.5, .75), (0, 1), (1, 1)],
    9: [(0, 0), (1, 0), (0, 1 / 3), (1, 1 / 3), (.5, .5), (0, 2 / 3), (1, 2 / 3), (0, 1), (1, 1)],
    10: [(0, 0), (1, 0), (.5, 1 / 6), (0, 1 / 3), (1, 1 / 3), (0, 2 / 3), (1, 2 / 3), (.5, 5 / 6), (0, 1), (1, 1)],
}


def number_card(rank, suit, colour):
    card = paper()
    inner = window_frame(card)
    sea_chart(card, inner)
    draw = ImageDraw.Draw(card)
    x0, y0, x1, y1 = inner
    px0, px1 = x0 + s(80), x1 - s(80)          # pip area inside the window
    py0, py1 = y0 + s(70), y1 - s(70)
    for col, row in PIPS[int(rank)]:
        cx = px0 + (px1 - px0) * col
        cy = py0 + (py1 - py0) * row
        suit_shape(draw, suit, cx, cy, s(76), colour, flip=row > 0.5)
    draw_index(card, draw, rank, suit, colour)
    return card


def ace_card(rank, suit, colour, big=230, index=True):
    card = paper()
    inner = window_frame(card)
    sea_chart(card, inner)
    draw = ImageDraw.Draw(card)
    cx, cy = (inner[0] + inner[2]) // 2, (inner[1] + inner[3]) // 2
    suit_shape(draw, suit, cx, cy, s(big), colour)
    if index:
        draw_index(card, draw, rank, suit, colour)
    return card


def picture_card(rank, suit, colour, picture, focus, zoom=1.0):
    card = paper()
    inner = window_frame(card, fill=STYLE['placeholder'])
    x0, y0, x1, y1 = inner
    size = (x1 - x0, y1 - y0)
    if picture:
        img = ImageOps.exif_transpose(Image.open(picture)).convert('RGBA')
        if zoom > 1:  # crop closer first, e.g. to lose a watermark at the edge
            w, h = img.size
            cw, ch = w / zoom, h / zoom
            left, top = (w - cw) * focus[0], (h - ch) * focus[1]
            img = img.crop((round(left), round(top), round(left + cw), round(top + ch)))
        img = ImageOps.fit(img, size, Image.LANCZOS, centering=focus)   # fill the window, crop the rest
    else:  # placeholder: a big gold suit symbol on the sea
        img = Image.new('RGBA', size, STYLE['placeholder'] + (255,))
        suit_shape(ImageDraw.Draw(img), suit, size[0] // 2, size[1] // 2, s(200), STYLE['gold'])
    mask = Image.new('L', size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=s(8), fill=255)
    card.paste(img, (x0, y0), mask)
    draw_index(card, ImageDraw.Draw(card), rank, suit, colour)
    return card


# ---------- the whole set ----------

def load_faces(design_dir):
    """faces.json: { "king_of_hearts": "law.png" or { "file": "law.png", "focus": [0.5, 0.3], "zoom": 1.1 }, … }"""
    path = design_dir / 'faces.json'
    faces = json.loads(path.read_text()) if path.exists() else {}
    out = {}
    for key, entry in faces.items():
        if key.startswith('_'):
            continue  # comments
        if isinstance(entry, str):
            entry = {'file': entry}
        file = entry.get('file') or ''
        focus = tuple(entry.get('focus', (0.5, 0.35)))
        zoom = max(1.0, float(entry.get('zoom', 1.0)))
        out[key] = (design_dir / 'pictures' / file if file else None, focus, zoom)
    return out


def save(card, path):
    final = card.resize((W, H), Image.LANCZOS).convert('RGB')
    final.save(path, 'JPEG', quality=QUALITY, optimize=True, progressive=True)
    return path.stat().st_size


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    design = sys.argv[1]
    design_dir = ROOT / 'tools/card-art' / design
    out_dir = ROOT / 'web/themes' / design / 'cards'
    out_dir.mkdir(parents=True, exist_ok=True)
    faces = load_faces(design_dir)

    missing = [str(p) for p, _, _ in faces.values() if p and not p.exists()]
    if missing:
        sys.exit('Pictures not found (put them in tools/card-art/%s/pictures/):\n  %s' % (design, '\n  '.join(missing)))

    total, placeholders = 0, []
    for suit in SUITS:
        colour = STYLE['red'] if suit in RED else STYLE['black']
        for rank in RANKS:
            key = f'{rank}_of_{suit}'
            if key in faces:
                picture, focus, zoom = faces[key]
                if not picture:
                    placeholders.append(key)
                card = picture_card(rank, suit, colour, picture, focus, zoom)
            elif rank == 'ace':
                card = ace_card(rank, suit, colour)
            elif rank in LETTER:      # a face card that faces.json does not list
                placeholders.append(key)
                card = picture_card(rank, suit, colour, None, (0.5, 0.5))
            else:
                card = number_card(rank, suit, colour)
            total += save(card, out_dir / f'{key}.jpg')
        total += save(ace_card('ace', suit, colour, big=300, index=False), out_dir / f'trump_of_{suit}.jpg')

    print(f'56 cards written to {out_dir.relative_to(ROOT)} ({total / 1024 / 1024:.1f} MB)')
    if placeholders:
        print(f'{len(placeholders)} cards still have a placeholder instead of a picture: {", ".join(placeholders)}')
    print('Check them: open tools/card-art/preview.html and pick that folder.')


if __name__ == '__main__':
    main()
