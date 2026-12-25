"""Dark design 3, "Lone observer": every suit is a world, screen-printed in its own five inks, seen by one tiny figure.
Raster (numpy, scipy, Pillow), drawn at twice the card size; index and pips are core.py's shapes, put on last.
`python3 dark_3.py`: all diamonds, their trump card and the deck's back, with a contact sheet. Card names after it
(`queen back`) build only those; `samples` builds the first three samples of the design."""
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
NIGHT, CREAM, RED = '#07080D', '#F2E6C9', '#E8442E'
EDGE = '#5A6072'

# Inks lie in the order the marbling runs through them; the shares say how much of the world each one covers.
WORLDS = {
    'hearts': dict(inks=['#4A2A56', '#A82A34', '#EC4F38', '#F6A184', '#F5E2C8', '#2E8C8A'], share=[.13, .2, .28, .16, .11, .12]),
    'diamonds': dict(inks=['#5A2418', '#B8451F', '#E9824A', '#F3DDBD', '#4FA79B', '#24506A'], share=[.14, .26, .26, .14, .12, .08]),
    'clubs': dict(inks=['#17425A', '#1F8480', '#7CC4AE', '#F1E6C8', '#D9603A', '#7A2B34'], share=[.18, .29, .22, .15, .1, .06]),
    'spades': dict(inks=['#25285C', '#3E5DA6', '#8DB2D8', '#F1E9D6', '#C65A44', '#4B2F5E'], share=[.22, .3, .22, .14, .06, .06]),
}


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


def marble(p, seed, flow, octaves=4):
    """Noise carried along by noise: the swirls."""
    a = [fbm(p, seed + 1 + i, 3) for i in range(3)]
    b = [fbm([c + 1.1 * w for c, w in zip(p, a)], seed + 4 + i, 2) for i in range(3)]
    return fbm([c + flow * w for c, w in zip(p, b)], seed, octaves, .45)


def posterise(field, where, world):
    """Which ink goes where (no confetti), and the dark line some borders get."""
    fine = world is not WORLDS['diamonds']      # the deck's cards must stay small in bytes: larger areas of ink
    field = nd.gaussian_filter(field, 2 if fine else 3.6)
    cuts = np.quantile(field[where], np.cumsum(world['share'])[:-1])
    labels = nd.median_filter(np.digitize(field, cuts).astype(np.uint8), 7 if fine else 11)
    return labels, labels != nd.minimum_filter(labels, 3)


def lay(img, labels, edge, mask, world, line):
    for i, ink in enumerate(world['inks']):
        paint(img, mask * nd.gaussian_filter((labels == i).astype(np.float32), .5), ink)
    paint(img, mask * edge * .75, line)


def planet(img, suit, cx, cy, r, light, seed, scale=1.7, band=2.2, tilt=-.45, flow=1.5, shade=.02, storms=(), rim_ink=3, inks=None):
    """storms = (x, y, size, turn) in planet radii: places where the marbling winds up."""
    world, night = dict(WORLDS[suit], inks=inks) if inks else WORLDS[suit], NIGHT
    x, y = (XX - cx) / r, (YY - cy) / r
    rr = x * x + y * y
    disc = np.clip((1 - np.sqrt(rr)) * r * S + .5, 0, 1)
    z = np.sqrt(np.clip(1 - rr, 0, 1))
    u, v = x * np.cos(tilt) - y * np.sin(tilt), x * np.sin(tilt) + y * np.cos(tilt)
    for su, sv, size, turn in storms:
        a = turn * np.exp(-np.hypot((u - su) / 1.5, v - sv) / size)
        du, dv = u - su, (v - sv) * 1.5
        u, v = su + du * np.cos(a) - dv * np.sin(a), sv + (du * np.sin(a) + dv * np.cos(a)) / 1.5
    p = [u * scale + 5, v * scale * band + 9, z * scale + 3]
    field = marble(p, seed, flow, 3) + .5 * np.sin(v * 6 + 1)
    l = np.array(light, np.float32) / np.linalg.norm(light)
    lit = x * l[0] + y * l[1] + z * l[2] + .2 * fbm([c * 1.2 for c in p], seed + 20, 5, .62)
    labels, edge = posterise(field, (rr < 1) & (lit > shade), world)
    lay(img, labels, edge, disc, world, night)
    # The night side has a torn edge; just inside it single ridges still catch light
    dark = np.clip((shade - lit) * 60 + .5, 0, 1)
    paint(img, disc * dark, night)
    ridge = 1 - np.abs(fbm([c * 2.6 for c in p], seed + 30, 4, .6))
    fall = np.clip((shade - lit) / .4, 0, 1)
    paint(img, disc * (dark > .5) * (ridge > .955 + .04 * fall) * (fall < .95), world['inks'][1 if suit in core.RED_SUITS else 2])
    rim = np.clip(1.6 - np.abs((1 - np.sqrt(rr)) * r - 1.5), 0, 1) * (lit > shade - .05)
    paint(img, rim * (lit > .3) * .8, world['inks'][rim_ink])
    return disc


def sky(img, rng, keep, way, tints, density=1.0, dim=1.0, step=5.2):
    """Stippled dots on a loose grid. way = (x, y, angle, width) of the Milky Way; keep = 0..1, where dots may be."""
    draw_at = []
    x0, y0, angle, width = way
    clump = fbm([XX[::8, ::8] / 60, YY[::8, ::8] / 60, XX[::8, ::8] * 0 + 2], 77, 3)
    for gx in np.arange(0, core.W, step):
        for gy in np.arange(0, core.H, step):
            x, y = gx + rng.uniform(0, step), gy + rng.uniform(0, step)
            if x >= core.W or y >= core.H:
                continue
            off = (x - x0) * np.sin(angle) - (y - y0) * np.cos(angle)
            c = clump[int(y * S) // 8, int(x * S) // 8]
            m = np.exp(-((off + 14 * c) / width) ** 2) * np.clip(.75 + .6 * c, 0, 1.2)
            if rng.random() > (.24 + 1.0 * m) * density * keep[int(y * S), int(x * S)]:
                continue
            big = rng.random()
            r = .55 + .3 * rng.random() + (.55 if big > .93 else 0) + (.6 if big > .988 else 0)
            glow = (.3 + .35 * rng.random() + .3 * m + (.35 if big > .93 else 0)) * dim
            tint = tints[rng.integers(len(tints))] if rng.random() < .12 + .45 * m else CREAM
            draw_at.append((x, y, r, min(glow, 1), tint))
    k = 2
    for tint in {d[4] for d in draw_at}:
        layer = Image.new('L', (W * k, H * k))
        d = ImageDraw.Draw(layer)
        for x, y, r, glow, t in draw_at:
            if t == tint:
                d.ellipse([(x - r) * S * k, (y - r) * S * k, (x + r) * S * k, (y + r) * S * k], fill=int(255 * glow))
        paint(img, np.asarray(layer.resize((W, H), Image.BOX), np.float32) / 255, tint)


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


def sparkle(img, x, y, r, colour=CREAM):
    w = r * .09
    paint(img, shape([[(x, y - r), (x + w, y - w), (x + r * .7, y), (x + w, y + w), (x, y + r), (x - w, y + w), (x - r * .7, y), (x - w, y - w)]]), colour)


def moon(img, x, y, r, a, b, seed, shaded=True):
    n = fbm([(XX - x) / r * 1.4 + 3, (YY - y) / r * 1.4 + 8, XX * 0 + seed], seed, 3)
    disc = shape([('disc', x, y, r)])
    paint(img, disc, a)
    paint(img, disc * (n > .15), b)
    if shaded and r > 20:      # smaller ones are plain dots of ink
        u, v = (XX - x) / r, (YY - y) / r
        lit = np.sqrt(np.clip(1 - u * u - v * v, 0, 1)) * .55 - u * .6 - v * .55 + .1 * n
        paint(img, disc * (lit < -.12), NIGHT)


def ground(img, suit, top, seed, bright, stretch=1.0):
    """A plain running away to the horizon in the world's inks, pale around `bright`, where the figure stands."""
    world = WORLDS[suit]
    line = top + 2.5 * fbm([XX[0] / 45, XX[0] * 0 + 4, XX[0] * 0], seed, 3)
    t = (YY - line) / (core.H - top)
    depth = 1 / (np.clip(t, 0, 1) ** 1.2 + .16)
    p = [(XX - 250) * depth / 260 * stretch, depth * 1.7, XX * 0 + 6]
    mask = np.clip((YY - line) * S + .5, 0, 1)
    field = marble(p, seed, .55, 3)
    pale = np.exp(-((XX - bright[0]) / 95) ** 2 - ((YY - bright[1]) / 34) ** 2)
    cut = np.quantile(field[mask > .5], sum(world['share'][:3]) + .06)
    labels, edge = posterise(field + pale * .85 * (cut - field), mask > .5, world)
    lay(img, labels, edge * (t > .12), mask, world, NIGHT)
    return line


def rock(img, heights, seed, ink):
    """Black foreground rock. heights = [(x, y), ...] of its outline; its ridges are lines of one ink."""
    xs, ys = zip(*heights)
    n = fbm([XX[0] / 26, XX[0] * 0, XX[0] * 0 + 1], seed, 4, .6)
    top = np.interp(XX[0], xs, ys) - 5 * n
    paint(img, np.clip((YY - top) * S + .5, 0, 1), NIGHT)
    below = YY - top
    f = fbm([XX / 42 + below / 90, below / 17 + XX / 120, XX * 0 + 3], seed + 1, 4, .55)
    ridge = np.abs(f) < .05 * np.clip(1.25 - below / 95, .15, 1)
    paint(img, nd.gaussian_filter(((below > 2.5) & ridge).astype(np.float32), .5), ink)
    return lambda x: float(np.interp(x, XX[0], top))


def walker(img, x, foot, h, rim, cloak=True, flip=1):
    """A suited explorer, `h` tall: round helmet, long cloak or a pack, and a staff with a pennant."""
    at = lambda *pts: [(x + flip * a * h, foot - b * h) for a, b in pts]
    body = [('disc', x, foot - .885 * h, .115 * h), at((-.05, .8), (.05, .8), (.15, .72), (.15, .4), (-.15, .4), (-.15, .72)),
            at((-.13, .45), (-.01, .45), (-.03, 0), (-.13, 0)), at((.01, .45), (.13, .45), (.15, 0), (.05, 0)),
            at((.1, .73), (.16, .68), (.3, .56), (.27, .5), (.12, .57))]
    if cloak:
        body.append(at((-.08, .8), (.08, .8), (.17, .66), (.2, .3), (.24, .03), (.05, 0), (-.2, .02), (-.42, .06), (-.29, .3), (-.18, .66)))
    else:
        body.append(at((-.12, .78), (-.27, .76), (-.27, .44), (-.12, .42)))
    staff = [at((.272, 0), (.302, 0), (.302, 1.22), (.272, 1.22))]
    paint(img, shape(body + staff), NIGHT)
    paint(img, shape([at((.3, 1.22), (.3, 1.04), (.62, 1.1))]), rim)
    # light on the helmet and one shoulder
    a = shape([('disc', x, foot - .885 * h, .115 * h)]) * (1 - shape([('disc', x - flip * .018 * h, foot - .878 * h, .115 * h)]))
    paint(img, a, rim)


def away_from_index(soft=46):
    dx, dy = np.clip(XX - 92, 0, None), np.clip(YY - 238, 0, None)
    return np.clip(np.hypot(dx, dy) / soft, 0, 1) ** 1.5


def corner(rank, suit_name, colour):
    """core.py's index, moved in from the edge line; the same step in all four suits."""
    return f'<g transform="translate(7 4)">{core.index(rank, suit_name, colour)}</g>'


def stencils(cards):
    """core.py's index and pips as masks, drawn by Chrome (white on black)."""
    w, h, out = 890, 1292, {}
    for batch in (cards[i:i + 8] for i in range(0, len(cards), 8)):      # Chrome's pictures end at 16384 px
        parts = [core.card(corner(rank, suit, '#ffffff') + (core.pips(rank, suit, '#ffffff') if rank.isdigit() else ''), '#000000')
                 .replace('<svg ', f'<svg style="display:block;width:{w}px;height:{h}px" ', 1) for rank, suit in batch]
        with tempfile.TemporaryDirectory() as tmp:
            page, png = Path(tmp) / 'm.html', Path(tmp) / 'm.png'
            page.write_text('<!doctype html><body style="margin:0;background:#000">' + ''.join(parts))
            subprocess.run(['node', str(core.HERE / 'shot.mjs'), str(page), str(png)], check=True)
            sheet = Image.open(png).convert('L')
        for i, key in enumerate(batch):
            out[key] = np.asarray(sheet.resize((W, H), Image.LANCZOS, box=(0, i * h, w, (i + 1) * h)), np.float32) / 255
    return out


def blank():
    return np.ones((H, W, 3), np.float32) * rgb(NIGHT)


def queen_of_hearts(rng, marks):
    img, w = blank(), WORLDS['hearts']['inks']
    sky(img, rng, away_from_index(), (250, 380, -.72, 46), [w[2], w[3], w[5]])
    sparkle(img, 132, 330, 15)
    planet(img, 'hearts', 352, 236, 200, (-.62, -.5, .42), 11, storms=[(-.2, .22, .3, 5)])
    moon(img, 92, 452, 15, w[3], w[1], 5)
    moon(img, 168, 508, 5, w[5], w[4], 6)
    ground(img, 'hearts', 556, 41, (384, 612))
    top = rock(img, [(0, 640), (60, 652), (150, 690), (250, 700), (330, 668), (390, 650), (440, 655), (500, 625)], 52, w[1])
    walker(img, 384, top(384) + 2, 74, CREAM, flip=-1)
    return img


def seven_of_spades(rng, marks):
    img = blank()
    clear = 1 - np.clip(nd.gaussian_filter(nd.maximum_filter(marks, 25), 8) * 2, 0, 1)
    sky(img, rng, away_from_index() * clear, (290, 400, -.95, 50), ['#8DB2D8'], density=.55, dim=.5)
    planet(img, 'spades', 290, 1040, 346, (-.2, -.9, .5), 23, inks=['#12142C', '#1C2A4C', '#2A3C5C', '#3A4A66', '#2E2036', '#1A1630'])
    return img


def ace_of_clubs(rng, marks):
    img, w = blank(), WORLDS['clubs']['inks']
    sky(img, rng, away_from_index(), (300, 190, -.5, 48), [w[2], w[1], w[4]])
    sparkle(img, 214, 84, 17)
    moon(img, 402, 118, 34, w[3], w[4], 8)
    moon(img, 318, 208, 9, w[2], w[1], 9)
    planet(img, 'clubs', 268, 590, 322, (-.35, -.75, .55), 31, tilt=.35, storms=[(.3, -.35, .26, -6), (-.55, .1, .16, 5)])
    top = rock(img, [(0, 690), (110, 672), (190, 640), (236, 612), (262, 610), (300, 640), (380, 676), (500, 650)], 63, w[1])
    walker(img, 248, top(248) + 2, 58, CREAM, cloak=False)
    return img


SAMPLES = {('queen', 'hearts'): queen_of_hearts, ('7', 'spades'): seven_of_spades, ('ace', 'clubs'): ace_of_clubs}


# --- the diamonds: a desert world, its people and their things in the same inks ---

BROWN, RUST, APRICOT, SAND, TEAL, SEA = WORLDS['diamonds']['inks']


def curve(points, n=10):
    """A closed smooth outline through the points; a point with a third value is a corner."""
    p = np.array([q[:2] for q in points], float)
    t = (np.roll(p, -1, 0) - np.roll(p, 1, 0)) / 2
    for i, q in enumerate(points):
        if len(q) > 2:
            t[i] = 0
    out = []
    for i in range(len(p)):
        j = (i + 1) % len(p)
        for u in np.linspace(0, 1, n, endpoint=False):
            out.append((2 * u**3 - 3 * u**2 + 1) * p[i] + (u**3 - 2 * u**2 + u) * t[i] + (3 * u**2 - 2 * u**3) * p[j] + (u**3 - u**2) * t[j])
    return [tuple(q) for q in out]


def limb(a, b, wa, wb):
    """A sleeve or trouser leg: a tapering bar with round ends."""
    a, b = np.array(a, float), np.array(b, float)
    n = (b - a)[::-1] * (1, -1) / np.linalg.norm(b - a)
    return [('disc', *a, wa), ('disc', *b, wb), [tuple(a + n * wa), tuple(b + n * wb), tuple(b - n * wb), tuple(a - n * wa)]]


def oval(cx, cy, rx, ry, turn=0, start=0, end=360, n=60):
    a = np.radians(np.linspace(start, end, n))
    c, d = np.cos(np.radians(turn)), np.sin(np.radians(turn))
    x, y = rx * np.cos(a), ry * np.sin(a)
    return list(zip(cx + x * c - y * d, cy + x * d + y * c))


def turned(polys, cx, cy, angle, k=1.0):
    """Polygons drawn around 0, 0 put at cx, cy."""
    c, d = k * np.cos(np.radians(angle)), k * np.sin(np.radians(angle))
    put = lambda x, y: (cx + x * c - y * d, cy + x * d + y * c)
    return [('disc', *put(p[1], p[2]), p[3] * k) if p[0] == 'disc' else [put(x, y) for x, y in p] for p in polys]


def moved(mask, dx, dy):
    out = np.zeros_like(mask)
    dx, dy = int(dx * S), int(dy * S)
    out[max(dy, 0):H + min(dy, 0), max(dx, 0):W + min(dx, 0)] = mask[max(-dy, 0):H + min(-dy, 0), max(-dx, 0):W + min(-dx, 0)]
    return out


ROUND = np.hypot(*np.mgrid[-5:6, -5:6]) <= 5.2


def cel(img, polys, base, shade=None, light=(-9, -7), line=NIGHT):
    """One part of a figure: dark outline, flat ink, a flat second ink on the side away from the light."""
    m = shape(polys)
    if line:
        paint(img, nd.grey_dilation(m, footprint=ROUND), line)
    paint(img, m, base)
    if shade:
        paint(img, m * (1 - moved(m, *light)), shade)
    return m


def strokes(img, lines, ink, width=2.4, within=1):
    """Folds and seams: each a smooth line through its points, thick in the middle and thin at the ends."""
    polys = []
    for pts in lines:
        p = np.array(pts, float)
        u = np.linspace(0, len(p) - 1, 24)
        q = np.stack([nd.map_coordinates(p[:, i], [u], order=min(2, len(p) - 1), mode='nearest') for i in (0, 1)], 1)
        q[0], q[-1] = p[0], p[-1]
        d = np.gradient(q, axis=0)
        n = d[:, ::-1] * (1, -1) / np.maximum(np.linalg.norm(d, axis=1), 1e-6)[:, None]
        w = (width / 2 * np.sin(np.linspace(.12, np.pi - .12, 24)))[:, None]
        polys.append([tuple(a) for a in np.concatenate([q + n * w, (q - n * w)[::-1]])])
    paint(img, shape(polys) * within, ink)


def visor(img, polys, seed):
    """The world, mirrored small in a helmet."""
    m = shape(polys)
    paint(img, nd.grey_dilation(m, footprint=ROUND), NIGHT)
    f = fbm([XX / 34 + YY / 60, YY / 15 + 3, XX * 0 + seed], seed, 2)
    paint(img, m, SEA)
    paint(img, m * (f > -.12), TEAL)
    paint(img, m * (f > .42), SAND)
    paint(img, m * (1 - moved(m, 5, 5)), NIGHT)


def rhomb(x, y, h):
    return [(x, y - h / 2), (x + .36 * h, y), (x, y + h / 2), (x - .36 * h, y)]


def heaven(img, rng, way, density=.8):
    sky(img, rng, away_from_index(), way, [APRICOT, RUST, TEAL], density=density, step=7)


def jack_of_diamonds(rng, marks):
    """The scout: flat out over the plain on a skimmer."""
    img = blank()
    heaven(img, rng, (300, 260, -.35, 50))
    planet(img, 'diamonds', 402, 122, 74, (-.6, -.5, .45), 81, scale=1.2, storms=[(.1, .1, .25, 4)])
    ground(img, 'diamonds', 478, 45, (250, 560))
    paint(img, shape([oval(275, 640, 185, 15, -3)]), NIGHT)
    rock(img, [(0, 676), (120, 706), (300, 716), (420, 700), (500, 668)], 12, RUST)
    at = lambda *polys: turned(polys, 262, 500, -15, 1.12)
    # dust and drive flames, all flat
    cel(img, at(curve([(-165, -8), (-250, -22, 1), (-196, 2), (-275, 14, 1), (-196, 20), (-240, 40, 1), (-160, 28)])), APRICOT)
    paint(img, shape(at(curve([(-165, 0), (-215, 8, 1), (-165, 20)]))), SAND)
    # scarf, far leg and tail fin behind the hull
    cel(img, at(curve([(20, -168), (-40, -196), (-100, -176), (-168, -214, 1), (-150, -176), (-178, -150, 1), (-100, -146), (-40, -160), (18, -140)])), RED, '#8E2A20', (0, -9))
    cel(img, at([(-172, -14), (-212, -104), (-150, -98), (-92, -24)]), RUST, BROWN)
    # skids
    cel(img, at(*limb((-120, 66), (120, 62), 9, 7)), SAND, APRICOT, (0, -6))
    cel(img, at([(-80, 30), (-62, 30), (-78, 62), (-96, 62)], [(70, 30), (88, 30), (84, 60), (66, 60)]), BROWN)
    hull = cel(img, at(curve([(-178, 4), (-140, -30), (-40, -34), (60, -36), (150, -26), (222, 8, 1), (150, 34), (-60, 46), (-168, 36)])), TEAL, SEA, (-3, -17))
    paint(img, shape(at([(-190, 2), (190, -6), (200, 4), (-190, 13)])) * hull, SAND)
    paint(img, shape(at(rhomb(-118, 8, 50))) * hull, RED)
    # rider: pack, legs, body, arm, helmet
    cel(img, at(curve([(-92, -128), (-40, -166), (-14, -124), (-62, -74)])), RUST, BROWN)
    cel(img, at(*limb((-44, -58), (34, -66), 25, 20), *limb((34, -66), (-6, -26), 19, 14)), SAND, APRICOT)
    cel(img, at(curve([(-70, -62), (-52, -110), (-4, -158), (40, -150), (36, -112), (-8, -44), (-50, -36)])), SAND, APRICOT)
    cel(img, at(curve([(-26, -30), (-10, -50), (12, -34), (34, -18), (30, -6), (-24, -10)])), RUST, BROWN, (0, -6))
    cel(img, at([(-66, -84), (12, -62), (6, -46), (-72, -68)]), RUST)
    cel(img, at([(96, -34), (112, -88), (122, -88), (112, -32)], [(134, -30), (118, -96), (128, -100), (168, -28)]), BROWN)
    cel(img, at(*limb((16, -132), (62, -92), 19, 15), *limb((62, -92), (112, -92), 14, 11)), SAND, APRICOT)
    cel(img, at(*limb((108, -92), (118, -92), 13, 12)), RUST)
    cel(img, at(('disc', 52, -186, 46)), SAND, APRICOT)
    visor(img, at(curve([(50, -214), (86, -212), (96, -186), (82, -162), (50, -164), (40, -190)])), 4)
    return img


def queen_of_diamonds(rng, marks):
    """The sovereign: a dark cloak and a fan collar before the whole face of the world."""
    img = blank()
    heaven(img, rng, (120, 300, -.7, 60))
    planet(img, 'diamonds', 318, 412, 262, (-.5, -.6, .62), 81, scale=1.9, storms=[(-.45, .1, .2, 5), (.62, -.2, .16, -5)])
    rock(img, [(0, 650), (120, 668), (250, 690), (400, 676), (500, 640)], 12, RUST)
    x, y = 318, 262
    # fan collar
    fan = []
    for i in range(9):
        a = np.radians(180 + 22.5 * i)
        fan.append((x + 128 * np.cos(a), y + 30 + 128 * np.sin(a), 1))
        if i < 8:
            a += np.radians(11.25)
            fan.append((x + 104 * np.cos(a), y + 30 + 104 * np.sin(a), 1))
    fan += [(x + 50, y + 90, 1), (x - 50, y + 90, 1)]
    m = cel(img, [curve(fan)], SAND)
    paint(img, m * shape([('disc', x, y + 30, 94)]), RED)
    paint(img, m * shape([('disc', x, y + 30, 80)]), NIGHT)
    ribs = [[(x + 50 * np.cos(a), y + 30 + 50 * np.sin(a)), (x + 122 * np.cos(a), y + 30 + 122 * np.sin(a))] for a in np.radians(180 + 22.5 * np.arange(1, 8))]
    strokes(img, ribs, NIGHT, 5)
    # staff with a crystal
    cel(img, [[(146, 300), (154, 300), (160, 726), (152, 726)]], SAND, APRICOT, (-3, 0))
    cel(img, [rhomb(150, 268, 100)], TEAL, SEA, (-14, 0))
    paint(img, shape([[(150, 226), (150, 268), (122, 268)]]), SAND)
    # cloak
    cloak = cel(img, [curve([(270, 334), (318, 318), (366, 334), (408, 420), (430, 540), (488, 730, 1), (140, 730, 1), (212, 560), (226, 430)])], NIGHT, line=SAND)
    strokes(img, [[(392, 410), (412, 540), (462, 724)], [(378, 440), (392, 570), (424, 724)], [(364, 480), (372, 600), (388, 724)],
                  [(240, 470), (222, 590), (172, 724)], [(258, 500), (244, 610), (208, 724)]], RUST, 5, cloak)
    dress = cel(img, [curve([(298, 340, 1), (338, 340, 1), (346, 470), (376, 730, 1), (238, 730, 1), (286, 470)])], SAND, APRICOT, (-13, 0), line=RED)
    strokes(img, [[(312, 500), (302, 610), (276, 726)], [(326, 520), (328, 620), (326, 726)]], RUST, 4, dress)
    paint(img, shape([[(284, 452), (348, 452), (350, 474), (281, 474)]]) * dress, RED)
    cel(img, [rhomb(318, 392, 48)], RED)
    # arm to the staff
    cel(img, [curve([(262, 360), (240, 400), (186, 412, 1), (178, 446, 1), (220, 474), (262, 452)])], NIGHT, line=SAND)
    paint(img, shape([oval(264, 408, 27, 62)]), NIGHT)
    strokes(img, [[(268, 372), (240, 424), (190, 432)], [(276, 420), (250, 452), (214, 458)]], RUST, 4)
    cel(img, limb((178, 428), (156, 424), 13, 14), SAND, APRICOT, (-5, -4))
    cel(img, [('disc', x, y, 54)], SAND, APRICOT)
    visor(img, [oval(x - 3, y + 5, 38, 32)], 7)
    return img


def king_of_diamonds(rng, marks):
    """The old ruler, square on his throne of rock, a ringed world behind his crown of aerials."""
    img = blank()
    heaven(img, rng, (150, 330, -.8, 50))
    ring = lambda a, b: [oval(306, 214, 268 * a, 62 * a, -17, 0, 360), oval(306, 214, 268 * b, 62 * b, -17, 0, 360)]
    def hoop(a, b, ink, front):
        outer, inner = (shape([p]) for p in ring(a, b))
        side = (YY - 214) * np.cos(.297) + (XX - 306) * np.sin(.297) > 0
        paint(img, outer * (1 - inner) * (side == front), ink)
    for front in (False, True):
        if front:
            planet(img, 'diamonds', 306, 214, 146, (.6, -.55, .5), 84, scale=1.5, storms=[(.35, .3, .22, 5)])
        hoop(1.02, .66, NIGHT, front)
        hoop(1, .87, SAND, front)
        hoop(.84, .69, TEAL, front)
    ground(img, 'diamonds', 540, 47, (120, 610))
    # throne
    cel(img, [[(96, 726), (118, 500), (160, 478), (170, 372), (206, 344), (412, 344), (444, 372), (452, 478), (484, 500), (500, 560), (500, 726)]], BROWN, NIGHT, (0, 0))
    strokes(img, [[(118, 512), (160, 496), (166, 610)], [(130, 560), (122, 640), (112, 716)], [(452, 500), (458, 600), (476, 716)], [(178, 384), (184, 440), (176, 474)], [(438, 384), (430, 430), (440, 474)]], RUST, 5)
    # mantle
    cel(img, [curve([(204, 330), (306, 306), (408, 330), (440, 420), (452, 640, 1), (160, 640, 1), (172, 420)])], RED, '#8E2A20', (0, 0))
    strokes(img, [[(196, 420), (186, 520), (182, 632)], [(418, 420), (428, 520), (432, 632)]], '#8E2A20', 9)
    # legs, body, arms
    for k in (-1, 1):
        cel(img, limb((306 + k * 70, 560), (306 + k * 76, 676), 35, 28), SAND, APRICOT)
        cel(img, [curve([(306 + k * 76 - 42, 726, 1), (306 + k * 76 - 36, 682), (306 + k * 76 + 36, 682), (306 + k * 76 + 42, 726, 1)])], RUST, BROWN)
    cel(img, [curve([(236, 344), (306, 322), (376, 344), (372, 440), (384, 540), (306, 560), (228, 540), (240, 440)])], SAND, APRICOT, (-16, -4))
    for k in (-1, 1):
        cel(img, limb((306 + k * 40, 530), (306 + k * 74, 552), 38, 40), SAND, APRICOT)
        cel(img, [oval(306 + k * 78, 562, 25, 27)], RUST, BROWN)
    cel(img, [[(270, 490), (342, 490), (350, 640), (306, 672), (262, 640)]], RED, '#A82F22', (-14, 0))
    cel(img, [[(234, 470), (378, 470), (380, 498), (232, 498)]], RUST, BROWN, (0, -8))
    cel(img, [rhomb(306, 408, 92)], RED)
    # sceptre, planted at his side
    cel(img, [[(436, 330), (447, 330), (447, 726), (436, 726)]], SAND, APRICOT, (-4, 0))
    cel(img, [rhomb(441, 296, 96)], TEAL, SEA, (-13, 0))
    cel(img, limb((214, 372), (186, 462), 32, 25) + limb((186, 462), (226, 536), 24, 19), SAND, APRICOT)
    cel(img, limb((226, 536), (240, 546), 20, 18), RUST, BROWN)
    cel(img, limb((398, 372), (430, 462), 32, 25) + limb((430, 462), (441, 420), 24, 19), SAND, APRICOT)
    cel(img, limb((436, 412), (447, 412), 19, 19), RUST, BROWN)
    for k in (-1, 1):
        cel(img, [curve([(306 + k * 58, 338), (306 + k * 108, 326), (306 + k * 142, 372), (306 + k * 120, 398), (306 + k * 70, 382)])], RUST, BROWN, (-6, -9))
    # helmet and crown
    for i in range(-2, 3):
        a = np.radians(-90 + 24 * i)
        tip = 112 if i % 2 == 0 else 98
        c, d = np.cos(a), np.sin(a)
        cel(img, limb((306 + 50 * c, 262 + 50 * d), (306 + tip * c, 262 + tip * d), 7, 4) + [('disc', 306 + tip * c, 262 + tip * d, 10)], RED)
    cel(img, [('disc', 306, 262, 62)], SAND, APRICOT)
    visor(img, [oval(306, 268, 44, 35)], 9)
    return img


def ace_of_diamonds(rng, marks):
    """The world at its largest; over the summit hangs one great red stone, and someone came to see it."""
    img = blank()
    heaven(img, rng, (300, 150, -.5, 50))
    sparkle(img, 420, 74, 17)
    planet(img, 'diamonds', 262, 640, 372, (-.35, -.75, .55), 84, scale=2, tilt=.3, storms=[(-.42, -.42, .2, 5), (.5, -.35, .2, -5)])
    cel(img, [rhomb(290, 312, 330)], RED)
    paint(img, shape([[(290, 147), (409, 312), (290, 477)]]), '#A82F22')
    strokes(img, [[(290, 160), (290, 466)]], NIGHT, 4)
    top = rock(img, [(0, 684), (110, 676), (200, 650), (262, 634), (310, 634), (380, 668), (500, 640)], 63, RUST)
    walker(img, 274, top(274) + 2, 82, SAND, cloak=False)
    return img


def number(rng, marks):
    img = blank()
    clear = 1 - np.clip(nd.gaussian_filter(nd.maximum_filter(marks, 25), 8) * 2, 0, 1)
    sky(img, rng, away_from_index() * clear, (290, 400, -.95, 50), [APRICOT], density=.7, dim=.65, step=13)
    planet(img, 'diamonds', 290, 1030, 338, (-.2, -.9, .5), 23, inks=['#22110F', '#3D1D14', '#5A2E1C', '#6B4630', '#1F3B3A', '#1A2230'])
    return img


def trump_of_diamonds(rng, marks):
    img = blank()
    sky(img, rng, np.ones((H, W)), (250, 380, -.95, 70), [APRICOT], density=.7, dim=.65, step=13)
    world = dict(inks=['#A87A22', '#D2A23C', '#D2A23C', '#E2BC62', '#D2A23C', '#A87A22'], share=[.1, .25, .25, .12, .2, .08])
    p = [XX / 260 + 4, YY / 120 + XX / 420, XX * 0 + 5]
    m = cel(img, [rhomb(250, 363, 500)], '#D2A23C')
    labels, edge = posterise(marble(p, 91, 1.2, 3), m > .5, world)
    lay(img, labels, edge, m, world, NIGHT)
    rim = m * (1 - shape([rhomb(250, 363, 462)]))
    paint(img, rim, '#D2A23C')
    paint(img, shape([rhomb(250, 363, 462)]) * (1 - shape([rhomb(250, 363, 452)])), NIGHT)
    return img


def back(rng, marks):
    """The back of the whole deck: a dark moon before a world that carries the inks of all four suits."""
    img = blank()
    sky(img, rng, np.clip((np.hypot(XX - 250, YY - 363) - 200) / 40, 0, 1), (250, 363, -.968, 80), [RED, TEAL, CREAM, '#8DB2D8'], density=.8, step=7)
    planet(img, 'diamonds', 250, 363, 196, (0, 0, 1), 84, scale=1.15, storms=[(0, 0, .75, 5)],
           inks=['#24305E', RED, SAND, TEAL, SEA, RUST], shade=-1)
    paint(img, shape([('disc', 250, 363, 134)]), SAND)
    paint(img, shape([('disc', 250, 363, 130)]), NIGHT)
    for k, a, b, c, d in ((1, RED, SAND, TEAL, SEA), (-1, '#5F86C0', SAND, APRICOT, RUST)):
        moon(img, 250 - k * 160, 363 - k * 266, 34, a, b, 5 + k, shaded=False)
        moon(img, 250 + k * 160, 363 - k * 266, 19, c, d, 8 + k, shaded=False)
    return img


def finish(img, marks, suit, rng, edge=False, worn=True):
    """Print wear on the inks only (black stays clean), then index and pips in one flat ink."""
    light = worn * np.clip(img.max(2) / 255 * 1.6 - .25, 0, 1)
    img *= (1 - (.03 if edge else .10) * light * nd.gaussian_filter(rng.normal(size=(H, W)), 1.1) * 2.5)[..., None]
    paint(img, light * (nd.gaussian_filter(rng.random((H, W)), 1) > (.735 if edge else .69)), NIGHT)
    if edge:
        line = np.zeros((H, W), np.float32)
        line[4 * S:-4 * S, 4 * S:-4 * S] = 1
        line[8 * S:-8 * S, 8 * S:-8 * S] = 0
        paint(img, line, EDGE)
        border = np.ones((H, W), np.float32)
        border[4 * S:-4 * S, 4 * S:-4 * S] = 0
        paint(img, border, NIGHT)
    paint(img, marks, RED if suit in core.RED_SUITS else CREAM)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).resize((core.W, core.H), Image.LANCZOS)


def save(card, path, limit, chroma=0):
    for quality in range(90, 30, -2):
        buf = io.BytesIO()
        card.save(buf, 'JPEG', quality=quality, subsampling=chroma, optimize=True, progressive=True)
        if buf.tell() <= limit:
            path.write_bytes(buf.getvalue())
            print(path.name, f'q{quality}', buf.tell(), flush=True)
            return path
    raise ValueError(f'{path.name} does not fit in {limit} bytes')


DECK = [*core.RANKS, 'trump', 'back']
# 38 KB is the average: the calm number cards leave room for the scenes
LIMITS = {'jack': 66_000, 'queen': 66_000, 'king': 66_000, 'ace': 66_000, 'trump': 40_000, 'back': 60_000}


def build(job):
    name, marks = job
    rng = np.random.default_rng(300 + DECK.index(name))
    art = number if name.isdigit() else globals().get(f'{name}_of_diamonds') or back
    if marks is None:
        marks = np.zeros((H, W), np.float32)
    card = finish(art(rng, marks), marks, 'diamonds', rng, edge=True, worn=not name.isdigit())
    return save(card, OUT / 'full' / ('back.jpg' if name == 'back' else f'{name}_of_diamonds.jpg'), LIMITS.get(name, 24_000), 0 if name.isdigit() else 2)


def contact_sheet(png):
    files = [OUT / 'full' / ('back.jpg' if n == 'back' else f'{n}_of_diamonds.jpg') for n in DECK]
    cards = [Image.open(f) for f in files if f.exists()]
    page = Image.new('RGB', (8 * 212 + 12, 2 * 304 + 170), '#1B2A22')
    for i, card in enumerate(cards):
        page.paste(card.resize((200, 290), Image.LANCZOS), (12 + i % 8 * 212, 12 + i // 8 * 304))
        page.paste(card.resize((60, 87), Image.LANCZOS), (12 + i * 68, 622))
        page.paste(card.resize((32, 46), Image.LANCZOS), (12 + i * 40, 721))
        page.paste(card.resize((60, 87), Image.LANCZOS), (1150 + i * 14, 622))
    page.save(png)


def main(names):
    if names == ['samples']:
        (OUT / '3').mkdir(parents=True, exist_ok=True)
        marks, files = stencils(list(SAMPLES)), []
        for i, ((rank, suit), art) in enumerate(SAMPLES.items()):
            rng = np.random.default_rng(100 + i)
            files.append(save(finish(art(rng, marks[rank, suit]), marks[rank, suit], suit, rng), OUT / '3' / f'{rank}_of_{suit}.jpg', 100_000))
        return core.sheet(files, OUT / '3.png')
    (OUT / 'full').mkdir(parents=True, exist_ok=True)
    names = names or DECK
    marks = stencils([(n, 'diamonds') for n in names if n in core.RANKS])
    with ProcessPoolExecutor(3) as pool:
        list(pool.map(build, [(n, marks.get((n, 'diamonds'))) for n in names]))
    contact_sheet(OUT / 'full' / 'diamonds.png')


if __name__ == '__main__':
    main(sys.argv[1:])
