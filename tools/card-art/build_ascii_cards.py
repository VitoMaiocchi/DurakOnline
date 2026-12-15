#!/usr/bin/env python3
"""Builds the decks of the ASCII design: every picture is drawn with plain ASCII characters.

    python3 tools/card-art/build_ascii_cards.py                       every deck and the card back
    python3 tools/card-art/build_ascii_cards.py neon matrix           only these decks
    python3 tools/card-art/build_ascii_cards.py neon king_of_hearts   only these cards of a deck (and: back)
    python3 tools/card-art/build_ascii_cards.py extras                the game-over pictures and the role icons
    ... --out <folder>                                                  write there instead (to try something)
    ... --faces letter|figure|double|emblem                             J, Q, K without pictures (see below)

Decks (STYLES below)      neon  typewriter  matrix
Writes  web/themes/ascii/cards-<deck>/{rank}_of_{suit}.png, trump_of_{suit}.png   and   web/themes/ascii/img/card-back.png
        extras: web/themes/ascii/img/end-durak.png, end-king.png (from the client's own pictures, Client/resources/icons)
                and img/icon-attack.png, icon-defend.png, icon-watch.png (small pictures typed with characters)

How it works: a small scene (a suit symbol, a king) is painted with Pillow, then ascii_art() turns it into text.
The scene is cut into a grid of cells; each cell gets the character whose ink lies most like the light in that cell
(so edges get / \\ ( ) _ and bright areas @ # %), in the colour of the cell. A faint copy of the scene behind
the characters keeps the shape readable on a phone, where a card is only about 32 px wide.
The whole card is one grid of characters: border, frame, background and picture. Only the corner index (rank and
suit) has smaller characters, because it must be readable at 32 px (SPEC.md, section 4). There are no solid lines.
J, Q and K come from pictures if tools/card-art/ascii/faces.json names them (see there), else from the figures drawn
here. Cards made from pictures that are not the user's own must stay out of git (SPEC.md, "Copyright").
With --faces, J, Q and K use no picture at all, so the deck can always go into git:
    letter  the rank letter, as big as the card, typed with that letter      figure  a whole figure typed as ASCII art
    double  a bust twice, the lower one turned, like a real court card      emblem  a crown, a rose, a sword with a shield
Needs Python 3, Pillow and numpy.
"""
import json
import random
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont

from build_cards import H, LETTER, PIPS, RANKS, ROOT, S, SUITS, W, draw_index, s, suit_shape, version_reminder

MONO = ROOT / 'web/fonts/jetbrains-mono-500.woff2'
OUT = ROOT / 'web/themes/ascii'
FACES = ROOT / 'tools/card-art/ascii'          # faces.json and pictures/ (git-ignored): pictures for J, Q, K
GOLD, SKIN, WHITE = (255, 208, 84), (236, 178, 140), (232, 240, 240)
INDEX_CELL = (14, 22)
# symbols and the few letters that look like one: more letters make it read like broken words
SYMBOLS = list(" .,:;'`^\"-_~=+*!|/\\()[]{}<>?ivxcoszOX08&%$#@MW")
CODE = list('0123456789ABCDEFGHJKLMNPRSTUVXYZ+*=<>:;/%$#@&')
SUB = (4, 6)                                        # points per cell that are compared


def style(**settings):
    base = dict(
        grid=(50, 44), frame=(9, 1, 47, 42),        # the card in characters; first and last column and row of the frame
        border='#=H', inner='+-|', weight=0,        # corner, across, down; weight: bolder characters
        dust=(30, 46, 56), glow=0.6, paper=False, rain=False)
    base.update(settings)
    made = SimpleNamespace(**base)
    made.cell = (W * S // made.grid[0], H * S // made.grid[1])   # one character, at 2x
    return made


# the colours keep the classic split: two warm suits, two cold ones (SPEC.md, section 5)
STYLES = {
    'neon': style(bg=(8, 12, 18), edge=(96, 178, 196), line=(58, 112, 126),
                  colours={'hearts': (255, 64, 96), 'diamonds': (255, 128, 72), 'spades': (77, 227, 255), 'clubs': (190, 245, 225)}),
    # ink on paper: two ribbons, black and red
    'typewriter': style(bg=(240, 232, 212), edge=(70, 62, 54), line=(150, 138, 120), dust=None, border='*-!', inner='.-:',
                        glow=0.28, weight=1, paper=True,
                        colours={'hearts': (186, 24, 32), 'diamonds': (186, 24, 32), 'spades': (34, 31, 30), 'clubs': (34, 31, 30)}),
    'matrix': style(bg=(2, 8, 4), edge=(40, 190, 90), line=(28, 110, 56), border='+=:', inner=None, dust=None, glow=0.5, rain=True,
                    colours={'hearts': (255, 58, 70), 'diamonds': (255, 58, 70), 'spades': (90, 255, 140), 'clubs': (90, 255, 140)}),
}

for _name, _style in STYLES.items():
    _style.name = _name


# ---------- pictures to characters ----------

def font_for(cell):
    return ImageFont.truetype(str(MONO), round(cell[0] / 0.6))


def glyph_masks(cell, chars, weight):
    font, masks = font_for(cell), []
    for ch in chars:
        img = Image.new('L', cell, 0)
        ImageDraw.Draw(img).text((cell[0] / 2, cell[1] / 2), ch, font=font, fill=255, anchor='mm', stroke_width=weight if ch != ' ' else 0)
        masks.append(img)
    return masks


def ascii_art(scene, st, cell=None, glow=None, blur=0.5, ink_colour=None, density=0.82, gamma=1.25):
    """A picture (RGB on black, whole cells) as characters, the same size: light on black, or (paper) dark on white.
    ink_colour: paper only, the colour of a cell as ink."""
    cell = cell or st.cell
    glow = st.glow if glow is None else glow
    cols, rows = scene.width // cell[0], scene.height // cell[1]
    chars = CODE if st.rain else SYMBOLS
    masks = glyph_masks(cell, chars, st.weight)
    ink = np.stack([np.asarray(m.filter(ImageFilter.GaussianBlur(cell[0] * 0.10)).resize(SUB, Image.BOX), float).ravel() for m in masks]) / 255
    ink /= ink.max()
    small = np.asarray(scene.resize((cols * SUB[0], rows * SUB[1]), Image.BOX), float) / 255
    light = small.max(axis=2) ** gamma            # gamma > 1: more steps between dark and bright
    mean = np.asarray(scene.resize((cols, rows), Image.BOX), float)
    soft = scene.filter(ImageFilter.GaussianBlur(cell[0] * blur))
    if st.paper:
        out = Image.new('RGB', scene.size, (255, 255, 255))
        out.paste(ink_colour((0, 0, 0)), (0, 0), soft.convert('L').point(lambda v: int(v * glow)))
    else:
        out = ImageEnhance.Brightness(soft).enhance(glow)
    dice = random.Random(7)
    for r in range(rows):
        for c in range(cols):
            want = light[r * SUB[1]:(r + 1) * SUB[1], c * SUB[0]:(c + 1) * SUB[0]].ravel()
            if want.max() < 0.05:
                continue
            at = (c * cell[0], r * cell[1])
            if st.rain:                             # code: any character, the light is in its colour
                if want.mean() < 0.04:
                    continue
                rgb = mean[r, c] / max(mean[r, c].max(), 1) * (30 + 225 * min(1, want.mean() * 1.15))
                out.paste(tuple(int(v) for v in rgb), at, masks[dice.randrange(len(masks))])
                continue
            best = int(((ink - want * density) ** 2).sum(axis=1).argmin())
            if st.paper:                            # keys hit the paper a little unevenly
                press = dice.uniform(0.78, 1)
                at = (at[0] + dice.choice((-1, 0, 0, 1)), at[1] + dice.choice((-1, 0, 0, 1)))
                out.paste(ink_colour(mean[r, c]), at, masks[best].point(lambda v: int(v * press)))
            else:
                rgb = mean[r, c] / max(mean[r, c].max(), 1) * (95 + 160 * min(1, want.max()))   # the characters carry the light
                out.paste(tuple(int(v) for v in rgb), at, masks[best])
    return out


def as_ink(scene):
    """For paper: dark parts of a figure get the ink, light parts (face, beard) stay paper."""
    filled = scene.convert('L').point(lambda v: 255 if v > 3 else 0)
    for x in range(0, scene.width, 8):              # everything black that touches the top is background
        if filled.getpixel((x, 0)) == 0:
            ImageDraw.floodfill(filled, (x, 0), 128)
    inside = np.asarray(filled) != 128
    rgb = np.asarray(scene, float)
    seen = np.asarray(scene.convert('L'), float) / 255
    dark = np.where(inside, 1.0 - 0.95 * seen, 0)
    edge = np.asarray(Image.fromarray((inside * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(7)), float) / 255
    dark = np.maximum(dark, np.where(inside, np.clip((1 - edge) * 1.5, 0, 0.8), 0))     # an outline around the figure
    colour = np.where(rgb.max(axis=2, keepdims=True) > 8, rgb / np.maximum(rgb.max(axis=2, keepdims=True), 1), 1.0)
    return Image.fromarray((colour * dark[..., None] * 255).astype('uint8'))


# ---------- card parts ----------

def put(card, st, col, row, ch, colour, font=None):
    ImageDraw.Draw(card).text(((col + 0.5) * st.cell[0], (row + 0.5) * st.cell[1]), ch, font=font or font_for(st.cell), fill=colour,
                              anchor='mm', stroke_width=st.weight, stroke_fill=colour)


def box(card, st, x0, y0, x1, y1, colour, chars):
    """A rectangle of characters on the grid."""
    font, (corner, across, down) = font_for(st.cell), chars
    for x in range(x0, x1 + 1):
        for y in (y0, y1):
            put(card, st, x, y, corner if x in (x0, x1) else across, colour, font)
    for y in range(y0 + 1, y1):
        for x in (x0, x1):
            put(card, st, x, y, down, colour, font)


def lit(card, radius, strength):
    """A soft light around the characters drawn so far."""
    blur = ImageEnhance.Brightness(card.filter(ImageFilter.GaussianBlur(radius))).enhance(strength)
    return ImageChops.lighter(card, blur)


def blank(st, key):
    """The empty card: the outer border, the frame and the background of the picture, all characters."""
    card = Image.new('RGB', (W * S, H * S), st.bg)
    cols, rows = st.grid
    x0, y0, x1, y1 = st.frame
    font = font_for(st.cell)
    box(card, st, 0, 0, cols - 1, rows - 1, st.edge, st.border)
    if not st.paper:
        card = lit(card, s(3), 1.1)
    if st.inner:
        box(card, st, x0, y0, x1, y1, st.line, st.inner)
    if st.rain:
        dice = random.Random(key)                   # every card its own rain, the same at every build
        for x in range(x0, x1 + 1):
            head, tail = dice.randrange(rows), dice.randrange(8, 24)
            for y in range(1, rows - 1):
                behind = (head - y) % rows
                k = 0.10 + (0.42 * (1 - behind / tail) if behind < tail else 0)
                put(card, st, x, y, dice.choice(CODE), (int(30 * k), int(230 * k), int(95 * k)), font)
    elif st.dust:
        for y in range(y0 + 1, y1):
            for x in range(x0 + 1, x1):
                if (x * 2 + y * 3) % 7 == 0:
                    put(card, st, x, y, '.', st.dust, font)
    return card


def window_scene(st):
    """An empty scene for the inside of the frame; its size and its place on the card."""
    x0, y0, x1, y1 = st.frame
    return Image.new('RGB', ((x1 - x0 - 1) * st.cell[0], (y1 - y0 - 1) * st.cell[1])), ((x0 + 1) * st.cell[0], (y0 + 1) * st.cell[1])


def index(st, rank, suit):
    """Rank and suit of the corner (drawn like on every other deck) as small characters, 70 px wide."""
    card = Image.new('RGBA', (W * S, H * S), (0, 0, 0, 255))
    ink = (255, 255, 255) if st.paper else st.colours[suit]
    draw_index(card, ImageDraw.Draw(card), rank, suit, ink)
    cols, rows = s(70) // INDEX_CELL[0], s(220) // INDEX_CELL[1]
    solid = card.convert('RGB').crop((s(7), s(12), s(81), s(232))).resize((cols * INDEX_CELL[0], rows * INDEX_CELL[1]), Image.LANCZOS)
    plain = SimpleNamespace(**{**vars(st), 'weight': 0, 'rain': False})
    return ascii_art(solid, plain, INDEX_CELL, glow=0.72, blur=0.08, ink_colour=lambda rgb: st.colours[suit])


def suit_picture(size, suit, colour, cx, cy, tall, flip=False):
    """One suit symbol with a soft light from the top left, on black."""
    mask = Image.new('L', size, 0)
    suit_shape(ImageDraw.Draw(mask), suit, cx, cy, tall, 255, flip=flip)
    yy, xx = np.mgrid[0:size[1], 0:size[0]]
    light = 1.0 - 0.55 * np.clip(np.hypot(xx - (cx - tall * 0.18), yy - (cy - tall * 0.22)) / (tall * 0.75), 0, 1)
    rgb = np.asarray(colour, float)[None, None] * (light * (np.asarray(mask, float) / 255))[..., None]
    return Image.fromarray(rgb.astype('uint8'))


def finish(st, card, art, at, rank, suit, calm=None):
    """Puts the picture and the corner index on the empty card.
    calm: where the background goes away (white), if not just under the characters of the picture."""
    over = Image.new('RGB', card.size, (255, 255, 255) if st.paper else (0, 0, 0))
    if art:
        over.paste(art, at)
        # characters of the picture replace the background under them
        grey = ImageChops.invert(art.convert('L')) if st.paper else art.convert('L')
        card.paste(st.bg, at, calm or grey.filter(ImageFilter.MaxFilter(9)).point(lambda v: 255 if v > 12 else 0))
    if rank:
        picture = index(st, rank, suit)
        place = (s(11), s(19))
        card.paste(st.bg, (st.cell[0], st.cell[1], st.frame[0] * st.cell[0], place[1] + s(178)))   # a calm place for the index
        over.paste(picture, place)
    return ImageChops.multiply(card, over) if st.paper else ImageChops.lighter(card, over)


def number_card(st, key, rank, suit):
    scene, at = window_scene(st)
    w, h = scene.size
    px0, px1, py0, py1 = s(66), w - s(66), s(78), h - s(78)
    colour = (255, 255, 255) if st.paper else st.colours[suit]
    out = np.zeros((h, w, 3), 'uint8')
    for col, row in PIPS[int(rank)]:
        pip = suit_picture((w, h), suit, colour, px0 + (px1 - px0) * col, py0 + (py1 - py0) * row, s(112), flip=row > 0.5)
        out = np.maximum(out, np.asarray(pip))
    return finish(st, blank(st, key), ascii_art(Image.fromarray(out), st, ink_colour=lambda rgb: st.colours[suit]), at, rank, suit)


def big_suit_card(st, key, suit, rank=None):
    scene, at = window_scene(st)
    w, h = scene.size
    colour = (255, 255, 255) if st.paper else st.colours[suit]
    art = ascii_art(suit_picture((w, h), suit, colour, w / 2, h / 2, s(330)), st, ink_colour=lambda rgb: st.colours[suit])
    return finish(st, blank(st, key), art, at, rank, suit)


# ---------- people ----------

def shade(colour, k):
    return tuple(min(255, int(v * k)) for v in colour)


class Sketch:
    """Draws a symmetric figure in card px around its middle line (x = 0), y from the top of the window."""
    def __init__(self, scene):
        self.img, self.d, self.mid = scene, ImageDraw.Draw(scene), scene.width / 2

    def pts(self, points, side=1):
        return [(self.mid + side * x * S, y * S) for x, y in points]

    def both(self, points, left, right=None):
        self.d.polygon(self.pts(points, -1), fill=left)
        self.d.polygon(self.pts(points, 1), fill=right or left)

    def whole(self, points, fill):
        """Half an outline from top to bottom, mirrored to a whole shape."""
        self.d.polygon(self.pts(points) + self.pts(points[::-1], -1), fill=fill)

    def oval(self, x, y, rx, ry, fill, mirror=False):
        for side in ((-1, 1) if mirror else (1,)):
            cx = self.mid + side * x * S
            self.d.ellipse((cx - rx * S, (y - ry) * S, cx + rx * S, (y + ry) * S), fill=fill)

    def line(self, points, fill, width, mirror=False):
        for side in ((-1, 1) if mirror else (1,)):
            self.d.line(self.pts(points, side), fill=fill, width=round(width * S), joint='curve')


def king(scene, suit, col):
    k = Sketch(scene)
    # cloak, darker to the sides, with an open front
    k.whole([(0, 400), (70, 405), (130, 440), (165, 500), (178, 640), (0, 640)], shade(col, 0.42))
    k.both([(62, 420), (120, 452), (140, 640), (96, 640)], shade(col, 0.85), shade(col, 0.6))
    k.whole([(0, 440), (60, 440), (84, 640), (0, 640)], shade(col, 0.2))
    # long hair behind the face
    k.whole([(0, 150), (78, 160), (98, 230), (104, 330), (84, 400), (0, 400)], shade(WHITE, 0.45))
    # fur collar
    k.both([(0, 470), (14, 448), (92, 372), (138, 412), (112, 450), (40, 500)], WHITE, shade(WHITE, 0.8))
    for x, y in ((40, 452), (72, 428), (100, 408), (64, 462), (96, 436)):
        k.oval(x, y, 5, 8, (20, 22, 26), mirror=True)
    # face, lit from the left
    k.whole([(0, 170), (66, 172), (74, 230), (66, 300), (40, 350), (0, 366)], shade(SKIN, 0.85))
    k.d.polygon(k.pts([(30, 172), (66, 172), (74, 230), (66, 300), (40, 350), (22, 350)]), fill=shade(SKIN, 0.55))
    k.line([(60, 190), (68, 240), (60, 300)], shade(SKIN, 0.4), 8, mirror=True)
    # deep eyes; the iris is exactly one character (3 columns from the middle, row 14), brows, nose
    k.oval(32, 239, 23, 16, (0, 0, 0), mirror=True)
    k.oval(30, 239, 6, 9, (255, 255, 255), mirror=True)
    k.line([(10, 216), (32, 205), (60, 213)], (255, 255, 255), 11, mirror=True)
    k.whole([(0, 226), (8, 240), (17, 286), (0, 298)], (255, 226, 196))
    k.line([(14, 250), (23, 292), (6, 300)], (0, 0, 0), 7)
    # beard and moustache
    k.whole([(0, 318), (50, 300), (76, 268), (82, 330), (62, 400), (26, 452), (0, 470)], shade(WHITE, 0.72))
    for x in (14, 34, 54):
        k.line([(x, 345), (x * 0.8, 400), (x * 0.45, 448)], shade(WHITE, 0.12), 6, mirror=True)
    k.oval(0, 336, 26, 9, (30, 4, 8))
    k.both([(0, 300), (30, 296), (62, 312), (80, 300), (64, 330), (28, 326), (0, 314)], (255, 255, 255), shade(WHITE, 0.95))
    # crown
    k.whole([(0, 30), (16, 96), (46, 52), (58, 104), (100, 60), (84, 176), (0, 184)], GOLD)
    k.d.polygon(k.pts([(30, 80), (46, 52), (58, 104), (100, 60), (84, 176), (30, 182)]), fill=shade(GOLD, 0.72))
    k.whole([(0, 146), (88, 138), (84, 178), (0, 188)], shade(GOLD, 0.42))
    k.oval(0, 164, 13, 13, col)
    k.oval(46, 160, 9, 10, col, mirror=True)
    for x, y in ((0, 26), (47, 48), (102, 54)):
        k.oval(x, y, 11, 11, (255, 240, 190), mirror=x > 0)
    # the suit on his chest
    suit_shape(k.d, suit, k.mid, s(556), s(116), (0, 0, 0))
    suit_shape(k.d, suit, k.mid, s(556), s(98), shade(col, 1.15))


def queen(scene, suit, col):
    k = Sketch(scene)
    # long hair down to the shoulders
    hair, skin = (150, 62, 40), (255, 214, 186)
    k.whole([(0, 128), (60, 136), (98, 190), (112, 290), (128, 400), (118, 480), (0, 480)], shade(hair, 0.75))
    for x in (84, 100):
        k.line([(x - 8, 190), (x, 300), (x + 12, 400), (x + 4, 466)], shade(hair, 0.3), 5, mirror=True)
    # dress with wide shoulders
    k.whole([(0, 452), (66, 444), (128, 476), (162, 530), (174, 640), (0, 640)], shade(col, 0.85))
    k.d.polygon(k.pts([(66, 444), (128, 476), (162, 530), (174, 640), (104, 640)]), fill=shade(col, 0.55))
    k.both([(150, 520), (168, 560), (178, 640), (128, 640)], shade(col, 0.4))
    # neck and neckline
    k.whole([(0, 330), (34, 340), (38, 420), (78, 448), (0, 520)], shade(skin, 0.75))
    k.line([(38, 412), (22, 440), (0, 452)], (255, 255, 255), 8, mirror=True)
    k.oval(0, 462, 11, 13, col)
    # face, lit from the left
    k.whole([(0, 168), (54, 172), (68, 224), (62, 290), (34, 346), (0, 364)], shade(skin, 0.95))
    k.d.polygon(k.pts([(34, 170), (54, 172), (68, 224), (62, 290), (34, 346), (22, 350)]), fill=shade(skin, 0.72))
    # a parting in the hair
    k.both([(0, 150), (58, 158), (74, 240), (54, 206), (0, 176)], shade(hair, 0.9), shade(hair, 0.7))
    # eyes with lashes, nose, lips
    k.oval(31, 239, 21, 13, (0, 0, 0), mirror=True)
    k.oval(30, 239, 6, 9, (255, 255, 255), mirror=True)
    k.line([(10, 218), (30, 210), (54, 220)], shade(hair, 0.5), 6, mirror=True)
    k.line([(10, 244), (15, 286), (4, 292)], shade(skin, 0.3), 5)
    k.oval(0, 321, 24, 12, (255, 40, 80))
    k.line([(-20, 320), (20, 320)], (70, 0, 10), 4)
    # earrings
    k.oval(74, 306, 7, 13, GOLD, mirror=True)
    # a fine crown
    k.whole([(0, 34), (12, 92), (34, 66), (46, 104), (74, 84), (70, 150), (0, 144)], GOLD)
    k.d.polygon(k.pts([(22, 80), (34, 66), (46, 104), (74, 84), (70, 150), (22, 146)]), fill=shade(GOLD, 0.7))
    k.oval(0, 30, 10, 10, (255, 245, 210))
    k.oval(34, 62, 8, 8, (255, 245, 210), mirror=True)
    k.oval(75, 80, 8, 8, (255, 245, 210), mirror=True)
    k.oval(0, 122, 12, 14, col)
    k.oval(40, 126, 8, 9, col, mirror=True)
    suit_shape(k.d, suit, k.mid, s(580), s(104), (0, 0, 0))
    suit_shape(k.d, suit, k.mid, s(580), s(88), WHITE)


def jack(scene, suit, col):
    k = Sketch(scene)
    hair, skin = (150, 96, 48), (255, 214, 186)
    # bobbed hair
    k.whole([(0, 130), (70, 140), (94, 210), (98, 330), (80, 372), (56, 366), (0, 366)], shade(hair, 0.8))
    for x in (74, 88):
        k.line([(x - 6, 190), (x, 280), (x - 4, 362)], shade(hair, 0.3), 5, mirror=True)
    # tunic, half and half like a court costume
    k.whole([(0, 420), (60, 416), (134, 446), (158, 510), (168, 640), (0, 640)], shade(col, 0.85))
    k.d.polygon(k.pts([(0, 420), (60, 416), (134, 446), (158, 510), (168, 640), (0, 640)]), fill=shade(col, 0.4))
    for y in (500, 560, 620):
        k.line([(96, y - 26), (150, y)], shade(WHITE, 0.8), 8, mirror=True)
    # neck and a ruffled collar
    k.whole([(0, 330), (34, 340), (38, 410), (0, 430)], shade(skin, 0.6))
    k.whole([(0, 402), (30, 388), (78, 396), (98, 420), (70, 450), (34, 440), (0, 466)], WHITE)
    for x in (18, 44, 70):
        k.line([(x * 0.7, 404), (x, 446)], (40, 44, 50), 5, mirror=True)
    # face, lit from the left
    k.whole([(0, 166), (58, 170), (70, 224), (64, 296), (38, 348), (0, 362)], shade(skin, 0.95))
    k.d.polygon(k.pts([(34, 170), (58, 170), (70, 224), (64, 296), (38, 348), (22, 354)]), fill=shade(skin, 0.72))
    k.both([(0, 160), (62, 164), (74, 226), (48, 196), (14, 204), (0, 190)], shade(hair, 0.95), shade(hair, 0.75))
    # eyes, brows, nose, a half smile
    k.oval(31, 239, 21, 14, (0, 0, 0), mirror=True)
    k.oval(30, 239, 6, 9, (255, 255, 255), mirror=True)
    k.line([(10, 216), (32, 208), (54, 216)], shade(hair, 0.55), 8, mirror=True)
    k.line([(12, 248), (18, 288), (4, 294)], shade(skin, 0.3), 5)
    k.line([(-22, 318), (0, 326), (28, 312)], (120, 20, 30), 8)
    # a flat cap with a feather
    k.whole([(0, 70), (70, 78), (112, 112), (104, 150), (70, 168), (0, 160)], shade(col, 0.8))
    k.d.polygon(k.pts([(30, 72), (70, 78), (112, 112), (104, 150), (70, 168), (30, 162)]), fill=shade(col, 0.5))
    k.whole([(0, 138), (88, 136), (84, 168), (0, 166)], shade(GOLD, 0.8))
    k.d.polygon(k.pts([(60, 140), (70, 90), (110, 44), (160, 22), (150, 70), (118, 112), (80, 146)]), fill=WHITE)
    k.line([(66, 146), (100, 92), (150, 34)], (40, 44, 50), 5)
    suit_shape(k.d, suit, k.mid, s(552), s(118), (0, 0, 0))
    suit_shape(k.d, suit, k.mid, s(552), s(100), WHITE)


PEOPLE = {'jack': jack, 'queen': queen, 'king': king}


def load_faces():
    try:
        faces = json.loads((FACES / 'faces.json').read_text())
    except FileNotFoundError:
        return {}
    return {rank: spec for rank, spec in faces.items() if rank in PEOPLE and (FACES / 'pictures' / spec['picture']).exists()}


def picture_light(spec, size):
    """The picture of a face card as light (0..1), cropped to cover `size`."""
    img = Image.open(FACES / 'pictures' / spec['picture'])
    if img.mode in ('RGBA', 'LA'):                  # see-through: on black
        img = Image.alpha_composite(Image.new('RGBA', img.size, (0, 0, 0, 255)), img.convert('RGBA'))
    img = img.convert('RGB')
    w, h = img.size
    for x0, y0, x1, y1 in spec.get('erase', []):
        img.paste((0, 0, 0), (round(x0 * w), round(y0 * h), round(x1 * w), round(y1 * h)))
    x0, y0, x1, y1 = spec.get('crop', (0, 0, 1, 1))
    img = img.crop((round(x0 * w), round(y0 * h), round(x1 * w), round(y1 * h)))
    # cover: as big as needed to fill the window, cut in the middle
    k = max(size[0] / img.width, size[1] / img.height)
    img = img.resize((round(img.width * k), round(img.height * k)), Image.LANCZOS)
    left, top = (img.width - size[0]) // 2, (img.height - size[1]) // 2
    img = img.crop((left, top, left + size[0], top + size[1]))
    rgb = np.asarray(img.filter(ImageFilter.GaussianBlur(spec.get('blur', 2))), float) / 255   # halftone dots become shades
    if spec.get('light') == 'green':
        light = np.clip((rgb[..., 1] - 0.22) / 0.42, 0, 1)
    else:
        light = rgb @ np.asarray((0.3, 0.59, 0.11))
    lo, hi = np.percentile(light, (2, 99.5))
    return np.clip((light - lo) / max(hi - lo, 0.05), 0, 1)


def picture_card(st, key, rank, suit, spec):
    spec = {**spec, **spec.get(st.name, {})}       # settings for one deck only
    scene, at = window_scene(st)
    w, h = scene.size
    light = picture_light(spec, scene.size)
    colour = np.asarray(st.colours[suit], float)
    red = suit in ('hearts', 'diamonds')
    ink = None
    if st.paper:                                    # print: shadows get ink, light stays paper, the black around stays empty
        # small specks (grain of the picture) are not part of the figure
        mask = Image.fromarray(((light > 0.14) * 255).astype('uint8')).filter(ImageFilter.MinFilter(7)).filter(ImageFilter.MaxFilter(15))
        mask = mask.filter(ImageFilter.GaussianBlur(4))
        dark = (1 - light) ** 1.2 * (np.asarray(mask, float) / 255)
        rgb = np.repeat(dark[..., None] * 255, 3, axis=2)
        ink = lambda _: st.colours[suit]
    elif st.rain:
        rgb = np.clip(light * 1.25, 0, 1)[..., None] * (colour if red else np.asarray((70, 255, 130)))
    else:                                           # neon: the suit's colour, the brightest parts nearly white
        rgb = light[..., None] * colour * 0.9 + (light ** 3)[..., None] * 255 * 0.45
    rgb = rgb * spec.get('gain', 1.0)                 # brighter: closer to the picture
    scene = Image.fromarray(np.clip(rgb, 0, 255).astype('uint8'))
    if 'sharpen' in spec:                           # keeps fine lines when the characters are small
        scene = scene.filter(ImageFilter.UnsharpMask(radius=4, percent=spec['sharpen'], threshold=2))
    # the suit, small, at the bottom right of the picture
    emblem = suit_picture(scene.size, suit, (255, 255, 255) if st.paper else st.colours[suit], w - s(48), h - s(52), s(64))
    scene.paste((0, 0, 0), (w - s(96), h - s(100), w, h))
    scene = ImageChops.lighter(scene, emblem)
    cell = tuple(spec.get('cell', st.cell))         # smaller characters: more detail
    if cell == tuple(st.cell):
        art = ascii_art(scene, st, ink_colour=ink)
    else:                                           # a grid of its own, centred in the window
        cols, rows = w // cell[0], h // cell[1]
        dx, dy = (w - cols * cell[0]) // 2, (h - rows * cell[1]) // 2
        art = Image.new('RGB', (w, h), (255, 255, 255) if st.paper else (0, 0, 0))
        art.paste(ascii_art(scene.crop((dx, dy, dx + cols * cell[0], dy + rows * cell[1])), st, cell, ink_colour=ink,
                            density=spec.get('density', 0.82), gamma=spec.get('gamma', 1.25), glow=spec.get('glow'),
                            blur=spec.get('glow_blur', 0.5)), (dx, dy))
    return finish(st, blank(st, key), art, at, rank, suit)


def face_card(st, key, rank, suit, people=PEOPLE):
    scene, at = window_scene(st)
    red = suit in ('hearts', 'diamonds')
    # paper: a person's black-suit clothes are a dark grey (as_ink makes them ink); an emblem's are light, for the same
    col = ((255, 40, 40) if red else (60, 90, 110) if people is PEOPLE else WHITE) if st.paper else st.colours[suit]
    people[rank](scene, suit, col)
    ink = None
    if st.paper:
        if people is PEOPLE:                        # an emblem is no person: its light is the ink, like a suit
            scene = as_ink(scene)
        # the red ribbon only for what is red, not for skin, hair and gold
        ink = lambda rgb: st.colours[suit] if red and rgb[0] > 12 and max(rgb[1], rgb[2]) < 0.45 * rgb[0] else STYLES['typewriter'].colours['spades']
    elif st.rain:                                   # everything in the green of the screen, only the suit keeps its colour
        rgb = np.asarray(scene, float)
        grey = rgb.max(axis=2, keepdims=True)
        own = (rgb.min(axis=2, keepdims=True) < 0.42 * grey) & (rgb[..., 1:2] < 0.5 * grey) if red else np.zeros_like(grey, bool)
        seen = np.asarray(scene.convert('L'), float)[..., None] / 255
        green = 255 * np.clip(seen, 0, 1) ** 1.35 * 1.15 * np.asarray((0.35, 1.0, 0.55))
        scene = Image.fromarray(np.clip(np.where(own, rgb, green), 0, 255).astype('uint8'))
    return finish(st, blank(st, key), ascii_art(scene, st, ink_colour=ink), at, rank, suit)


# ---------- J, Q, K without pictures (--faces letter|figure|double|emblem) ----------
# Only characters and shapes drawn here: these decks need no picture of anyone, so they can always go into git.

def court_inks(st, suit):
    """The colours of typed figures, by key: s suit, g gold, w white, k skin, d dim."""
    if st.paper:                                    # two ribbons: red only for the suit's own parts
        black = STYLES['typewriter'].colours['spades']
        return {'s': st.colours[suit], 'g': black, 'w': black, 'k': black, 'd': st.line}
    if st.rain:                                     # the green of the screen, only the suit keeps its colour
        return {'s': st.colours[suit], 'g': (190, 255, 200), 'w': (130, 245, 160), 'k': (80, 200, 115), 'd': (40, 140, 70)}
    return {'s': st.colours[suit], 'g': GOLD, 'w': WHITE, 'k': SKIN, 'd': st.line}


def keys_of(text, paint):
    """The colour key of every character. A row of `paint` gives a key where a run starts (the run goes on to the
    right); rows beyond `paint` keep its last row."""
    rows = []
    for r, line in enumerate(text):
        runs, key, out = paint[min(r, len(paint) - 1)], 's', ''
        for c in range(len(line)):
            key = runs[c] if c < len(runs) and runs[c] != ' ' else key
            out += key
        rows.append(out)
    return rows


def typed(st, suit, text, keys, size):
    """Lines of characters on the grid of the card, each in the colour of its key; and where they stand (calm).
    The lines start at the left of the window, which is 37 characters wide."""
    inks, font = court_inks(st, suit), font_for(st.cell)
    art = Image.new('RGB', size, (255, 255, 255) if st.paper else (0, 0, 0))
    calm = Image.new('L', size, 0)
    draw, quiet = ImageDraw.Draw(art), ImageDraw.Draw(calm)
    for r, (line, row) in enumerate(zip(text, keys)):
        y = r * st.cell[1]
        if line.strip():                            # the background goes away from the first to the last character
            a, b = len(line) - len(line.lstrip()), len(line.rstrip())
            quiet.rectangle((a * st.cell[0], y, b * st.cell[0] - 1, y + st.cell[1] - 1), fill=255)
        for c, ch in enumerate(line):
            if ch != ' ':
                draw.text(((c + 0.5) * st.cell[0], y + st.cell[1] / 2), ch, font=font, fill=inks[row[c]], anchor='mm',
                          stroke_width=st.weight, stroke_fill=inks[row[c]])
    if not st.paper:
        art = ImageChops.lighter(art, ImageEnhance.Brightness(art.filter(ImageFilter.GaussianBlur(st.cell[0] * 0.4))).enhance(st.glow))
    return art, calm


def with_suit(st, suit, art, calm, cx, cy, tall, flip=False):
    """The suit, shaded with characters like on the number cards, into a hole of a typed figure."""
    pic = ascii_art(suit_picture(art.size, suit, (255, 255, 255) if st.paper else st.colours[suit], cx, cy, tall, flip=flip), st,
                    ink_colour=lambda rgb: st.colours[suit])
    calm.paste(255, (round(cx - tall * 0.6), round(cy - tall * 0.6), round(cx + tall * 0.6), round(cy + tall * 0.6)))
    return (ImageChops.multiply if st.paper else ImageChops.lighter)(art, pic), calm


# B: whole figures typed like old ASCII art; the empty middle of the chest gets the suit.
# Text and colour keys (see keys_of); 37 columns, 40 rows: the inside of the frame.
FIGURE = {
    'king': (r"""
                  o
         o       /^\       o
        /^\     /   \     /^\
        |  \   /  O  \   /  |
        |   \_/       \_/   |
        | o  <>  (@)  <>  o |
        {===================}
       /|  .~~~.     .~~~.  |\
       (|   (o)       (o)   |)
       (|         |         |)
        |        (_)        |
        |  ,~~~~~~~~~~~~~,  |
        \ (((((((   ))))))) /
         \ \\\\\\\ /////// /
          \ \\\\\\ ////// /
           \ \\\\\|///// /
            \ \\\\|//// /
             \ \\\|/// /
              '.\\|//.'
      ____.---.  \|/  .---.____
     /oOo::::::\  V  /::::::oOo\
    /oOo::::::::\   /::::::::oOo\
   |oOo::::::::::\ /::::::::::oOo|
   |OoO:::::::::::V:::::::::::OoO|
   |oOo:::::::::::::::::::::::oOo|
   |OoO:::::             :::::OoO|
   |oOo:::::             :::::oOo|
   |OoO:::::             :::::OoO|
   |oOo:::::             :::::oOo|
   |OoO:::::             :::::OoO|
   |oOo:::::             :::::oOo|
   |OoO:::::             :::::OoO|
   |oOo:::::::::::::::::::::::oOo|
   |OoO::[========O========]::OoO|
   |oOo:::::::::::::::::::::::oOo|
   |OoO:::::::::::::::::::::::OoO|
   |oOo:::::::::::::::::::::::oOo|
   |OoO:::::::::::::::::::::::OoO|
   |oOo:::::::::::::::::::::::oOo|
   |OoO:::::::::::::::::::::::OoO|""", [
        'g', 'g', 'g', 'g                 sg', 'g', 'g                 sg', 'g',
        '       wk                    w', '       wk                    w', '       wk                    w', '       k',
        'w', 'w', 'w', 'w', 'w', 'w', 'w', 'w',
        's                w  s', '     sw  s        ws        w  s',
        '    sw  s                    w  s', '   sw  s                      w  s', '   sw  s                      w  s', '   sw  s                      w  s',
        '   sw  s                      w  s', '   sw  s                      w  s', '   sw  s                      w  s', '   sw  s                      w  s',
        '   sw  s                      w  s', '   sw  s                      w  s', '   sw  s                      w  s', '   sw  s                      w  s',
        '   sw  s g                  s w  s', '   sw  s                      w  s']),
    'queen': (r"""

                 \|/
            o   --@--   o
            \\   /|\   //
          .-{=====O=====}-.
        .'(( ,~~.   .~~, ))'.
       /(((  (o)     (o)  )))\
      ((((        )        ))))
      ((((      .-=-.      ))))
      ((((\      '-'      /))))
     (((((( \           / ))))))
     ((((((   '-.___.-'   ))))))
    (((((((      | |      )))))))
    (((((((o.o.o.o@o.o.o.o)))))))
   .(((((((       V       ))))))).
  /:((((((:::::::::::::::::)))))):\
 /::(((((:::::::::::::::::::)))))::\
|:::((((:::::::::::::::::::::)))):::|
|::::(((:::::::::::::::::::::)))::::|
|:::::((:::::::::::::::::::::)):::::|
|:::::::::::             :::::::::::|
|:::::::::::             :::::::::::|
|:::::::::::             :::::::::::|
|:::::::::::             :::::::::::|
|:::::::::::             :::::::::::|
|:::::::::::             :::::::::::|
|:::::::::::             :::::::::::|
|:::::::::::::::::::::::::::::::::::|
|::::::[==========@==========]::::::|
|:::::|:::::|:::::|:::::|:::::|:::::|
|:::::|:::::|:::::|:::::|:::::|:::::|
|:::::|:::::|:::::|:::::|:::::|:::::|
|:::::|:::::|:::::|:::::|:::::|:::::|
|:::::|:::::|:::::|:::::|:::::|:::::|
|:::::|:::::|:::::|:::::|:::::|:::::|
|:::::|:::::|:::::|:::::|:::::|:::::|
|:::::|:::::|:::::|:::::|:::::|:::::|
|:::::|:::::|:::::|:::::|:::::|:::::|
|:::::|:::::|:::::|:::::|:::::|:::::|""", [
        'w', 'w', 'w', 'w', '          g w            g', '        g   k           g', '       g   k             g',
        '      g   k               g', '      g   k               g', '      g   k               g',
        '     g     k             g', '     g     k             g', '    g      k             g',
        '    g      w      sw      g', '   sg             w       g      s', 's   g     s                g     s',
        's   g    s                  g    s', 's   g   s                    g   s', 's    g  s                    g  s',
        's     g s                    g s', 's', 's', 's', 's', 's', 's', 's', 's',
        's      g          s g          s', 's']),
    'jack': (r"""
                           ,.-~~~-.
                        ,-~  ,-~~~'
           .--------. ,'  ,-'
        .-'::::::::::'/ ,'
      .'::::::::::::://'::'.
     (::::::::::::::://:::::)
      '=======================
       ((((  ,~~.   .~~,  ))))
       ((((  (o)     (o)  ))))
       ((((       )       ))))
       ((((\     ._.     /))))
        (((( \  '---'  / ))))
         ((((  '-...-'  ))))
        .VvVvVvVvVvVvVvVvVvV.
       <VvVvVvVvVvVvVvVvVvVvV>
     .-'\\\\\\\\\\|//////////'-.
    /\\\\\\\\\\\\\|/////////////\
   /\\\\\\\\\\\\\\|//////////////\
  |\\\\\\\\\             /////////|
  |\\\\\\\\\             /////////|
  |\\\\\\\\\             /////////|
  |\\\\\\\\\             /////////|
  |\\\\\\\\\             /////////|
  |\\\\\\\\\             /////////|
  |\\\\\\\\\             /////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |[==============O==============]|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|
  |\\\\\\\\\\\\\\\|///////////////|""", [
        '                   w', '                   w', '         s         w', 's', 's                    w s', 's                    w s',
        'g', '       g    k           g', '       g    k           g', '       g    k           g', '       g    k           g',
        '        g    k         g', '         g    k       g', 'w', 'w', 's', 's', 's', 's',
        's', 's', 's', 's', 's', 's', 's', 'g', 's']),
}


def figure_card(st, key, rank, suit):
    scene, at = window_scene(st)
    text, paint = FIGURE[rank]
    text = text.split('\n')[1:]
    art, calm = typed(st, suit, text, keys_of(text, paint), scene.size)
    hole = [r for r, line in enumerate(text) if ' ' * 13 in line.strip()]        # the suit goes in the gap on the chest
    cy = (hole[0] + hole[-1] + 1) / 2 * st.cell[1]
    art, calm = with_suit(st, suit, art, calm, scene.width / 2, cy, s(126))
    return finish(st, blank(st, key), art, at, rank, suit, calm)


BUST = {
    'king': (r"""
               o
       o      /^\      o
      /^\    /   \    /^\
      |  \__/  @  \__/  |
      {=================}
     /|  .~~.     .~~.  |\
     (|   (o)     (o)   |)
      |       (_)       |
      \ ,~~~~~~~~~~~~~, /
       \((((((   ))))))/
  .-~~~-.\\\\\\ //////.-~~~-.
 /oOo:::: \\\\\|///// ::::oOo\
|OoO:::::: \\\\|//// ::::::OoO|
|oOo:::::::: \\|// ::::::::oOo|
|OoO::::::::::\|/::::::::::OoO|
|oOo:::::::::::V:::::::::::oOo|
|OoO:::::::::::::::::::::::OoO|
|oOo:::::::::::::::::::::::oOo|
|OoO:::::::::::::::::::::::OoO|""", [
        'g', 'g', 'g', 'g              sg', 'g', '     wk                  w', '     wk                  w',
        '      k', 'w', 'w', 's        w            s', ' sw  s    w           s   w  s',
        'sw  s      w         s     w  s', 'sw  s        w     s       w  s', 'sw  s         w  s         w  s',
        'sw  s          ws          w  s', 'sw  s                      w  s']),
    'queen': (r"""
              \|/
         o   --@--   o
         \\   /|\   //
       .-{=====O=====}-.
     .'(( ,~~.   .~~, ))'.
    /(((  (o)     (o)  )))\
   ((((        )        ))))
   ((((      .-=-.      ))))
   ((((\      '-'      /))))
  ((((((   '-.___.-'   ))))))
 (((((((    o.o@o.o    )))))))
/:(((((((::::::V::::::))))))):\
|::((((((:::::::::::::))))))::|
|:::(((((:::::::::::::))))):::|
|::::((((:::::::::::::))))::::|
|:::::(((:::::::::::::))):::::|
|::::::((:::::::::::::))::::::|
|:::::::::::::::::::::::::::::|
|::::::[=======@=======]::::::|""", [
        'w', 'w', 'w', '       g w            g', '     g   k            g', '    g   k              g',
        '   g   k                g', '   g   k                g', '   g   k                g',
        '  g     k              g', ' g      w      sw      g', 's g      s     ws     g      s',
        's  g     s            g     s', 's   g    s            g    s', 's    g   s            g   s',
        's     g  s            g  s', 's      g s            g s', 's', 's      g       sg      s']),
    'jack': (r"""
                         _.-~~-._
                      ,-~  _.-~~'
       .----------. ,'  ,-'
    .-'::::::::::::/ ,'::'-.
  (::::::::::::::://::::::::)
   '======================='
    ((((  ,~~.   .~~,  ))))
    ((((  (o)     (o)  ))))
    ((((       )       ))))
    ((((\     ._.     /))))
     ((((   '-...-'   ))))
       .VvVvVvVvVvVvVvV.
      <VvVvVvVvVvVvVvVvV>
   .-'\\\\\\\\\|/////////'-.
  /\\\\\\\\\\\\|////////////\
 /\\\\\\\\\\\\\|/////////////\
|\\\\\\\\\\\\\\|//////////////|
|\\\\\\\\\\\\\\|//////////////|
|[=============O=============]|""", [
        'w', 'w', '       s           w', '    s              w   s', 's                w s', 'g',
        '    g   k              g', '    g   k              g', '    g   k              g',
        '    g   k              g', '     g   k            g', 'w', 'w', 's', 's', 's', 's', 's',
        'sg                            s']),
}


# C: like a real court card, a bust that is there twice: the lower half is the upper one turned around, so the card
# reads the same from both ends. Turned characters: their 180-degree twins.
TURNED = str.maketrans("()[]{}<>^v.',`_Vv", ")(][}{><v^'.`,-A^")


def double_card(st, key, rank, suit):
    scene, at = window_scene(st)
    text, paint = BUST[rank]
    text = [line.ljust(31) for line in text.split('\n')[1:]]
    keys = keys_of(text, paint)
    text, keys = ['   ' + line + '   ' for line in text], ['sss' + row + 'sss' for row in keys]     # 31 columns in the middle of 37
    rope = ('.-~-' * 10)[:37]                       # where the two halves meet
    text += [rope, rope[::-1].translate(TURNED)] + [line[::-1].translate(TURNED) for line in text[::-1]]
    keys += ['d' * 37] * 2 + [row[::-1] for row in keys[::-1]]
    art, calm = typed(st, suit, text, keys, scene.size)
    # the suit beside the head, and turned beside the other one
    cx, cy = 33.5 * st.cell[0], 6 * st.cell[1]
    art, calm = with_suit(st, suit, art, calm, cx, cy, s(84))
    art, calm = with_suit(st, suit, art, calm, scene.width - cx, scene.height - cy, s(84), flip=True)
    return finish(st, blank(st, key), art, at, rank, suit, calm)


# A: the letter of the rank, as big as the window, typed with that letter like an old banner printout;
# a shadow of characters gives it depth, and the suit stands under it.
def letter_card(st, key, rank, suit):
    scene, at = window_scene(st)
    w, h = scene.size
    cols, rows = w // st.cell[0], h // st.cell[1]
    letter = LETTER[rank]
    mask = Image.new('L', (w, h), 0)
    ImageDraw.Draw(mask).text((w / 2, s(215)), letter, font=ImageFont.truetype(str(MONO), s(430)), fill=255, anchor='mm',
                              stroke_width=s(16), stroke_fill=255)
    on = np.asarray(mask.resize((cols, rows), Image.BOX)) > 110
    shadow = np.zeros_like(on)
    shadow[1:, 1:] = on[:-1, :-1]
    shadow &= ~on
    text = [''.join(letter if on[r, c] else ':' if shadow[r, c] else ' ' for c in range(cols)) for r in range(rows)]
    keys = [''.join('s' if on[r, c] else 'd' for c in range(cols)) for r in range(rows)]
    art, calm = typed(st, suit, text, keys, scene.size)
    art, calm = with_suit(st, suit, art, calm, w / 2, s(568), s(124))
    return finish(st, blank(st, key), art, at, rank, suit, calm)


# D: an emblem instead of a person (a crown, a rose, a sword with a shield), shaded with characters like the figures.
def crown(scene, suit, col):
    k = Sketch(scene)
    k.whole([(0, 110), (30, 230), (78, 136), (104, 246), (160, 124), (138, 370), (0, 380)], GOLD)
    k.d.polygon(k.pts([(30, 230), (78, 136), (104, 246), (160, 124), (138, 370), (30, 376)]), fill=shade(GOLD, 0.7))
    k.whole([(0, 308), (146, 302), (138, 380), (0, 386)], shade(GOLD, 0.45))
    for x, y in ((0, 102), (78, 128), (160, 116)):
        k.oval(x, y, 15, 15, (255, 244, 200), mirror=x > 0)
    k.oval(0, 344, 26, 26, col)
    k.oval(76, 342, 15, 15, col, mirror=True)
    suit_shape(k.d, suit, k.mid, s(530), s(210), shade(col, 1.1))


def rose(scene, suit, col):
    k = Sketch(scene)
    leaf, dark = (70, 200, 110), shade(col, 0.2)
    k.line([(0, 300), (-6, 420), (0, 480)], shade(leaf, 0.7), 14)
    k.d.polygon(k.pts([(-4, 390), (-80, 340), (-150, 360), (-80, 414)]), fill=leaf)
    k.d.polygon(k.pts([(4, 436), (80, 386), (150, 404), (80, 460)]), fill=shade(leaf, 0.7))

    def petal(x, y, rx, ry, k_light):
        box = (k.mid + (x - rx) * S, (y - ry) * S, k.mid + (x + rx) * S, (y + ry) * S)
        k.d.ellipse(box, fill=shade(col, k_light), outline=dark, width=12)
    # open petals all around, a cup in front, a tight bud with a spiral in the middle
    for x, y, light in ((-96, 210, 0.55), (96, 214, 0.45), (-62, 132, 0.7), (62, 136, 0.6), (0, 100, 0.75)):
        petal(x, y, 74, 68, light)
    petal(0, 190, 92, 80, 0.9)
    petal(0, 160, 50, 46, 1.0)
    k.d.arc((k.mid - 30 * S, 132 * S, k.mid + 30 * S, 186 * S), 200, 520, fill=dark, width=10)
    k.d.chord((k.mid - 108 * S, 170 * S, k.mid + 108 * S, 300 * S), 0, 180, fill=shade(col, 0.7), outline=dark, width=12)
    suit_shape(k.d, suit, k.mid, s(570), s(120), shade(col, 1.1))


def sword(scene, suit, col):
    k = Sketch(scene)
    steel = (200, 216, 228)
    k.whole([(0, 150), (24, 160), (22, 600), (0, 640)], steel)
    k.d.polygon(k.pts([(0, 150), (24, 160), (22, 600), (0, 640)]), fill=shade(steel, 0.6))
    k.whole([(0, 70), (12, 74), (12, 150), (0, 150)], shade(GOLD, 0.6))
    k.oval(0, 52, 24, 24, GOLD)
    k.whole([(0, 140), (130, 132), (146, 112), (150, 152), (0, 166)], GOLD)
    k.whole([(0, 250), (120, 268), (124, 390), (96, 480), (0, 556)], GOLD)
    k.whole([(0, 274), (100, 288), (102, 384), (80, 460), (0, 526)], shade(WHITE, 0.2))
    suit_shape(k.d, suit, k.mid, s(400), s(150), shade(col, 1.1))


EMBLEMS = {'jack': sword, 'queen': rose, 'king': crown}

FIGURES = {'letter': letter_card, 'figure': figure_card, 'double': double_card,
           'emblem': lambda st, key, rank, suit: face_card(st, key, rank, suit, EMBLEMS)}


# ---------- card back ----------

def card_back():
    """Rings of characters around a calm dark middle (the number of cards left is printed there)."""
    st = STYLES['neon']
    w, h = W * S, H * S
    yy, xx = np.mgrid[0:h, 0:w]
    dx, dy = (xx - w / 2) / s(250), (yy - h / 2) / s(250)
    far = np.hypot(dx, dy)
    wave = 0.5 + 0.5 * np.cos(far * 26 + 3 * np.arctan2(dy, dx) * 2)
    light = np.clip(wave * 1.1 - 0.15, 0, 1) * np.clip((far - 0.46) * 5, 0, 1) * 0.8
    tint = np.clip(far / 1.4, 0, 1)[..., None]
    rgb = np.asarray((77, 227, 255), float) * (1 - tint) + np.asarray((190, 90, 255), float) * tint
    art = ascii_art(Image.fromarray((rgb * light[..., None]).astype('uint8')), st, glow=0.22)
    suits = Image.new('RGB', (w, h))
    for i, suit in enumerate(('spades', 'hearts', 'clubs', 'diamonds')):
        x, y = ((0, -1), (1, 0), (0, 1), (-1, 0))[i]
        suits = ImageChops.lighter(suits, suit_picture((w, h), suit, st.colours[suit], w / 2 + x * s(88), h / 2 + y * s(88), s(64)))
    art = ImageChops.lighter(art, ascii_art(suits, st, INDEX_CELL, glow=0.5))
    card = Image.new('RGB', (w, h), st.bg)
    card.paste(art.crop((st.cell[0], st.cell[1], w - st.cell[0], h - st.cell[1])), st.cell)
    border = Image.new('RGB', (w, h))
    box(border, st, 0, 0, st.grid[0] - 1, st.grid[1] - 1, st.edge, st.border)
    return ImageChops.lighter(card, lit(border, s(3), 1.1))


# ---------- the decks ----------

def make(st, key, faces, basic=None):
    rank, suit = key.split('_of_')
    if basic and rank in PEOPLE:
        return FIGURES[basic](st, key, rank, suit)
    if rank in faces:
        return picture_card(st, key, rank, suit, faces[rank])
    if rank in ('trump', 'ace'):
        return big_suit_card(st, key, suit, rank if rank == 'ace' else None)
    return (face_card if rank in PEOPLE else number_card)(st, key, rank, suit)


def save(card, path, colours):
    # few colours: a palette keeps the PNG small (SPEC.md: at most 100 KB)
    path.parent.mkdir(parents=True, exist_ok=True)
    small = card.resize((W, H), Image.LANCZOS)
    # the index gets its own few colours, so a busy picture cannot take them away
    corner = small.crop((8, 8, 82, 190)).quantize(10, dither=Image.Dither.NONE).getpalette()[:30]
    rest = small.quantize(colours - 10, dither=Image.Dither.NONE).getpalette()[:(colours - 10) * 3]
    palette = Image.new('P', (1, 1))
    palette.putpalette((corner + rest + corner[:3] * 256)[:768])
    small.quantize(palette=palette, dither=Image.Dither.NONE).save(path, optimize=True)
    return path.stat().st_size


# ---------- extras: the game-over pictures and the role icons ----------

ICONS = Path(ROOT) / 'Client/resources/icons'
ROLE_ART = {   # three lines of three characters: crossed swords, a shield, an eye
    'attack': (['\\ /', ' X ', '/ \\'], (255, 179, 71)),
    'defend': (['/=\\', '|#|', '\\_/'], (77, 227, 255)),
    'watch': (['.-.', '(o)', "'-'"], (143, 179, 184)),
}
END_ART = {'durak': (255, 107, 134), 'king': (255, 224, 102)}


def end_picture(name, colour):
    # black ink on white: the ink becomes the light, in the colour of the outcome
    src = Image.open(ICONS / f'{name}_end.png').convert('RGBA')
    white = Image.new('RGBA', src.size, (255, 255, 255, 255))
    white.alpha_composite(src)
    size = (480, 640)
    ink = ImageChops.invert(white.convert('L')).resize(size, Image.LANCZOS)
    scene = Image.merge('RGB', [ink.point(lambda v, k=k: int(v * k / 255)) for k in colour])
    return ascii_art(scene, STYLES['neon'], cell=(6, 10), glow=0.55, blur=0.35, density=0.9, gamma=1.0)


def role_icon(lines, colour):
    img = Image.new('RGBA', (96, 96), (0, 0, 0, 0))
    font = font_for((19, 30))
    draw = ImageDraw.Draw(img)
    for i, line in enumerate(lines):
        draw.text((48, 19 + i * 29), line, font=font, fill=colour + (255,), anchor='mm', stroke_width=1, stroke_fill=colour + (255,))
    return img


def extras(out):
    for name, colour in END_ART.items():
        path = out / f'img/end-{name}.png'
        end_picture(name, colour).quantize(64, dither=Image.Dither.NONE).save(path, optimize=True)
        print(f'{path.relative_to(ROOT)}: {path.stat().st_size // 1024} KB')
    for name, (lines, colour) in ROLE_ART.items():
        path = out / f'img/icon-{name}.png'
        role_icon(lines, colour).save(path, optimize=True)
        print(f'{path.relative_to(ROOT)}: {path.stat().st_size // 1024} KB')
    print('raise ?v= of these files in web/themes/ascii/theme.json when they change')


def main():
    every = [f'{r}_of_{u}' for u in SUITS for r in RANKS + ['trump']]
    args = sys.argv[1:]
    out = OUT
    if '--out' in args:
        at = args.index('--out')
        out = Path(args[at + 1]).resolve()
        del args[at:at + 2]
    basic = None
    if '--faces' in args:
        at = args.index('--faces')
        basic = args[at + 1]
        del args[at:at + 2]
        if basic not in FIGURES:
            sys.exit(f'--faces: one of {", ".join(FIGURES)}')
    if 'extras' in args:
        extras(out)
        args.remove('extras')
        if not args:
            return
    decks = [a for a in args if a in STYLES]
    keys = [a for a in args if a not in STYLES]
    unknown = [k for k in keys if k != 'back' and k not in every]
    if unknown:
        sys.exit(f'Unknown: {", ".join(unknown)}\n{__doc__}')
    if 'back' in keys or not args:
        print(f'card back: {save(card_back(), out / "img/card-back.png", 48) // 1024} KB (raise ?v= in web/themes/ascii/back.css)')
    keys = [k for k in keys if k != 'back']
    if 'back' in args and not keys and not decks:
        return
    faces = {} if basic else load_faces()
    if faces:
        print(f'pictures for: {", ".join(faces)}  (tools/card-art/ascii/faces.json)')
    for deck in decks or STYLES:
        sizes = [save(make(STYLES[deck], key, faces, basic), out / f'cards-{deck}' / f'{key}.png', 36 if STYLES[deck].rain else 96) for key in keys or every]
        print(f'{deck}: {len(sizes)} cards, {sum(sizes) / 1024 / 1024:.1f} MB, the largest {max(sizes) // 1024} KB')
        version_reminder('ascii', f'cards-{deck}')


if __name__ == '__main__':
    main()
