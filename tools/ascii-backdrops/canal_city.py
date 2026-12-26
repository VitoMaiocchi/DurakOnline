# Copyright (c) 2026 leo.code.art
# You may use and modify this code in your projects.
# Please credit @leo.code.art in posts and commercial work.

import argparse
import ctypes as ct
import random
import subprocess
import tempfile
from functools import lru_cache
from math import cos, exp, pi, sin, sqrt, tau
from pathlib import Path

import cairo
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter

COLS, ROWS = 180, 156
CELL_W, CELL_H, FPS = 6, 9, 60
GRID = (ROWS, COLS)


def draw_ascii(letters, colors, glyphs):
    codes = letters.reshape(GRID)
    ink = colors.reshape(ROWS, COLS, 3)
    strokes = glyphs[codes]
    mask = strokes.astype(np.uint16)
    paint = ink[:, :, None, None, :]
    pixels = mask[..., None] * paint
    tiles = (pixels + 127) // 255
    lines = tiles.swapaxes(1, 2)
    canvas = lines.reshape(HEIGHT, WIDTH, 3)
    return shine(canvas.astype(np.uint8))


WIDTH = COLS * CELL_W
HEIGHT = ROWS * CELL_H


RAMP = " .:;/+irxvzoakuwXSZ4A0HKN8%#@MWB"
EDGES = r"_-/\|()<>^vLJ7TFY+Xox=*#@"
LUMA = (0.25, 0.64, 0.11)


SAMPLES = 3
LUMA = np.asarray(LUMA, np.float32)


def split_cells(rgb):
    n = SAMPLES
    return (
        rgb.reshape(ROWS, n, COLS, n, 3)
        .transpose(0, 2, 1, 3, 4)
        .reshape(-1, n * n, 3)
        .astype("f")
    )


def soften(level):
    return gaussian_filter(level.reshape(ROWS, COLS), 0.96).ravel()


def shade(level, font):
    z = np.clip((level - 9) / 227, 0.0, 1.0)
    z = np.power(z, 0.74)
    i = np.clip(np.rint(z * (len(RAMP) - 1) + font.noise), 0, len(RAMP) - 1).astype(
        np.intp
    )
    return font.ramp[i]


def shine(rgb):
    paper = Image.fromarray(rgb)
    grid = paper.resize((COLS, ROWS), Image.Resampling.BOX)
    energy = np.asarray(grid).astype("f")
    near = gaussian_filter(energy, (0.61, 0.87, 0))
    far = gaussian_filter((energy / 255.0) ** 2, (2.2, 3.5, 0))
    soft = np.clip(near * 0.425 + far * 112, 0, 255).astype("uint8")
    bloom = Image.fromarray(soft).resize((WIDTH, HEIGHT), Image.Resampling.BILINEAR)
    return np.asarray(ImageChops.screen(paper, bloom))


def font(size, weight="Medium"):
    path = Path(__file__).with_name(f"IBMPlexMono-{weight}.ttf")
    return ImageFont.truetype(str(path), size)


class Type:
    def __init__(self):
        self.w = WIDTH // COLS
        self.h = HEIGHT // ROWS
        assert self.w * COLS == WIDTH and self.h * ROWS == HEIGHT
        self.ramp = np.frombuffer(RAMP.encode("ascii"), np.uint8)
        self.edges = np.frombuffer(EDGES.encode("ascii"), np.uint8)
        self.noise = (
            np.random.default_rng(1712).uniform(-1.36, 1.36, COLS * ROWS).astype("f")
        )
        self.mask = self.letters(self.w, self.h)
        self.cover = self.mask.mean((1, 2)).astype("f") / 255.0
        n = SAMPLES
        m = (
            self.letters(24, 30)[self.edges]
            .reshape(-1, n, 30 // n, n, 24 // n)
            .mean(axis=(2, 4))
        )
        m = m.reshape(-1, n * n)
        m -= m.mean(axis=1, keepdims=True)
        m /= np.linalg.norm(m, axis=1, keepdims=True) + 0.42
        self.profiles = np.ascontiguousarray(m.T, dtype="f")

    @staticmethod
    def letters(w, h):
        face = font(116, "Bold")
        masks = np.zeros((128, h, w), np.uint8)
        for c in range(33, 127):
            ch = chr(c)
            page = Image.new("L", (175, 210))
            pen = ImageDraw.Draw(page)
            pen.text((86, 148), ch, font=face, fill=255, stroke_width=2, anchor="ms")
            box = page.getbbox()
            symbol = page.crop(box)
            left = max(0, (76 - symbol.width) // 2)
            bottom = min(102, box[3] - 48)
            top = max(0, min(bottom - symbol.height, 104 - symbol.height))
            a = min(symbol.width, 70)
            b = min(symbol.height, 96)
            if ch in "@#%W8MB":
                a, b = 72, 96
            tile = Image.new("L", (78, 106))
            tile.paste(
                symbol.resize((a, b), Image.Resampling.LANCZOS),
                ((78 - a) // 2, min(106 - b, max(0, top))),
            )
            m = np.asarray(tile.resize((w, h), Image.Resampling.BOX), dtype="f") / 255.0
            masks[c] = np.rint(255 * m**0.79)
        return masks

    def pixels(self, marks, color):
        t = self.mask[marks]
        arr = t[..., None].astype("uint16") * color[:, None, None, :]
        return (
            ((arr + 127) // 255)
            .astype("uint8")
            .reshape(ROWS, COLS, self.h, self.w, 3)
            .transpose(0, 2, 1, 3, 4)
            .reshape(HEIGHT, WIDTH, 3)
        )


W, H = 1080, 1404
S = 2


@lru_cache(None)
def rgb(v):
    return tuple(b / 255 for b in bytes.fromhex(v + "ff" if len(v) == 6 else v))


def stops(p, colors):
    for i, col in enumerate(colors):
        if isinstance(col, tuple):
            pos, col = col
        else:
            pos = i / (len(colors) - 1)
        p.add_color_stop_rgba(pos, *rgb(col))
    return p


def grad(x, y, u, v, *colors):
    return stops(cairo.LinearGradient(x, y, u, v), colors)


def vert(y, h, *a):
    return grad(0, y, 0, y + h, *a)


def horiz(x, w, *a):
    return grad(x, 0, x + w, 0, *a)


def ink(v):
    if isinstance(v, str):
        g.set_source_rgba(*rgb(v))
    else:
        g.set_source(v)


def rect(x, y, w, h, c):
    ink(c)
    g.rectangle(x, y, w, h)
    g.fill()


def path(pts):
    g.move_to(*pts[0])
    for p in pts[1:]:
        if len(p) == 2:
            g.line_to(*p)
        else:
            g.curve_to(*p)


def poly(pts, c):
    path(pts)
    g.close_path()
    ink(c)
    g.fill()


def line(pts, c, w=1):
    path(pts)
    ink(c)
    g.set_line_width(w)
    g.stroke()


def dot(x, y, r, c):
    g.new_sub_path()
    g.arc(x, y, max(r, 0.015), 0, tau)
    ink(c)
    g.fill()


def oval(x, y, rx, ry, c):
    g.save()
    g.translate(x, y)
    g.scale(rx, ry)
    dot(0, 0, 1, c)
    g.restore()


def halo(x, y, rx, ry, c, a=0.5):
    g.save()
    g.translate(x, y)
    g.scale(rx, ry)
    glow = cairo.RadialGradient(0, 0, 0, 0, 0, 1)
    for q, d in ((0, 1), (0.18, 0.67), (0.42, 0.31), (0.7, 0.09), (1, 0)):
        glow.add_color_stop_rgba(q, *rgb(c)[:3], a * d)
    dot(0, 0, 1, glow)
    g.restore()


def clip(pts):
    g.save()
    path(pts)
    g.close_path()
    g.clip()


def trace(a, b, fun, step=3):
    return [(x, fun(x)) for x in np.linspace(a, b, max(2, int(abs(a - b) / step) + 1))]


def band(a, b, f, h, c):
    poly(trace(a, b, f) + trace(b, a, h), c)


def word(label, x, y, size, c, space=0.4):
    g.save()
    g.select_font_face(
        "Helvetica Neue", cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD
    )
    g.set_font_size(size)
    widths = [g.text_extents(ch).x_advance for ch in label]
    left = x - (sum(widths) + space * (len(label) - 1)) / 2
    ink(c)
    for ch, w in zip(label, widths):
        g.move_to(left, y)
        g.show_text(ch)
        left += w + space
    g.restore()


def column(x, y, h, r):
    rect(
        x - r,
        y,
        2 * r,
        h,
        horiz(
            x - r,
            2 * r,
            "29182c",
            "583040",
            "bc6450",
            "e98c5b",
            "85405b",
            "482344",
            "261929",
        ),
    )
    for f in np.arange(0.15, 1, 0.245):
        rect(x - r, y + h * f, 2 * r, 1.5, "2d192e80")
        rect(x - r, y + h * f + 1.8, 2 * r, 0.8, "fed3a76c")
    rect(x - r, y, 2 * r, h * 0.55, vert(y, h * 0.55, "100e27ed", "170c2200"))
    rect(x - r - 1, y + h - 5, 2 * r + 2, 4, "2d1b30")


def steel(x, y, w, h):
    rect(x, y, w, h, horiz(x, w, "182236", "728b9a", "d7d7c9", "516784", "1b223d"))


def star(x, y, size, kind=0):
    sparks.append(
        (x, y, size, kind, rng.random() * tau, rng.randint(3, 10), rng.random())
    )


def lamp(x, y, r=1.3, kind=1):
    dot(x, y, r * 1.38, "ff8d288c")
    dot(x, y, r, choose(["ffefa6", "fff7ce", "fffbe5", "ffd265"]))
    star(x, y, r, kind)


def geranium(a, b, edge, drop, near=True):
    s = 1 if near else 0.61
    x = a
    while x < b:
        top = edge(x)
        length = drop(x) * (0.77 + 0.14 * sin(0.094 * x + 0.47) + 0.085 * sin(0.29 * x))
        if near:
            length *= 0.91 + 0.1 * cos(0.51 * x)
        k = uniform(0.68, 1.15)
        x0 = x + uniform(-1, 1)
        v = top
        while v < top + length:
            u = x0 + uniform(-2, 2) * s + 1.6 * sin(v * 0.21)
            z = uniform(2.4, 5) * s * (1 - 0.3 * (v - top) / drop(x))
            oval(
                u,
                v,
                z,
                z * 1.28,
                choose(["19302a", "213d2a", "233c2c", "102c29", "142831", "0b2123"]),
            )
            v += z * 1.23
        x += uniform(1.5, 3.9) * s

    for _ in range(round((b - a) * 11 / s)):
        x = uniform(a, b)
        f = rng.random()
        y = (
            edge(x)
            + drop(x)
            * (0.73 + 0.135 * sin(0.094 * x + 0.47) + 0.065 * sin(0.29 * x))
            * f
        )
        d = uniform(1.6, 4.4) * s
        l = choose([-1, 1]) * d
        col = choose(
            [
                "495831",
                "233e31",
                "576232",
                "36492c",
                "9e822f",
                "6b682b",
                "162921",
                "121e1c",
            ]
        )
        poly([(x, y), (x + l, y - 0.2 * d), (x + 0.65 * l, y + 0.96 * d)], col)
    x = a + 2
    while x < b - 1:
        top = edge(x) + uniform(0, 5) * s
        h = drop(x) * uniform(0.52, 1.03) * (0.94 + 0.1 * sin(0.094 * x))
        lean = uniform(-4, 4) * s
        pts = [
            (x + lean * t + sin(t * 10 + x) * 1.12 * s, top + h * t)
            for t in np.linspace(0, 1, 12)
        ]
        line(pts, "ae823a80", 0.65 * s)
        f = uniform(0.005, 0.08)
        while f < 1:
            u = x + lean * f + sin(f * 10 + x) * s + uniform(-1.5, 1.5) * s
            y = top + f * h
            r = uniform(0.72, 1.72) * s**0.8
            lamp(u, y, r, 1)
            if rng.random() < 0.13:
                halo(u, y, 10 * s, 14 * s, "ffc334", 0.26)
            f += uniform(4.1, 8.6) * s / h
        x += uniform(4.3, 9.1) * s
    for _ in range(int((b - a) * 0.85 / s)):
        x = uniform(a, b)
        lamp(x, edge(x) + drop(x) * uniform(0.045, 0.68), uniform(0.45, 1.02) * s, 1)
    line(trace(a, b, lambda x: edge(x) - 3), "4d714e", 2.5 * s)
    for _ in range(int((b - a) * 1.5 / s)):
        x = uniform(a, b)
        y = edge(x) - uniform(-3, 5) * s
        oval(
            x,
            y,
            uniform(1, 3) * s,
            uniform(1.4, 3.7) * s,
            choose(["34472c", "405a33", "294d30", "7d7937", "233c29"]),
        )


def windows(a, b, top, bottom, width, tint=0):
    x = a
    while x < b:
        right = min(b, x + uniform(0.86, 1.18) * width)
        y = top(x)
        h = bottom(x) - y
        if right - x < 5:
            break
        clip([(x, y), (right, top(right)), (right, bottom(right)), (x, bottom(x))])
        col = choose(
            [
                ["98432e", "ffa351", "ffe6a5", "ffb663"],
                ["763539", "fb9762", "ffcc82", "ffdf94"],
                ["7d3436", "ec6641", "ffaa56", "ffc67b"],
                ["824231", "ffbb69", "fff1c1", "ffd27d"],
                ["272949", "60506b", "b091a1", "ea9d7b"],
            ]
            if tint != 1
            else [["1a2b52", "325386", "6896a4"], ["482b45", "c16151", "f4a455"]]
        )
        rect(x, y - 18, width * 1.4, h + 42, vert(y, h, *col))
        for i in range(4):
            u = uniform(x, right)
            rect(u, y + 0.54 * h, width * uniform(0.07, 0.23), h, "711e342e")
            for j in range(4):
                rect(
                    u,
                    y + h * uniform(0.54, 0.96),
                    uniform(1, 4),
                    uniform(1, 5),
                    "48283958",
                )
        rect(x, y + h * 0.62, right - x, 1.4, "a65138bd")
        rect(x, y + h * 0.85, right - x, 1.6, "941d3766")
        for j in range(2):
            u = x + (right - x) * (0.25 + 0.5 * j)
            oval(u, y + h * 0.24, 3, 1.4, "fffede")
            halo(u, y + h * 0.24, 12, 8, "fff8c5", 0.69)
        poly(
            [(x, y), (right, y), (x + 0.24 * width, y + h), (x - 0.5 * width, y + h)],
            "fffbdf24",
        )
        rect(x, y - 5, 2.2, h + 10, "341935")
        rect(right - 3, y - 5, 3, h + 10, "261a36")
        if width > 39:
            rect((x + right) / 2, y - 8, 1.7, h + 12, "653645bc")
        rect(x, y, right - x, 10, "59213678")
        g.restore()
        x = right
    line(trace(a, b, top), "361a2f", 4)
    line(trace(a, b, bottom), "191626", 4)


def sky():
    rect(0, 0, W, H, vert(0, 600, "070a21", "141536", "343060", "745075", "b56156"))
    halo(672, 286, 461, 296, "4749a2", 0.48)
    for j in range(140):
        x = uniform(492, 1080)
        y = uniform(0, 280)
        dot(x, y, uniform(0.22, 1.1), choose(["e8dcda94", "7785b88f", "f5eaf5c3"]))

    f = lambda y: 553 - 83 * ((y - 297) / 291) ** 2
    clip([(0, -1)] + [(f(y), y) for y in range(-1, 460, 2)] + [(0, 460)])
    rect(
        0,
        0,
        575,
        456,
        horiz(
            160,
            397,
            "132241",
            "264779",
            "1c2f56",
            "151f43",
            "224371",
            "366089",
            "203355",
        ),
    )
    for u in np.linspace(0.06, 1, 19):
        x = lambda y: 212 + (f(y) - 212) * sin(pi / 2 * u)
        v = lambda y: 212 + (f(y) - 212) * sin(pi / 2 * (u - 0.05))
        for j in range(-4, 13):
            a = 37 * j + 83 * u * u
            if rng.random() < 0.30:
                poly(
                    [
                        (x(a) - 1, a),
                        (x(a + 35) - 1, a + 35),
                        (v(a + 30) + 1, a + 30),
                        (v(a - 4) + 1, a - 4),
                    ],
                    choose(
                        ["15244374", "ffe29717", "86cfff12", "7993c122", "0a1a4297"]
                    ),
                )
            if rng.random() < 0.33:
                line(
                    [(v(a) + 1, a + 3), (x(a) - 1, a + 8)],
                    choose(["92d8e07d", "ffd89c6c", "afb5d459"]),
                    1.6,
                )
        pts = [(x(y), y) for y in range(-4, 430, 3)]
        line(pts, "11213ae3", 1.9)
        line([(u + 1.4, v) for u, v in pts], "6798c562", 0.85)
    for y in range(-130, 461, 37):
        pts = [
            (212 + (f(y + 83 * t * t) - 212) * sin(pi / 2 * t), y + 83 * t * t)
            for t in np.linspace(0, 1, 60)
        ]
        line(pts, "071932ba", 2.3)
        line([(x, v + 2) for x, v in pts], "a8c5f345", 0.68)
    halo(288, 260, 280, 226, "ff663a", 0.33)
    g.restore()

    for y in range(69, 299, 5):
        rect(254, y, 113, 5, horiz(254, 113, "18243f", "39587b", "294261", "152341"))
        line([(254, y), (282, y - 4, 342, y - 4, 367, y + 3)], "5786a380", 1)

    for n in range(8):
        y = 178 + n * 58
        a = (
            lambda x: y
            + 64 * (1 - sqrt(1 - ((x - 1043) / 255) ** 2))
            - 0.00009 * n * (x - 1043) ** 2
        )
        band(
            790,
            1080,
            a,
            lambda x: a(x) + 66,
            horiz(790, 278, "302844", "b04a55", "782936", "491734"),
        )
        band(
            790, 1080, a, lambda x: a(x) + 14, vert(y, 55, "5b2740", "fe7051", "9c343e")
        )
        for j in (0, 5, 13, 47):
            line(
                trace(790, 1080, lambda x: a(x) + j),
                "ff9269a3" if j != 47 else "28142b",
                1.6,
            )
        if n == 0:
            for j in range(11):
                line(
                    trace(790, 1080, lambda x: a(x) - j * 4),
                    ["294979", "7baecf"][j % 2],
                    2.3,
                )

    rect(486, 314, 334, 193, vert(314, 193, "293f6c", "111e46", "193967", "071b34"))
    for j in range(7):
        rect(511, 286 + j * 4, 278, 3, "304977")
    for y in (312, 329, 394, 411, 426):
        rect(480, y, 353, 2, "668ec1ae")
        rect(480, y + 2, 353, 5, "121937")
    for x in range(537, 800, 28):
        rect(x, 324, 1, 88, "8899c229")
    rect(686, 298, 86, 110, horiz(686, 86, "0e122b", "192340", "08152d"))
    rect(772, 296, 6, 111, "282646")
    rect(687, 299, 1.5, 106, "fc9971")
    halo(729, 333, 61, 64, "4694bd", 0.29)
    word("CANAL", 729, 333, 17, "fff7df", 1.25)
    word("CITY", 729, 353, 20, "fff7df", 3)
    word("HAKATA", 729, 372, 8.5, "ffcd9b", 2.7)
    for j in range(3):
        rect(676, 397 + 7 * j, 109, 6, "6d2636")
        rect(676, 397 + 7 * j, 109, 2, "ffc395")
    halo(726, 404, 106, 34, "ff8949", 0.31)


def gallery():
    rect(429, 460, 586, 523, "221329")
    for n in range(4):
        a, b = 481, 976
        f = (
            lambda x: 442
            + 102 * n
            + (1.26 - 0.75 * n) * (11 * sin((x - 706) / 118) + 0.022 * (x - 720))
        )
        d = lambda x: 47 + 0.03 * (819 - x)
        k = lambda x: f(x) + d(x)
        bot = lambda x: f(x) + 109
        windows(a, b, lambda x: k(x) + 4, bot, 36)
        for x in range(531, 971, 91):
            column(x, k(x), bot(x) - k(x), 9.2)
        band(
            a,
            b,
            f,
            k,
            horiz(a, b - a, "191937", "253752", "1a2340", "27223a", "25142e"),
        )
        for x in range(a, b, 8):
            line([(x, f(x)), (x, k(x))], "658d9999", 1.1)
        line(trace(a, b, k), "cb7c48", 4)
        line(trace(a, b, lambda x: k(x) + 3.5), "ffc37c", 1.1)
        line(trace(a, b, lambda x: f(x) - 7), "8f9dba", 1.9)
        for x in range(a, b, 26):
            line([(x, f(x)), (x, f(x) - 8)], "727b97", 1.6)
        geranium(617, 938, f, d, False)
        halo(782, k(782) + 34, 270, 31, "ffc356", 0.27)

    windows(462, 618, lambda x: 540, lambda x: 601, 37)
    column(540, 537, 63, 8)

    poly(
        [
            (442, 827),
            (1040, 855),
            (1040, 1020),
            (938, 1020),
            (915, 892, 698, 875, 580, 979),
            (442, 994),
        ],
        vert(834, 172, "38233b", "a75346", "643142", "1b1831"),
    )
    line([(547, 976), (688, 856, 930, 893, 959, 1025)], "f6985e", 6)
    line([(547, 981), (688, 861, 930, 898, 959, 1030)], "ffdf93", 1.5)
    for x in range(536, 952, 21):
        y = 848 + 0.055 * (x - 630)
        line(
            [(x, y), (x - 1, y + (-0.024 * (x - 765) ** 2 / 29 + 40))], "30172f86", 1.1
        )
    for j in range(3):
        line(
            [(458, 809 + j * 11), (970, 837 + j * 11)],
            ["c6b5a5", "716f83", "eb9b7a"][j],
            2.5,
        )
    for x in range(480, 981, 21):
        y = 809 + 0.055 * (x - 458)
        rect(x, y, 3, 25, "847180")
    line([(485, 839), (970, 865)], "281529", 7.5)
    line([(485, 837), (970, 863)], "ffd597", 2.2)

    poly([(544, 980), (680, 853, 871, 928, 965, 984)], "291731")
    for i in range(980):
        x = uniform(572, 922)
        v = abs(x - 741) / 180
        y = uniform(912 + v * v * 57, 981)
        lamp(x, y, uniform(0.45, 1.35), 2)
    halo(744, 951, 204, 52, "ffb22a", 0.49)
    for x in (550, 924):
        column(x, 861, 121, 18)


def right_wall():
    slope = lambda x: sqrt(max(0, (x - 937) / 156))
    f = lambda x, y: 544 + (y - 544) * (0.79 + 0.32 * slope(x))
    a, b = 937, 1090
    band(
        a,
        b,
        lambda x: f(x, 83),
        lambda x: f(x, 1018),
        horiz(a, b - a, "4d2138", "763248", "5a2647", "46204b", "421b3c"),
    )
    for j in range(15):
        base = 83 + j * 64
        band(
            a,
            b,
            lambda x: f(x, base),
            lambda x: f(x, base + 57),
            horiz(
                a,
                b - a,
                *(
                    ["934861", "d17065", "8d4357", "693457"]
                    if j % 3 == 1
                    else ["85434d", "a75557", "914568", "713665"]
                ),
            ),
        )
        line(trace(a, b, lambda x: f(x, base + 2)), "ffb57c62", 1.5)
        for x in range(941, 1082, 36):
            line([(x, f(x, base)), (x, f(x, base + 58))], "3d21458c", 0.8)
    for x in (945, 1001, 1063):
        for y in (217, 509, 796):

            def panel(t1, t2, k, c):
                band(x + k, x + 26 - k, lambda x: f(x, t1), lambda x: f(x, t2), c)

            panel(y, y + 202, 0, "cd7b6a")
            panel(y + 2, y + 199, 1, "3c213d")
            panel(
                y + 9, y + 190, 4, vert(y, 193, "231739", "372550", "5b2554", "ec8e6e")
            )
            panel(y + 102, y + 106, 3, "180f29")
    for y in (633, 721, 864):
        band(a, b, lambda x: f(x, y), lambda x: f(x, y + 11), "63223f")
        line(trace(a, b, lambda x: f(x, y)), "fc927a", 1.2)
    for v in np.linspace(0.12, 1, 7):
        x = 937 + 150 * v * v
        y = f(x, 83)
        halo(x, y + 18, 22, 87, "c84eff", 0.8)
        oval(x, y, 6, 3, "ffc2eb")
    halo(1059, 915, 139, 267, "ec3dc4", 0.48)


cx, edge, HZ = 247, 614, 554


def proj(x):
    u = min(1, max(0, (x - cx) / (edge - cx)))
    return 1 - 0.297 * (1 - sqrt(1 - u * u))


def deck(n, x, d=0):
    return HZ + (231 + n * 210 + d - HZ) * proj(x)


def riser(n):
    top = 231 + n * 210 + 97
    foot = top + 124

    def xx(t):
        return 317 + 49 * t + 20 * sin((t - 0.5) * pi)

    def yy(t):
        return foot - 136 * t

    poly(
        [(xx(0), foot), (xx(1), top - 12), (xx(1) + 86, top - 12), (xx(0) + 86, foot)],
        "2a1d35",
    )
    for i in range(20):
        t = i / 20
        x = xx(t)
        y = yy(t)
        rect(x, y, 86, 7, vert(y, 7, "f7bc6a", "965947", "492835", "1e1b2d"))
        line([(x, y), (x + 86, y)], "ffd388", 1.15)
        for k in range(5):
            rect(x + 12 + k * 14, y, 0.8, 6, "4122349a")
    for dx in (-4, 78):
        f = [(xx(t) + dx, yy(t) - 7) for t in np.linspace(-0.07, 1.02, 34)]
        for off, w, c in (
            (0, 16, "16172c"),
            (-3, 9, "ac7664"),
            (-4, 5, "38223c"),
            (-6, 1.2, "ffd4ac"),
            (-15, 4, "291532"),
        ):
            line([(x, y + off) for x, y in f], c, w)
        for t in np.arange(0.09, 1, 0.17):
            rect(xx(t) + dx, yy(t) - 22, 1.5, 14, "aba09c")


def terraces():
    rect(0, 6, 245, 1195, "1b1428")
    for n in range(-1, 4):
        f = lambda x: deck(n, x)
        k = lambda x: deck(n, x, 100)
        bot = lambda x: deck(n, x, 210)
        if n >= 0:
            ry = 231 + 210 * n + (100 if n < 2 else 0)
            back = lambda x: HZ + (ry - HZ) * (1.406 - proj(x))
            band(
                289,
                edge,
                lambda x: k(x) if n < 2 else f(x),
                back,
                horiz(289, 325, "502038", "ae4b39", "ff9554", "863046", "552039"),
            )
            for u in (0, 5, 13):
                line(
                    trace(
                        310,
                        edge,
                        lambda x: back(x) + u * (1 if n > 1 else -1) * (edge - x) / 315,
                    ),
                    ["e3864a", "f9c785", "421f32"][[0, 5, 13].index(u)],
                    2.3,
                )
            if n < 2:
                for u in range(380, 596, 32):
                    oval(u, back(u) - 6, 3, 1.7, "ffe38a")
                    halo(u, back(u) - 4, 17, 9, "ffb648", 0.6)

    for j in range(2):
        top = 729 + 18 * j
        q = lambda x: top + 2 * sin(0.023 * x) + 0.00041 * (x - 451) ** 2
        band(
            434,
            612,
            q,
            lambda x: q(x) + 14,
            horiz(443, 172, "241426", "e68548", "7b3246"),
        )
        line(trace(435, 611, q), "ffbe74", 1.25)
    windows(456, 595, lambda x: 761, lambda x: 859, 36, 1)
    column(515, 748, 94, 9)
    for j in (0, 15):
        line([(469, 817 + j), (591, 796 + j)], "411a29", 4)
        line([(469, 815 + j), (591, 794 + j)], "ffd399", 1.3)
    for x in range(480, 594, 23):
        steel(x, 815 - 0.18 * (x - 469), 3, 17)
    for n in range(-1, 4):
        y = 231 + 210 * n
        rect(
            0,
            y + 81,
            290,
            153,
            vert(y + 81, 153, "2a1532", "96342b", "cf672d", "ac482e", "3b2133"),
        )
        windows(-9, 243, lambda x: y + 126, lambda x: y + 224, 49)
        for x in (65, 131):
            rect(x, y + 124, 5, 91, "733832")
            rect(x + 4, y + 125, 1, 88, "dea16d")
        poly(
            [(0, y + 90), (290, y + 84), (234, y + 131), (0, y + 124)],
            vert(y + 90, 42, "442039", "b65032", "ed9740"),
        )
        for x in range(18, 235, 44):
            oval(x, y + 116, 5, 2, "fff6bc")
            halo(x, y + 116, 26, 21, "ffa032", 0.67)
        if n >= 0:
            rect(
                242,
                y + 85,
                237,
                125,
                horiz(240, 239, "541d35", "804139", "392231", "291834"),
            )
            windows(253, 427, lambda x: y + 117, lambda x: y + 212, 39, 1)
            rect(240, y + 91, 206, 55, vert(y + 91, 55, "2a0f24ee", "702e2100"))
            halo(321, y + 160, 102, 86, "ffa32b", 0.64)
            riser(n)
            column(454, y + 93, 136, 22)
            line([(243, y + 102), (469, y + 108)], "471326", 5)
        if n < 0:
            rect(279, 198, 105, 22, "192c4588")
            for x in range(283, 382, 13):
                line([(x, 198), (x + 9, 220)], "5f88a8", 1.2)
            rect(279, 196, 105, 2, "ffc389")
        column(190, y + 95, 127, 33)
        rect(
            158, y + 89, 59, 138, horiz(158, 59, "72223b", "b13a39", "c6433c", "8a2840")
        )
        rect(159, y + 103, 54, 49, vert(y + 103, 49, "2a0d23ba", "81283500"))
        for x in range(0, 285, 27):
            steel(x, y + 191, 3.8, 23)
        for j in (186, 202):
            rect(0, y + j, 280, 4, "333144")
            rect(0, y + j, 280, 1.4, "ffdabb")
        if n < 3:
            rect(0, y + 211, 248, 4, "ffa45c")

    for n in range(-1, 4):
        f = lambda x: deck(n, x)
        k = lambda x: deck(n, x, 98)
        right = edge if n >= 0 else 279
        y = f(0)
        band(
            -4,
            right,
            f,
            k,
            horiz(0, 620, "332239", "562137", "233548", "6a5670", "372943", "211a34"),
        )
        if n >= 0:
            for x in range(249, 614, 8):
                line([(x, f(x)), (x, k(x))], "78949c7e", 1 if x % 3 == 0 else 2)
            for off, w, c in (
                (-10, 3, "5e5e6c"),
                (-11, 1, "ccd9c7"),
                (82, 2, "4d2a36"),
                (91, 4, "8a453b"),
                (95, 3, "331732"),
                (97, 1, "ffc083"),
            ):
                line(trace(237, right, lambda x: deck(n, x, off), 1), c, w)
            for x in range(249, 614, 19):
                line([(x, f(x) - 11), (x, f(x) + 3)], "828199", 2)
            geranium(248, edge - 1, f, lambda x: 84 * proj(x), True)
            if n > 0:
                geranium(0, 213, f, lambda x: 86, True)
        if n >= 0:
            band(
                0,
                474,
                lambda x: deck(n, x, 100),
                lambda x: deck(n, x, 158),
                vert(y + 100, 56, "160b22bd", "2b183000"),
            )

        x0 = -2 if n < 1 else 209
        x1 = 277 if n < 0 else 252
        for t, h, c in [
            (0, 10, "d73641"),
            (10, 17, "922433"),
            (27, 12, "164369"),
            (39, 16, "ad2b37"),
            (55, 16, "c63439"),
            (71, 12, "963045"),
            (83, 11, "173654"),
            (94, 8, "50213e"),
        ]:
            v = (
                lambda x: y
                + (0.001 * (x - 238) if n >= 0 else 0.00037 * (x - 332))
                * (238 - x)
                * 0.48
            )
            band(
                x0,
                x1,
                lambda x: v(x) + t,
                lambda x: v(x) + t + h + 1,
                vert(y + t - 9, h + 12, c, c, "38132a"),
            )
            line(
                trace(x0, x1, lambda x: v(x) + t + 1),
                "ff966d87" if t not in (27, 83) else "4396aa",
                1.65,
            )
        for x in range(34, int(x1), 66):
            if x >= x0:
                rect(x, v(x), 1, 95, "1a0a2176")
        line(trace(0, 250, lambda x: v(x) + 101), "fc9c65", 1.7)
        line(trace(0, 250, lambda x: v(x) + 104), "4c2331", 3)
        if n > 0:
            for x in range(12, 215, 47):
                dot(x, y + 109, 4, "111329")
                oval(x, y + 110, 2.8, 2, "fedca4")
                halo(x, y + 110, 15, 12, "ffb532", 0.62)


def bank(y):
    d = y - 1024
    return 601 - 0.155 * d - 0.00284 * d * d


def shore(off=0):
    return [(bank(y) - off, y) for y in range(975, 1416, 3)]


def quay():
    rect(0, 976, W, 445, vert(976, 429, "392036", "533346", "352a43", "231f3c"))
    halo(469, 1099, 380, 195, "ef7946", 0.5)
    halo(94, 1312, 336, 179, "ff9059", 0.47)
    for i in range(-11, 14):
        line([(346 + 25 * i, 975), (380 + 67 * i, 1408)], "24152882", 1)
    for i in range(15):
        y = 984 + i * 14 + 0.95 * i * i
        rect(0, y, 603, 1.3, "24152895")
        rect(0, y + 1, 603, 0.7, "ffe08a35")
    for u, v, z in [
        (541, 1015, 34),
        (499, 1074, 47),
        (390, 1138, 55),
        (310, 1222, 77),
        (141, 1320, 103),
    ]:
        points = []
        for a in np.arange(0, 14, 0.09):
            points.append((u + z * a / 14 * cos(a), v + z * 0.51 * a / 14 * sin(a)))
        line(points, "a96b68a9", z * 0.13)
        line(points, "3d1e38a3", z * 0.075)
    line(shore(19), "201731", 43)
    line(shore(17), "ad7362", 30)
    line(shore(15), "74414b", 23)
    line(shore(4), "ffbc75", 3)
    line(shore(2), "984748", 2)
    for y in range(990, 1399, 18):
        x = bank(y)
        line([(x - 3, y), (x - 28, y - 5)], "39233a", 1)

    poly(
        [(0, 971), (438, 971), (450, 1078), (405, 1138, 221, 1198, 0, 1246)],
        vert(970, 290, "412337", "a94b3c", "501e34"),
    )
    line([(249, 1171), (376, 1134, 420, 1107, 449, 1075)], "ef8458", 4)
    line([(249, 1161), (372, 1126, 420, 1099, 449, 1067)], "311734", 4)
    for i in range(10):
        t = i / 9
        x = 250 + 196 * t
        y = 1167 - 61 * t - 32 * t * t
        steel(x, y - 32, 4, 29)
    for j in (0, 17):
        line(
            [(249, 1139 + j), (346, 1111 + j, 421, 1081 + j, 448, 1043 + j)],
            "151630",
            5,
        )
        line(
            [(249, 1137 + j), (346, 1109 + j, 421, 1079 + j, 448, 1041 + j)],
            "e2baa2",
            1.8,
        )
    for i, y in enumerate((994, 1015, 1040, 1072, 1110, 1153, 1204, 1263, 1324, 1394)):
        x = bank(y) - 43 - (0.00021 * (y - 1080) ** 2)
        w = 6 + i * 0.77
        halo(x, y, 5 * w, 2.6 * w, "ffb048", 0.7)
        halo(x, y + 1.75 * w, 1.3 * w, 5 * w, "ffbd5c", 0.48)
        oval(x, y + 0.44 * w, w * 1.2, w * 0.61, "1f1d30")
        rect(
            x - w,
            y - 0.36 * w,
            2 * w,
            w,
            horiz(x - w, w * 2, "331a28", "b06a37", "42232b"),
        )
        oval(x, y - 0.29 * w, w, 0.48 * w, "fab64c")
        oval(x, y - 0.36 * w, w * 0.86, 0.36 * w, "fffacc")
        star(x, y - 2, 0.9 + i * 0.11, 3)


def waterfront():
    for y, c in [(967, "392034"), (970, "865143"), (972, "efac63"), (973, "2a1727")]:
        rect(597, y, 483, 3, c)

    poly(
        [(0, 1069), (246, 1069), (246, 1255), (0, 1361)],
        horiz(0, 246, "672037", "a13532", "994332", "611932"),
    )
    windows(-5, 169, lambda x: 1104 - 0.13 * x, lambda x: 1350 - 0.42 * x, 53)
    for x in (18, 125, 203):
        t = 1347 - 0.42 * x
        column(x, 1062, t - 1062, 14)
        halo(x, t, 61, 21, "ff8b2c", 0.4)
    for off, c, w in [
        (0, "431833", 16),
        (-8, "bc4932", 7),
        (-12, "ffbc68", 2),
        (7, "2c324c", 7),
    ]:
        line([(0, 1152 + off), (260, 1111 + off)], c, w)
    for j in range(4):
        line([(0, 1144 + j * 19), (245, 1104 + j * 15)], "3f27364a", 1.6)
    poly(
        [(-4, 1068), (279, 1033), (270, 1102), (-4, 1148)],
        vert(1040, 127, "6b112b", "b23737", "291936"),
    )
    for i in range(3):
        line(
            [(-5, 1151 - 14 * i), (267, 1103 - i * 13)],
            ["f78352", "11324f", "de5747"][i],
            6,
        )
    geranium(0, 260, lambda x: 1061 - x * 0.148, lambda x: 67, True)
    for x in range(15, 241, 43):
        y = 1157 - 0.18 * x
        oval(x, y, 6.4, 2.6, "ffca62")
        halo(x, y + 3, 32, 47, "ff9525", 0.75)
    rect(0, 1157, 149, 186, vert(1157, 186, "24172e70", "280e2100"))

    for x, y, r in [(255, 1213, 19), (224, 1243, 34), (181, 1251, 19)]:
        oval(x, y + 15, 1.4 * r, 0.34 * r, "17102993")
        poly(
            [
                (x - r * 0.84, y - 22),
                (x + r * 0.84, y - 22),
                (x + r * 0.55, y + 16),
                (x - r * 0.55, y + 16),
            ],
            horiz(x - r, 2 * r, "101527", "753939", "301429"),
        )
        for _ in range(340):
            z = rng.random()
            u = x + uniform(-1, 1) * r * (1 - z) ** 0.68
            v = y - 20 - r * 3.56 * z
            oval(
                u,
                v,
                2.6,
                4,
                choose(["1a322c", "0b2324", "335341", "17242b", "0a1a24", "33452c"]),
            )
        for _ in range(49):
            z = rng.random()
            lamp(
                x + uniform(-1, 1) * r * (1 - z) ** 0.68,
                y - 20 - r * 3.56 * z,
                uniform(0.67, 1.62),
                1,
            )
    for _ in range(260):
        x = uniform(486, 1078)
        y = uniform(0, 280)
        if (
            x > 554 - 70 * (1 - y / 280) ** 2
            and (y < 115 or x < 790)
            and (x < 938 or y < 50)
        ):
            star(x, y, uniform(0.28, 1.26), 0)

    for x, y in (
        (37, 198),
        (303, 224),
        (552, 292),
        (723, 414),
        (947, 177),
        (540, 423),
        (228, 631),
        (760, 837),
        (189, 810),
        (425, 1062),
        (73, 1144),
        (604, 667),
        (937, 620),
    ):
        star(x, y, 1.36, 4)


def city():
    global g, sparks, rng, choose, uniform
    rng = random.Random(881224)
    choose = rng.choice
    uniform = rng.uniform
    surface = cairo.ImageSurface(cairo.FORMAT_RGB24, W * S, H * S)
    g = cairo.Context(surface)
    g.scale(S, S)
    g.set_line_join(cairo.LINE_JOIN_ROUND)
    sparks = []
    sky()
    gallery()
    right_wall()
    quay()
    terraces()
    waterfront()
    surface.flush()
    im = Image.frombuffer(
        "RGB", (W * S, H * S), surface.get_data(), "raw", "BGRX", 0, 1
    )
    return im.resize((W, H), Image.Resampling.LANCZOS), np.array(sparks, np.float32)


SECONDS = 18
JETS = 12


def nocturne(stage, t):
    t %= SECONDS
    phase = tau * t / SECONDS
    stage.relight(t, phase)
    stage.canal_water(t, phase)
    for j in range(JETS):
        u = (j - 5.5) / 5.5
        x = 874 + 180 * u
        y = 1118 + 60 * u**2 + 18 * u
        h = pressure(t, phase, u)
        stage.plume(t, phase, j, x, y, h)
    stage.fans(t, phase)
    stage.flecks(t, phase)
    return stage.expose()


def pressure(t, a, u):
    def pulse(when, width):
        q = abs(t - when)
        return max(0, 1 - (min(q, SECONDS - q) / width) ** 2) ** 2

    fan = 1 - 0.66 * abs(u) ** 1.4
    ripple = 0.5 + 0.5 * cos(4 * a - 3.1 * u + 0.22)
    hush = 1 - 0.77 * pulse(11.04, 1.93)
    silk = 105 + fan * 109 + 109 * ripple + 30 * sin(3 * a + 4 * u)
    first = pulse(3.05, 1.95)
    roll = pulse(7.15 + u * 1.22, 1.68)
    finale = pulse(15.13, 2.06)
    silk += first * (122 * fan - 39) + roll * (104 * fan - 26)
    silk += finale * (211 * exp(-4.6 * u * u) + 44 * cos(9 * u))
    return 18 + hush * silk


class Stage:
    def __init__(self, folder):
        self.fx = compile_effects(folder)
        f, i, p = ct.c_float, ct.c_int, ct.c_void_p
        for name, types in dict(
            setup=[p, p, i],
            relight=[f, f],
            canal_water=[f, f],
            plume=[f, f, i, f, f, f],
            fans=[f, f],
            flecks=[f, f],
            finish=[p],
        ).items():
            call = getattr(self.fx, name)
            call.restype = None
            call.argtypes = types
            setattr(self, name, call)
        self.frame = np.zeros((1920, 1080, 4), np.uint8)
        self.frame[:, :, 3] = 255
        img, led = city()
        self.lights = led.copy()
        base = np.ascontiguousarray(img)
        self.setup(base.ctypes.data, led.ctypes.data, len(led))

    def expose(self):
        self.finish(self.frame.ctypes.data)
        return self.frame


FONT = {
    "C": "74447",
    "A": "25755",
    "N": "57775",
    "L": "44447",
    "I": "72227",
    "T": "72222",
    "Y": "55222",
}


def marquee():
    width = 23
    chars = np.full((17, width), 32, np.uint8)
    ink = np.zeros((17, width, 3), np.uint8)
    for line, word in [(1, "CANAL"), (7, "CITY")]:
        for pos, char in enumerate(word):
            i = width // 2 - 2 * len(word) + 1 + 4 * pos
            for d, num in enumerate(FONT[char]):
                for j in range(3):
                    if int(num) & (4 >> j):
                        chars[line + d, i + j] = ord("M")
                        ink[line + d, i + j] = (225, 218, 192)
        if word == "CANAL":
            chars[line + 1 : line + 4, 11] = [ord("\\"), ord("N"), ord("\\")]
    chars[13, 6:17] = list(b"H A K A T A")
    ink[13, 6:17] = (255, 192, 89)
    chars[0, :] = 45
    ink[0, :] = (91, 148, 208)
    chars[15, :] = 61
    chars[16, :] = 45
    ink[15:, :] = (255, 158, 74)
    chars[:15, 0] = chars[:15, -1] = 124
    ink[:15, 0] = ink[:15, -1] = (138, 98, 123)
    return chars, ink


class Illumination:
    def __init__(self, points, face):
        self.font = face
        self.panel = marquee()
        y, x = np.indices((ROWS, COLS))
        self.x = x = x.ravel() * 6 + 3
        self.y = y = y.ravel() * 9 + 4
        self.sky = (y < 294) & (x > 466 + 0.26 * y) & (x < 966 - 0.73 * y)
        self.gold = np.zeros((ROWS, COLS), np.int16)
        x, y, sz, kind, phi, rate, seed = points.T
        lat = (x >= 0) & (x < 1080) & (y >= 0) & (y < 1404)
        px = (x // 6).astype(int)
        py = (y // 9).astype(int)
        np.add.at(self.gold, (py[lat & (kind == 1)], px[lat & (kind == 1)]), 1)
        self.gold = self.gold.ravel()
        loc = lat & (px > 1) & (px < COLS - 2) & (py > 1) & (py < ROWS - 2)

        q = loc & (
            (kind == 0) | (kind == 4) | (kind == 3) | ((kind == 1) & (seed > 0.90))
        )
        self.index = py[q] * COLS + px[q]
        self.amp = sz[q]
        self.kind = kind[q]
        self.phi = phi[q]
        self.rate = rate[q]
        self.seed = seed[q]

        self.treads = []
        for level in range(4):
            y0 = 231 + level * 210 + 97
            for row in range(ROWS):
                dy = row * 9 + 4 - y0
                if not (5 + (3 - level) * 2.8) < dy < 111 - level * 3:
                    continue
                u = (124 - dy) / 136
                col = round((317 + 49 * u + 20 * np.sin((u - 0.5) * np.pi)) / 6)
                j = COLS * row + col
                self.treads.append((j, row))

        rng = np.random.default_rng(1224)
        count = 1660
        self.dust = rng.choice(COLS * ROWS, count, replace=False)
        self.phase = rng.uniform(0, tau, count)
        self.speed = rng.integers(3, 11, count)
        self.spark = rng.random(count)
        self.grain = rng.random(COLS * ROWS)

    def expose(self, rgb, t):
        font = self.font
        tiles = split_cells(rgb)
        samples = tiles @ LUMA
        mean = samples.mean(1)
        hi = samples.max(1)
        lo = samples.min(1)
        detail = mean - soften(mean)
        bulbs = self.gold > 0
        light = mean + 0.58 * detail + 0.10 * (hi - mean)

        level = np.interp(
            light, [0, 22, 43, 76, 124, 193, 255], [0, 9, 28, 68, 131, 207, 255]
        ).astype("f")
        level[self.sky] *= 0.63
        codes = shade(level, font)
        sharp = ((hi - lo) > 50) & (level < 143)
        codes[sharp] = font.edges[
            ((samples[sharp] - mean[sharp, None]) @ font.profiles).argmax(1)
        ]
        blank = self.sky & (hi < 105)
        codes[blank] = np.where(
            self.grain[blank] > 0.84, 58, np.where(self.grain[blank] > 0.44, 46, 32)
        )
        c = tiles.mean(1)
        warmth = bulbs & (mean > 68)

        c[warmth] *= [1.08, 0.94, 0.69]
        c[bulbs & ~warmth] *= [0.63, 0.88, 0.84]
        luma = c @ LUMA
        hue = c - luma[:, None]
        energy = np.interp(
            level, [0, 9, 19, 47, 104, 163, 215, 255], [0, 3, 10, 27, 68, 107, 142, 171]
        ).astype("f")
        energy *= np.where(bulbs, 1.08, 1)
        val = energy / np.maximum(font.cover[codes], 0.175)
        mix = val[:, None] + hue * (
            1.52 + 0.62 * np.clip(1 - mean[:, None] / 160, 0, 1)
        )

        scale = np.maximum(1, (mix.max(1) + 0.5) / 255)
        mix /= scale[:, None] ** 0.83
        mix[blank] *= 0.7
        hot = bulbs & (hi > 160) & (hi > mean + 43) & (self.grain > 0.39)
        codes[hot] = np.where(self.grain[hot] > 0.75, ord("*"), ord("o"))
        mix[hot] = [255, 220, 123]
        white = bulbs & (level > 188)
        mix[white] = [255, 239, 174]
        mix[codes == 32] = 0
        for j, row in self.treads:
            codes[j + 1 : j + 12] = 61 if row % 3 else 45
            mix[j + 1 : j + 12] = [169, 106, 75] if row % 3 else [238, 158, 92]
            mix[j] = [251, 174, 97]
            mix[j + 12] = [234, 151, 105]
            codes[j] = codes[j + 12] = 47
        self.jets(codes, mix, t)
        self.glints(codes, mix, t)
        codes.reshape(ROWS, COLS)[29:46, 110:133] = self.panel[0]
        mix.reshape(ROWS, COLS, 3)[29:46, 110:133] = self.panel[1]
        mix[codes == 32] = 0
        return codes, (np.rint(mix.clip(0, 255) / 3).clip(0, 85) * 3).astype("uint8")

    def jets(self, codes, mix, t):
        a = tau * t / 18
        for j in range(12):
            u = (j - 5.5) / 5.5
            x, y = 874 + 180 * u, 1118 + 60 * u * u + 18 * u
            height = pressure(t, a, u)
            lean = 4.7 * np.sin(2 * a + 0.72 * j) + 4 * (j - 5) * height / 372
            dx = 3.7 * np.sin(4 * a + 0.5 * j)
            row = np.arange(int((y - height) / 9) + 1, int(y / 9))
            z = (y - row * 9 - 4.5) / height
            path = (
                x
                + lean * z
                + dx * np.sin(z * np.pi)
                + 0.7 * np.sin(z * 13 + j + a * 12)
            )
            k = row * COLS + (path / 6).astype(int)
            flick = 0.5 + 0.5 * np.cos(z * 25 - 27 * a + j)
            strength = (1 - np.power(z, 4)) * (0.23 + 0.28 * flick)
            codes[k] = np.where(
                z > 0.88, ord("*"), np.where(flick < 0.12, ord("|"), ord("H"))
            )
            mix[k] += (255 - mix[k]) * strength[:, None]
            for step in (-2, 2):
                mix[k + step] *= 1 - 0.21 * np.clip(1 - z**3, 0, 1)[:, None]

    def glints(self, codes, mix, t):
        a = tau * t / 18

        d = (0.5 + 0.5 * np.cos(self.phase + a * self.speed)) ** 10
        ix = d > 0.015
        p = self.dust[ix]
        power = d[ix, None]
        b = self.spark[ix]
        below = (mix[p].max(1) < 185) | (b > 0.62)
        codes[p] = np.where(
            below & (power[:, 0] > 0.28),
            np.where(b > 0.89, 43, np.where(b > 0.56, 42, 46)),
            codes[p],
        )
        mix[p] += power * (np.array([246, 250, 255]) - mix[p])
        v = (
            0.5
            + 0.5
            * np.sin(a * self.rate + self.phi + 0.55 * np.sin(a * 2 + self.seed * 5))
        ) ** 6
        glint = self.kind == 1
        sky = (self.kind == 0) | (self.kind == 4)
        keep = (v > 0.13) | sky
        idx = self.index[keep]
        strength = v[keep, None]
        letter = np.where(glint[keep], ord("*"), np.where(v[keep] > 0.53, 43, 46))
        codes[idx] = np.where(sky[keep] | (v[keep] > 0.35), letter, codes[idx])
        mix[idx] += strength * (np.array([255, 254, 240]) - mix[idx])
        mix[idx[sky[keep]]] = (0.18 + 0.82 * strength[sky[keep]]) * [205, 227, 255]
        large = (v > 0.64) & (
            (glint & (self.amp > 1.16))
            | ((self.kind == 4) | (self.kind == 3))
            | (sky & (self.seed > 0.84))
        )
        idx = self.index[large]
        r = (v[large] - 0.64) / 0.36
        codes[idx] = ord("W")
        mix[idx] = [255, 255, 251]
        for step, mark in ((1, 45), (-1, 45), (COLS, 124), (-COLS, 124)):
            ix = idx + step
            codes[ix] = np.where(r > 0.33, mark, codes[ix])
            mix[ix] += r[:, None] * (np.array([255, 244, 219]) - mix[ix])


N = FPS * SECONDS


class Score:
    def __init__(self, folder):
        self.scene = Stage(folder)
        self.font = Type()
        self.lights = Illumination(self.scene.lights, self.font)

    def frame(self, k):
        t = k / FPS
        rgb = np.ascontiguousarray(nocturne(self.scene, t)[:HEIGHT, :, 2::-1])
        field = Image.fromarray(rgb).resize(
            (COLS * 3, ROWS * 3), Image.Resampling.LANCZOS
        )
        marks, ink = self.lights.expose(np.asarray(field), t)
        return np.vstack([marks, ink.T])


def compile_effects(folder):
    target = Path(folder) / "effects.so"
    command = [
        "c++",
        "-std=c++17",
        "-O3",
        "-ffast-math",
        "-shared",
        "-fPIC",
        "-x",
        "c++",
        "-",
        "-o",
        str(target),
    ]
    subprocess.run(command, input=EFFECTS.encode("ascii"), check=True)
    return ct.CDLL(str(target))


EFFECTS = r"""
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>
#include <random>
using namespace std;
namespace {
constexpr int W=1080,H=1404;
constexpr float PI=3.141592653589793f,T=2*PI,L=18.f;
struct C {
    float r,g,b;
    C operator+(C v)const{return {r+v.r,g+v.g,b+v.b};}
    C operator-(C v)const{return {r-v.r,g-v.g,b-v.b};}
    C operator*(float v)const{return {r*v,g*v,b*v};}
    C operator*(C v)const{return {r*v.r,g*v.g,b*v.b};}
    C& operator+=(C v){r+=v.r;g+=v.g;b+=v.b;return *this;}
};
constexpr C amber={1,.56,.115}, ivory={1,.91,.60}, frost={.81,.92,1}, white={1,1,1};
float sat(float u){return clamp(u,0.f,1.f);}
float sq(float x){return x*x;}
float cube(float x){return x*x*x;}
float smooth(float x){x=sat(x);return x*x*(3-2*x);}
float cycle(float a){return a-floorf(a);}
float bell(float t,float mid,float width){
    float d=abs(t-mid);d=min(d,L-d);
    return sq(sat(1-sq(d/width)));
}
float gauss(float x){float v=sat(1-x*.135f);v*=v;v*=v;return v*v;}
C mix(C a,C b,float w){return a+(b-a)*w;}
C base[W*H],im[W*H];
float grain[W*H];
mt19937 gen;
float rnd(){return (gen()>>8)/16777216.f;}
struct Lamp{float x,y,r,kind,phase,rate,seed;};
struct Droplet{float a,b,v,q,p;};
vector<Lamp> bulbs,air,river;
vector<Droplet> drops;
float ripple[256*256];
inline float noise(float x,float y){
    int i=(int)x,j=(int)y;
    float u=x-i,v=y-j;
    i&=255;j&=255;
    int k=(i+1)&255,j2=(j+1)&255;
    return (1-v)*((1-u)*ripple[256*j+i]+u*ripple[256*j+k])+
             v*((1-u)*ripple[256*j2+i]+u*ripple[256*j2+k]);
}
void spark(float x,float y,float r,C col){
    if(x<1||x>W-2||y<1||y>H-2)return;
    if(r<1.f){
        int u=x,v=y;
        float f=x-u,h=y-v;
        C* p=im+v*W+u;
        p[0]+=col*((1-f)*(1-h));p[1]+=col*(f*(1-h));
        p[W]+=col*((1-f)*h);p[W+1]+=col*(f*h);
        return;
    }
    int x0=max(0,int(x-r)),x1=min(W-1,int(x+r));
    int y0=max(0,int(y-r)),y1=min(H-1,int(y+r));
    float scale=1/(r*r);
    for(int j=y0;j<=y1;j++) {
        C *p=im+j*W;
        float v=1-sq(j-y)*scale;
        for(int i=x0;i<=x1;i++)p[i]+=col*sq(max(0.f,v-sq(i-x)*scale));
    }
}
void pool(float x,float y,float rx,float ry,C col){
    int x0=max(0,int(x-rx)),x1=min(W-1,int(x+rx));
    int y0=max(0,int(y-ry)),y1=min(H-1,int(y+ry));
    for(int j=y0;j<=y1;j++) {
        float v=1-sq((j-y)/ry);
        C *p=im+j*W;
        for(int i=x0;i<=x1;i++)p[i]+=col*cube(max(0.f,v-sq((i-x)/rx)));
    }
}
void gleam(float x,float y,float r,C light) {
    if(r<1.2f)return;
    spark(x,y,r*.24f,light);
    pool(x,y,r*1.35,r*1.35,light*.088f);
    for(int a=-1;a<=1;a+=2) for(int d=1;d<r;d++){
        float z=d/r;
        float m=1.12+1.28*sq(1-z);
        C c=light*cube(1-z);
        spark(x,y+d*a,m,c);
        spark(x+d*a*.84f,y,m,c*.72f);
        if(z<.52f)for(int b=-1;b<=1;b+=2)
            spark(x+d*a*.78f,y+d*b*.78f,1.1,c*.45f);
    }
}
float edge(float y){float d=y-1024;return 601-.155f*d-.00284f*d*d;}
float strand(float y){float d=y-975;return 647+68*sinf(d*.017f-.18f)+.14f*(y-1100);}
float width(float y){return 12+(y-975)*.059f;}
float score(float t,float y,float x) {
    float v=(y-286)*.0031f+(x-366)*.00091f;
    if(y>962&&x>500)v=2.31f+.0036f*(y-978);
    return bell(t,v,.535f)+.65f*bell(t,5.07f+.00235f*x+.0015f*y,.48f)
        +.92f*bell(t,15.2f-.00257f*(y-238),.60f);
}
}
extern "C" void setup(const uint8_t *rgb,const Lamp* leds,int n) {
    gen.seed(2812);
    bulbs.assign(leds,leds+n);air.clear();river.clear();drops.clear();
    for(float &q:ripple)q=rnd()-.5f;
    for(int y=0;y<H;y++)for(int x=0;x<W;x++){
        int i=y*W+x;
        C c{rgb[3*i]/255.f,rgb[3*i+1]/255.f,rgb[3*i+2]/255.f};
        float vignette=1-.19f*sq((x-561)/582.f)-.135f*sq((y-695)/712.f);

        float f=.66f+.33f*smooth((c.r-.30f)*1.9f);
        if(y<420&&x>480)f+=.23f*(1-smooth((y-240)/180.f));
        C gain={1.f,.97f,1.09f};
        c=c*gain*(vignette*f)+C{.004f,.008f,.035f};
        base[i]=c;
        grain[i]=(rnd()+rnd()-1)*.027f;
    }
    for(int i=0;i<810;i++){
        float x=W*rnd(),y=H*rnd(),z=rnd();
        air.push_back({x,y,.55f+1.71f*powf(z,4),0,T*rnd(),3+floorf(7*rnd()),rnd()});
    }
    for(int i=0;i<6050;i++){
        float y=975+428*rnd();
        float x=strand(y)+(2*rnd()-1)*width(y);
        river.push_back({x,y,.36f+1.12f*rnd(),0,T*rnd(),2+floorf(7*rnd()),rnd()});
    }
    for(int i=0;i<12200;i++)drops.push_back({T*rnd(),rnd(),rnd(),rnd(),rnd()});
}
extern "C" void relight(float t,float turn){
    memcpy(im,base,sizeof(base));
    float quiet=1-.70f*bell(t,11.04,1.71);
    for(auto &l:bulbs){
        float x=l.x,y=l.y;
        float w=.5f+.5f*sinf(turn*l.rate+l.phase+.55f*sinf(turn*2+l.seed*5));
        float glint=sq(sq(w));
        float wave=score(t,y,x);
        if(l.kind==0||l.kind==4){
            float z=.13f+glint*.91f;
            spark(x,y,l.r*1.9f,frost*(z*2.1f));
            if(l.seed>.83f||l.kind==4)gleam(x,y,(l.kind?23.f:13.f)*glint,frost*glint);
            continue;
        }
        if(l.kind==3){
            float z=.38f+wave+glint*.23f;
            pool(x,y,32,21,amber*(.67f*z));
            spark(x,y,9,ivory*z);
            if(l.seed>.4f)gleam(x,y,27*wave,ivory*wave*1.35f);
            continue;
        }
        float f=quiet*(.14f+glint*1.28f+wave*(.62f+1.34f*w));
        spark(x,y,1.78f*l.r,C{1,.765f,.361f}*(f*1.02f));
        if(l.r>.98f) spark(x,y,l.r*4.2f,amber*(f*.107f));
        if(l.seed>.964f){
            float z=(.68f*glint+.47f*wave)*quiet;
            gleam(x,y,l.r*25*z,ivory*(z*1.93f));
        }
    }
    for(int j=0;j<2;j++){
        float a=cycle((t+(j?-7.82f:.31f))/18)*18;
        if(a>1.8)continue;
        for(int i=0;i<170;i++) {
            float f=(a-i*.0027f)/1.27f;
            if(f<0||f>1)continue;
            float z=sq(1-i/170.f)*smooth(f*5)*smooth((1-f)*4.5f);
            float x=925-342*f-j*67,y=17+162*f+j*36;
            spark(x,y,1.7f,frost*(z*1.75f));
            if(i==0)gleam(x,y,22*z,frost*(z*1.6f));
        }
    }
}
extern "C" void canal_water(float t,float a){
    for(int y=976;y<H;y++){
        float d=y-976;
        float bank=edge(y),z=d/428;
        float baseShift=6*sinf(a*3+y*.19f)+4*sinf(a*2+y*.248f);
        float n1=823+5*cosf(a*3),n2=150+4*sinf(a*3);
        float n3=983+7*sinf(a*2),n4=503+6*cosf(a*2);
        float s=strand(y),w=width(y);
        for(int x=int(bank);x<W;x++){
            float scale=1-.24f*z;
            float f=noise(x*.044f,n1+scale*y*.32f);
            float g=noise(n2+x*.016f,y*.14f+n3);
            float h=noise(x*.007f+n4,y*.066f);
            float r=noise(x*.123f+32+3*sinf(a),y*.72f+3*cosf(a));
            float u=(y*.111f+x*.027f)+a*3+g*2+h*4;
            float k=.14f*sinf(u)+g+.66f*f+.47f*h+.34f*r;
            int v=clamp(int(956-d*.89f+(k*100+baseShift)*(1+.77f*z)),158,973);
            int q=clamp(int(x+f*39+h*75+k*54+baseShift),0,W-1);
            C c=im[v*W+q];
            C dark=mix({.030f,.048f,.133f},{.015f,.215f,.292f},z);
            float light=sq(sat(.25f+1.74f*k));
            C water=dark*(.65f+.72f*k)+c*C{.68f,.60f,.84f}*(.17f+.72f*light);
            float close=gauss(sq((x-s+35*k)/(46.f+25*z)));
            water+=amber*(close*(.079f+.43f*light));
            water+=C{.15f,.49f,.60f}*(z*light*.40f);
            float dist=abs(x-s);
            if(dist<w+3){
                float arm=dist<w?(.56f+.38f*r+.15f*h):.11f;
                water=amber*(arm*.36f)+C{.08,.038,.06};
                if(dist>w-1)water+=ivory*.28f;
            }
            im[y*W+x]=water;
        }
    }
    for(auto&l:river){
        float z=.5f+.5f*sinf(a*l.rate+l.phase);
        float f=score(t,l.y,l.x);
        float watt=(.24f+.61f*z+.47f*f)*(1-.64f*bell(t,11,1.6));
        spark(l.x,l.y,l.r*1.49f,mix(amber,ivory,z)*(watt*1.47f));
        if(l.seed>.992f)gleam(l.x,l.y,(f+sq(sq(z)))*16,ivory*watt);
    }
}

namespace {
C dye(float t){
    static const C keys[]={{1,.127,.503},{.70,.175,1},{.16,.37,1},{.055,.82,1},
        {.26,.58,1},{.765,.21,1},{1,.163,.44},{1,.45,.15},{1,.68,.24},{1,.127,.503}};
    float w=cycle(t/18)*9;int k=int(w);
    return mix(keys[k],keys[k+1],smooth(w-k));
}
}
extern "C" void plume(float t,float a,int j,float x,float y,float h){
    C hue=dye(t-.094f*j+.41f), core=mix(hue,white,.34f);
    float p=h/372;
    float lean=4.7f*sinf(2*a+.72f*j)+4*(j-5)*p;
    float dx=3.7f*sinf(a*4+j*.5f);
    float tx=x+lean,ty=y-h;

    for(int row=max(0,int(ty)-19);row<976;row++){
        float v=smooth((row-ty+20)*.026f);
        for(int u=max(0,int(x-60));u<min(W,int(x+61));u++){
            float w=gauss(sq((u-tx)/36))*v;
            im[row*W+u]=im[row*W+u]*(1-.335f*w);
        }
    }

    for(int v=int(y);v<H;v++){
        float zz=v-y;
        float u=(v+.4f*j);
        float offset=24*noise(55+u*.34f,12*j+5*sinf(a)+20)+8*sinf(a*3+.52f*u);
        float width=8+zz*.071f;
        float cx=x+offset+lean*.12f-zz*.054f;
        float flicker=.52+.49*sinf(a*3+v*.56f+offset*.47f);
        float k=(.083f+.86f*sq(flicker))*sq(sat(1-zz/(1.1f*h+90.f)));
        for(int i=max(0,int(cx-4*width));i<min(W,int(cx+4*width));i++){
            float b=abs(i-cx)/width;
            im[W*v+i]+=hue*(k*(.53f*gauss(b*b)+.22f*gauss(.115f*b*b))+.143f*gauss(.071f*b*b)*sat(1-zz/260)*min(1.f,p));
        }
    }
    pool(x,y,68,41,hue*.19f);
    pool(x,y,19,8,core*1.34f);
    pool(x,y,12,6,white*2.45f);
    pool(tx,ty+20,54,81,hue*(.13f*p));
    pool(x+.5f*lean,y-.49f*h,68,h*.85f,hue*.115f);

    for(int v=ceilf(ty);v<=y;v++){
        float z=(y-v)/h;
        float radius=1.7f+2.8f*z+6*cube(z);
        float q=x+lean*z+dx*sinf(z*PI)+.7f*sinf(z*13+j+a*12);
        float f=(1-.79f*sq(z))*(.84f+.12f*cosf(z*25-27*a+j));
        for(int i=max(0,int(q-43));i<min(W,int(q+43));i++){
            float b=sq((i-q)/radius);
            float k=f*(.60f+.52f*noise(33+i*.55f,v*.088f+18*sinf(a)+40));
            im[W*v+i]+=hue*(k*(.60f*gauss(.26f*b)+.26f*gauss(.018f*b)))+
                         core*(k*1.46f*gauss(1.12f*b));
        }
    }

    for(int n=0;n<875;n++){
        const auto &d=drops[j*885+n];
        float z=cycle(t/L*(10+int(d.q*6))+d.p);
        float q=4*z*(1-z);
        float f=1-.142f*sq(d.v)+.034f*cosf(d.a+a*4);
        float v=y-h*q*f;
        float r=3+z*(11+42*d.b*d.b)*(.6f+.55f*p);
        float u=x+z*2*lean+sin(z*T)*dx+r*cosf(d.a)+.95f*sinf(33*z+a*6+d.a);
        float l=(1.67f-1.42f*q)*(.42f+p*.76f);
        float intensity=(.122f+.52f*sq(d.q))*(.52f+.62f*q);
        C col=mix(hue,core,d.q)*intensity;
        spark(u,v,.85f+d.b*1.02f,col);
        spark(u,v+l,1.29f,col*.68f);
        if(n%3==0)spark(u,v+l*2,1.24f,col*.48f);
    }
    for(int n=0;n<96;n++){
        auto &d=drops[n+391*j];
        float z=cycle(t/L*26+d.p);
        float u=x+(d.b-.5f)*65*z;
        float v=y-4*z*(1-z)*d.q*16;
        spark(u,v,1.42f,core*(1-z));
    }
    float gl=bell(t,.16f*j-.53f,.34f)+bell(t,6+j*.33f,.53f)+bell(t,14.25f+.15f*j,.41f);
    gleam(x,y,14+38*gl,ivory*(1+gl));
}
extern "C" void fans(float t,float a){
    for(int j=0;j<4;j++){
        float x=782+81*j,y=1227+5*sq(j-1.2f);
        C color=dye(t-.55f+.27f*j);
        pool(x,y,42,19,color*.75f);
        pool(x,y,15,6,ivory*1.33f);
        for(int side:{-1,1})for(int k=0;k<4;k++){
            float h=28+(4-k)*14*sq(.5f+.5f*cosf(5*a+j*.66f))+
                bell(t,4.8,.97)*54+bell(t,11.6,1.35)*82+bell(t,15.4,1.65)*57;
            float w=(44+9.5f*k);
            for(int n=0;n<270;n++){
                auto& d=drops[(k+4*j)*273+n];
                float z=cycle(t/L*15+d.p);
                float u=x+side*(w*z+z*(d.q-.5f)*5);
                float v=y-4*h*z*(1-z)+z*(d.b-.5f)*8;
                spark(u,v,1.47f,color*((1.03f-.75f*z)*(.29f+d.v*.41f)));
            }
        }
    }
}
extern "C" void flecks(float t,float a){
    for(auto &l:air) {
        float p=cycle((l.y+H+29*sinf(a*2+l.phase)+17*sinf(a+l.seed*T))/H)*H;
        float x=l.x+9*cosf(a*2+l.phase)+4*sinf(a*3+l.seed);
        float m=.5f+.5f*sinf(l.rate*a+l.phase);
        float w=.045f+.84f*sq(sq(m));
        C col=mix(frost,ivory,l.seed)*w;
        spark(x,p,l.r*1.48f,col*1.45f);
        if(l.r>1.54f){
            pool(x,p,7*l.r,7*l.r,col*.108f);
            if(l.seed>.72f)gleam(x,p,9*l.r*w,col*1.28f);
        }
    }
}
namespace {
constexpr int M=W/4,N=H/4;
C bright[M*N],soft[M*N],medium[M*N],wide[M*N],tmp[M*N];
void blur(C *src,C *dst,int r){
    float s=1.f/(2*r+1);
    for(int y=0;y<N;y++){
        C v={};
        for(int j=-r;j<=r;j++)v+=src[y*M+max(j,0)];
        for(int x=0;x<M;x++){
            tmp[y*M+x]=v*s;
            v+=src[y*M+min(M-1,x+r+1)]-src[y*M+max(0,x-r)];
        }
    }
    for(int x=0;x<M;x++){
        C v={};
        for(int j=-r;j<=r;j++)v+=tmp[x+M*max(j,0)];
        for(int y=0;y<N;y++){
            dst[y*M+x]=v*s;
            v+=tmp[x+M*min(N-1,y+r+1)]-tmp[x+M*max(0,y-r)];
        }
    }
}
inline uint8_t tone(float f){
    float v=max(0.f,f-.68f);
    return (uint8_t)(clamp(min(.68f,f)+.32f*v/(.32f+v),0.f,1.f)*255+.5f);
}
}
extern "C" void finish(uint8_t *dst){
    for(int j=0;j<N;j++)for(int i=0;i<M;i++){
        C sum={};
        for(int dy=0;dy<4;dy++){
            C *v=im+(j*4+dy)*W+i*4;
            for(int dx=0;dx<4;dx++){
                C c=v[dx];
                float l=.52f*c.r+.37f*c.g+.11f*c.b;
                float f=sat((l-.54f)*1.36f);

                float limit=1.f/(1.f+.26f*max(0.f,l-1.4f));
                sum+=c*(f*.0625f*limit);
            }
        }
        bright[j*M+i]=sum;
    }
    blur(bright,soft,1);blur(soft,soft,1);
    blur(soft,medium,4);blur(medium,medium,4);
    blur(medium,wide,12);blur(wide,wide,14);
    for(int i=0;i<N*M;i++)bright[i]=soft[i]*.43f+medium[i]*.385f+wide[i]*.49f;
    for(int y=0;y<H;y++){
        float v=max(0.f,y*.25f-.375f);int j=min(N-2,(int)v);
        v=sat(v-j);
        for(int x=0;x<W;x++){
            float u=max(0.f,x*.25f-.375f);int i=min(M-2,(int)u);
            u=sat(u-i);
            C* p=&bright[j*M+i]; int k=y*W+x;
            C glow=mix(mix(p[0],p[1],u),mix(p[M],p[M+1],u),v);
            C px=im[k]+glow+white*grain[k];
            dst[4*k]=tone(px.b);dst[4*k+1]=tone(px.g);dst[4*k+2]=tone(px.r);dst[4*k+3]=255;
        }
    }
}
"""


def export(frames, fps, seconds):
    options = argparse.ArgumentParser()
    options.add_argument("--at", type=float)
    options.add_argument("--out", type=Path)
    args = options.parse_args()
    if args.at is not None and not 0 <= args.at < seconds:
        options.error(f"Choose a time between 0 and {seconds} seconds (exclusive).")
    path = args.out or Path("preview.png" if args.at is not None else "animation.mp4")
    if path.exists():
        options.error("File exists. Choose another name with --out.")
    count = round(seconds * fps)
    if args.at is not None:
        Image.fromarray(next(frames(int(args.at * fps), 1))).save(path)
    else:
        images = frames(0, count)
        first = next(images)
        h, w, _ = first.shape
        cmd = [
            "ffmpeg",
            "-v",
            "error",
            "-n",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            f"{w}x{h}",
            "-r",
            str(fps),
            "-i",
            "pipe:0",
            "-an",
            "-c:v",
            "libx264",
            "-vf",
            "pad=ceil(iw/2)*2:ceil(ih/2)*2",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "15",
            "-preset",
            "veryfast",
            "-movflags",
            "+faststart",
            str(path),
        ]
        with subprocess.Popen(cmd, stdin=subprocess.PIPE) as video:
            video.stdin.write(first.tobytes())
            for i, frame in enumerate(images, 1):
                video.stdin.write(frame.tobytes())
                if i % fps == 0:
                    print(f"{i}/{count}", flush=True)
        if video.returncode:
            raise SystemExit("FFmpeg failed")
    print(path)


def frames(start, count):
    with tempfile.TemporaryDirectory() as work:
        score = Score(work)
        for n in range(start, start + count):
            cells = score.frame(n)
            yield draw_ascii(cells[0], cells[1:].T, score.font.mask)


if __name__ == "__main__":
    export(frames, FPS, N / FPS)
