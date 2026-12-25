"""Dark design 2, "Space highway": a 1960s-70s magazine collage. NASA pictures cut out with scissors and printed in few
inks, a painted road, a small drawn traveller for scale, film grain on top. JPG cards.

Each suit is a road, named after what hangs over it. hearts: Mars, diamonds: Saturn, clubs: Earth (seen from the
Moon), spades: the Moon. The rank is who travels it. J: a hitchhiker on foot, Q: a woman with her open car,
K: a big coach, A: the destination itself, with one tiny car and the suit as a road sign.

In the mixed deck (DARK.md, round 3) this design is the clubs suit. On its number cards the little car drives on
from left to right as the rank rises.

    python3 dark_2.py [card ...]        # the clubs: ../space/samples/retro-dark/full/*_of_clubs.jpg and clubs.png
    python3 dark_2.py samples           # the three first samples: ../space/samples/retro-dark/2/ and 2.png
"""
import io
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import gaussian_filter, median_filter

import core

H, W = core.H, core.W
S = 3                                   # the scene is made at 3x and scaled down
HERE = Path(__file__).resolve().parent
PHOTOS = HERE / 'photos'                # credits: photos/sources.json
STARS = HERE.parent / 'space/pictures/stars'
OUT = HERE.parent / 'space/samples/retro-dark'
EDGE = '#5A6072'                        # the thin line all four suits share

INK = '#07080D'                         # the black of the print
CREAM, RED = '#F2E6C9', '#E8442E'       # black suits, red suits
TEAL, DEEP, SAND, RUST = '#2F8E90', '#123E49', '#E7C592', '#B8401F'
YY, XX = np.mgrid[0:H * S, 0:W * S].astype(np.float32) / S


def rgb(c):
    return np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)], np.float32)


def ramp(lum, stops):
    """Print a grey picture (0..1) in few inks: stops are (grey, colour)."""
    at = [s[0] for s in stops]
    cols = np.array([rgb(s[1]) for s in stops])
    return np.stack([np.interp(lum, at, cols[:, k]) for k in range(3)], -1).astype(np.float32)


def grey(img, lo=2, hi=98, gamma=1.0, ref=None):
    a = np.asarray(img.convert('L'), np.float32)
    p, q = np.percentile(a if ref is None else a[ref], [lo, hi])
    return np.clip((a - p) / (q - p), 0, 1) ** gamma


def soft(a, r):
    return gaussian_filter(a.astype(np.float32), r)


def no_crosses(im):
    """Fill in the black measuring crosses of the Apollo camera (a grid every 370 px)."""
    a = np.asarray(im).copy()
    for y in range(216, 1700, 370):
        for x in range(216, 1900, 374):
            g = a[y - 40:y + 40, x - 40:x + 40].mean(-1)
            if g.shape != (80, 80):
                continue
            row, col = (g - gaussian_filter(g, 8)).mean(1)[8:-8].argmin(), (g - gaussian_filter(g, 8)).mean(0)[8:-8].argmin()
            cy, cx = y - 32 + row, x - 32 + col                                                # the arms' darkest lines
            for spot, near in ((np.s_[cy - 5:cy + 6, cx - 48:cx + 48], np.s_[cy + 8:cy + 19, cx - 48:cx + 48]),
                               (np.s_[cy - 48:cy + 48, cx - 5:cx + 6], np.s_[cy - 48:cy + 48, cx + 8:cx + 19])):
                a[spot] = a[near]
    return Image.fromarray(a)


def spline(points, n=14):
    """A closed smooth outline through the points (Catmull-Rom). A point given as (x, y, 1) is a sharp corner."""
    pts = [p[:2] for p in points]
    sharp = [len(p) > 2 for p in points]
    out, m = [], len(pts)
    for i in range(m):
        p0, p1, p2, p3 = (np.array(pts[(i + k) % m], float) for k in (-1, 0, 1, 2))
        t1 = np.zeros(2) if sharp[i] else (p2 - p0) / 2
        t2 = np.zeros(2) if sharp[(i + 1) % m] else (p3 - p1) / 2
        for t in np.linspace(0, 1, n, endpoint=False):
            out.append((2 * t**3 - 3 * t**2 + 1) * p1 + (t**3 - 2 * t**2 + t) * t1
                       + (-2 * t**3 + 3 * t**2) * p2 + (t**3 - t**2) * t2)
    return out


class Scene:
    def __init__(self, seed):
        self.rng = np.random.default_rng(seed)
        self.a = np.empty((H * S, W * S, 3), np.float32)
        self.a[:] = rgb(INK)

    def paste(self, colour, mask):
        self.a += (colour - self.a) * mask[..., None]

    # drawing in card units, through an optional transform (scale, then move)
    def pen(self, x=0, y=0, k=1.0, flip=False):
        scene = self

        class Pen:
            def _put(self, draw, fill, alpha=1.0):
                m = Image.new('L', (W * S, H * S))
                draw(ImageDraw.Draw(m))
                if m.getbbox():
                    x0, y0, x1, y1 = m.getbbox()
                    part = scene.a[y0:y1, x0:x1]
                    part += (rgb(fill) - part) * (np.asarray(m.crop((x0, y0, x1, y1)), np.float32)[..., None] / 255 * alpha)

            def at(self, p):
                return ((x + (-p[0] if flip else p[0]) * k) * S, (y + p[1] * k) * S)

            def poly(self, pts, fill, alpha=1.0):
                self._put(lambda d: d.polygon([self.at(p) for p in pts], fill=255), fill, alpha)

            def shape(self, pts, fill, alpha=1.0):
                self.poly(spline(pts), fill, alpha)

            def line(self, pts, fill, w, alpha=1.0):
                self._put(lambda d: d.line([self.at(p) for p in pts], fill=255, width=max(1, round(w * k * S)),
                                           joint='curve'), fill, alpha)

            def oval(self, cx, cy, rx, ry, fill, alpha=1.0):
                t = np.linspace(0, 2 * np.pi, 72)
                self.poly(list(zip(cx + rx * np.cos(t), cy + ry * np.sin(t))), fill, alpha)
        return Pen()

    def stars(self, density=1.0, sparkles=()):
        r = self.rng
        im = Image.new('RGB', (W * S, H * S))
        d = ImageDraw.Draw(im)
        for n, lo, hi, dim in ((2600, .35, .6, .7), (620, .6, 1.0, 1.0), (90, 1.1, 1.8, 1.0), (16, 1.9, 2.7, 1.0)):
            for _ in range(int(n * density)):
                x, y, q = r.uniform(0, W), r.uniform(0, H), r.uniform(lo, hi)
                tint = rgb(r.choice([CREAM, CREAM, CREAM, '#FFFDF4', '#9FDAD6', '#F2A56B'])) * dim * r.uniform(.6, 1)
                d.ellipse([(x - q) * S, (y - q) * S, (x + q) * S, (y + q) * S], fill=tuple(int(v) for v in tint))
        self.a = np.maximum(self.a, np.asarray(im, np.float32) * calm()[..., None])
        self.sparkle(sparkles)

    def sparkle(self, places, fill='#8FE0D8'):
        for x, y, q in places:
            p = self.pen(x, y, q)
            t = self.rng.uniform(-.25, .25)
            for ang, ln in ((t, 1), (t + np.pi / 2, .8)):
                c, s = np.cos(ang), np.sin(ang)
                p.poly([(c * ln, s * ln), (-s * .06, c * .06), (-c * ln, -s * ln), (s * .06, -c * .06)], fill)
            p.oval(0, 0, .17, .17, '#F6FFF8')

    def disc(self, file, cx, cy, r, src, stops, light=(-.6, -.5), dark=.85, turn=0, gamma=1.0):
        """A round body cut out of a photo: src = its centre and radius there, cut just inside the limb."""
        x0, y0, r0 = src
        im = Image.open(file).convert('RGB').crop([round(v) for v in (x0 - r0, y0 - r0, x0 + r0, y0 + r0)])
        side = round(2 * r * S)
        im = im.resize((side, side), Image.LANCZOS).rotate(turn, Image.BICUBIC)
        v, u = np.mgrid[-1:1:side * 1j, -1:1:side * 1j]
        inside = u * u + v * v < .985
        g = grey(im, gamma=gamma, ref=inside)
        n = u * light[0] + v * light[1] + np.sqrt(np.clip(1 - u * u - v * v, 0, 1)) * .75
        g = g * (1 - dark + dark * np.clip(n * 1.5 + .25, 0, 1))
        self.put(ramp(g, stops), inside.astype(np.float32), cx - r, cy - r)

    def put(self, pic, mask, x, y):
        x, y = round(x * S), round(y * S)
        h, w = mask.shape
        X0, Y0, X1, Y1 = max(x, 0), max(y, 0), min(x + w, W * S), min(y + h, H * S)
        cut = np.s_[Y0 - y:Y1 - y, X0 - x:X1 - x]
        t = self.a[Y0:Y1, X0:X1]
        t += (pic[cut] - t) * mask[cut][..., None]

    def land(self, file, box, x, y, w, stops, sky, gamma=1.0, flip=False, lo=2, hi=98):
        """Ground cut out of a photo: the sky (connected to the top edge) falls away under the scissors."""
        im = Image.open(PHOTOS / file).convert('RGB')
        if file == 'mount_hadley.jpg':
            im = no_crosses(im)
        im = im.crop(box)
        if flip:
            im = im.transpose(Image.FLIP_LEFT_RIGHT)
        im = im.resize((round(w * S), round(im.height * w * S / im.width)), Image.LANCZOS)
        a = np.asarray(im.filter(ImageFilter.GaussianBlur(2)), np.float32)
        ridge = np.logical_and.accumulate(sky(a), axis=0).sum(0)
        ridge = gaussian_filter(median_filter(ridge, 61, mode='nearest').astype(np.float32), 2)
        ground = np.arange(a.shape[0])[:, None] > ridge + 2
        self.put(ramp(grey(im, lo, hi, gamma, ground), stops), soft(ground * 1.0, .8), x, y)

    def shade(self, mask, amount):
        self.a *= 1 - amount * mask[..., None]

    def road(self, horizon, path, half, colour, line, edge=None, dash=True):
        """A painted road from the bottom edge to the horizon. path(t), half: its middle and half width; t 0..1."""
        t = np.clip((YY - horizon) / (H - horizon), 0, 1)
        mid, hw = path(t), half * t ** 1.12 + .8
        u = (XX - mid) / hw
        on = (YY >= horizon)
        if edge:
            self.paste(rgb(edge), (on & (np.abs(u) < 1.34)).astype(np.float32))
        self.paste(rgb(colour), (on & (np.abs(u) < 1)).astype(np.float32))
        worn = soft(self.rng.normal(size=XX.shape), 9)
        tracks = np.exp(-((np.abs(np.abs(u) - .5) - .2) / .07) ** 2)
        self.shade((on & (np.abs(u) < 1)) * np.clip(tracks * .5 + worn * 4, 0, 1), .3)
        for c, wd in ((-.9, .022), (.9, .022)):
            self.paste(rgb(line), (on & (np.abs(u - c) < wd)).astype(np.float32))
        z = 1 / np.clip(t, .004, 1)
        gate = ((z * 1.9) % 1 < .55) if dash else True
        self.paste(rgb(line), (on & (np.abs(u) < .026) & gate).astype(np.float32))

    def winding(self, colour, line, edge):
        """A road that crosses the foreground, leaves on the right and comes back small, towards the hills."""
        p = self.pen()
        p.shape([(292, 497, 1), (330, 512), (420, 527), (520, 536, 1), (520, 590, 1), (410, 556), (318, 524)], edge)
        p.shape([(292, 497, 1), (334, 512), (424, 531), (520, 542, 1), (520, 580, 1), (408, 549), (318, 520)], colour)
        p.line(spline([(294, 498, 1), (326, 516), (416, 540), (520, 560, 1)])[:42], line, 1.6)
        p.shape([(-20, 676, 1), (120, 654), (300, 622), (520, 606, 1), (520, 750, 1), (-20, 750, 1)], edge)
        p.shape([(-20, 694, 1), (120, 671), (300, 638), (520, 621, 1), (520, 750, 1), (-20, 750, 1)], colour)
        p.line(spline([(-20, 702, 1), (120, 679), (300, 646), (520, 629, 1)])[:42], line, 3)
        for x in range(-10, 520, 92):
            y = 760 - x * .125
            p.poly([(x, y - 34), (x + 52, y - 40), (x + 50, y - 32), (x - 4, y - 26)], line)

    # ---- things on the road, all our own shapes ----
    def car_behind(self, x, y, k, body, dark, light, roof=None, trailer=False):
        """A finned 1950s saloon from behind and a little above. (x, y): the middle of its rear at the road; ~100 k wide."""
        p = self.pen(x, y, k)
        p.poly([(-50, -6), (50, -6), (72, 6), (60, 14), (-44, 10)], '#08080B', .9)          # shadow
        p.poly([(-41, -16), (-25, -16), (-25, 2), (-39, 2)], '#08080B')
        p.poly([(41, -16), (25, -16), (25, 2), (39, 2)], '#08080B')
        p.shape([(-30, -52, 1), (-24, -69), (-14, -73), (14, -73), (24, -69), (30, -52, 1)], roof or body)
        p.shape([(-26, -51, 1), (-20, -64), (-12, -67), (12, -67), (20, -64), (26, -51, 1)], '#0B1216')
        p.poly([(-15, -66), (-9, -66), (-15, -52), (-22, -52)], light, .55)
        p.shape([(-51, -14, 1), (-52, -34), (-50, -53, 1), (-43, -48), (-30, -50), (30, -50), (43, -48), (50, -53, 1),
                 (52, -34), (51, -14, 1), (0, -11)], body)
        p.poly([(-33, -49), (33, -49), (38, -36), (-38, -36)], light, .5)                      # boot lid
        p.poly([(-49, -34), (49, -34), (49, -25), (-49, -25)], dark)
        p.poly([(-51, -20), (51, -20), (52, -11), (-52, -11)], light)                          # bumper
        p.poly([(-51, -14), (51, -14), (52, -11), (-52, -11)], dark)
        for s in (-1, 1):
            p.oval(s * 44, -37, 5, 7.5, '#0B1216')
            p.oval(s * 44, -37, 3.6, 6, RED)
        p.poly([(-9, -33), (9, -33), (9, -25), (-9, -25)], light)

    def convertible(self, x, y, k, body, dark, light, seat):
        """An open two-seater from the side, its tail at x, driving right. 290 k long, y at the ground."""
        p = self.pen(x, y, k)
        p.poly([(2, -4), (292, -4), (268, 13), (-26, 13)], '#08080B', .92)
        p.shape([(112, -72, 1), (118, -82), (140, -83), (146, -70, 1)], seat)                  # seats
        p.shape([(92, -72, 1), (92, -80), (108, -80), (114, -70, 1)], seat)
        p.line([(176, -70), (163, -103)], dark, 4)                                             # windscreen
        p.poly([(174, -72), (163, -101), (167, -101), (186, -70)], light, .75)
        p.line([(150, -88), (157, -72)], dark, 3)                                              # wheel
        p.shape([(-2, -76, 1), (10, -84, 1), (52, -73), (92, -72), (150, -70), (190, -69), (246, -64), (278, -54),
                 (288, -40), (286, -20, 1), (150, -13), (4, -19, 1), (2, -46)], body)
        p.shape([(-2, -76, 1), (10, -84, 1), (52, -73), (92, -72), (190, -69), (262, -61), (190, -63), (80, -65), (26, -70)],
                light, .8)                                                                     # sun on the shoulder
        p.shape([(4, -19, 1), (2, -40, 1), (100, -33), (286, -30, 1), (286, -20, 1), (150, -13)], dark)
        p.shape([(16, -52, 1), (110, -49), (196, -54), (270, -48, 1), (196, -48), (110, -41), (16, -41, 1)], light)
        p.line([(118, -68), (116, -22)], dark, 1.4)
        p.line([(178, -68), (180, -20)], dark, 1.4)
        p.poly([(-6, -31), (22, -29), (22, -21), (-6, -23)], light)
        p.poly([(262, -31), (292, -33), (292, -24), (262, -22)], light)
        p.oval(1, -62, 4.5, 11, RED)
        p.oval(281, -48, 5, 7.5, '#FFF6DC')
        for cx in (58, 232):
            p.oval(cx, -23, 28, 27, dark)
            p.oval(cx, -20, 23, 23, '#08080B')
            p.oval(cx, -20, 15, 15, light)
            p.oval(cx, -20, 10.5, 10.5, dark)
            p.oval(cx, -20, 5.5, 5.5, light)

    def lady(self, x, y, k, dress, shade, hat, band, hair='#1A1014', skin='#6E3A26'):
        """A traveller seen from behind: wide hat, full skirt, suitcase. 250 k tall, y at her heels."""
        p = self.pen(x, y, k)
        p.poly([(-8, 0), (12, 2), (120, 20), (100, 28), (30, 16)], '#08080B', .8)
        for s in (-1, 1):                                                                      # legs, heels
            p.shape([(s * 5, -78), (s * 17, -78), (s * 16, -50), (s * 11, -14), (s * 12, -5), (s * 6, -5), (s * 6, -20),
                     (s * 4, -50)], skin)
            p.shape([(s * 4, -9, 1), (s * 13, -9, 1), (s * 13, 1, 1), (s * 6, 1, 1)], hat)
        p.shape([(-20, -196), (-29, -186), (-33, -160), (-41, -134), (-37, -130), (-24, -156), (-18, -178)], skin)  # arms
        p.shape([(20, -196), (28, -188), (36, -166), (45, -140), (48, -112), (43, -111), (37, -138), (27, -160), (18, -178)], skin)
        p.shape([(-20, -198), (-31, -188), (-37, -160), (-43, -141, 1), (-34, -137, 1), (-24, -156), (-16, -178)], dress)     # sleeves
        p.shape([(20, -198), (31, -188), (40, -166), (47, -144, 1), (38, -139, 1), (26, -160), (16, -178)], shade)
        p.shape([(-9, -204, 1), (-21, -199), (-23, -188), (-18, -170), (-14, -150, 1), (-32, -122), (-54, -78, 1), (-30, -69),
                 (0, -73), (32, -68), (56, -80, 1), (34, -122), (14, -150, 1), (18, -170), (23, -188), (21, -199), (9, -204, 1)], dress)
        p.shape([(4, -150, 1), (14, -150, 1), (34, -122), (56, -80, 1), (32, -68, 1), (22, -110)], shade)
        p.shape([(-6, -148, 1), (-3, -148, 1), (-10, -110), (-16, -70, 1), (-26, -69, 1), (-16, -110)], shade)
        p.shape([(10, -202, 1), (21, -199), (23, -188), (18, -170), (14, -152, 1), (6, -152, 1), (11, -178)], shade)
        p.poly([(-14.5, -155), (14.5, -155), (14.5, -147), (-14.5, -147)], band)
        p.poly([(-5, -214), (5, -214), (6, -200), (-6, -200)], skin)
        p.shape([(-13, -228), (-15, -214), (-9, -205), (0, -204), (9, -205), (15, -214), (13, -228)], hair)
        p.shape([(-44, -219), (-18, -229), (18, -234), (42, -232), (22, -223), (-14, -216)], hat)
        p.shape([(-17, -226, 1), (-15, -243), (0, -249), (14, -246), (17, -231, 1), (0, -226)], hat)
        p.shape([(-17, -225, 1), (-17, -232, 1), (0, -234), (17, -238, 1), (17, -230, 1), (0, -226)], band)
        p.poly([(28, -34), (70, -34), (70, 1), (28, 1)], '#08080B')                            # suitcase, set down
        p.poly([(29, -33), (69, -33), (69, 0), (29, 0)], band)
        p.poly([(36, -33), (40, -33), (40, 0), (36, 0)], dress)
        p.poly([(58, -33), (62, -33), (62, 0), (58, 0)], dress)
        p.line([(43, -34), (43, -40), (55, -40), (55, -34)], '#08080B', 2.6)

    def hitchhiker(self, x, y, k, coat, shade, trousers, hat, case, skin='#8A5236'):
        """A traveller seen from behind, thumb out, a guitar case in the other hand. 250 k tall."""
        p = self.pen(x, y, k)
        p.poly([(-60, 0), (14, 2), (128, 22), (100, 30), (-20, 12)], '#08080B', .8)
        p.poly([(-19, -120), (0, -120), (-3, -60), (-6, -6), (-22, -6), (-21, -60)], trousers)
        p.poly([(-1, -120), (20, -120), (23, -62), (27, -8), (12, -6), (6, -60)], trousers)
        p.poly([(6, -112), (12, -112), (17, -60), (21, -8), (12, -6), (6, -60)], '#08080B', .45)
        p.shape([(-24, -8, 1), (-5, -8, 1), (-5, 2, 1), (-25, 2, 1)], '#08080B')
        p.shape([(10, -9, 1), (28, -9, 1), (30, 1, 1), (11, 2, 1)], '#08080B')
        p.shape([(22, -200), (32, -196), (60, -178), (84, -166, 1), (80, -154, 1), (50, -164), (20, -176)], shade)   # thumb out
        p.shape([(81, -167, 1), (94, -164), (96, -156), (90, -150), (79, -154, 1)], skin)
        p.line([(89, -162), (92, -176)], skin, 5)
        p.shape([(-9, -207, 1), (-24, -202), (-29, -188), (-26, -150), (-25, -108, 1), (0, -104), (25, -108, 1), (25, -150),
                 (28, -188), (23, -202), (9, -207, 1)], coat)
        p.shape([(10, -205, 1), (23, -202), (28, -188), (25, -150), (25, -108, 1), (6, -105, 1), (14, -150)], shade)
        p.line([(0, -148), (0, -105)], shade, 2)
        p.shape([(-22, -201), (-33, -190), (-40, -158), (-45, -124, 1), (-34, -121, 1), (-26, -156), (-18, -184)], coat)
        p.line([(-31, -180), (-36, -126)], shade, 2.4)
        p.oval(-40, -118, 6.5, 7, skin)
        p.line([(-48, -108), (-40, -115), (-32, -108)], '#08080B', 3.5)                        # the case
        p.shape([(-48, -112), (-32, -112), (-31, -86), (-24, -72), (-27, -54), (-18, -28), (-28, 0), (-40, 3), (-53, 0),
                 (-63, -28), (-53, -54), (-56, -72), (-49, -86)], '#08080B')
        p.shape([(-46, -109), (-34, -109), (-33, -84), (-27, -71), (-30, -54), (-22, -28), (-31, -3), (-40, -1), (-50, -3),
                 (-59, -28), (-50, -54), (-53, -71), (-47, -84)], case)
        p.poly([(-55, -38), (-25, -38), (-23, -32), (-57, -32)], CREAM)
        p.poly([(-6, -216), (6, -216), (7, -203), (-7, -203)], skin)
        p.shape([(-13, -230), (-14, -217), (-8, -210), (8, -210), (14, -217), (13, -230)], '#1A1014')
        p.shape([(-27, -225), (-12, -230), (14, -231), (28, -228), (13, -222), (-12, -221)], hat)
        p.shape([(-15, -227, 1), (-14, -246), (-4, -250), (3, -247), (12, -250), (16, -228, 1), (0, -225)], hat)
        p.shape([(-15, -227, 1), (-15, -233, 1), (0, -231), (16, -234, 1), (16, -228, 1), (0, -225)], '#08080B')

    def coach(self, x, y, k, body, dark, light, suit):
        """A streamlined 1950s coach coming towards us; (x, y): the middle of its front at the road. 215 k tall."""
        p = self.pen(x, y, k)
        p.poly([(-88, -8), (90, -8), (150, -30), (176, -12), (100, 12), (-92, 10)], '#08080B', .92)
        p.poly([(-72, -24), (-46, -24), (-46, 3), (-70, 3)], '#08080B')
        p.poly([(46, -24), (72, -24), (70, 3), (46, 3)], '#08080B')
        p.shape([(60, -212, 1), (104, -199), (134, -180), (140, -150), (140, -44, 1), (76, -16, 1)], dark)            # side
        p.poly([(80, -92), (140, -92), (140, -78), (80, -70)], light)
        for a, b in ((88, 101), (105, 116), (120, 128), (131, 137)):
            top, low = (lambda v: -172 + (v - 80) * .2), (lambda v: -112 + (v - 80) * .06)
            p.poly([(a, top(a)), (b, top(b)), (b, low(b)), (a, low(a))], '#BFD8C6' if a < 100 else '#6FA9A2')
        p.oval(116, -30, 12, 21, '#08080B')
        p.oval(117, -30, 6.5, 12, light)
        p.shape([(-80, -20, 1), (-85, -100), (-82, -165), (-66, -204), (-30, -215), (30, -215), (66, -204), (82, -165),
                 (85, -100), (80, -20, 1)], body)
        p.shape([(-85, -98, 1), (-40, -88), (0, -52, 1), (40, -88), (85, -98, 1), (80, -20, 1), (-80, -20, 1)], light)  # flash
        p.shape([(-66, -200), (-30, -213), (0, -214), (-20, -207), (-56, -194), (-74, -166)], light, .7)
        p.shape([(-36, -206, 1), (36, -206, 1), (34, -184, 1), (-34, -184, 1)], '#08080B')                             # board
        for kind, v in shapes(core.suit(suit, 0, -195, 17, '#fff')):
            p.oval(v[0], v[1], v[2], v[2], CREAM) if kind == 'circle' else p.poly(v, CREAM)
        for s in (-1, 1):
            p.poly([(s * 10, -193), (s * 30, -193), (s * 30, -197), (s * 10, -197)], CREAM)
            p.shape([(s * 3, -176, 1), (s * 50, -174), (s * 70, -162), (s * 74, -112, 1), (s * 38, -106), (s * 3, -104, 1)], '#08080B')
            p.shape([(s * 6, -172, 1), (s * 48, -170), (s * 66, -159), (s * 70, -115, 1), (s * 37, -110), (s * 6, -108, 1)], '#1C4A55')
        p.shape([(14, -109, 1), (17, -126), (30, -131), (30, -140), (46, -140), (46, -131), (58, -125), (61, -112, 1)], '#08080B')  # driver
        p.shape([(26, -140, 1), (27, -149), (38, -152), (50, -149), (50, -140, 1)], CREAM)
        p.poly([(-58, -169), (-46, -171), (-62, -114), (-69, -116)], '#BFD8C6', .8)
        p.poly([(-40, -171), (-35, -171), (-50, -112), (-55, -113)], '#BFD8C6', .8)
        for i in range(4):
            q = -70 + i * 8
            p.poly([(-34 + i * 2, q), (34 - i * 2, q), (34 - i * 2, q + 4), (-34 + i * 2, q + 4)], dark)
        for s in (-1, 1):
            p.oval(s * 58, -60, 14, 14, dark)
            p.oval(s * 58, -60, 11, 11, '#FFF6DC')
            p.oval(s * 58, -86, 5, 5, '#E08A3C')
        p.shape([(-90, -34), (0, -37), (90, -34), (90, -20), (0, -17), (-90, -20)], dark)
        p.shape([(-88, -33), (0, -36), (88, -33), (88, -27), (0, -29), (-88, -27)], CREAM)

    def sign(self, suit, x, y, k, colour, board, rim):
        """The suit as a road sign on a post; y at the ground, 200 k tall."""
        p = self.pen(x, y, k)
        p.poly([(-3, 0), (3, 0), (74, 13), (66, 16)], '#08080B', .8)
        p.poly([(-3.5, 0), (3.5, 0), (3.5, -100), (-3.5, -100)], rim)
        p.oval(0, -142, 58, 58, '#08080B')
        p.oval(0, -142, 55.5, 55.5, rim)
        p.oval(0, -142, 50, 50, board)
        for kind, v in shapes(core.suit(suit, 0, -142, 68, '#fff')):
            p.oval(v[0], v[1], v[2], v[2], colour) if kind == 'circle' else p.poly(v, colour)

    def finish(self, art):
        """Scale down, print it (lifted ink, slightly shifted plates, grain, dust), then the index and pips on top."""
        im = Image.fromarray(np.clip(self.a, 0, 255).astype(np.uint8)).resize((W, H), Image.LANCZOS)
        a = np.asarray(im, np.float32)
        a = np.stack([np.pad(a[:, :-1, 0], ((0, 0), (1, 0)), 'edge'), a[..., 1], a[..., 2]], -1)                     # red plate 1 px off
        q = calm()[S // 2::S, S // 2::S][..., None]
        r = self.rng
        lum = a.mean(-1, keepdims=True) / 255
        grain = (r.normal(size=(H, W)) * .6 + soft(r.normal(size=(H, W)), .7) * 1.3)[..., None]
        if self.quiet is not None:
            grain = grain * (1 - self.quiet[S // 2::S, S // 2::S][..., None])
        a = a + grain * (self.grain * (.55 + 1.1 * np.sqrt(lum))) * (.7 + .3 * q)
        marks = Image.new('L', (W * 2, H * 2))
        d = ImageDraw.Draw(marks)
        for _ in range(self.dust):
            x, y = r.uniform(0, W * 2), r.uniform(0, H * 2)
            if r.random() < .8:
                e = r.uniform(.6, 1.7)
                d.ellipse([x - e, y - e, x + e, y + e], fill=int(r.uniform(90, 230)))
            else:
                b, ln = r.uniform(0, 6.3), r.uniform(5, 20)
                d.arc([x - ln, y - ln, x + ln, y + ln], np.degrees(b), np.degrees(b) + r.uniform(20, 60), fill=150, width=1)
        m = np.asarray(marks.resize((W, H), Image.BOX), np.float32)[..., None] / 255 * q
        a += (rgb(CREAM) - a) * m
        x_quiet = a[:239, :93]
        assert not art[0] or x_quiet.mean() < 24 and x_quiet.max() < 60, ('index zone not calm', x_quiet.mean(), x_quiet.max())
        svg, colour = art
        if svg:
            a += (rgb(colour) - a) * cover(svg)[..., None]
        out = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
        ImageDraw.Draw(out).rectangle((0, 0, W - 1, H - 1), outline=INK, width=4)
        ImageDraw.Draw(out).rectangle((4, 4, W - 5, H - 5), outline=EDGE, width=4)
        return out

    dust = 150
    grain = 4.5
    quiet = None                        # 1 where the print stays flat (behind the pips)


def corner(rank, suit_name, colour):
    """core.py's index, moved in from the edge line; the same step in all four suits."""
    return f'<g transform="translate(7 4)">{core.index(rank, suit_name, colour)}</g>'


def calm():
    """0 behind the corner index, 1 away from it."""
    d = np.maximum(XX - 92, YY - 240)
    return np.clip(d / 44, 0, 1) ** .8


def shapes(svg):
    for m in re.finditer(r'<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([\d.]+)"|points="([^"]+)"', svg):
        if m[4]:
            yield 'poly', [tuple(map(float, p.split(','))) for p in m[4].split()]
        else:
            yield 'circle', tuple(float(m[i]) for i in (1, 2, 3))


def cover(svg):
    """How much of each pixel the shared index and pips cover, drawn by Chrome."""
    with tempfile.TemporaryDirectory() as t:
        page, png = Path(t, 'p.html'), Path(t, 'p.png')
        page.write_text('<body style="margin:0;background:#000">' + core.card(svg, '#000').replace('<svg', '<svg style="display:block"', 1))
        subprocess.run(['node', str(HERE / 'shot.mjs'), str(page), str(png)], check=True)
        return np.asarray(Image.open(png).convert('L').crop((0, 0, W, H)), np.float32) / 255


MARS = (960, 960, 946)
EARTH = (965, 976, 634)
MOON = (600, 600, 592)


def dark_sky(level):
    return lambda a: a.max(-1) < level


def queen_of_hearts():
    s = Scene(12)
    s.stars(sparkles=[(128, 60, 20), (462, 392, 15), (112, 372, 13)])
    s.disc(STARS / 'mars.jpg', 322, 236, 206, MARS,
           [(0, '#1C0A10'), (.3, '#7E1D16'), (.62, '#D9482A'), (.85, '#F28A4E'), (1, '#FBD9A6')], light=(-.55, -.55))
    s.land('mount_sharp.jpg', (0, 240, 1150, 949), -20, 372, 560,
           [(0, '#160A0E'), (.35, '#6A2214'), (.7, '#C9552A'), (1, '#F2B074')], lambda a: (a[..., 2] > a[..., 0] - 4) & (a[..., 2] > 150))
    s.land('hadley_delta.jpg', (0, 1075, 1200, 1920), -10, 497, 520,
           [(0, '#1A0B0D'), (.4, '#8E3118'), (.8, '#D9703A'), (1, '#F0AE70')], lambda a: a[..., 0] < -1)
    s.winding(TEAL, CREAM, SAND)
    s.convertible(214, 652, 1.0, '#E9DCBC', '#15323A', '#FFF7E2', RED)
    s.lady(142, 700, 1.2, '#F3E6C8', '#C08F63', RED, '#123E49')
    return s, corner('queen', 'hearts', '#fff'), RED


def seven_of_spades():
    s = Scene(7)
    s.dust = 25
    s.stars(.8)
    quiet = np.clip(np.minimum.reduce([XX - 96, 484 - XX, 690 - YY]) / 14, 0, 1)               # nothing behind the pips
    s.paste(rgb(INK), quiet)
    s.disc(PHOTOS / 'moon.jpg', -14, 520, 104, MOON, [(0, '#0B1519'), (.4, '#17424A'), (1, '#4E9C98')], light=(.6, -.5))
    s.land('mount_hadley.jpg', (0, 0, 1920, 700), -10, 676, 520,
           [(0, '#0A0F13'), (.5, '#174A52'), (1, '#4E9C98')], dark_sky(60))
    s.pen().shape([(-10, 716), (120, 712), (260, 713), (510, 706), (510, 712), (260, 721), (120, 720), (-10, 725)], CREAM)
    s.convertible(262, 716, .19, RED, DEEP, CREAM, CREAM)
    return s, corner('7', 'spades', '#fff') + core.pips('7', 'spades', '#fff'), CREAM


EARTH_INKS = [(0, '#07161C'), (.25, '#0F4A55'), (.5, '#2F9492'), (.75, '#A9D6C0'), (1, '#FBF1D6')]
MOON_INKS = [(0, '#0B0C12'), (.35, '#4C4A50'), (.75, '#C3B495'), (1, '#F6E9CC')]


def number_of_clubs(rank):
    s = Scene(100 + rank)
    s.dust, s.grain = 0, 3
    s.stars(.7)
    s.quiet = np.clip(np.minimum.reduce([XX - 96, 484 - XX, 690 - YY]) / 14, 0, 1)
    s.paste(rgb(INK), s.quiet)
    s.disc(STARS / 'earth.jpg', -14, 520, 104, EARTH,
           [(0, '#07161C'), (.45, '#17525A'), (1, '#6DB5AC')], light=(.6, -.5))
    s.land('mount_hadley.jpg', (0, 0, 1920, 700), -10, 678, 520,
           [(0, '#0B0C12'), (.5, '#3A3A42'), (1, '#8A8272')], dark_sky(60))
    s.pen().shape([(-10, 710), (120, 706), (260, 707), (510, 701), (510, 706), (260, 713), (120, 712), (-10, 716)], CREAM)
    s.convertible(64 + (rank - 2) * 42, 710, .2, TEAL, DEEP, CREAM, CREAM)
    return s, corner(str(rank), 'clubs', '#fff') + core.pips(str(rank), 'clubs', '#fff'), CREAM


def jack_of_clubs():
    s = Scene(44)
    s.stars(sparkles=[(126, 70, 18), (40, 300, 14), (452, 330, 15)])
    s.disc(STARS / 'earth.jpg', 322, 196, 150, EARTH, EARTH_INKS, light=(.85, -.35), dark=.97, turn=25)
    s.land('mount_hadley.jpg', (0, 0, 1920, 1420), -10, 404, 520, MOON_INKS, dark_sky(60), gamma=1.1)
    s.road(496, lambda t: 262 + 110 * t + 42 * np.sin(t * 3.1), 190, '#26343D', CREAM)
    s.car_behind(322, 566, .36, TEAL, DEEP, CREAM, roof=CREAM)
    s.hitchhiker(134, 696, 1.16, TEAL, DEEP, '#26343D', CREAM, RUST)
    return s, corner('jack', 'clubs', '#fff'), CREAM


def queen_of_clubs():
    s = Scene(12)
    s.stars(sparkles=[(128, 60, 20), (462, 392, 15), (112, 352, 13)])
    s.disc(STARS / 'earth.jpg', 322, 230, 200, EARTH, EARTH_INKS, light=(-.55, -.55), turn=-60)
    s.land('hadley_delta.jpg', (0, 300, 1847, 1920), -10, 344, 520, MOON_INKS, dark_sky(62), gamma=1.1, flip=True)
    s.winding('#26343D', CREAM, '#8F8570')
    s.convertible(214, 652, 1.0, TEAL, DEEP, CREAM, RUST)
    s.lady(142, 700, 1.2, RUST, '#6E2616', CREAM, DEEP)
    return s, corner('queen', 'clubs', '#fff'), CREAM


def king_of_clubs():
    s = Scene(63)
    s.stars(sparkles=[(132, 300, 18), (476, 44, 13), (36, 400, 15)])
    s.disc(STARS / 'earth.jpg', 344, 176, 224, EARTH, EARTH_INKS, light=(.5, -.7), turn=130)
    s.land('hadley_delta.jpg', (0, 300, 1847, 1920), -10, 372, 520, MOON_INKS, dark_sky(62), gamma=1.1)
    s.road(533, lambda t: 400 - 190 * t - 40 * np.sin(t * 3.1), 270, '#26343D', CREAM)
    s.coach(226, 690, 1.42, TEAL, DEEP, CREAM, 'clubs')
    return s, corner('king', 'clubs', '#fff'), CREAM


def ace_of_clubs():
    s = Scene(31)
    s.stars(sparkles=[(120, 74, 20), (470, 60, 14), (44, 330, 14)])
    s.disc(STARS / 'earth.jpg', 352, 318, 256, EARTH,
           [(0, '#07161C'), (.25, '#0F4A55'), (.5, '#2F9492'), (.75, '#A9D6C0'), (1, '#FBF1D6')], light=(-.55, -.55))
    s.land('hadley_delta.jpg', (0, 300, 1847, 1920), -10, 380, 520,
           [(0, '#0B0C12'), (.35, '#4C4A50'), (.75, '#C3B495'), (1, '#F6E9CC')], dark_sky(62), gamma=1.1)
    s.road(541, lambda t: 170 + 20 * t + 60 * np.sin(t * 3.1), 250, '#26343D', CREAM)
    s.sign('clubs', 402, 640, 1.0, CREAM, '#0E2A33', CREAM)
    s.car_behind(236, 640, .9, TEAL, DEEP, CREAM, roof=CREAM)
    return s, corner('ace', 'clubs', '#fff'), CREAM


def trump_of_clubs():
    s = Scene(88)
    s.dust, s.grain = 60, 3.5
    s.stars(sparkles=[(56, 70, 20), (448, 98, 14), (40, 606, 12)])
    s.land('hadley_delta.jpg', (0, 300, 1847, 1920), -10, 560, 520, MOON_INKS, dark_sky(62), gamma=1.1)
    p = s.pen(250, 340)
    p.poly([(-9, 180), (9, 180), (9, 400), (-9, 400)], '#08080B')
    p.poly([(-7, 180), (7, 180), (7, 400), (-7, 400)], CREAM)
    for r, c in ((223, '#08080B'), (218, CREAM), (206, '#0E2A33')):
        p.oval(0, 0, r, r, c)
    for kind, v in shapes(core.suit('clubs', 0, -4, 322, '#fff')):
        p.oval(v[0], v[1], v[2], v[2], core.GOLD) if kind == 'circle' else p.poly(v, core.GOLD)
    return s, '', core.GOLD


NUMBERS = {f'{n}_of_clubs': (lambda n=n: number_of_clubs(n)) for n in range(2, 11)}
CLUBS = {**NUMBERS, 'jack_of_clubs': jack_of_clubs, 'queen_of_clubs': queen_of_clubs, 'king_of_clubs': king_of_clubs,
         'ace_of_clubs': ace_of_clubs, 'trump_of_clubs': trump_of_clubs}
SAMPLES = {'queen_of_hearts': queen_of_hearts, '7_of_spades': seven_of_spades, 'ace_of_clubs': ace_of_clubs}


def save(img, folder, name, limit):
    """The best quality that fits the limit. Clubs are cream on black, so halved colour detail does not show."""
    folder.mkdir(parents=True, exist_ok=True)
    for q in range(88, 40, -2):
        buf = io.BytesIO()
        img.save(buf, 'JPEG', quality=q, subsampling=0 if 'heart' in name else 2, optimize=True, progressive=True)
        if buf.tell() <= limit:
            break
    else:
        raise ValueError(f'{name} does not fit {limit} bytes')
    (folder / f'{name}.jpg').write_bytes(buf.getvalue())
    print(name, f'{buf.tell() / 1000:.0f} KB, quality {q}')
    return buf.tell()


def main(names):
    samples = names == ['samples']
    cards = SAMPLES if samples else CLUBS
    folder = OUT / ('2' if samples else 'full')
    for name in cards if samples or not names else names:
        scene, *art = cards[name]()
        save(scene.finish(art), folder, name, 100_000 if samples else 24_000 if name in NUMBERS else 55_000 if 'trump' in name else 64_000)
    files = [folder / f'{n}.jpg' for n in cards]
    print(f'average {sum(f.stat().st_size for f in files) / len(files) / 1000:.1f} KB')
    core.sheet(files, OUT / '2.png' if samples else folder / 'clubs.png')


if __name__ == '__main__':
    main(sys.argv[1:])
