#!/usr/bin/env python3
"""Builds the "star chart" deck of the space design (52 faces, 4 trump cards, 1 card back), following SPEC.md.

    python3 tools/card-art/build_space_cards.py --game                   the deck and back the game uses (web/themes/space/)
    python3 tools/card-art/build_space_cards.py                          everything, as samples (57 files)
    python3 tools/card-art/build_space_cards.py ace_of_spades back       only these
    python3 tools/card-art/build_space_cards.py --out DIR queen_of_hearts

Courts and aces show one kind of object per rank: jacks comets, queens planets, kings nebulae, aces galaxies.

Reads   tools/card-art/space/pictures/stars/     their pictures (git-ignored; credits and licences in sources.json there)
Writes  tools/card-art/space/samples/stars/      (or --out DIR) {rank}_of_{suit}.jpg, trump_of_{suit}.jpg, back.jpg
Needs Python 3 and Pillow. The corner index is the one of build_cards.py.
"""
import argparse
import math
import random
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps, ImageStat  # noqa: E402

from build_cards import H, PIPS, RANKS, SUITS, W, draw_index, s, save, suit_shape, version_reminder  # noqa: E402

HERE = Path(__file__).resolve().parent
PICTURES = HERE / 'space/pictures/stars'
OUT = HERE / 'space/samples/stars'
GAME = HERE.parents[1] / 'web/themes/space/cards-stars'

SKY = (9, 14, 30)                 # deep blue-black; also the plain backing of the index
SKY_GLOW = (19, 30, 58)
EDGE = (84, 100, 134)             # muted blue-grey card edge, so overlapped dark cards stay apart
CHART = (120, 148, 196)           # chart lines
STAR = (206, 218, 244)
LIGHT = (236, 240, 250)           # ink of spades and clubs
RED = (255, 82, 76)               # ink of hearts and diamonds
INK = {'spades': LIGHT, 'clubs': LIGHT, 'hearts': RED, 'diamonds': RED}

# which object is on which card; one kind of object per rank
SUBJECTS = {
    'jack':  {'spades': 'hale_bopp', 'hearts': 'neowise', 'diamonds': 'lovejoy', 'clubs': 'e3_ztf'},   # comets
    'queen': {'spades': 'saturn', 'hearts': 'mars', 'diamonds': 'venus', 'clubs': 'earth'},               # planets
    'king':  {'spades': 'horsehead', 'hearts': 'orion', 'diamonds': 'ring', 'clubs': 'crab'},             # nebulae
    'ace':   {'spades': 'sombrero', 'hearts': 'whirlpool', 'diamonds': 'antennae', 'clubs': 'ngc1300'},   # galaxies
}
# the part of the picture that is used, as fractions x0, y0, x1, y1
CROP = {
    'venus': (0, 0, 0.465, 1),             # the NASA file shows two versions side by side: take the left one
    'hale_bopp': (0.18, 0.37, 0.57, 0.78),  # close to the comet, without the white scan border
    'neowise': (0.02, 0.08, 0.72, 1.08),     # room around the head, so the fade leaves it whole
    'e3_ztf': (0.36, 0.04, 0.82, 0.76),    # the comet, without the bright star below it
    'lovejoy': (0.14, 0.08, 0.86, 0.73),    # ends above the airglow
    'ring': (0.08, 0.11, 0.92, 0.89),
    'sombrero': (0.08, 0.08, 0.92, 0.92),
}
# turned (degrees anticlockwise; "up" is arbitrary in space) so that wide objects can be larger on a tall card
TURN = {'neowise': 68, 'ring': -62, 'crab': 40, 'sombrero': 58, 'whirlpool': -90, 'ngc1300': -62, 'antennae': 0}
# photos with a bright sky of their own: it is measured row by row in this strip (x0, x1) without any tail, and
# subtracted, so that only the comet and the stars stay on the card's sky
SKY_STRIP = {'neowise': (0.0, 0.1), 'e3_ztf': (0.0, 0.12), 'lovejoy': (0.02, 0.14)}
# deep sky and comets fade out softly instead of ending at a photo edge:
# (roundness of the fade: 2 = ellipse, 4 = rounded box; how much of the radius fades; fill the box or show it all)
SOFT = {
    'hale_bopp': (3, 0.35, True), 'neowise': (2.4, 0.3, False), 'lovejoy': (2.4, 0.3, True), 'e3_ztf': (2.2, 0.35, False),
    'horsehead': (3.2, 0.2, True), 'orion': (3.2, 0.22, True), 'ring': (2, 0.25, False), 'crab': (2.4, 0.2, False),
    'sombrero': (2, 0.45, False), 'whirlpool': (2.6, 0.3, False), 'antennae': (2.4, 0.3, False),
    'ngc1300': (2.2, 0.35, False),
}


# real constellations, approximate J2000 positions of the main stars: (right ascension in hours, declination in
# degrees, magnitude), then the lines between them
CONSTELLATIONS = {
    'orion': ([(5.92, 7.4, 0.5), (5.42, 6.3, 1.6), (5.68, -1.9, 1.8), (5.60, -1.2, 1.7), (5.53, -0.3, 2.2),
               (5.80, -9.7, 2.1), (5.24, -8.2, 0.2), (5.59, 9.9, 3.4)],
              [(0, 2), (1, 4), (2, 3), (3, 4), (2, 5), (4, 6), (0, 7), (7, 1)]),
    'ursa_major': ([(11.06, 61.8, 1.8), (11.03, 56.4, 2.4), (11.90, 53.7, 2.4), (12.26, 57.0, 3.3),
                    (12.90, 56.0, 1.8), (13.40, 54.9, 2.2), (13.79, 49.3, 1.9)],
                   [(0, 1), (1, 2), (2, 3), (3, 0), (3, 4), (4, 5), (5, 6)]),
    'cassiopeia': ([(0.15, 59.2, 2.3), (0.68, 56.5, 2.2), (0.95, 60.7, 2.5), (1.43, 60.2, 2.7), (1.91, 63.7, 3.4)],
                   [(0, 1), (1, 2), (2, 3), (3, 4)]),
    'cygnus': ([(20.69, 45.3, 1.3), (20.37, 40.3, 2.2), (19.51, 28.0, 3.1), (19.75, 45.1, 2.9), (20.77, 34.0, 2.5),
                (19.29, 53.4, 3.8), (21.22, 30.2, 3.2)],
               [(0, 1), (1, 2), (3, 1), (1, 4), (5, 3), (4, 6)]),
    'leo': ([(10.14, 12.0, 1.4), (10.12, 16.8, 3.5), (10.33, 19.8, 2.0), (10.28, 23.4, 3.4), (9.88, 26.0, 3.9),
             (9.76, 23.8, 3.0), (11.24, 20.5, 2.6), (11.82, 14.6, 2.1), (11.24, 15.4, 3.3)],
            [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (2, 6), (6, 7), (7, 8), (8, 0), (6, 8)]),
    'scorpius': ([(16.09, -19.8, 2.6), (16.01, -22.6, 2.3), (16.49, -26.4, 1.1), (16.60, -28.2, 2.8),
                  (16.84, -34.3, 2.3), (16.87, -38.0, 3.0), (17.20, -43.2, 3.3), (17.62, -43.0, 1.9),
                  (17.79, -40.1, 3.0), (17.56, -37.1, 1.6)],
                 [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (6, 7), (7, 8), (8, 9)]),
    'lyra': ([(18.62, 38.8, 0.0), (18.74, 39.7, 4.7), (18.75, 37.6, 4.3), (18.91, 36.9, 4.3), (18.98, 32.7, 3.2),
              (18.83, 33.4, 3.5)],
             [(0, 1), (0, 2), (1, 2), (2, 3), (3, 4), (4, 5), (5, 2)]),
    'gemini': ([(7.58, 31.9, 1.6), (7.76, 28.0, 1.1), (7.34, 22.0, 3.5), (7.07, 20.6, 3.8), (6.63, 16.4, 1.9),
                (6.73, 25.1, 3.0), (6.38, 22.5, 2.9), (7.30, 16.5, 3.6)],
               [(0, 5), (5, 6), (1, 2), (2, 3), (3, 4), (2, 7), (0, 1)]),
}


def mix(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def sky(rng, stars=70):
    """The background: blue-black with a soft lighter middle and a few faint stars."""
    glow = Image.new('L', (W, H), 0)
    ImageDraw.Draw(glow).ellipse((40, 120, W - 10, H - 80), fill=255)
    glow = glow.filter(ImageFilter.GaussianBlur(90)).resize((s(W), s(H)), Image.BILINEAR)
    card = Image.composite(Image.new('RGBA', glow.size, SKY_GLOW + (255,)),
                           Image.new('RGBA', glow.size, SKY + (255,)), glow)
    draw = ImageDraw.Draw(card)
    for _ in range(stars):
        x, y, r = rng.uniform(14, W - 14), rng.uniform(14, H - 14), rng.choice((0.8, 0.8, 1.1, 1.6))
        dot(draw, x, y, r, mix(SKY_GLOW, STAR, rng.uniform(0.3, 0.75)))
    return card


def dot(draw, x, y, r, colour):
    draw.ellipse((s(x - r), s(y - r), s(x + r), s(y + r)), fill=colour)


def ring(draw, cx, cy, r, colour, width=1.5):
    draw.ellipse((s(cx - r), s(cy - r), s(cx + r), s(cy + r)), outline=colour, width=s(width))


def constellation(draw, name, box, strength=0.55):
    """Draws a constellation into box (x0, y0, x1, y1), north up and east to the left, as in the sky."""
    stars, lines = CONSTELLATIONS[name]
    dec0 = sum(d for _, d, _ in stars) / len(stars)
    pts = [(-ra * 15 * math.cos(math.radians(dec0)), -dec) for ra, dec, _ in stars]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    x0, y0, x1, y1 = box
    k = min((x1 - x0) / (max(xs) - min(xs)), (y1 - y0) / (max(ys) - min(ys)))
    ox = (x0 + x1) / 2 - (max(xs) + min(xs)) / 2 * k
    oy = (y0 + y1) / 2 - (max(ys) + min(ys)) / 2 * k
    pts = [(ox + x * k, oy + y * k) for x, y in pts]
    for a, b in lines:
        draw.line([s(v) for v in (*pts[a], *pts[b])], fill=mix(SKY, CHART, strength), width=s(1.6))
    for (x, y), (_, _, mag) in zip(pts, stars):
        dot(draw, x, y, max(1.8, 4.8 - mag * 0.8), mix(SKY, STAR, strength + 0.3))


def moon_phase(draw, cx, cy, r, phase, strength=0.6):
    """A small moon phase; phase 0 = new, 0.5 = full, waxing lit from the right."""
    lit = mix(SKY, STAR, strength)
    dot(draw, cx, cy, r, mix(SKY, CHART, 0.16))
    k = math.cos(2 * math.pi * phase)                 # the terminator: an ellipse, from 1 (new) to -1 (full)
    side = 1 if phase <= 0.5 else -1
    ys = [r * math.sin(math.pi * (i / 24 - 0.5)) for i in range(25)]
    limb = [(s(cx + side * math.sqrt(max(0, r * r - y * y))), s(cy + y)) for y in ys]
    term = [(s(cx + side * k * math.sqrt(max(0, r * r - y * y))), s(cy + y)) for y in reversed(ys)]
    if phase % 1:
        draw.polygon(limb + term, fill=lit)
    ring(draw, cx, cy, r, mix(SKY, CHART, 0.55), 1)


def phase_row(draw, y, cx=285, phases=(0.125, 0.25, 0.5, 0.75, 0.875)):
    for i, phase in enumerate(phases):
        moon_phase(draw, cx + (i - (len(phases) - 1) / 2) * 44, y, 9, phase, 0.5)


def finish(card, rank=None, suit=None):
    """Plain backing and corner index on top of everything, then the thin edge."""
    draw = ImageDraw.Draw(card)
    if rank:
        draw.rounded_rectangle((s(-30), s(-30), s(92), s(244)), radius=s(18), fill=SKY)
        draw_index(card, draw, rank, suit, INK[suit])
    draw.rounded_rectangle((0, 0, s(W) - 1, s(H) - 1), radius=s(30), outline=EDGE, width=s(5))
    return card


def number_card(rank, suit, rng):
    card = sky(rng)
    draw = ImageDraw.Draw(card)
    name = list(CONSTELLATIONS)[(RANKS.index(rank) + SUITS.index(suit) * 3) % len(CONSTELLATIONS)]
    constellation(draw, name, (130, 150, 450, 580), 0.34)
    size = 90 if int(rank) < 9 else 84
    pips = [(190 + 208 * col, 90 + 508 * row, row) for col, row in PIPS[int(rank)]]
    clear = Image.new('L', card.size, 0)                             # no chart line runs into a pip
    for cx, cy, _ in pips:
        dot(ImageDraw.Draw(clear), cx, cy, size * 0.56, 255)
    card.paste(sky(rng, stars=0), (0, 0), clear.filter(ImageFilter.GaussianBlur(s(4))))
    draw = ImageDraw.Draw(card)
    phase_row(draw, 690)
    for cx, cy, row in pips:
        suit_shape(draw, suit, s(cx), s(cy), s(size), INK[suit], flip=row > 0.5)
    return finish(card, rank, suit)


def chart_ring(draw, cx, cy, r):
    """The graduated circle of an old star chart."""
    faint = mix(SKY, CHART, 0.5)
    ring(draw, cx, cy, r, faint)
    ring(draw, cx, cy, r + 12, faint)
    for a in range(0, 360, 6):
        long = a % 30 == 0
        c, d = math.cos(math.radians(a)), math.sin(math.radians(a))
        draw.line((s(cx + c * r), s(cy + d * r), s(cx + c * (r + (20 if long else 12))),
                   s(cy + d * (r + (20 if long else 12)))), fill=faint, width=s(1.5))


def ace_card(suit, rng):
    """A galaxy filling the card, the suit at its lower rim."""
    card = show(SUBJECTS['ace'][suit], rng, (270, 318), (520, 540))
    cx, cy = 285, 577
    halo = Image.new('L', card.size, 0)                  # a little darkness keeps the suit clear of the galaxy
    dot(ImageDraw.Draw(halo), cx, cy, 104, 235)
    card.paste(Image.new('RGBA', card.size, SKY + (255,)), (0, 0), halo.filter(ImageFilter.GaussianBlur(s(24))))
    draw = ImageDraw.Draw(card)
    suit_shape(draw, suit, s(cx), s(cy), s(168), INK[suit])
    phase_row(draw, 694)
    return finish(card, 'ace', suit)


def trump_card(suit, rng):
    card = sky(rng)
    draw = ImageDraw.Draw(card)
    cx, cy = W / 2, H / 2
    chart_ring(draw, cx, cy, 222)
    phase_row(draw, 80, cx)
    phase_row(draw, H - 80, cx)
    # sized so every suit is at least 300 px (60% of the card) wide; a diamond is narrow, so it is taller
    size = {'hearts': 275, 'spades': 325, 'clubs': 320, 'diamonds': 420}[suit]
    suit_shape(draw, suit, s(cx), s(cy), s(size), INK[suit])
    return finish(card)


def picture(name):
    """The picture, cropped, its black sky pure black."""
    path = PICTURES / f'{name}.jpg'
    if not path.exists():
        sys.exit(f'{path} not found (see sources.json of the space pictures)')
    img = Image.open(path, formats=('JPEG', 'PNG')).convert('RGB')
    if name in CROP:
        box = tuple(round(v * d) for v, d in zip(CROP[name], img.size * 2))
    else:
        box = (0, 0, *img.size)
    if name in SKY_STRIP:
        img = remove_sky(img, *SKY_STRIP[name])
    img = img.crop(box)
    img = img.point(lambda v: max(0, round((v - 8) * 255 / 247)))
    if name not in SOFT:                        # a planet: cut to the body
        body = img.convert('L').point(lambda v: 255 if v > 3 else 0).filter(ImageFilter.MinFilter(5))
        img = img.crop(body.getbbox())
    return img


def remove_sky(img, x0, x1):
    strip = img.crop((round(x0 * img.width), 0, round(x1 * img.width), img.height))
    column = Image.new('RGB', (1, img.height))
    column.putdata([tuple(ImageStat.Stat(strip.crop((0, y, strip.width, y + 1))).median) for y in range(img.height)])
    column = column.filter(ImageFilter.GaussianBlur(3))
    img = ImageChops.subtract(img, column.resize(img.size, Image.NEAREST))
    return img.point(lambda v: min(255, round(v * 1.4)))


def fade(size, roundness, width):
    """A mask that is solid in the middle and fades to nothing before the edges."""
    n = 120
    def value(x, y):
        r = (abs(2 * x / (n - 1) - 1) ** roundness + abs(2 * y / (n - 1) - 1) ** roundness) ** (1 / roundness)
        t = max(0.0, min(1.0, (1 - r) / width))
        return round(255 * t * t * (3 - 2 * t))
    mask = Image.new('L', (n, n))
    mask.putdata([value(x, y) for y in range(n) for x in range(n)])
    return mask.resize(size, Image.BICUBIC)


def show(name, rng, centre, box):
    """The sky with the object `name` in it, `box` wide and high at most, around `centre`."""
    img = picture(name)
    roundness, width, cover = SOFT.get(name, (None, None, False))
    bw, bh = s(box[0]), s(box[1])
    mask = None
    if roundness:
        if cover:
            img = ImageOps.fit(img, (bw, bh), Image.LANCZOS)
        mask = fade(img.size, roundness, width)             # faded before turning: never a straight photo edge
        img = ImageChops.multiply(img, Image.merge('RGB', (mask,) * 3))
        if TURN.get(name):
            img, mask = (i.rotate(TURN[name], Image.BICUBIC, expand=True) for i in (img, mask))
        if not cover:                                       # fit what is visible of it, not its black surroundings
            seen = img.convert('L').point(lambda v: 255 if v > 22 else 0).filter(ImageFilter.MinFilter(5)).getbbox()
            if name == 'neowise':                           # its head is at the rim of what is visible: keep room
                dx, dy = (seen[2] - seen[0]) // 8, (seen[3] - seen[1]) // 8
                seen = (seen[0] - dx, seen[1] - dy, seen[2] + dx, seen[3] + dy)
            img, mask = img.crop(seen), mask.crop(seen)
            edge = fade(img.size, 4, 0.2)                   # faint tails and halos must not end at the cut
            img = ImageChops.multiply(img, Image.merge('RGB', (edge,) * 3))
            mask = ImageChops.multiply(mask, edge)
    if not cover:
        k = min(bw / img.width, bh / img.height)
        size = (round(img.width * k), round(img.height * k))
        img = img.resize(size, Image.LANCZOS)
        mask = mask.resize(size, Image.LANCZOS) if mask else None
    left, top = s(centre[0]) - img.width // 2, s(centre[1]) - img.height // 2

    card = sky(rng)
    plain = sky(rng, stars=0)                   # the same sky without stars, to put behind the object
    clear = Image.new('L', card.size, 0)
    if mask:
        clear.paste(mask, (left, top))
    else:
        inset = 0.08 if name == 'saturn' else 0
        ImageDraw.Draw(clear).ellipse((left + img.width * inset, top + img.height * inset,
                                       left + img.width * (1 - inset), top + img.height * (1 - inset)), fill=255)
        clear = clear.filter(ImageFilter.GaussianBlur(s(5)))
    card.paste(plain, (0, 0), clear)

    # "screen": the black around the object leaves the card's sky as it is, no seam and no cut-out edge
    layer = Image.new('RGB', card.size, (0, 0, 0))
    layer.paste(img, (left, top))
    return ImageChops.screen(card.convert('RGB'), layer).convert('RGBA')


def court_card(rank, suit, rng):
    name = SUBJECTS[rank][suit]
    if rank == 'queen':                         # a planet: a globe under a constellation
        if name == 'saturn':                    # wide rings: they may use the whole width, below the index
            card = show(name, rng, (250, 404), (478, 410))
        else:
            card = show(name, rng, (289, 388), (362, 410))
        draw = ImageDraw.Draw(card)
        constellations = list(CONSTELLATIONS)
        constellation(draw, constellations[(SUITS.index(suit) * 2) % len(constellations)], (150, 34, 452, 164), 0.6)
        if name != 'saturn':
            ring(draw, 289, 388, 196, mix(SKY, CHART, 0.3))     # an orbit circle round the body
        phase_row(draw, 660)
    elif rank == 'king':                        # nebulae fill the card
        cover = SOFT[name][2]
        card = show(name, rng, (262, 385) if cover else (268, 390), (560, 740) if cover else (505, 640))
    else:                                       # comets
        card = show(name, rng, (286, 394), (430, 560))
        phase_row(ImageDraw.Draw(card), 690)
    return finish(card, rank, suit)


def back_card(rng):
    """Calm and dark in the middle (the number of cards left is printed there); point-symmetric rings of moons."""
    card = Image.new('RGBA', (s(W), s(H)), SKY + (255,))
    draw = ImageDraw.Draw(card)
    cx, cy = W / 2, H / 2
    for _ in range(90):
        x, y, r = rng.uniform(24, W - 24), rng.uniform(24, cy), rng.choice((0.8, 1.1, 1.6, 2.2))
        if math.hypot(x - cx, y - cy) > 215:
            colour = mix(SKY, STAR, rng.uniform(0.35, 0.85))
            dot(draw, x, y, r, colour)
            dot(draw, W - x, H - y, r, colour)
    line = mix(SKY, CHART, 0.7)
    draw.rounded_rectangle((s(20), s(20), s(W - 20), s(H - 20)), radius=s(22), outline=line, width=s(5))
    draw.rounded_rectangle((s(32), s(32), s(W - 32), s(H - 32)), radius=s(14), outline=mix(SKY, CHART, 0.35), width=s(2))
    chart_ring(draw, cx, cy, 196)
    ring(draw, cx, cy, 128, line, 3)
    for i in range(8):
        a = 2 * math.pi * i / 8 - math.pi / 2
        moon_phase(draw, cx + 162 * math.cos(a), cy + 162 * math.sin(a), 21, i / 8, 0.7)
    for x, y, flip in ((cx, 105, False), (cx, H - 105, True)):     # a small four-pointed star at both ends
        k = -1 if flip else 1
        pts = [(x, y - 40 * k), (x + 7, y - 7 * k), (x + 30, y), (x + 7, y + 7 * k), (x, y + 40 * k),
               (x - 7, y + 7 * k), (x - 30, y), (x - 7, y - 7 * k)]
        draw.polygon([(s(a), s(b)) for a, b in pts], fill=mix(SKY, STAR, 0.7))
    return finish(card)


def build(name):
    rng = random.Random(name)          # the same stars on every run
    if name == 'back':
        return back_card(rng)
    rank, suit = name.split('_of_')
    if rank == 'trump':
        return trump_card(suit, rng)
    if rank == 'ace':
        return ace_card(suit, rng)
    if rank in SUBJECTS:
        return court_card(rank, suit, rng)
    return number_card(rank, suit, rng)


def main():
    every = [f'{rank}_of_{suit}' for suit in SUITS for rank in RANKS + ['trump']] + ['back']
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('cards', nargs='*', help='card names (e.g. ace_of_spades, trump_of_hearts, back); none = all')
    parser.add_argument('--out', type=Path, default=OUT)
    parser.add_argument('--game', action='store_true', help='write the whole deck into web/themes/space/ (back.jpg too)')
    args = parser.parse_args()
    unknown = [c for c in args.cards if c not in every]
    if unknown:
        parser.error('unknown card: ' + ', '.join(unknown))
    if args.game:
        args.out, args.cards = GAME, []
    args.out.mkdir(parents=True, exist_ok=True)
    cards = args.cards or every
    sizes = [save(build(name), args.out / f'{name}.jpg') for name in cards]
    print(f'{len(cards)} cards written to {args.out} ({sum(sizes) / 1024:.0f} KB, '
          f'average {sum(sizes) / len(sizes) / 1024:.0f} KB, largest {max(sizes) / 1024:.0f} KB)')
    version_reminder('space', args.out.resolve().name)


if __name__ == '__main__':
    main()
