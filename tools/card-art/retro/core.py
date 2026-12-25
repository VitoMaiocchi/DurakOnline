"""Shared parts of the retro space deck, as SVG: card size, corner index, suit shapes, pip places, lint and sheet.

Each direction is its own script that imports this. Everything is flat fills and strokes; text is turned into
outlines (an SVG shown as a picture cannot load the site's fonts). Needs fontTools + brotli, Pillow; Chrome + Node
for the sheet.
"""
import functools
import math
import re
import subprocess
import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE.parent))
from build_cards import PIPS, RANKS, SUITS, heart_points  # noqa: E402

W, H = 500, 726
RED_SUITS = {'hearts', 'diamonds'}
GOLD = '#D2A23C'      # trump cards only
FONTS = {'orbitron': ('orbitron-var.woff2', 900), 'mono': ('jetbrains-mono-var.woff2', 800)}
FONT = 'mono'         # Orbitron's 5 6 8 9 are near-identical boxes, its A reads as 8 and Q as 0 (fonttest.py)


@functools.cache
def _font(name):
    file, weight = FONTS[name]
    font = TTFont(ROOT / 'web/fonts' / file)
    return instantiateVariableFont(font, {'wght': weight}) if 'fvar' in font else font


def text(string, x, y, cap, fill, font=None, anchor='start', squeeze=None, tracking=0):
    """`string` as outline paths: left (or middle / end) at x, cap top at y, cap height `cap`.
    squeeze: the widest it may be; tracking: extra space between letters, in card units."""
    f = _font(font or FONT)
    glyphs, cmap = f.getGlyphSet(), f.getBestCmap()
    cap_units = getattr(f['OS/2'], 'sCapHeight', 0) or 700
    k = cap / cap_units
    parts, pen_x = [], 0
    for ch in string:
        g = cmap.get(ord(ch))
        if g is None:
            raise ValueError(f'no glyph for {ch!r}')
        pen = SVGPathPen(glyphs)
        glyphs[g].draw(pen)
        parts.append((pen_x, pen.getCommands()))
        pen_x += glyphs[g].width + tracking / k
    width = (pen_x - tracking / k) * k
    sx = min(1, squeeze / width) if squeeze and width else 1
    x -= {'start': 0, 'middle': width * sx / 2, 'end': width * sx}[anchor]
    body = ''.join(f'<path transform="translate({dx} 0)" d="{d}"/>' for dx, d in parts if d)
    return f'<g fill="{fill}" transform="translate({x:.2f} {y + cap:.2f}) scale({k * sx:.5f} {-k:.5f})">{body}</g>'


def poly(points, fill):
    return f'<polygon fill="{fill}" points="' + ' '.join(f'{x:.2f},{y:.2f}' for x, y in points) + '"/>'


def suit(name, cx, cy, size, fill, flip=False):
    """A suit symbol `size` tall, centred on cx, cy. The same shapes as the other decks (build_cards.suit_shape)."""
    k = -1 if flip else 1

    def p(dx, dy):
        return (cx + dx * size, cy + k * dy * size)

    def circle(dx, dy, r):
        x, y = p(dx, dy)
        return f'<circle cx="{x:.2f}" cy="{y:.2f}" r="{r * size:.2f}" fill="{fill}"/>'

    if name == 'diamonds':
        return poly([p(0, -.5), p(.36, 0), p(0, .5), p(-.36, 0)], fill)
    if name == 'hearts':
        return poly([p(x, y) for x, y in heart_points(1.0, 0.0)], fill)
    if name == 'spades':
        return poly([p(x, -y) for x, y in heart_points(.84, .09)], fill) + poly([p(0, .1), p(-.17, .5), p(.17, .5)], fill)
    return (circle(0, -.25, .22) + circle(-.25, .06, .22) + circle(.25, .06, .22) + circle(0, -.02, .14)
            + poly([p(0, -.02), p(-.16, .5), p(.16, .5)], fill))


def label(rank):
    return {'jack': 'J', 'queen': 'Q', 'king': 'K', 'ace': 'A'}.get(rank, rank)


def index(rank, suit_name, colour):
    """The corner index inside x 8-80, y 8-230: rank cap height 88, suit 64 tall. Put it on plain paper."""
    return (text(label(rank), 44, 16, 88, colour, anchor='middle', squeeze=72, tracking=-16 if rank == '10' else 0)
            + suit(suit_name, 44, 172 if rank == 'queen' else 160, 66, colour))


def pips(rank, suit_name, colour, box=(160, 90, 420, 636), size=92):
    """The traditional pip layout of a number card inside `box` (pip centres)."""
    x0, y0, x1, y1 = box
    return ''.join(suit(suit_name, x0 + (x1 - x0) * c, y0 + (y1 - y0) * r, size, colour, flip=r > .5)
                   for c, r in PIPS[int(rank)])


def card(body, paper):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">'
            f'<rect width="{W}" height="{H}" fill="{paper}"/>{body}</svg>')


def lint(svg):
    """At most 4 flat colours, and nothing banned."""
    bad = re.findall(r'<(?:linearGradient|radialGradient|filter|text|image|mask)\b|opacity|blend|url\(http', svg)
    colours = {c.lower() for c in re.findall(r'(?:fill|stroke)="(#[0-9a-fA-F]{3,6})"', svg)}
    if bad or len(colours) > 4:
        raise ValueError(f'banned: {bad}, colours: {sorted(colours)}')


def save(svg, folder, name):
    lint(svg)
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f'{name}.svg').write_text(svg)
    return folder / f'{name}.svg'


def sheet(files, png):
    """The cards large, at 60 and 32 px, and as an overlapped hand (left 22 %), rendered by Chrome into `png`."""
    imgs = lambda w, extra='': ''.join(f'<img src="{Path(f).resolve().as_uri()}" style="width:{w}px{extra}">' for f in files)
    rows = [('large', imgs(260)), ('60 px', imgs(60)), ('32 px', imgs(32))]
    hand = lambda w: (f'<div style="display:inline-block;margin-right:40px">'
                      + ''.join(f'<img src="{Path(f).resolve().as_uri()}" style="width:{w}px;margin:0 {-.78 * w if i < len(files) - 1 else 0}px 0 0">'
                                for i, f in enumerate(files)) + '</div>')
    rows.append(('hand 60 and 32 px', hand(60) + hand(32)))
    html = ('<!doctype html><meta charset="utf-8"><body style="margin:0;padding:16px;background:#05070b;color:#c8d2e0;'
            'font:13px sans-serif;width:868px">' + ''.join(
                f'<div style="margin-bottom:6px">{t}</div><div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:18px">{r}</div>'
                if not t.startswith('hand') else f'<div style="margin-bottom:6px">{t}</div><div>{r}</div>' for t, r in rows))
    page = Path(png).with_suffix('.html')
    page.write_text(html)
    subprocess.run(['node', str(HERE / 'shot.mjs'), str(page), str(png)], check=True)
    page.unlink()
