#!/usr/bin/env python3
"""Builds a full card set (52 faces + 4 trump cards) from parts, following tools/card-art/SPEC.md.

    python3 tools/card-art/build_cards.py onepiece            the main card set
    python3 tools/card-art/build_cards.py onepiece wanted     another card set of the same design

Reads   tools/card-art/<design>/faces.json   (or <set>.json)  which picture goes on which card (committed)
        tools/card-art/<design>/pictures/    the pictures themselves (git-ignored)
Writes  web/themes/<design>/cards/           (or cards-<set>/) {rank}_of_{suit}.jpg, trump_of_{suit}.jpg (git-ignored)
        tools/card-art/<design>/overview.jpg (or overview-<set>.jpg)  all 12 face cards at a glance (git-ignored)

Every card is drawn the same way, so the corner index is always in the safe box of SPEC.md:
  * corner index (rank + suit) top left, in x 8-80, y 8-230
  * a framed window in the middle: suit symbols (2-10), a big suit symbol (aces, trump cards)
    or a picture (cards listed in faces.json; without a picture a placeholder is drawn)
  * or, with "mode": "poster", a whole finished picture (e.g. a wanted poster) as the card, with the
    index on a parchment tab in the corner
Needs Python 3 and Pillow (pip install pillow).
"""
import json
import math
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps, ImageStat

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


def picture_card(rank, suit, colour, face, cutout=None, settings=None):
    """A face card. face: one entry of faces.json (see load_faces); cutout: that picture without its background."""
    card = paper()
    inner = window_frame(card, fill=STYLE['placeholder'])
    x0, y0, x1, y1 = inner
    size = (x1 - x0, y1 - y0)
    if cutout is not None:
        img = place_cutout(cutout, size, face, settings or {}, rank)
    elif face and face['picture']:
        img = ImageOps.exif_transpose(Image.open(face['picture'])).convert('RGBA')
        focus, zoom = face['focus'], face['zoom']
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


# ---------- cut-out characters on one shared background ("cutout": true in faces.json) ----------

# Backgrounds per rank ("rank_moods": true in _settings): sky top/bottom, sea top/bottom, light behind the head
MOODS = {
    'default': {'sky': ((88, 160, 214), (196, 228, 246)), 'sea': ((47, 119, 173), (13, 59, 102)), 'glow': (255, 248, 226)},
    'king':    {'sky': ((206, 104, 40), (255, 214, 140)), 'sea': ((150, 84, 62), (48, 30, 52)), 'glow': (255, 236, 180)},   # gold sunset
    'queen':   {'sky': ((168, 78, 132), (250, 190, 196)), 'sea': ((112, 70, 128), (36, 28, 70)), 'glow': (255, 228, 236)},  # rose dusk
    'jack':    {'sky': ((22, 44, 92), (92, 146, 186)), 'sea': ((26, 66, 104), (6, 20, 42)), 'glow': (214, 236, 255)},      # blue night
}


def sun_rays(img, horizon, count=28, strength=60):
    """Manga sunburst from behind the head, in the sky only, calm around the head."""
    w, h = img.size
    cx, cy, r = w * 0.5, h * 0.3, math.hypot(w, h)
    rays = Image.new('L', img.size, 0)
    draw = ImageDraw.Draw(rays)
    for i in range(count):
        a0 = 2 * math.pi * i / count
        a1 = a0 + math.pi / count
        draw.polygon([(cx, cy), (cx + r * math.cos(a0), cy + r * math.sin(a0)), (cx + r * math.cos(a1), cy + r * math.sin(a1))],
                     fill=strength)
    calm = Image.new('L', img.size, 0)
    ImageDraw.Draw(calm).ellipse((cx - w * 0.28, cy - w * 0.28, cx + w * 0.28, cy + w * 0.28), fill=255)
    rays.paste(0, (0, 0), calm.filter(ImageFilter.GaussianBlur(w * 0.1)))
    rays.paste(0, (0, horizon, w, h))
    img.paste((255, 255, 255, 255), (0, 0), rays)


def scene(size, rank=None, settings=None):
    """The shared background of all face cards: sky over the sea, light behind the head.
    _settings: "rank_moods": true = one colour mood per rank (MOODS), "rays": true = manga sunburst in the sky."""
    settings = settings or {}
    mood = MOODS.get(rank, MOODS['default']) if settings.get('rank_moods') else MOODS['default']
    w, h = size
    img = Image.new('RGBA', size)
    draw = ImageDraw.Draw(img)
    horizon = int(h * 0.62)
    (sky_top, sky_low), (sea_top, sea_low) = mood['sky'], mood['sea']
    for y in range(h):
        if y < horizon:
            t = y / horizon
            c = tuple(round(a + (b - a) * t) for a, b in zip(sky_top, sky_low))
        else:
            t = (y - horizon) / (h - horizon)
            c = tuple(round(a + (b - a) * t) for a, b in zip(sea_top, sea_low))
        draw.line((0, y, w, y), fill=c + (255,))
    if settings.get('rays'):
        sun_rays(img, horizon)
    glow = Image.new('L', size, 0)
    ImageDraw.Draw(glow).ellipse((w * 0.1, h * 0.05, w * 0.9, h * 0.55), fill=150)
    glow = glow.filter(ImageFilter.GaussianBlur(w * 0.12))
    img.paste(Image.new('RGBA', size, mood['glow'] + (255,)), (0, 0), glow)
    return img


def cut_out(picture, model, erase, erase_colour=None, keep=()):
    """The picture without its background (rembg), cached in pictures/.cutouts/; a PNG that is already transparent is
    used as it is. Cleaned up: half see-through pixels become solid, `keep` areas (fractions of the picture: a box
    [x0, y0, x1, y1] or a polygon [[x, y], …]) show the original picture fully solid (clothes rembg made see-through),
    `erase` boxes become empty, and so does one colour inside a box:
    erase_colour = { "colour": [r, g, b], "tolerance": 40, "box": [x0, y0, x1, y1] } (background left over by rembg)."""
    cache = picture.parent / '.cutouts' / f'{picture.stem}-{model}.png'
    source = ImageOps.exif_transpose(Image.open(picture))
    if source.mode in ('RGBA', 'LA', 'PA') and source.getchannel('A').getextrema()[0] < 255:
        cache = picture   # already cut out (a PNG with a transparent background): use it as it is
    elif not cache.exists() or cache.stat().st_mtime < picture.stat().st_mtime:
        try:
            from rembg import new_session, remove
        except ImportError:
            sys.exit('rembg is needed for "cutout": true. Set it up once with\n'
                     '  python3 -m venv tools/card-art/.venv && tools/card-art/.venv/bin/pip install "rembg[cpu]" pillow\n'
                     'and run this script with tools/card-art/.venv/bin/python')
        global _SESSION
        if _SESSION is None or _SESSION[0] != model:
            _SESSION = (model, new_session(model))
        cache.parent.mkdir(exist_ok=True)
        remove(source, session=_SESSION[1]).save(cache)
    img = ImageOps.exif_transpose(Image.open(cache)).convert('RGBA')
    alpha = img.getchannel('A').point(lambda a: max(0, min(255, round((a - 40) * 255 / 150))))
    w, h = img.size
    if keep:
        mask = Image.new('L', (w, h), 0)
        for area in keep:
            if isinstance(area[0], (list, tuple)):
                ImageDraw.Draw(mask).polygon([(x * w, y * h) for x, y in area], fill=255)
            else:
                ImageDraw.Draw(mask).rectangle((area[0] * w, area[1] * h, area[2] * w, area[3] * h), fill=255)
        original = ImageOps.exif_transpose(Image.open(picture)).convert('RGBA')
        img.paste(original, (0, 0), mask)
        alpha.paste(255, (0, 0, w, h), mask)
    if erase:
        draw = ImageDraw.Draw(alpha)
        for x0, y0, x1, y1 in erase:
            draw.rectangle((x0 * w, y0 * h, x1 * w, y1 * h), fill=0)
    if erase_colour:
        target, tolerance = erase_colour['colour'], erase_colour.get('tolerance', 40)
        x0, y0, x1, y1 = (round(v * d) for v, d in zip(erase_colour.get('box', (0, 0, 1, 1)), (w, h, w, h)))
        rgb, a = img.convert('RGB').load(), alpha.load()
        for y in range(y0, min(y1, h)):
            for x in range(x0, min(x1, w)):
                if sum(abs(c - t) for c, t in zip(rgb[x, y], target)) <= tolerance * 3:
                    a[x, y] = 0
        alpha = alpha.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.MaxFilter(3))  # no single stray pixels
    img.putalpha(alpha)
    return img


_SESSION = None


def fade_cut_edges(img, bottom=True):
    """Where the character is cut off by an edge of the picture, let it fade out softly (bottom=False: not at the bottom)."""
    alpha = img.getchannel('A')
    w, h = img.size
    px = alpha.load()
    def touches(points):
        return sum(1 for x, y in points if px[x, y] > 128) > 0.25 * len(points)
    ramp = Image.new('L', (w, h), 255)
    rd = ImageDraw.Draw(ramp)
    fw, fh = int(w * 0.12), int(h * 0.08)
    if touches([(0, y) for y in range(h)]):
        for x in range(fw):
            rd.line((x, 0, x, h), fill=round(255 * x / fw))
    if touches([(w - 1, y) for y in range(h)]):
        for x in range(fw):
            rd.line((w - 1 - x, 0, w - 1 - x, h), fill=round(255 * x / fw))
    if touches([(x, 0) for x in range(w)]):
        for y in range(fh):
            rd.line((0, y, w, y), fill=round(255 * y / fh))
    if bottom and touches([(x, h - 1) for x in range(w)]):
        for y in range(fh):
            rd.line((0, h - 1 - y, w, h - 1 - y), fill=min(255, round(255 * y / fh)), width=1)
    img.putalpha(ImageChops.multiply(alpha, ramp))
    return img


def place_cutout(cutout, size, face, settings, rank=None):
    """Puts the character into the window like a portrait.
    With "face": [x0, y0, x1, y1] (where the face is in the picture, fractions from forehead to chin and cheek to
    cheek) every face gets the same width and the same height on the card: settings "face_width" (share of the
    window width, default 0.45) and "face_top" (share of the window height, default 0.22).
    With "whole": true the whole cut-out figure fits into the window, standing on its bottom edge (scale, x, y fine-tune).
    Without either: scale = the character's width as a share of the window, x = its centre, y = top of the head.
    A bust that ends above the bottom of the window fades out."""
    w, h = size
    box = cutout.getchannel('A').point(lambda a: 255 if a > 20 else 0).getbbox() or (0, 0, *cutout.size)
    img = fade_cut_edges(cutout.crop(box), bottom=not face['whole'])
    if face['whole']:
        k = min(w * 0.98 / img.width, h * 0.96 / img.height) * face['scale']
        width, height = round(img.width * k), round(img.height * k)
        left = round((w - width) / 2 + w * (face['x'] - 0.5))
        top = h - height + round(h * (face['y'] - 0.08))
    elif face['face']:
        fx0, fy0, fx1, fy1 = face['face']
        pw, ph = cutout.size
        k = w * settings.get('face_width', 0.45) * face['scale'] / ((fx1 - fx0) * pw)
        width, height = round(img.width * k), round(img.height * k)
        left = round(w / 2 - ((fx0 + fx1) / 2 * pw - box[0]) * k + w * (face['x'] - 0.5))
        top = round(h * settings.get('face_top', 0.22) - (fy0 * ph - box[1]) * k + h * (face['y'] - 0.08))
    else:
        width = round(w * face['scale'])
        height = round(img.height * width / img.width)
        left = round(w * face['x'] - width / 2)
        top = round(h * face['y'])
    img = img.resize((width, height), Image.LANCZOS)
    out = scene(size, rank, settings)
    shadow = Image.new('RGBA', size, (0, 0, 0, 0))
    shadow.paste(Image.new('RGBA', img.size, (10, 25, 40, 150)), (left, top), img.getchannel('A'))
    out.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(s(6))))
    out.paste(img, (left, top), img)
    return out


# ---------- whole pictures as cards ("mode": "poster", e.g. wanted posters) ----------

def harmonise_paper(img, target, photo):
    """Tints the paper of a poster to one shared colour, so all posters of a set match.
    The paper colour is measured outside the photo box (fractions x0, y0, x1, y1), ignoring dark ink;
    the photo keeps its colours."""
    w, h = img.size
    x0, y0, x1, y1 = (round(v * d) for v, d in zip(photo, (w, h, w, h)))
    outside = Image.new('L', (w, h), 255)
    ImageDraw.Draw(outside).rectangle((x0, y0, x1, y1), fill=0)
    grey = img.convert('L')
    level = ImageStat.Stat(grey, outside).median[0]
    paper = ImageChops.multiply(outside, grey.point(lambda v: 255 if v >= level else 0))   # light, outside the photo
    measured = ImageStat.Stat(img, paper).median
    bands = [band.point(lambda v, g=t / max(m, 1): min(255, round(v * g)))
             for band, t, m in zip(img.split(), target, measured)]
    tinted = Image.merge('RGB', bands)
    mask = outside.filter(ImageFilter.GaussianBlur(max(2, w // 150)))   # soft edge around the photo
    return Image.composite(tinted, img, mask)


def poster_card(rank, suit, colour, face, settings):
    poster = ImageOps.exif_transpose(Image.open(face['picture'])).convert('RGB')
    if settings.get('paper'):
        poster = harmonise_paper(poster, settings['paper'], face.get('photo') or settings.get('photo', (0.1, 0.12, 0.9, 0.62)))
    # the card's shape: a taller poster loses some of its bottom (the "WANTED" stays), a wider one its sides
    card = ImageOps.fit(poster, (s(W), s(H)), Image.LANCZOS, centering=(0.5, 0.0)).convert('RGBA')
    # the index on a parchment tab, pinned over the top left corner
    shadow = Image.new('RGBA', card.size, (0, 0, 0, 0))
    tab = (-s(14), -s(14), s(92), s(244))
    ImageDraw.Draw(shadow).rounded_rectangle(tuple(v + s(3) for v in tab), radius=s(14), fill=(30, 18, 8, 140))
    card.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(s(4))))
    draw = ImageDraw.Draw(card)
    draw.rounded_rectangle(tab, radius=s(14), fill=STYLE['paper'] + (255,), outline=STYLE['wood'], width=s(3))
    draw_index(card, draw, rank, suit, colour)
    return card


# ---------- the whole set ----------

def load_faces(design_dir, config='faces.json'):
    """faces.json: { "_settings": { "cutout": true },
                     "king_of_hearts": "law.png" or { "file": "law.png", …options… }, … }
    Options without cutout: focus [x, y], zoom. With cutout: face [x0, y0, x1, y1] or whole: true (or scale, x, y),
    erase [[x0, y0, x1, y1], …], erase_colour, keep [box or polygon, …]. With face, scale/x/y fine-tune (1.0 / 0.5 / 0.08 = no change)."""
    path = design_dir / config
    if not path.exists():
        sys.exit(f'{path.relative_to(ROOT)} not found')
    data = json.loads(path.read_text())
    settings = data.get('_settings', {})
    faces = {}
    for key, entry in data.items():
        if key.startswith('_'):
            continue  # comments and settings
        if isinstance(entry, str):
            entry = {'file': entry}
        file = entry.get('file') or ''
        faces[key] = {
            'picture': design_dir / 'pictures' / file if file else None,
            'focus': tuple(entry.get('focus', (0.5, 0.35))),
            'zoom': max(1.0, float(entry.get('zoom', 1.0))),
            'scale': float(entry.get('scale', 1.0)),
            'x': float(entry.get('x', 0.5)),
            'y': float(entry.get('y', 0.08)),
            'erase': entry.get('erase', []),
            'erase_colour': entry.get('erase_colour'),
            'face': entry.get('face'),
            'whole': bool(entry.get('whole')),
            'photo': entry.get('photo'),
            'keep': entry.get('keep', []),
        }
    return settings, faces


def overview(out_dir, path):
    """One picture with the 12 face cards: kings, queens, jacks in rows; hearts, diamonds, spades, clubs in columns."""
    w, h, gap = 250, 363, 12
    sheet = Image.new('RGB', (4 * w + 5 * gap, 3 * h + 4 * gap), (60, 60, 60))
    for row, rank in enumerate(('king', 'queen', 'jack')):
        for col, suit in enumerate(('hearts', 'diamonds', 'spades', 'clubs')):
            card = Image.open(out_dir / f'{rank}_of_{suit}.jpg').resize((w, h), Image.LANCZOS)
            sheet.paste(card, (gap + col * (w + gap), gap + row * (h + gap)))
    sheet.save(path, 'JPEG', quality=85)


def save(card, path):
    final = card.resize((W, H), Image.LANCZOS).convert('RGB')
    final.save(path, 'JPEG', quality=QUALITY, optimize=True, progressive=True)
    return path.stat().st_size


def main():
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    design = sys.argv[1]
    card_set = sys.argv[2] if len(sys.argv) == 3 else None
    design_dir = ROOT / 'tools/card-art' / design
    out_dir = ROOT / 'web/themes' / design / (f'cards-{card_set}' if card_set else 'cards')
    out_dir.mkdir(parents=True, exist_ok=True)
    settings, faces = load_faces(design_dir, f'{card_set}.json' if card_set else 'faces.json')
    poster_mode = settings.get('mode') == 'poster'
    use_cutout = bool(settings.get('cutout'))
    model = settings.get('model', 'isnet-anime')

    missing = [str(f['picture']) for f in faces.values() if f['picture'] and not f['picture'].exists()]
    if missing:
        sys.exit('Pictures not found (put them in tools/card-art/%s/pictures/):\n  %s' % (design, '\n  '.join(missing)))

    total, placeholders = 0, []
    for suit in SUITS:
        colour = STYLE['red'] if suit in RED else STYLE['black']
        for rank in RANKS:
            key = f'{rank}_of_{suit}'
            face = faces.get(key)
            if face is not None or (rank in LETTER and rank != 'ace'):
                if not face or not face['picture']:
                    placeholders.append(key)
                    card = picture_card(rank, suit, colour, None)
                elif poster_mode:
                    card = poster_card(rank, suit, colour, face, settings)
                else:
                    cutout = cut_out(face['picture'], model, face['erase'], face['erase_colour'], face['keep']) if use_cutout else None
                    card = picture_card(rank, suit, colour, face, cutout, settings)
            elif rank == 'ace':
                card = ace_card(rank, suit, colour)
            else:
                card = number_card(rank, suit, colour)
            total += save(card, out_dir / f'{key}.jpg')
        total += save(ace_card('ace', suit, colour, big=300, index=False), out_dir / f'trump_of_{suit}.jpg')

    print(f'56 cards written to {out_dir.relative_to(ROOT)} ({total / 1024 / 1024:.1f} MB)')
    sheet = design_dir / (f'overview-{card_set}.jpg' if card_set else 'overview.jpg')
    overview(out_dir, sheet)
    print(f'Overview of the face cards: {sheet.relative_to(ROOT)}')
    if placeholders:
        print(f'{len(placeholders)} cards still have a placeholder instead of a picture: {", ".join(placeholders)}')
    print('Check them: open tools/card-art/preview.html and pick that folder.')
    version_reminder(design, out_dir.name)


def version_reminder(design, folder):
    """Browsers keep card pictures for a day: the version tag in theme.json must change with every rebuild."""
    theme = ROOT / 'web/themes' / design / 'theme.json'
    try:
        sets = json.loads(theme.read_text()).get('cardSets', [])
    except (OSError, ValueError):
        return
    for card_set in sets:
        cards = card_set.get('cards', '')
        if cards.startswith(folder + '/'):
            tag = cards.split('?v=')[1] if '?v=' in cards else None
            print(f'\nIMPORTANT: raise the version tag of "{card_set.get("id")}" in {theme.relative_to(ROOT)} '
                  f'(now {"?v=" + tag if tag else "none"}, e.g. ?v=3 on "cards" and "trump") and commit it.\n'
                  'Otherwise browsers keep showing the old cards for up to a day.')


if __name__ == '__main__':
    main()
