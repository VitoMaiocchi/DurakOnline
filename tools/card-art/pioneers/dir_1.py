"""Space Pioneers, direction 1, "Off-register": 1950s limited animation. Flat angular colour blocks carry each
figure; a thin uneven ink line is drawn over them and deliberately does not line up.
Writes three sample cards and their sheet. `noline` as argument leaves the lines out (to check the blocks alone)."""
import json
import math
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'retro'))
import core  # noqa: E402

PAPER, INK, RED, OCHRE, GREEN, GREY = PALETTE = ('#EFE6D0', '#1C2340', '#C8382B', '#E0932F', '#3F6B4F', '#93A3B5')
OUT = core.ROOT / 'tools/card-art/space/samples/pioneers/1'
LINES = 'noline' not in sys.argv


def path(d, fill):
    return f'<path d="{d}" fill="{fill}"/>'


def group(body, name=None, move=''):
    return '<g' + (f' id="{name}"' if name else '') + (f' transform="{move}"' if move else '') + f'>{body}</g>'


def ellipse(cx, cy, rx, ry, fill, turn=0):
    return f'<ellipse cx="{cx}" cy="{cy}" rx="{rx}" ry="{ry}" fill="{fill}" transform="rotate({turn} {cx} {cy})"/>'


def curve(pts, steps=7):
    """Points on a smooth curve through `pts` (Catmull-Rom)."""
    p = [pts[0], *pts, pts[-1]]
    out = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        for i in range(steps):
            t = i / steps
            out.append(tuple(.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t
                                   + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3) for k in (0, 1)))
    return out + [pts[-1]]


def ribbon(pts, width, fill, ends=.3):
    """A filled stroke with a swelling, slightly uneven width; `ends` is the share of the width at both ends."""
    c, left, right = curve(pts), [], []
    for i, (x, y) in enumerate(c):
        (x0, y0), (x1, y1) = c[max(i - 1, 0)], c[min(i + 1, len(c) - 1)]
        n = math.hypot(x1 - x0, y1 - y0) or 1
        t = i / (len(c) - 1)
        w = width / 2 * (ends + (1 - ends) * math.sin(math.pi * t ** .8) ** .6) * (1 + .12 * math.sin(9 * t + pts[0][0]))
        nx, ny = -(y1 - y0) / n * w, (x1 - x0) / n * w
        left.append((x + nx, y + ny))
        right.append((x - nx, y - ny))
    return path('M' + 'L'.join(f'{x:.1f} {y:.1f}' for x, y in left + right[::-1]) + 'Z', fill)


def ink(*pts, w=6, fill=INK, ends=.3):
    return ribbon(pts, w, fill, ends) if LINES else ''


def arc(cx, cy, rx, ry, a0, a1, n=9):
    return [(cx + rx * math.cos(math.radians(a0 + (a1 - a0) * i / (n - 1))),
             cy + ry * math.sin(math.radians(a0 + (a1 - a0) * i / (n - 1)))) for i in range(n)]


def caption(name_lines, mission, x, y, colour=INK):
    """Name, then mission and year, in small capitals on bare paper."""
    out = ''
    for i, s in enumerate(name_lines):
        out += core.text(s, x, y + i * 28, 19, colour)
    return out + core.text(mission, x, y + len(name_lines) * 28 + 1, 14, colour)


def face():
    """The deck's one human face, looking a little to the left; the origin is between the eyes.
    Every human card uses exactly this, so nobody is a portrait."""
    return (path('M-50 -46 L60 -52 L52 14 L10 84 L-12 80 L-44 30Z', PAPER)
            + group(ellipse(-27, 0, 6, 10, INK, 4) + ellipse(22, -4, 6, 10, INK, 4), 'eyes')
            + ribbon([(-1, -16), (-10, 6), (-21, 27)], 6, INK, .5) + ribbon([(-22, 26), (-12, 30), (-1, 26)], 6, INK, .5)  # nose
            + ribbon([(-20, 51), (-6, 52), (8, 46)], 6, INK, .5)                       # mouth
            + ribbon([(-42, -27), (-28, -31), (-17, -28)], 5, INK) + ribbon([(12, -34), (26, -39), (40, -32)], 5, INK)
            + group(ribbon([(-41, -3), (-28, -13), (-17, -9)], 6, INK)
                    + ribbon([(11, -13), (24, -18), (39, -8)], 6, INK), 'eyelids')
            + ink((-49, 6), (-40, 42), (-16, 76), (4, 90), w=5))


def helmet():
    """A white pressure helmet with a wide face opening; the origin is its middle, about 130 across."""
    return (path('M-66 14 L-50 -44 L0 -70 L54 -46 L70 10 L52 58 L-46 62Z', GREY)
            + path('M-60 6 C-60 -40 -34 -62 4 -62 C42 -60 62 -34 60 8 C58 34 50 48 40 56 L-44 56 C-54 42 -60 26 -60 6Z', PAPER)
            + path('M-50 4 C-50 -26 -30 -36 -6 -36 C22 -36 38 -22 38 4 C38 30 22 38 -6 38 C-34 38 -50 30 -50 4Z', INK)
            + group(path('M-38 -4 C-34 -18 -26 -24 -14 -26 L-18 -16 C-26 -14 -30 -8 -32 0Z', PAPER), 'visor-glint')
            + ink(*arc(3, 2, 65, 66, 120, 420, 15), w=5)
            + ellipse(50, 14, 13, 19, GREY) + ink(*arc(48, 16, 13, 19, -100, 200, 9), w=4)
            + path('M-50 56 L48 54 L52 70 L-52 73Z', GREY)
            + ink((-54, 58), (0, 61), (54, 56), w=5) + ink((-50, 75), (4, 76), (50, 71), w=5))


def flag(kind, x, y, w, turn):
    """A small cloth patch with a paper edge."""
    h = w * .68
    if kind == 'ussr':
        star = [(-.27 * w + r * w * math.sin(math.pi * i / 5), -.12 * w - r * w * math.cos(math.pi * i / 5))
                for i in range(10) for r in [.13 if i % 2 == 0 else .055]]
        inner = core.poly([(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)], RED) + core.poly(star, OCHRE) + group(
            ribbon(arc(0, 0, 9, 9, -100, 130, 9), 4, OCHRE, .4) + ribbon([(-8, 9), (6, -5)], 3.5, OCHRE, 1) + ribbon([(-1, -8), (8, 0)], 4, OCHRE, 1),
            None, f'translate({.12 * w:.1f} {.06 * w:.1f})')
    else:
        inner = ''.join(core.poly([(x0 * w, -h / 2), (x0 * w + w / 3, -h / 2), (x0 * w + w / 3, h / 2), (x0 * w, h / 2)], c)
                        for x0, c in ((-.5, INK), (-1 / 6, PAPER), (1 / 6, RED)))
    b = 5
    edge = core.poly([(-w / 2 - b, -h / 2 - b), (w / 2 + b, -h / 2 - b), (w / 2 + b, h / 2 + b), (-w / 2 - b, h / 2 + b)], PAPER)
    return group(edge + inner, 'flag', f'translate({x} {y}) rotate({turn})')


def queen_of_spades():
    # Vostok, leaning: the sphere, a collar of gas bottles, the double-cone instrument module, whip antennas
    capsule = (
        path('M392 330 L474 290 L516 344 L516 566 L470 596 L352 536Z', GREEN)
        + ink((482, 300), (504, 336), w=6) + ink((366, 546), (420, 574), (476, 602), (504, 590), w=6)
        + ink((400, 398), (456, 382), (504, 352), w=5) + ink((430, 536), (470, 520), (504, 494), w=5)
        + path('M160 218 C156 120 226 48 326 48 C424 50 488 124 488 214 C486 312 416 380 322 380 C228 378 164 312 160 218Z', GREEN)
        + ink(*arc(316, 222, 166, 168, 96, 392, 17), w=6)
        + ''.join(ellipse(x, y, 17, 17, GREY) + ink(*arc(x - 3, y + 3, 17, 17, -60, 290, 9), w=4)
                  for x, y in ((430, 352), (464, 330), (492, 304)))
        + ellipse(436, 128, 25, 36, GREY, -42) + ink(*[(436 + a, 131 + b) for a, b in
                                                      ((-22, -28), (4, -28), (28, 0), (28, 26), (4, 26), (-22, 4), (-26, -20))], w=5)
        + ink((166, 172), (150, 122), (118, 84), w=6, ends=.6) + ink((166, 172), (168, 108), (156, 44), w=6, ends=.6)
        + ellipse(166, 172, 9, 9, INK))
    suit = (
        path('M372 350 L418 372 L490 480 L478 508 L394 568 L368 534 L428 488 L368 424Z', OCHRE)      # arm on the hip
        + path('M250 352 L366 346 L408 380 L366 536 L436 726 L352 726 L322 618 L304 726 L236 726 L262 540 L222 384Z', OCHRE)
        + path('M262 350 L222 370 L172 474 L118 470 L110 508 L190 532 L216 522 L268 430Z', OCHRE)    # arm to the helmet
        + path('M124 466 L104 472 L100 452 L86 450 L82 478 L44 464 L36 474 L62 488 L32 492 L34 505 L82 520 L116 514Z', GREY)   # gloves
        + path('M400 528 L362 532 L334 552 L340 578 L376 580 L406 562Z', GREY))
    lines = (
        ink((230, 366), (206, 412), (166, 484), (118, 478)) + ink((106, 516), (150, 526), (198, 538), (224, 510), (252, 450))
        + ink((252, 450), (262, 500), (254, 560), (228, 660), (218, 726)) + ink((380, 588), (396, 650), (416, 726))
        + ink((398, 360), (440, 410), (484, 474), (482, 500), (440, 540), (396, 574)) + ink((384, 430), (412, 462), (430, 490), (404, 514), (382, 530))
        + ink((124, 466), (116, 490), (114, 518), w=8) + ink((394, 524), (396, 546), (406, 570), w=8) + ink((392, 530), (358, 532), (330, 554), (338, 576), (366, 578), w=4)
        + ink((310, 392), (316, 480), (312, 560), (321, 614), w=5) + ink((318, 612), (308, 664), (296, 726), w=5) + ink((325, 614), (340, 664), (346, 726), w=5)                                   # front seam
        + ink((258, 548), (296, 558), (334, 556), w=9)
        + ellipse(272, 440, 15, 16, GREY) + ink(*arc(269, 443, 15, 16, -40, 300, 9), w=4) + ink((268, 454), (262, 484), (278, 512), (276, 548), w=8, ends=.8)                                               # belt
        + ink((186, 474), (196, 490), (194, 512), w=4) + ink((446, 470), (458, 482), (476, 484), w=4)
        + ink((278, 640), (270, 662), (272, 688), w=4) + ink((372, 630), (384, 656), (386, 686), w=4)
        + ink((104, 470), (98, 460), (92, 448), w=4) + ink((88, 484), (66, 480), (38, 466), w=4) + ink((112, 520), (76, 516), (30, 500), w=4))
    neck = (ellipse(304, 350, 66, 24, GREY, -3) + ellipse(304, 344, 50, 15, INK, -3)
            + path('M280 262 L330 258 L332 342 L306 354 L282 344Z', PAPER)
            + path('M281 262 L330 258 L331 306 L306 304Z', GREY)
            + ink(*arc(307, 353, 66, 24, -10, 190, 9), w=6) + ink((284, 282), (288, 312), (284, 344), w=4))
    head = group(
        path('M-62 6 L-76 -58 L-34 -118 L52 -122 L96 -74 L92 -14 L158 -30 L122 14 L146 34 L84 48 L40 26Z', INK)       # hair
        + group(ribbon([(10, -110), (4, -134), (-16, -144), (-34, -154), (-36, -172)], 10, INK, .35), 'hair-strand')
        + face()
        + path('M-55 8 L-70 -56 L-20 -106 L58 -106 L80 -50 L66 14 L58 -20 L36 -48 L-26 -34 L-46 -44Z', INK)            # fringe
        + ink((22, -92), (52, -66), (64, -30), w=4, fill=GREY) + ink((92, 0), (112, 0), (134, -14), w=4, fill=GREY),
        'head', 'translate(292 206) rotate(-9)')
    body = (capsule + suit + lines + neck + head
            + group(group(helmet(), 'helmet'), None, 'translate(108 350) rotate(-14)')
            + flag('ussr', 350, 424, 44, 5)
            + caption(['VALENTINA', 'TERESHKOVA'], 'VOSTOK 6 · 1963', 26, 628))
    return core.card(body + core.index('queen', 'spades', INK), PAPER)


POSES, FPS = 30, 12      # drawn "on twos" like the films: 12 poses a second, so the phone repaints 12 times, not 60


def motion(moves):
    """CSS for one pass of 2.5 s that starts and ends on the still card. `moves`: group id -> (origin, pose), where
    pose(t), t from 0 to 1, gives the transform ('' = at rest). All groups change on the same 12-a-second grid."""
    css = ''
    for name, (origin, pose) in moves.items():
        frames, last = '', None
        for i in range(POSES):
            now = pose(i / POSES) or 'none'
            if now != last:
                frames += f'{100 * i / POSES:.4g}%{{transform:{now}}}'
            last = now
        css += (f'#{name}{{' + (f'transform-origin:{origin};' if origin else '')
                + f'animation:{name} {POSES / FPS}s step-end}}@keyframes {name}{{{frames}to{{transform:none}}}}')
    return css


def swell(t):
    """0 at rest, 1 in the middle, slow at both ends."""
    return math.sin(math.pi * t) ** 2


def shut(t):
    """The blink: 0 open, 1 closed, for three poses a little after the middle."""
    return {17: .6, 18: 1, 19: .5}.get(round(t * POSES), 0)


def queen_motion():
    return motion({
        'helmet': ('', lambda t: f'translate({5 * swell(t):.1f}px,{-13 * swell(t):.1f}px) rotate({7 * swell(t):.1f}deg)'),
        'visor-glint': ('', lambda t: f'translate({30 * swell(t):.1f}px,{-3 * swell(t):.1f}px)'),
        'hair-strand': ('10px -110px', lambda t: f'rotate({18 * math.sin(math.tau * t) * math.sin(math.pi * t):.1f}deg)'),
        'eyes': ('0 4px', lambda t: shut(t) and f'scaleY({1 - .88 * shut(t):.2f})'),
        'eyelids': ('', lambda t: shut(t) and f'translateY({9 * shut(t):.1f}px)')})


def animated(svg, css):
    """The same card with its motion, played once when the picture loads; none at all with reduced motion."""
    css = '@media (prefers-reduced-motion:no-preference){' + css + '}'
    head, rest = svg.split('>', 1)
    return f'{head}><style>{css}</style>{rest}'


def jack_of_clubs():
    cone = (path('M410 -10 L306 66 L214 262 L150 626 L500 626 L500 -10Z', GREY)
            + ink((430, -8), (330, 40), (250, 150), (190, 330), (142, 616), w=7)
            + ink((250, 160), (330, 196), (420, 196), (504, 166), w=5) + ink((296, 82), (360, 108), (430, 106), (504, 84), w=5)
            + ''.join(ellipse(x, y, 4, 4, INK) for x, y in ((290, 160), (336, 168), (450, 166), (338, 74), (388, 88), (444, 84))))
    straps = (ribbon([(262, 448), (208, 424), (172, 398)], 11, INK, .9) + ribbon([(392, 446), (450, 420), (504, 404)], 11, INK, .9)
              + ellipse(174, 398, 11, 11, INK) + ellipse(174, 398, 4, 4, PAPER))
    tail = group(ribbon([(416, 594), (466, 602), (480, 556), (458, 508), (460, 466), (484, 456)], 30, INK, .6)
                 + ribbon([(455, 488), (460, 466), (484, 456)], 17, PAPER, .6), 'tail')
    body = (
        path('M262 290 L246 372 L252 440 L232 612 L282 612 L300 520 L306 612 L352 612 L350 584 L338 612 L436 612 '
             'C462 552 430 470 396 418 C372 380 358 340 358 290Z', INK)
        + path('M266 330 L336 324 L318 392 L292 458 L262 396Z', PAPER)                               # bib
        + path('M234 592 L284 590 L286 614 L222 614Z', PAPER) + path('M308 592 L350 590 L360 614 L304 614Z', PAPER)
        + ink((424, 500), (384, 492), (358, 526), (356, 572), (372, 604), w=5, fill=PAPER)
        + ink((370, 340), (392, 384), (440, 462), (456, 530), (446, 584), w=5) + ink((250, 356), (236, 404), (244, 452), (226, 560), w=5))
    head = (
        path('M222 262 L212 142 L266 190 L326 188 L384 134 L380 262 L350 306 L302 330 L250 306Z', INK)
        + path('M226 170 L252 196 L232 218Z', PAPER) + path('M373 160 L344 194 L369 214Z', PAPER)
        + path('M300 222 L318 268 L340 286 L322 314 L298 324 L272 312 L258 288 L282 268Z', PAPER)    # muzzle
        + group(path('M236 250 L254 234 L280 254 L256 266Z', PAPER) + path('M320 254 L344 232 L366 246 L346 266Z', PAPER)
        + ellipse(255, 250, 6, 13, INK) + ellipse(341, 248, 6, 13, INK), 'eyes')
        + group(ribbon([(232, 250), (252, 233), (282, 254)], 6, INK) + ribbon([(318, 254), (344, 231), (368, 246)], 6, INK), 'eyelids')
        + path('M286 274 L310 273 L299 288Z', INK)
        + ink((299, 286), (298, 297), (284, 304), w=5) + ink((299, 286), (301, 297), (315, 302), w=5)
        + ink((258, 296), (226, 298), (190, 290), w=4) + ink((258, 304), (228, 312), (200, 314), w=4)
        + ink((340, 294), (376, 292), (408, 280), w=4) + ink((338, 303), (372, 308), (402, 306), w=4)
        + ink((206, 150), (214, 214), (218, 266), w=4) + ink((374, 132), (392, 196), (388, 262), w=4))
    harness = (
        path('M248 432 L402 420 L418 452 L250 466Z', OCHRE)                                          # chest band
        + path('M262 346 L274 338 L330 428 L306 430Z', OCHRE) + path('M350 332 L362 346 L306 432 L286 432Z', OCHRE)
        + ellipse(302, 384, 13, 13, GREY) + ink(*arc(300, 387, 13, 13, 0, 330, 9), w=4)              # microphone
        + ink((246, 472), (330, 468), (424, 448), w=5))
    base = (path('M130 612 L500 604 L500 650 L118 652Z', GREEN) + ink((112, 618), (300, 624), (504, 610), w=6))
    art = (cone + straps + tail + body + harness + group(head, 'head') + base + flag('france', 362, 440, 42, -4)
           + caption(['FÉLICETTE'], 'VÉRONIQUE · 1963', 26, 668))
    return core.card(art + core.index('jack', 'clubs', INK), PAPER)


def seven_of_spades():
    return core.card(core.pips('7', 'spades', INK) + core.index('7', 'spades', INK), PAPER)


def save(svg, name):
    """Paper and five flat colours, nothing banned, under 60 KB. An animated card's <style> may only hold motion."""
    bad = re.findall(r'<(?:linearGradient|radialGradient|filter|text|image|mask)\b|opacity|blend|style=|url\(', svg)
    alien = set(re.findall(r'#[0-9a-fA-F]{3,8}', svg)) - set(PALETTE)
    if bad or alien or len(svg.encode()) > 60_000:
        raise ValueError(f'{name}: banned {bad}, colours {alien}, {len(svg)} bytes')
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f'{name}.svg').write_text(svg)
    print(name, len(svg.encode()))
    return OUT / f'{name}.svg'


def anim_page(still, play):
    """The test page for the motion: self-contained, so it also opens from file://."""
    page = (Path(__file__).with_name('anim.template.html')).read_text()
    (OUT.parent / 'anim.html').write_text(page.replace('__STILL__', json.dumps(still).replace('</', '<\\/'))
                                          .replace('__PLAY__', json.dumps(play).replace('</', '<\\/')))


if __name__ == '__main__':
    queen = queen_of_spades()
    moving = animated(queen, queen_motion())
    core.sheet([save(queen, 'queen_of_spades'), save(jack_of_clubs(), 'jack_of_clubs'),
                save(seven_of_spades(), '7_of_spades')], OUT.with_suffix('.png'))
    save(moving, 'queen_of_spades_play')
    anim_page(queen, moving)
