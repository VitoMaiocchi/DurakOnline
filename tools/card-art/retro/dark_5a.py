"""Dark design 5a, "Ringed giants" (spades): a cloud harbour in front of huge ringed planets, as a grainy print collage.
Rust cloud banks, teal giants, teal sparkles, and one small pale thing that gives the scale:
J a skiff on the cloud tops, Q a lighthouse, K a crowned observatory, A a star clipper under one great spade sail.
Raster (numpy, scipy, Pillow), drawn at twice the card size; index and pips are core.py's shapes, put on last.
Writes the whole suit: dark_5a.py [rank or trump ...]"""
import functools
import io
import subprocess
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as nd

import core

OUT = core.ROOT / 'tools/card-art/space/samples/retro-dark'
S = 2
W, H = core.W * S, core.H * S
YY, XX = np.mgrid[0:H, 0:W].astype(np.float32) / S      # card units
NIGHT, CREAM, EDGE = '#07080D', '#F2E6C9', '#5A6072'
BLUE = ['#0D1530', '#1B2F62', '#34589C', '#7198CB', '#C9DBE6']      # not teal: that is the clubs' Earth
SAND = ['#241216', '#6B3324', '#B8744A', '#E3B588', '#F2E6C9']
RUST = ['#1C0B0E', '#4A1516', '#8A2A1B', '#BE4A23', '#DE7A3E']
RINGS = ['#7A2F1A', '#C25A26', '#DE7F3C', '#EDB27A']
SPARK = '#5FE0D2'
BLUES = ['#1B2F62', '#34589C', '#5E86BF', '#A9C3DC']
LIMITS = {'jack': 64_000, 'queen': 64_000, 'king': 64_000, 'ace': 64_000, 'trump': 45_000}     # 38 KB is the average; numbers get 24


def rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32)


def paint(img, mask, colour):
    img += np.asarray(mask, np.float32)[..., None] * (rgb(colour) - img)


@functools.cache
def lattice(seed):
    return nd.spline_filter(np.random.default_rng(seed).uniform(-1, 1, (32, 32, 32)).astype(np.float32), 3, mode='grid-wrap')


def fbm(p, seed, octaves=4, gain=.5):
    out, amp = 0, 1
    for o in range(octaves):
        out = out + amp * nd.map_coordinates(lattice(seed), [c * 2 ** o + 7.3 * o for c in p], order=3, mode='grid-wrap', prefilter=False)
        amp *= gain
    return out


def shape(polys, k=3):
    """Polygons and ('disc', x, y, r) in card units as a soft-edged mask."""
    layer = Image.new('L', (W * k, H * k))
    d = ImageDraw.Draw(layer)
    for p in polys:
        if p[0] == 'disc':
            _, x, y, r = p
            d.ellipse([(x - r) * S * k, (y - r) * S * k, (x + r) * S * k, (y + r) * S * k], fill=255)
        else:
            d.polygon([(x * S * k, y * S * k) for x, y in p], fill=255)
    return np.asarray(layer.resize((W, H), Image.BOX), np.float32) / 255


def steps(value, cuts, inks, img, mask, noise, rough=.05):
    """`value` printed in flat inks; the borders between them are grainy, like a coarse print screen."""
    level = np.digitize(value + rough * noise, cuts)
    for i, ink in enumerate(inks):
        paint(img, mask * nd.gaussian_filter((level == i).astype(np.float32), .6), ink)


def sky(img, rng, keep, count=420, dim=1.0):
    """Stars of mixed sizes, a few of them tinted."""
    layers = {CREAM: [], SPARK: [], '#E08A55': []}
    for _ in range(count):
        x, y = rng.uniform(10, core.W - 10), rng.uniform(10, core.H - 10)
        if rng.random() > keep[int(y * S), int(x * S)]:
            continue
        r = .6 + .9 * rng.random() ** 3 + (1.0 if rng.random() > .96 else 0)
        layers[rng.choice(list(layers), p=[.8, .1, .1])].append(('disc', x, y, r))
    for tint, dots in layers.items():
        if dots:
            paint(img, shape(dots) * .85 * dim, tint)


def sparkle(img, x, y, r, turn=.2, colour=SPARK):
    """A four-point sparkle, slightly turned, with a pale heart."""
    def star(r, w):
        pts = []
        for i in range(8):
            a, d = turn + i * np.pi / 4, (r * (1 if i % 4 == 0 else .72)) if i % 2 == 0 else w
            pts.append((x + d * np.sin(a), y - d * np.cos(a)))
        return pts
    paint(img, shape([star(r, r * .12), ('disc', x, y, r * .2)]), colour)
    dust = np.random.default_rng(int(x * 7 + y)).normal(size=(16, 2)) * r * .55
    paint(img, shape([('disc', x + a, y + b, .9) for a, b in dust]), colour)
    paint(img, shape([star(r * .55, r * .09), ('disc', x, y, r * .13)]), '#F4FBEF')


def ring_of(cx, cy, r, tilt, open_, light, seed, rings, reach, shade=True):
    """A ring as a function that prints one half of it: near=False behind the globe, near=True in front."""
    noise = np.random.default_rng(seed).normal(size=(H, W)).astype(np.float32)
    x, y = (XX - cx) / r, (YY - cy) / r
    u, v = x * np.cos(tilt) + y * np.sin(tilt), -x * np.sin(tilt) + y * np.cos(tilt)
    l = np.array(light, np.float32) / np.linalg.norm(light)
    lu, lv = l[0] * np.cos(tilt) + l[1] * np.sin(tilt), -l[0] * np.sin(tilt) + l[1] * np.cos(tilt)
    depth = v / open_               # `rho` is the distance from the planet in the ring's own plane
    rho = np.hypot(u, depth)
    band = np.clip((np.minimum(rho - reach[0], reach[1] - rho)) * r * open_ * S + .5, 0, 1)
    tone = np.clip(1.5 + 1.5 * fbm([rho * 9, rho * 0 + 2, rho * 0], seed, 3) + .25 * noise, 0, 3).astype(int)
    gap = (np.abs(rho - (reach[0] + .62 * (reach[1] - reach[0]))) < .022) | (np.abs(rho - reach[0] - .1) < .012)
    # The planet's shadow falls across the ring where it lies behind the globe, seen from the light
    pz = np.sqrt(1 - open_ ** 2) * depth
    along = u * lu + v * lv + pz * l[2]
    dark = gap | (shade & (along < 0) & (u * u + v * v + pz * pz - along ** 2 < 1))

    def ring(img, near):
        half = band * ((v >= 0) == near)
        for i, ink in enumerate(rings):
            paint(img, half * (tone == i), ink)
        paint(img, half * dark, NIGHT)
    return ring


def giant(img, cx, cy, r, tilt, open_, light, seed, inks=BLUE, rings=RINGS, reach=(1.32, 2.05)):
    """A ringed planet: the far half of the ring, the globe, then the near half."""
    noise = np.random.default_rng(seed).normal(size=(H, W)).astype(np.float32)
    x, y = (XX - cx) / r, (YY - cy) / r
    u, v = x * np.cos(tilt) + y * np.sin(tilt), -x * np.sin(tilt) + y * np.cos(tilt)
    l = np.array(light, np.float32) / np.linalg.norm(light)
    ring = ring_of(cx, cy, r, tilt, open_, light, seed, rings, reach)
    ring(img, False)
    rr = x * x + y * y
    disc = np.clip((1 - np.sqrt(rr)) * r * S + .5, 0, 1)
    z = np.sqrt(np.clip(1 - rr, 0, 1))
    lit = x * l[0] + y * l[1] + z * l[2]
    # Latitude bands, bent round the globe and ruffled a little
    lat = v * np.sqrt(1 - open_ ** 2) + z * open_
    wave = lat + .035 * fbm([u * 2.2 + 3, lat * 9, z * 2], seed + 2, 3)
    bands = fbm([wave * 5.5 + 9, wave * 0 + 1, wave * 0], seed + 3, 3, .6)
    value = .62 * lit + .17 * bands + .22
    steps(value, [.1, .3, .52, .76], inks, img, disc, noise, .035)
    ring(img, True)


def puffs(seeds, rng, levels, spread):
    """Cauliflower: every ball grows smaller balls on its lit skin."""
    out, now = [], [(x, y, 0.0, r) for x, y, r in seeds]
    for level in range(levels):
        out += now
        if level == levels - 1:
            break
        grown = []
        for x, y, z, r in now:
            for _ in range(spread):
                a, b = rng.uniform(0, 2 * np.pi), rng.uniform(.0, 1.25)
                q = r * rng.uniform(.3, .52)
                bx, by = x + r * .95 * np.sin(b + .3) * np.cos(a), y + r * .95 * np.sin(b + .3) * np.sin(a)
                grown.append((bx, by, z + r * .8 * np.cos(b), q))
        now = grown
    return out


def cloud(img, seeds, rng, light=(-.55, -.7, .45), inks=RUST, cuts=(.24, .44, .66, .92), fade=None, levels=4, spread=9, seed=5):
    """A cloud bank from balls, lit from one side and printed in a few flat rusts. `fade`: y where its foot sinks into black."""
    depth = np.full((H, W), -1e4, np.float32)
    normal = np.zeros((H, W, 3), np.float32)
    wx, wy = XX + 3 * fbm([XX / 13, YY / 13, XX * 0], seed + 60, 4, .6), YY + 3 * fbm([XX / 13, YY / 13, XX * 0 + 9], seed + 61, 4, .6)
    for x, y, z, r in puffs(seeds, rng, levels, spread):
        x0, x1 = max(0, int((x - r - 5) * S)), min(W, int((x + r + 5) * S))
        y0, y1 = max(0, int((y - r - 5) * S)), min(H, int((y + r + 5) * S))
        if x0 >= x1 or y0 >= y1:
            continue
        box = np.s_[y0:y1, x0:x1]
        dx, dy = (wx[box] - x) / r, (wy[box] - y) / r
        q = 1 - dx * dx - dy * dy
        h = z + r * np.sqrt(np.clip(q, 0, 1))
        win = (q > 0) & (h > depth[box])
        depth[box][win] = h[win]
        normal[box][win] = np.stack([dx, dy, np.sqrt(np.clip(q, 0, 1))], -1)[win]
    mask = depth > -1e3
    l = np.array(light) / np.linalg.norm(light)
    lit = normal @ l.astype(np.float32)
    # Creases between the balls are dark; the whole mass also turns away from the light
    filled = np.where(mask, depth, 0)
    broad = nd.gaussian_filter(filled, 14)
    crease = np.clip((filled - nd.gaussian_filter(filled, 5)) / 9, -1, .4)
    big = -(l[0] * nd.sobel(broad, 1) + l[1] * nd.sobel(broad, 0)) / 8 * S
    # Threads of dark run through it, so it reads as torn gas and not as stone
    veins = np.abs(fbm([wx / 34, wy / 34, filled / 60], seed + 62, 3, .55))
    value = .5 * lit + .45 * crease + .45 * np.clip(big, -1, 1) + .3 - .5 * np.clip(1 - veins / .16, 0, 1)
    if fade is not None:
        value = value - np.clip((YY - fade[0]) / (fade[1] - fade[0]), 0, 1) * 1.0
    noise = rng.normal(size=(H, W)).astype(np.float32)
    soft = nd.gaussian_filter(mask.astype(np.float32), .7)
    steps(nd.gaussian_filter(value, .8), cuts, inks, img, soft, noise, .035)
    return soft


def flagship(img, cx, cy, size, rng):
    """A star clipper whose one great sail is core.py's spade: billowing cloth in pale inks, battens, stays, a dark hull."""
    at = lambda *pts: [(cx + a * size, cy + b * size) for a, b in pts]
    line = lambda a, b, w: [(a[0], a[1] - w), (b[0], b[1] - w), (b[0], b[1] + w), (a[0], a[1] + w)]
    x, y = (XX - cx) / size, (YY - cy) / size
    hull = at((-.36, .6), (-.27, .625), (.3, .625), (.47, .54), (.36, .74), (.2, .79), (-.22, .79), (-.31, .73))
    for a, b in (((-.38, .22), (-.33, .62)), ((.38, .22), (.42, .57)), ((-.2, .3), (-.2, .63)), ((.2, .3), (.22, .63))):
        a, b = at(a, b)
        paint(img, shape([[(a[0] - .9, a[1]), (a[0] + .9, a[1]), (b[0] + .9, b[1]), (b[0] - .9, b[1])]]), '#E6B98A')
    paint(img, shape([at((-.012, .4), (.012, .4), (.012, .63), (-.012, .63))]), '#B9623A')
    sail = shape([at(*[(a, -b) for a, b in core.heart_points(.84, .09)]), at((0, .1), (-.17, .5), (.17, .5))])
    noise = rng.normal(size=(H, W)).astype(np.float32)
    # The cloth is blown towards us: lit upper left, folded between the battens
    bow = y + .22 * x * x
    fold = np.abs((bow * 7.5 + .3) % 1 - .5)
    value = .74 - 1.0 * np.clip(x + .06, -.3, .5) - .3 * y + .34 * (fold - .25) + .05 * fbm([XX / 40, YY / 90, XX * 0], 71, 3)
    steps(value, [.16, .34, .52], ['#8A4A33', '#C08A62', '#E2C49A', CREAM], img, sail, noise, .035)
    paint(img, sail * (fold < .018), '#6E2A1E')
    paint(img, sail * (np.abs(x) < .004), '#6E2A1E')
    paint(img, shape([hull]), '#3A1418')
    paint(img, shape([hull]) * (y < .665 - .1 * np.clip(x - .25, 0, 1)), '#BE4A23')
    paint(img, shape([line(*at((-.33, .682), (.4, .682)), 1.6)]), CREAM)
    paint(img, shape([('disc', cx + a * size, cy + .725 * size, 3) for a in (-.2, -.1, 0, .1, .2)]), SPARK)
    paint(img, shape([at((-.27, .56), (-.18, .56), (-.18, .63), (-.27, .63))]), '#8A2A1B')
    paint(img, shape([at((-.255, .58), (-.195, .58), (-.195, .6), (-.255, .6))]), SPARK)


def lighthouse(img, x, foot, h):
    """A pale tower with two rust bands, a gallery and a teal lamp; light from the left."""
    at = lambda *pts: [(x + a * h, foot - b * h) for a, b in pts]
    wide = lambda b: .105 - .045 * b
    tower = lambda b0, b1, a0=-1, a1=1: at((a0 * wide(b0), b0), (a1 * wide(b0), b0), (a1 * wide(b1), b1), (a0 * wide(b1), b1))
    paint(img, shape([tower(-.1, .78)]), CREAM)
    for b0, b1 in ((.12, .28), (.46, .62)):
        paint(img, shape([tower(b0, b1)]), '#BE4A23')
    paint(img, shape([tower(-.1, .78, .25, 1)]) * .72, '#3A1418')
    paint(img, shape([at((-.1, .78), (.1, .78), (.1, .805), (-.1, .805)), at((-.075, .81), (-.06, .81), (-.06, .86), (-.075, .86)),
                      at((.075, .81), (.06, .81), (.06, .86), (.075, .86))]), CREAM)
    paint(img, shape([at((-.045, .805), (.045, .805), (.045, .91), (-.045, .91))]), SPARK)
    paint(img, shape([at((-.006, .805), (.006, .805), (.006, .91), (-.006, .91))]), NIGHT)
    paint(img, shape([at((-.065, .91), (.065, .91), (.0, .99)), at((-.006, .98), (.006, .98), (.004, 1.06), (-.004, 1.06))]), '#BE4A23')
    paint(img, shape([at((-.016, .36), (.012, .36), (.012, .42), (-.016, .42)), at((-.012, .68), (.01, .68), (.01, .73), (-.012, .73))]), NIGHT)


def stack(img, x, top, foot, wide, seed):
    """A rock pillar with a flat head for a building to stand on."""
    t = np.clip((YY - top) / (foot - top), 0, 1)
    n = fbm([XX / 16, YY / 34, XX * 0], seed, 4, .55)
    half = wide * (.62 + .75 * t) + 5 * n
    mask = np.clip((half - np.abs(XX - x)) * S + .5, 0, 1) * (YY > top + 1.5 * n)
    side = (XX - x) / wide + .9 * fbm([XX / 9, YY / 40, XX * 0 + 4], seed + 1, 3) + .35 * t
    steps(-side, [-.15, .35, .75], ['#12090D', '#4A1516', '#8A3A28', '#D9A27A'], img, mask, n, .1)


def skiff(img, x, y, h, flip=1, sail=CREAM):
    at = lambda *pts: [(x + flip * a * h, y - b * h) for a, b in pts]
    paint(img, shape([at((-.42, .16), (.5, .2), (.34, 0), (-.3, 0))]), '#12090D')
    paint(img, shape([at((-.02, .24), (-.02, 1), (.46, .27))]), sail)
    paint(img, shape([at((-.06, .24), (-.06, .86), (-.36, .25))]), '#34589C')


def away_from_index(soft=40):
    dx, dy = np.clip(XX - 92, 0, None), np.clip(YY - 240, 0, None)
    return np.clip(np.hypot(dx, dy) / soft, 0, 1) ** 1.5


def corner(rank, suit_name, colour):
    """core.py's index, moved in from the edge line; the same step in all four suits."""
    return f'<g transform="translate(7 4)">{core.index(rank, suit_name, colour)}</g>'


def stencil(rank):
    """core.py's index and pips as a mask, drawn by Chrome."""
    w, h = 890, 1292
    marks = corner(rank, 'spades', '#ffffff') + (core.pips(rank, 'spades', '#ffffff') if rank.isdigit() else '')
    with tempfile.TemporaryDirectory() as tmp:
        page, png = Path(tmp) / 'm.html', Path(tmp) / 'm.png'
        page.write_text('<!doctype html><body style="margin:0;background:#000">'
                        + core.card(marks, '#000000').replace('<svg ', f'<svg style="display:block;width:{w}px;height:{h}px" ', 1))
        subprocess.run(['node', str(core.HERE / 'shot.mjs'), str(page), str(png)], check=True)
        return np.asarray(Image.open(png).convert('L').resize((W, H), Image.LANCZOS, box=(0, 0, w, h)), np.float32) / 255


def queen(img, rng, marks):
    sky(img, rng, away_from_index())
    giant(img, 322, 236, 148, -.62, .3, (-.55, -.5, .65), 21)
    for x, y, r in ((122, 300, 26), (446, 404, 30), (196, 56, 20), (64, 480, 18), (266, 170, 38)):
        sparkle(img, x, y, r)
    cloud(img, [(470, 470, 50), (430, 540, 62), (490, 580, 70), (380, 610, 55), (330, 660, 60), (440, 660, 80)], rng, fade=(640, 760))
    stack(img, 168, 556, 740, 34, 31)
    lighthouse(img, 168, 562, 190)
    cloud(img, [(20, 650, 52), (80, 690, 48), (150, 716, 40), (230, 712, 46), (300, 730, 50), (-10, 590, 34)], rng, fade=(690, 770), seed=8)
    skiff(img, 268, 652, 34)


def number(img, rng, marks, rank):
    """Calm: a far giant, a low cloud bank, and one skiff that sails a little further on every card."""
    clear = 1 - np.clip(nd.gaussian_filter(nd.maximum_filter(marks, 25), 8) * 2, 0, 1)
    sky(img, rng, away_from_index() * clear, 260, .55)
    giant(img, 62, 520, 26, -.62, .3, (-.55, -.5, .65), 21, ['#0C1226', '#14224A', '#223C70', '#3C5C92', '#6C8DB8'],
          ['#3A1A14', '#5A2A18', '#6E371F', '#7A4A30'])
    skiff(img, 40 + (rank - 2) * 52, 709, 22, sail='#B9AE98')
    cloud(img, [(20, 726, 26), (80, 736, 28), (150, 738, 28), (225, 740, 30), (300, 738, 28), (370, 739, 29), (440, 736, 28), (492, 726, 28)],
          np.random.default_rng(3), inks=['#12090D', '#260E10', '#45180F', '#602612', '#74381F'], fade=(700, 790))


def tilted(x, y, h, turn):
    """Points in heights of the thing itself, leaned over by `turn`, to card units."""
    c, k = np.cos(turn), np.sin(turn)
    return lambda *pts: [(x + h * (a * c + b * k), y + h * (a * k - b * c)) for a, b in pts]


def jack(img, rng, marks):
    sky(img, rng, away_from_index())
    giant(img, 372, 150, 84, -.4, .24, (-.55, -.5, .65), 45, SAND, BLUES)
    for x, y, r in ((140, 62, 22), (66, 330, 24), (456, 330, 26), (120, 470, 18)):
        sparkle(img, x, y, r)
    cloud(img, [(490, 560, 56), (440, 620, 50), (500, 660, 60)], rng, fade=(640, 760))
    # The skiff heels over on the cloud top, her sailor leaning out against the wind
    at = tilted(262, 640, 430, .16)
    noise = rng.normal(size=(H, W)).astype(np.float32)
    bend = lambda a, b, bulge, n=14: [(a[0] + (b[0] - a[0]) * t + bulge * np.sin(np.pi * t), a[1] + (b[1] - a[1]) * t) for t in np.linspace(0, 1, n)]
    main_sail = at(*bend((.02, .98), (.47, .19), .05), *bend((.47, .19), (.02, .15), 0, 2))
    jib = at(*bend((-.02, .88), (-.36, .13), -.035), *bend((-.36, .13), (-.03, .17), 0, 2))
    lit = (XX - 262) / 260 + .05 * fbm([XX / 40, YY / 90, XX * 0], 71, 3)
    steps(.62 - .75 * lit, [.12, .3, .56], BLUE[1:4] + ['#7198CB'], img, shape([main_sail]), noise, .035)
    steps(.5 - lit, [.35, .62], ['#C08A62', '#E2C49A', CREAM], img, shape([jib]), noise, .035)
    for b in (.36, .54, .72):
        paint(img, shape([at((.02, b), (.02, b + .005), (.6, b - .035), (.6, b - .04))]) * shape([main_sail]), BLUE[0])
    ex, ey = at((.155, .43))[0]
    paint(img, shape([[(ex + 74 * a, ey - 74 * b) for a, b in core.heart_points(.84, .09)],
                      [(ex, ey + 7), (ex - 13, ey + 37), (ex + 13, ey + 37)]]), CREAM)
    paint(img, shape([at((-.012, .06), (.008, .06), (.008, 1.02), (-.006, 1.02))]), '#B9623A')
    hull = at((-.42, .13), (-.2, .095), (.2, .095), (.46, .125), (.36, -.03), (.2, -.07), (-.24, -.07), (-.35, .0))
    paint(img, shape([hull]), '#4A1516')
    paint(img, shape([hull]) * shape([at((-.5, .2), (.6, .2), (.6, .035), (-.5, .035))]), '#BE4A23')
    paint(img, shape([hull]) * shape([at((-.5, .045), (.6, .045), (.6, .03), (-.5, .03))]), CREAM)
    # The sailor: suit, round helmet, one arm to the sheet
    x, y = at((.27, .2))[0]
    paint(img, shape([at((.2, .1), (.32, .1), (.355, .2), (.3, .25), (.24, .22)), at((.27, .225), (.29, .2), (.14, .17), (.13, .19))]), CREAM)
    paint(img, shape([at((.27, .1), (.32, .1), (.355, .2), (.32, .235))]), '#C08A62')
    hx, hy = at((.305, .29))[0]
    paint(img, shape([('disc', hx, hy, 24)]), CREAM)
    paint(img, shape([('disc', hx - 6, hy + 1, 16)]), '#0D1530')
    paint(img, shape([('disc', hx - 11, hy - 5, 4)]), SPARK)
    cloud(img, [(10, 650, 46), (70, 690, 44), (140, 706, 42), (210, 700, 40), (280, 706, 42), (350, 712, 44), (420, 700, 44), (480, 700, 50)],
          rng, fade=(690, 770), seed=8)


def king(img, rng, marks):
    sky(img, rng, away_from_index())
    giant(img, 420, 130, 250, -.42, .2, (-.7, -.35, .6), 52, reach=(1.2, 1.52))
    for x, y, r in ((150, 60, 22), (60, 440, 24), (330, 90, 34), (462, 470, 24)):
        sparkle(img, x, y, r)
    cloud(img, [(20, 600, 46), (480, 590, 52), (60, 660, 60), (450, 660, 66)], rng, fade=(640, 760))
    noise = rng.normal(size=(H, W)).astype(np.float32)
    cx, base = 246, 640
    side = (XX - cx) / 130
    # The telescope looks up at the giant out of the slit
    at = tilted(cx + 6, 470, 250, .62)
    tube = shape([at((-.1, .1), (.1, .1), (.1, .78), (-.1, .78)), at((-.125, .78), (.125, .78), (.125, .9), (-.125, .9))])
    # The dome, in ribs
    dome = shape([('disc', cx, 500, 118)]) * (YY < 502)
    round_ = .78 - .5 * np.sin(np.clip(side * 1.1, -1.5, 1.5)) - .3 * np.clip((YY - 390) / 110, 0, 1)
    steps(round_, [.2, .42, .62], ['#6E2A1E', '#B9794F', '#E2C49A', CREAM], img, dome, noise, .035)
    for k in (-.8, -.5, .52, .82):
        rib = np.abs(XX - cx - k * np.sqrt(np.clip(118 ** 2 - (YY - 500) ** 2, 0, None))) < 1.1
        paint(img, dome * rib, '#6E2A1E')
    slit = dome * (np.abs(XX - cx - 30 - .24 * (500 - YY)) < 27)
    paint(img, slit, '#0D1530')
    steps(.6 - (XX - cx - 60 + .72 * (YY - 400)) / 60, [.2, .6], ['#4A1516', '#8A2A1B', '#DE7A3E'], img, tube * ((YY < 440) | (slit > .5)), noise, .04)
    paint(img, shape([at((-.125, .78), (.125, .78), (.125, .8), (-.125, .8)), at((-.1, .5), (.1, .5), (.1, .53), (-.1, .53))]), CREAM)
    paint(img, shape([at((-.105, .885), (.105, .885), (.105, .905), (-.105, .905))]), SPARK)
    # The drum, and round its top the crown
    drum = shape([[(cx - 122, 520), (cx + 122, 520), (cx + 122, base + 30), (cx - 122, base + 30)]])
    steps(.62 - .5 * side, [.2, .5, .82], ['#4A1516', '#8A4A33', '#D9A97C', CREAM], img, drum, noise, .035)
    for k in range(-3, 4):
        x, w = cx + 122 * np.sin(k * .42), 13 * np.cos(k * .42)
        paint(img, shape([[(x - w, 640), (x - w, 580), (x, 562), (x + w, 580), (x + w, 640)]]), '#0D1530')
        paint(img, shape([[(x - w * .5, 640), (x - w * .5, 588), (x, 576), (x + w * .5, 588), (x + w * .5, 640)]]), SPARK if k % 2 else '#34589C')
    points = []
    for k in range(7):
        a = -136 + 272 * k / 6
        points += [(cx + a, 462 if k % 2 == 0 else 474)]
        if k < 6:
            points += [(cx + a + 272 / 12, 508)]
    crown = shape([points + [(cx + 128, 542), (cx - 128, 542)]])
    paint(img, crown, '#BE4A23')
    paint(img, crown * (side > .45 + .05 * noise), '#7A2618')
    paint(img, crown * (np.abs(YY - 526) < 2.2), CREAM)
    paint(img, shape([('disc', cx - 136 + 272 * k / 6, 460 if k % 2 == 0 else 472, 6.5) for k in range(7)]), CREAM)
    cloud(img, [(20, 690, 44), (90, 696, 46), (160, 700, 42), (236, 704, 40), (310, 700, 44), (380, 694, 46), (450, 700, 46), (496, 690, 40)],
          rng, fade=(690, 770), seed=8)


def trump(img, rng, marks):
    """The suit itself as a ringed giant, in gold."""
    sky(img, rng, np.ones((H, W)), 260, .7)
    for x, y, r in ((74, 84, 24), (438, 150, 20), (62, 610, 18)):
        sparkle(img, x, y, r)
    ring = ring_of(250, 392, 150, -.36, .2, (0, 0, 1), 61, BLUES, (1.34, 1.6), shade=False)
    ring(img, False)
    size, cy, noise = 430, 363, rng.normal(size=(H, W)).astype(np.float32)
    face = lambda k: shape([[(250 + a * k, cy - b * k) for a, b in core.heart_points(.84, .09)],
                            [(250, cy + .1 * k), (250 - .17 * k, cy + .5 * k), (250 + .17 * k, cy + .5 * k)]])
    x, y = (XX - 250) / 200, (YY - cy) / 215
    bands = fbm([(y + .36 * x + .1 * x * x) * 3.2 + 9, XX * 0 + 1, XX * 0], 24, 3, .6)
    steps(.62 - .42 * x - .2 * y + .2 * bands, [.12, .3, .86], ['#6E4A18', '#A87A22', core.GOLD, '#E2BC62'], img, face(size), noise, .035)
    ring(img, True)


def ace(img, rng, marks):
    sky(img, rng, away_from_index())
    giant(img, 392, 218, 205, -.27, .17, (-.6, -.55, .6), 33)
    for x, y, r in ((74, 350, 26), (452, 470, 28), (172, 62, 22), (330, 120, 36)):
        sparkle(img, x, y, r)
    flagship(img, 276, 402, 350, rng)
    cloud(img, [(20, 660, 50), (90, 700, 44), (160, 712, 38), (230, 716, 36), (300, 722, 36), (370, 712, 40), (430, 690, 50), (484, 650, 56)],
          rng, fade=(690, 770), seed=8)
    skiff(img, 74, 612, 40)


def finish(img, marks, rng):
    """Print wear on the inks only (black stays clean), then the edge line, index and pips in flat ink."""
    light = np.clip(img.max(2) / 255 * 1.6 - .25, 0, 1)
    img *= (1 - .09 * light * np.clip(nd.gaussian_filter(rng.normal(size=(H, W)), 1.2) * 3, -1.5, 1.5))[..., None]
    # Dust on the print, as on an old sheet
    dust = [('disc', rng.uniform(100, 490), rng.uniform(20, 700), rng.uniform(.5, 1.1)) for _ in range(110)]
    paint(img, shape(dust) * light * .8, CREAM)
    paint(img, light * (nd.gaussian_filter(rng.random((H, W)), 1.1) > .715), NIGHT)
    edge = np.minimum(np.minimum(XX, core.W - .5 - XX), np.minimum(YY, core.H - .5 - YY))
    paint(img, edge < 4, NIGHT)
    paint(img, (edge >= 4) & (edge < 8), EDGE)
    paint(img, marks, CREAM)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).resize((core.W, core.H), Image.LANCZOS)


def save(card, path, limit):
    for quality in range(90, 38, -2):
        buf = io.BytesIO()
        card.save(buf, 'JPEG', quality=quality, subsampling=2, optimize=True, progressive=True)
        if buf.tell() <= limit:
            path.write_bytes(buf.getvalue())
            print(path.name, f'q{quality}', buf.tell(), flush=True)
            return
    raise ValueError(f'{path.name} does not fit in {limit} bytes')


DECK = [*core.RANKS, 'trump']


def build(name):
    rng = np.random.default_rng(500 + DECK.index(name))
    marks = np.zeros((H, W), np.float32) if name == 'trump' else stencil(name)
    img = np.ones((H, W, 3), np.float32) * rgb(NIGHT)
    if name.isdigit():
        number(img, rng, marks, int(name))
    else:
        globals()[name](img, rng, marks)
    save(finish(img, marks, rng), OUT / 'full' / f'{name}_of_spades.jpg', LIMITS.get(name, 24_000))


def main(names):
    with ProcessPoolExecutor(4) as pool:
        list(pool.map(build, names or DECK))


if __name__ == '__main__':
    main(sys.argv[1:])
