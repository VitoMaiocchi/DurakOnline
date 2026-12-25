"""The full "Space Pioneers" deck in direction 1 (Off-register): 52 faces, 4 trump cards, 1 back, and the animated
variants (`*_play.svg`) of the courts and aces.

    python3 deck.py [noline]
    python3 deck.py --game      only the deck the game uses (web/themes/space/cards-pioneers/), no sheets

Writes tools/card-art/space/samples/pioneers/full/ and beside it the contact sheet (full.png, full-small.png) and
the motion page (full-anim.html). The queen of spades and the jack of clubs come from dir_1.py, as do all helpers."""
import json
import math
import re
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import dir_1 as d  # noqa: E402
from dir_1 import (GREEN, GREY, INK, OCHRE, PAPER, RED, arc, animated, caption, core, ellipse, face, group,  # noqa: E402
                   helmet, ink, motion, path, ribbon, shut, swell)

OUT = core.ROOT / 'tools/card-art/space/samples/pioneers/full'
GAME = core.ROOT / 'web/themes/space/cards-pioneers'
COLOUR = {'spades': INK, 'clubs': INK, 'hearts': RED, 'diamonds': RED}


# --- parts -------------------------------------------------------------------------------------------------------
def limb(joints, fill, dx=-4, dy=4, w=6):
    """An angular arm or leg through (x, y, width) joints, with its two outlines a little off."""
    left, right = [], []
    for i, (x, y, k) in enumerate(joints):
        (x0, y0, _), (x1, y1, _) = joints[max(i - 1, 0)], joints[min(i + 1, len(joints) - 1)]
        n = math.hypot(x1 - x0, y1 - y0)
        nx, ny = -(y1 - y0) / n * k / 2, (x1 - x0) / n * k / 2
        left.append((x + nx, y + ny))
        right.append((x - nx, y - ny))
    move = lambda pts: [(x + dx, y + dy) for x, y in pts]
    return core.poly(left + right[::-1], fill) + ink(*move(left), w=w) + ink(*move(right), w=w)


def hand(kind, x, y, turn, fill=GREY, scale=1, flip=False):
    """A gloved hand; the wrist is the origin and the fingers point up."""
    if kind == 'open':
        body = (path('M-17 8 L-21 -20 L-42 -32 L-37 -42 L-16 -36 L-22 -70 L-11 -73 L-3 -42 L3 -78 L14 -76 L12 -40 L25 -64 L34 -58 L21 -20 L17 8Z', fill)
                + ink((-24, 0), (-26, -20), (-46, -34), w=4) + ink((-2, -38), (0, -58), (8, -78), w=4) + ink((14, -30), (24, -48), (36, -60), w=4))
    elif kind == 'fist':
        body = (path('M-18 8 L-26 -16 L-20 -40 L8 -46 L25 -32 L23 -6 L17 8Z', fill)
                + ink((-28, -14), (-22, -42), (8, -50), (28, -32), w=5) + ink((-4, -30), (12, -28), (20, -18), w=4))
    else:                                                     # flat: the fingers together
        body = (path('M-17 8 L-22 -22 L-36 -40 L-28 -48 L-12 -36 L-12 -74 L12 -78 L22 -30 L17 8Z', fill)
                + ink((-26, -18), (-40, -42), w=4) + ink((-14, -34), (-14, -78), w=4) + ink((2, -44), (3, -76), w=4) + ink((26, -30), (16, -80), w=4))
    cuff = ink((-22, 6), (0, 10), (22, 5), w=8)
    return group(body + cuff, None, f'translate({x} {y}) rotate({turn}) scale({-scale if flip else scale} {scale})')


def head(back, front, x, y, turn, flip=False, size=1.0):
    """The one face with this card's hair, around the point between the eyes."""
    return group(back + face() + front, 'head', f'translate({x} {y}) rotate({turn}) scale({-size if flip else size} {size})')


def neck(x, y, ring=GREY, lean=0):
    """A bare neck in a wide helmet ring; (x, y) is the middle of the ring."""
    return (ellipse(x, y, 66, 24, ring, -3) + ellipse(x, y - 6, 50, 15, INK, -3)
            + path(f'M{x - 24 + lean} {y - 90} L{x + 26 + lean} {y - 92} L{x + 27} {y - 8} L{x + 2} {y + 4} L{x - 22} {y - 6}Z', PAPER)
            + path(f'M{x - 23 + lean} {y - 90} L{x + 26 + lean} {y - 92} L{x + 27} {y - 46} L{x + 2} {y - 48}Z', GREY)
            + ink(*arc(x + 3, y + 3, 66, 24, -10, 190), w=6))


def hood(x, y):
    """The soft helmet of a Sokol-type suit: sewn to the suit, so it lies open behind the neck."""
    back = (path(f'M{x - 86} {y + 14} L{x - 104} {y - 40} L{x - 70} {y - 88} L{x + 66} {y - 92} L{x + 108} {y - 44} L{x + 90} {y + 14}Z', GREY)
            + path(f'M{x - 70} {y + 6} L{x - 82} {y - 36} L{x - 54} {y - 70} L{x + 54} {y - 74} L{x + 86} {y - 38} L{x + 72} {y + 6}Z', INK)
            + ink((x - 92, y + 18), (x - 112, y - 38), (x - 76, y - 96), (x, y - 104), (x + 70, y - 100), (x + 114, y - 44), (x + 94, y + 16), w=6))
    return back


def sokol(x, y):
    """Trim of the white suit: grey-blue yoke lines, the round pressure valve and its hose; (x, y) is the breastbone."""
    return (ribbon([(x - 62, y - 40), (x - 30, y + 6), (x, y + 40)], 13, GREY, .9) + ribbon([(x + 64, y - 44), (x + 32, y + 4), (x, y + 40)], 13, GREY, .9)
            + ink((x - 68, y - 38), (x - 34, y + 10), (x - 4, y + 46), w=4) + ink((x + 60, y - 42), (x + 28, y + 6), (x - 4, y + 46), w=4)
            + ink((x, y + 62), (x + 2, y + 120), (x - 4, y + 190), w=5)
            + ellipse(x, y + 46, 17, 17, INK) + ellipse(x, y + 46, 8, 8, RED))


def flag(kind, x, y, w=44, turn=0):
    """dir_1's patch, with the other countries."""
    if kind in ('ussr', 'france'):
        return d.flag(kind, x, y, w, turn)
    h = w * .68
    box = lambda x0, y0, x1, y1, c: core.poly([(x0 * w, y0 * h), (x1 * w, y0 * h), (x1 * w, y1 * h), (x0 * w, y1 * h)], c)
    star = lambda cx, cy, r, c, a=0: core.poly([(cx * w + (r if i % 2 == 0 else .42 * r) * w * math.sin(a + math.pi * i / 5),
                                                cy * h - (r if i % 2 == 0 else .42 * r) * w * math.cos(a + math.pi * i / 5)) for i in range(10)], c)
    inner = {
        'usa': lambda: box(-.5, -.5, .5, .5, PAPER) + ''.join(box(-.5, -.5 + i / 3.5, .5, -.5 + i / 3.5 + 1 / 7, RED) for i in range(4))
        + box(-.5, -.5, -.06, .07, INK) + ''.join(ellipse(round(a * w, 1), round(b * h, 1), 1.8, 1.8, PAPER) for a in (-.41, -.28, -.15) for b in (-.36, -.21, -.06)),
        'china': lambda: box(-.5, -.5, .5, .5, RED) + star(-.29, -.16, .15, OCHRE)
        + ''.join(star(a, b, .052, OCHRE, t) for a, b, t in ((-.08, -.36, .4), (.0, -.2, .8), (.0, .0, 0), (-.08, .15, .4))),
        'india': lambda: box(-.5, -.5, .5, -1 / 6, OCHRE) + box(-.5, -1 / 6, .5, 1 / 6, PAPER) + box(-.5, 1 / 6, .5, .5, GREEN)
        + f'<circle r="{.09 * w:.1f}" fill="none" stroke="{INK}" stroke-width="2"/>' + ellipse(0, 0, 1.3, 1.3, INK),
        'italy': lambda: box(-.5, -.5, -1 / 6, .5, GREEN) + box(-1 / 6, -.5, 1 / 6, .5, PAPER) + box(1 / 6, -.5, .5, .5, RED),
        'japan': lambda: box(-.5, -.5, .5, .5, PAPER) + ellipse(0, 0, round(.2 * w, 1), round(.2 * w, 1), RED),
        'argentina': lambda: box(-.5, -.5, .5, -1 / 6, GREY) + box(-.5, -1 / 6, .5, 1 / 6, PAPER) + box(-.5, 1 / 6, .5, .5, GREY)
        + ellipse(0, 0, 4, 4, OCHRE),
    }[kind]()
    b = 5
    rim = core.poly([(-w / 2 - b - 2, -h / 2 - b - 2), (w / 2 + b + 2, -h / 2 - b - 2), (w / 2 + b + 2, h / 2 + b + 2), (-w / 2 - b - 2, h / 2 + b + 2)], INK)
    edge = core.poly([(-w / 2 - b, -h / 2 - b), (w / 2 + b, -h / 2 - b), (w / 2 + b, h / 2 + b), (-w / 2 - b, h / 2 + b)], PAPER)
    return group((rim if kind != 'china' else '') + edge + inner, 'flag', f'translate({x} {y}) rotate({turn})')


def bolts(cx, cy, rx, ry, n, r=4, fill=INK):
    return ''.join(ellipse(round(cx + rx * math.cos(math.tau * i / n)), round(cy + ry * math.sin(math.tau * i / n)), r, r, fill) for i in range(n))


def finish(art, rank, suit):
    return core.card(art + core.index(rank, suit, COLOUR[suit]), PAPER)


# --- hair: plain shapes, not portraits -------------------------------------------------------------------------------
def crop(fill, line):
    """Short hair, swept to one side."""
    return (path('M44 26 L70 -8 L66 -52 L30 -40 L58 -16Z', fill),
            path('M-54 -8 L-66 -58 L-28 -100 L44 -104 L76 -66 L68 -4 L56 -10 L48 -46 L4 -40 L-44 -54Z', fill)
            + group(ribbon([(-24, -92), (-44, -110), (-66, -108), (-80, -120)], 9, fill, .35), 'hair-strand')
            + ink((-30, -78), (10, -86), (46, -76), w=4, fill=line))


def brush(fill, line):
    """Short hair, flat on top."""
    return ('', path('M-54 -4 L-64 -48 L-52 -92 L-10 -104 L48 -98 L76 -64 L68 4 L58 -10 L52 -46 L-6 -58 L-46 -44Z', fill)
            + group(ribbon([(12, -100), (8, -122), (24, -134), (20, -148)], 9, fill, .35), 'hair-strand')
            + ink((-34, -62), (6, -72), (44, -64), w=4, fill=line))


def wave(fill, line):
    """Thick wavy hair, parted."""
    return ('', path('M-55 2 L-72 -40 L-62 -84 L-22 -112 L34 -116 L74 -88 L86 -40 L70 8 L58 -8 L52 -40 L20 -56 L-14 -44 L-40 -58 L-46 -30Z', fill)
            + group(ribbon([(20, -112), (34, -130), (18, -142), (30, -158)], 10, fill, .35), 'hair-strand')
            + ink((-14, -100), (10, -76), (46, -72), (70, -44), w=4, fill=line))


def tail_up(fill, line):
    """Hair tied back, the tail floating upwards."""
    return (group(path('M60 -78 L108 -88 L142 -66 L132 -34 L150 -4 L112 -14 L100 -44 L70 -46Z', fill) + ink((74, -66), (112, -68), (124, -36), w=4, fill=line), 'hair-strand')
            + path('M40 40 L74 -4 L78 -58 L30 -40Z', fill),
            path('M-55 4 L-68 -50 L-30 -102 L40 -106 L78 -66 L70 10 L56 -14 L30 -58 L-20 -60 L-46 -36Z', fill)
            + ribbon([(58, -86), (72, -72), (84, -52)], 12, RED, .8) + ink((-30, -84), (6, -92), (40, -82), w=4, fill=line))


def bob(fill, line):
    """A straight bob with a fringe, its ends lifting."""
    return (path('M-66 10 L-74 -56 L-34 -108 L48 -112 L88 -64 L96 6 L132 26 L92 40 L104 62 L54 52 L-30 40Z', fill),
            path('M-56 0 L-70 -56 L-30 -104 L48 -106 L80 -60 L74 26 L58 8 L54 -34 L-46 -28Z', fill)
            + group(ribbon([(-26, -98), (-40, -120), (-30, -136), (-48, -150)], 9, fill, .35), 'hair-strand')
            + ink((-30, -76), (8, -84), (50, -74), w=4, fill=line))


def braid(fill, line):
    """A long braid floating over the shoulder."""
    knots = [(78, -34, 40), (100, -56, 36), (124, -66, 30), (146, -60, 24)]
    return (group(''.join(ellipse(x, y, k // 2 + 3, k // 2 - 3, fill, 30 if i % 2 else -40) for i, (x, y, k) in enumerate(knots))
                  + path('M152 -66 L176 -58 L162 -44 L166 -26 L146 -46Z', fill) + ribbon([(138, -76), (144, -60), (138, -46)], 7, RED, .9), 'hair-strand')
            + path('M40 40 L74 0 L78 -58 L30 -40Z', fill),
            path('M-54 6 L-70 -46 L-38 -100 L34 -110 L78 -72 L74 12 L58 -8 L40 -56 L-2 -66 L-40 -40Z', fill)
            + ink((-2, -100), (24, -84), (54, -48), w=4, fill=line))


# --- small craft -----------------------------------------------------------------------------------------------------
def soyuz(body=PAPER, wing=INK):
    """Three modules and two wings, nose to the left; about 190 wide, origin in the middle."""
    return (path('M18 -12 L26 -84 L60 -86 L54 -12Z', wing) + path('M20 14 L30 82 L64 80 L56 14Z', wing)
            + ink((24, -36), (58, -38), w=3, fill=PAPER) + ink((26, -60), (60, -62), w=3, fill=PAPER) + ink((26, 38), (60, 36), w=3, fill=PAPER) + ink((28, 60), (62, 58), w=3, fill=PAPER)
            + ellipse(-62, 0, 28, 27, body) + path('M-38 -14 L-8 -26 L-8 26 L-38 14Z', body) + path('M-6 -22 L76 -22 L92 -30 L92 30 L76 22 L-6 22Z', body)
            + ink(*arc(-65, 3, 28, 27, 50, 310), w=5) + ink((-42, -14), (-10, -30), w=5) + ink((-42, 18), (-10, 30), w=5) + ink((-10, -30), (-8, 0), (-10, 30), w=5)
            + ink((-6, -26), (74, -24), (96, -34), (94, 32), (74, 26), (-6, 27), w=5) + ellipse(-66, -4, 7, 7, INK) + ink((44, -22), (46, 24), w=4))


def orbiter():
    """A white winged orbiter seen from the side, nose to the left; about 230 wide."""
    return (path('M60 -20 L96 -78 L120 -78 L112 -18Z', PAPER) + path('M-112 8 L-84 -18 L-40 -28 L112 -24 L118 18 L-92 22Z', PAPER)
            + path('M-22 6 L62 30 L124 34 L112 8Z', INK) + path('M-116 10 L-90 12 L118 16 L112 26 L-90 26Z', INK)
            + path('M-84 -14 L-60 -20 L-58 -10 L-82 -6Z', INK)
            + ink((-120, 6), (-88, -22), (-42, -33), (60, -28), (94, -84), (122, -84), w=5) + ink((-34, -26), (-34, 8), w=4) + ink((64, -26), (66, 8), w=4))


def little_vostok():
    return (path('M20 -20 L48 -34 L84 -16 L84 16 L48 34 L20 20Z', GREY) + ellipse(0, 0, 32, 32, PAPER) + ink(*arc(-3, 3, 32, 32, 40, 320), w=5)
            + ink((48, -34), (46, 0), (48, 34), w=4) + ellipse(-8, -6, 9, 9, INK) + ink((70, -26), (96, -52), w=4, fill=PAPER) + ink((70, 26), (98, 48), w=4, fill=PAPER))


# --- kings -----------------------------------------------------------------------------------------------------------
def king_of_spades():
    night = (path('M158 40 L240 -10 L510 -10 L510 580 L470 610 L190 560 L146 300Z', INK)
             + path('M176 470 C260 400 400 392 510 440 L510 580 L470 610 L190 560Z', GREEN)
             + ink((166, 478), (270, 408), (400, 394), (504, 430), w=5, fill=PAPER)
             + ink((150, 150), (240, 74), (380, 60), (506, 130), w=4, fill=GREY)
             + group(group(little_vostok(), 'craft'), None, 'translate(236 74) rotate(158) scale(.62)'))
    arm = limb([(372, 372, 66), (446, 300, 50), (440, 214, 40)], OCHRE) + group(hand('open', 440, 212, 4, GREY, .95), 'wave')
    body = path('M232 352 L352 344 L412 380 L384 520 L420 726 L352 726 L322 632 L304 726 L232 726 L236 540 L204 392Z', OCHRE)
    near = limb([(226, 384, 62), (160, 470, 50), (212, 548, 44)], OCHRE) + hand('flat', 214, 546, 78, GREY, .8)
    lines = (ink((398, 402), (376, 520), (392, 620), (410, 726), w=6) + ink((232, 560), (228, 650), (220, 726), w=6)
             + ink((288, 392), (296, 480), (318, 628), w=5) + ink((322, 632), (302, 726), w=5) + ink((328, 634), (346, 726), w=5)
             + ink((238, 556), (300, 566), (376, 548), w=9) + ink((376, 630), (388, 656), (390, 688), w=4)
             + ellipse(262, 446, 14, 15, GREY) + ink(*arc(259, 449, 14, 15, -40, 300), w=4) + ink((262, 462), (252, 500), (264, 550), w=8, ends=.8))
    held = group(group(helmet(), 'helmet'), None, 'translate(150 548) rotate(-10) scale(.9)')
    return finish(night + arm + body + lines + neck(296, 350) + head(*crop(OCHRE, PAPER), 300, 212, 7, True) + held + near
                  + flag('ussr', 346, 430, 44, 4) + caption(['YURI', 'GAGARIN'], 'VOSTOK 1 · 1961', 26, 634), 'king', 'spades')


def king_of_hearts():
    ground = (path('M150 250 C150 130 236 40 352 44 C452 48 520 120 520 236 L520 500 L190 520 C160 440 148 340 150 250Z', RED)
              + ink(*arc(346, 268, 196, 226, 150, 318, 13), w=6)
              + path('M-10 604 L120 584 L300 600 L510 560 L510 736 L-10 736Z', GREY) + ink((-6, 596), (120, 590), (300, 590), (506, 566), w=6)
              + ink(*arc(76, 616, 36, 7, 0, 330), w=4))
    print_ = group(path('M-26 -58 L20 -62 L30 -20 L20 14 L26 50 L-14 56 L-24 14 L-32 -20Z', INK)
                   + ''.join(ribbon([(-24, y), (22, y - 4)], 7, GREY, .8) for y in (-42, -24, -6, 12, 30, 44)), None, 'translate(466 640) rotate(20) scale(.7)')
    pack = path('M204 288 L400 280 L424 480 L196 488Z', GREY) + ink((196, 294), (300, 284), (406, 286), (428, 478), w=6)
    legs = (limb([(268, 540, 76), (256, 630, 66), (262, 686, 60)], PAPER) + limb([(352, 540, 76), (374, 624, 66), (368, 676, 60)], PAPER)
            + path('M222 672 L294 670 L300 712 L206 714Z', INK) + path('M334 664 L402 660 L424 698 L330 704Z', INK))
    body = (path('M236 350 L372 342 L410 380 L396 560 L230 566 L208 392Z', PAPER) + path('M382 352 L410 380 L396 560 L366 560Z', GREY)
            + ink((214, 380), (222, 470), (226, 560), w=6) + ink((404, 380), (398, 470), (392, 556), w=6))
    tubes = ''.join(ellipse(x, y, 13, 13, c) + ink(*arc(x - 2, y + 2, 13, 13, 0, 320), w=4) for x, y, c in ((262, 408, RED), (262, 444, INK), (346, 442, RED), (346, 478, INK)))
    arms = (limb([(228, 380, 68), (176, 478, 58), (236, 534, 48)], PAPER) + limb([(392, 376, 68), (446, 470, 58), (384, 534, 48)], PAPER))
    bubble = (ellipse(0, -4, 66, 62, GREY) + ink(*arc(-2, -2, 68, 64, 130, 410, 13), w=6)
              + path('M-30 -6 C-28 -30 -14 -44 6 -46 L4 -32 C-8 -30 -16 -20 -18 -4Z', PAPER)
              + group(path('M26 -40 L38 -30 L30 -8 L20 -14Z', PAPER), 'visor-glint')
              + path('M-54 40 L54 38 L56 60 L-56 62Z', RED) + ink((-60, 42), (0, 48), (58, 40), w=5) + ink((-58, 66), (2, 69), (58, 62), w=5))
    hold = group(group(bubble, 'helmet'), None, 'translate(308 516) rotate(-6) scale(.98)')
    man = (pack + legs + body + tubes + neck(304, 350, RED) + arms + hold
           + hand('flat', 232, 540, 58, INK, .8) + hand('flat', 388, 540, -58, INK, .8, True)
           + head(*crop(INK, GREY), 298, 212, -5) + flag('usa', 304, 408, 40, -4))
    return finish(ground + print_ + group(man, None, 'translate(22 0)')
                  + caption(['NEIL', 'ARMSTRONG'], 'APOLLO 11 · 1969', 22, 632), 'king', 'hearts')


def king_of_diamonds():
    ground = (path('M322 -20 L520 180 L520 740 L250 740 L130 340Z', RED) + ink((318, -10), (232, 130), (128, 338), (176, 520), (236, 640), w=6))
    ship = group(group(soyuz(PAPER, INK), 'craft'), None, 'translate(392 98) rotate(-24) scale(.92)')
    legs = limb([(286, 548, 84), (330, 660, 72), (318, 770, 62)], PAPER) + limb([(352, 544, 84), (420, 640, 72), (440, 770, 62)], PAPER)
    body = (path('M236 352 L352 342 L396 372 L394 560 L250 572 L214 386Z', PAPER) + path('M366 352 L396 372 L394 560 L362 562Z', GREY)
            + ink((222, 392), (240, 480), (248, 572), w=6) + ink((400, 380), (396, 470), (390, 560), w=6))
    left = limb([(234, 376, 66), (150, 420, 54), (92, 372, 42)], PAPER) + group(hand('open', 90, 370, -44, GREY, .82), 'wave')
    right = limb([(384, 372, 66), (462, 440, 54), (448, 520, 44)], PAPER) + hand('fist', 446, 522, 188, GREY, .9)
    figure = group(hood(300, 350) + legs + body + sokol(302, 392) + left + right + neck(300, 350, INK) + head(*brush(INK, GREY), 296, 212, 4)
                   + flag('china', 358, 462, 42, 3), None, 'translate(10 34) rotate(-9 300 460)')
    return finish(ground + ship + figure + caption(['YANG', 'LIWEI'], 'SHENZHOU 5 · 2003', 22, 632), 'king', 'diamonds')


def king_of_clubs():
    """Large and square to us in his moulded couch, a checklist in his hands, on a warm ground no other court has."""
    ground = path('M206 -10 L510 -10 L510 740 L250 740 L138 390Z', OCHRE) + ink((196, -6), (160, 190), (128, 392), (166, 500), (200, 600), w=6)
    ship = group(group(soyuz(PAPER, INK), 'craft'), None, 'translate(424 78) rotate(-14) scale(.74)')
    couch = (path('M212 250 L262 178 L400 172 L462 236 L510 470 L510 740 L262 740 L176 480Z', GREEN)
             + ink((204, 256), (256, 170), (402, 164), (470, 236), (504, 400), w=6) + ink((168, 478), (188, 550), (214, 616), w=6))
    body = (path('M238 384 L406 376 L452 420 L432 660 L250 660 L206 430Z', PAPER) + path('M424 392 L452 420 L432 660 L404 660Z', GREY))
    knees = (limb([(290, 640, 84), (274, 780, 78)], PAPER) + limb([(404, 640, 84), (424, 780, 78)], PAPER))
    arms = (limb([(236, 420, 74), (172, 530, 66), (262, 588, 50)], PAPER) + limb([(424, 414, 74), (478, 520, 66), (404, 586, 50)], PAPER))
    book = (path('M234 512 L330 530 L428 506 L436 628 L332 654 L230 632Z', INK) + path('M244 506 L328 524 L328 638 L242 618Z', OCHRE) + path('M334 524 L418 500 L424 614 L334 638Z', OCHRE)
            + ''.join(ink((258, y), (312, y + 11), w=4) + ink((350, y + 11), (406, y - 4), w=4) for y in (538, 560, 582)))
    hands = hand('flat', 262, 596, 62, GREY, .85) + hand('flat', 404, 594, -62, GREY, .85, True)
    return finish(ground + couch + ship + hood(320, 372) + knees + body + sokol(324, 416) + arms + book + hands
                  + neck(320, 372, INK) + head(*wave(INK, GREY), 316, 234, 4, True, 1.06) + flag('india', 400, 466, 42, 4)
                  + caption(['RAKESH', 'SHARMA'], 'SOYUZ T-11 · 1984', 16, 634), 'king', 'clubs')


# --- queens ----------------------------------------------------------------------------------------------------------
def queen_of_hearts():
    ground = (path('M170 60 L510 -10 L510 470 L330 560 L140 430Z', RED) + ink((176, 50), (146, 240), (146, 424), (330, 550), (504, 466), w=6))
    ship = group(orbiter(), None, 'translate(332 54) rotate(-6) scale(.66)')
    crane = ribbon([(396, 40), (466, 110), (472, 236)], 11, PAPER, .9) + ribbon([(472, 236), (488, 300), (454, 366)], 11, PAPER, .9) + ellipse(472, 236, 11, 11, INK)
    legs = (limb([(372, 556, 78), (470, 566, 66), (300, 612, 52)], GREY) + limb([(262, 556, 78), (152, 572, 66), (330, 616, 52)], GREY)
            + path('M310 590 L352 594 L396 618 L390 640 L316 638Z', INK) + path('M258 588 L304 590 L306 634 L232 636 L226 618Z', INK))
    body = (path('M250 352 L364 346 L404 378 L386 570 L248 574 L220 388Z', GREY) + ink((232, 392), (246, 480), (246, 566), w=6) + ink((400, 392), (384, 480), (384, 562), w=6)
            + ink((306, 380), (310, 470), (314, 568), w=5)
            + ribbon([(264, 356), (268, 440), (310, 520)], 14, OCHRE, .9) + ribbon([(352, 352), (350, 440), (310, 520)], 14, OCHRE, .9) + ribbon([(244, 520), (310, 526), (384, 516)], 14, OCHRE, .9)
            + ellipse(311, 521, 12, 12, INK))
    collar = (path('M276 250 L326 248 L330 346 L304 372 L276 348Z', PAPER) + path('M277 250 L326 248 L327 300 L302 298Z', GREY)
              + path('M252 348 L280 330 L304 376 L276 396Z', GREY) + path('M354 344 L328 328 L304 376 L334 394Z', GREY)
              + ink((250, 350), (280, 332), (304, 378), (276, 398), w=5) + ink((356, 346), (330, 330), (304, 378), (334, 396), w=5))
    up = limb([(392, 382, 62), (470, 446, 50), (452, 376, 38)], GREY) + hand('fist', 452, 378, -4, PAPER, .85)
    down = limb([(232, 388, 62), (158, 452, 50), (176, 526, 38)], GREY) + hand('flat', 178, 526, 160, PAPER, .8)
    hat = group(group(helmet(), 'helmet'), None, 'translate(92 354) rotate(-16) scale(.92)')
    return finish(ground + ship + crane + legs + body + collar + up + down + head(*tail_up(INK, GREY), 298, 212, -6) + hat
                  + flag('usa', 352, 422, 42, 4) + caption(['SALLY RIDE'], 'STS-7 · 1983', 26, 672), 'queen', 'hearts')


def queen_of_diamonds():
    ground = (path('M250 30 L510 -10 L510 470 L300 520 L150 400 L170 140Z', RED) + ink((256, 20), (168, 140), (152, 396), (296, 530), (504, 474), w=6)
              + ''.join(ink((x, y), (x + 84, y - 8), w=4) + ink((x, y + 74), (x + 84, y + 66), w=4) + ink((x, y), (x + 2, y + 74), w=4) + ink((x + 84, y - 8), (x + 84, y + 66), w=4)
                        + ellipse(x + 42, y + 33, 9, 9, INK) for x, y in ((408, 24), (412, 116), (416, 300))))
    fish = (path('M-34 0 L-10 -13 L18 -9 L34 0 L16 11 L-10 12Z', OCHRE) + group(path('M28 0 L52 -16 L46 0 L52 15Z', OCHRE), 'fin')
            + ellipse(-20, -2, 3, 3, INK) + ink((-36, 2), (-8, 15), (20, 12), w=3))
    water = group(path('M-68 8 C-74 -40 -36 -70 6 -66 C48 -64 72 -30 68 10 C64 48 34 70 -4 68 C-40 66 -64 42 -68 8Z', GREY) + ink(*arc(-4, 4, 70, 68, 100, 400, 15), w=5)
                  + group(group(fish, 'fish'), None, 'translate(2 6) rotate(-10)') + path('M-44 -22 L-28 -42 L-20 -36 L-36 -16Z', PAPER)
                  + ellipse(70, -76, 10, 10, GREY) + ellipse(88, -58, 5, 5, GREY), 'water')
    body = (path('M282 356 L398 350 L446 392 L414 540 L470 726 L392 726 L362 632 L334 726 L262 726 L296 548 L262 392Z', OCHRE)
            + ink((268, 420), (292, 500), (290, 560), (262, 640), (252, 726), w=6) + ink((436, 410), (408, 540), (432, 630), (456, 726), w=6)
            + ink((344, 396), (354, 490), (360, 624), w=5) + ink((358, 628), (330, 726), w=5) + ink((366, 630), (386, 726), w=5)
            + ribbon([(292, 366), (300, 450), (292, 548)], 13, INK, .9) + ribbon([(396, 362), (400, 450), (412, 540)], 13, INK, .9) + ink((290, 552), (350, 562), (414, 546), w=11, ends=.8))
    arms = (limb([(422, 396, 62), (380, 500, 54), (236, 500, 42)], OCHRE) + limb([(284, 388, 62), (242, 380, 54), (190, 334, 40)], OCHRE)
            + hand('flat', 190, 334, -66, GREY, .85) + hand('flat', 238, 500, -88, GREY, .85, True))
    hat = group(group(helmet(), 'helmet'), None, 'translate(434 604) rotate(16) scale(.86)')
    return finish(ground + body + hat + neck(338, 354) + head(*bob(INK, GREY), 330, 212, -8) + group(water, None, 'translate(118 418)') + arms
                  + flag('japan', 350, 432, 42, 3) + caption(['CHIAKI', 'MUKAI'], 'STS-65 · 1994', 26, 634), 'queen', 'diamonds')


def queen_of_clubs():
    """Flying in through the station's big window, her whole body on the diagonal, after a floating cup of coffee."""
    hexagon = lambda cx, cy, r, k=1.0: [(cx + r * math.cos(math.radians(a)), cy + k * r * math.sin(math.radians(a))) for a in (-94, -32, 28, 88, 150, 208)]
    outer, inner = hexagon(352, 300, 244), hexagon(352, 300, 112)
    window = core.poly(outer, INK)
    for i in range(6):
        (a, b), (c, e) = (outer[i], outer[(i + 1) % 6]), (inner[(i + 1) % 6], inner[i])
        mx, my = sum(p[0] for p in (a, b, c, e)) / 4, sum(p[1] for p in (a, b, c, e)) / 4
        window += core.poly([(mx + .8 * (x - mx), my + .8 * (y - my)) for x, y in (a, b, c, e)], GREEN if i in (1, 2, 3) else GREY)
    window += ellipse(352, 300, 98, 96, GREEN) + ink(*arc(346, 306, 100, 98, 120, 330), w=5, fill=PAPER)
    window += ink(*[(x - 8, y + 8) for x, y in (outer[3], outer[4], outer[5], outer[0])], w=5)
    legs = (limb([(392, 296, 84), (468, 216, 70), (540, 96, 60)], PAPER) + limb([(400, 340, 84), (482, 306, 70), (560, 226, 60)], PAPER))
    body = (path('M196 404 L262 344 L388 256 L440 356 L322 452 L236 478Z', PAPER) + path('M440 356 L322 452 L236 478 L250 450 L420 326Z', GREY)
            + ink((246, 350), (316, 296), (384, 250), w=6) + ink((236, 486), (322, 462), (436, 366), w=6) + ink((372, 266), (402, 306), (420, 364), w=8))
    trim = (ribbon([(224, 420), (276, 414), (300, 380)], 12, GREY, .9) + ribbon([(268, 366), (286, 366), (300, 380)], 12, GREY, .9)
            + ink((300, 380), (346, 342), (394, 306), w=5) + ellipse(300, 380, 16, 16, INK) + ellipse(300, 380, 7, 7, RED))
    far = limb([(312, 430, 62), (392, 500, 52), (462, 456, 40)], PAPER) + hand('fist', 462, 456, 38, GREY, .85)
    near = limb([(226, 440, 62), (188, 548, 52), (112, 524, 40)], PAPER) + hand('open', 112, 524, -38, GREY, .82)
    rail = ribbon([(446, 560), (478, 430), (504, 372)], 15, OCHRE, .9) + ink((438, 562), (470, 432), (498, 372), w=5)
    cup = group(path('M-34 -26 L32 -30 L22 26 L-22 28Z', GREY) + path('M-34 -26 L32 -30 L30 -16 L-32 -12Z', INK) + ink((-40, -26), (-26, 30), (22, 30), (34, -32), w=5)
                + ink((28, -18), (50, -14), (44, 8), (24, 10), w=6, ends=.7) + ink((-38, -26), (0, -22), (36, -32), w=5)
                + group(ellipse(-6, -62, 13, 11, OCHRE) + ink(*arc(-8, -60, 13, 11, 60, 320), w=4) + ellipse(14, -84, 6, 6, OCHRE), 'drops'), 'cup')
    return finish(window + rail + legs + far + body + trim + near + group(hood(0, 0), None, 'translate(222 394) rotate(-24) scale(.86)')
                  + group(neck(0, 0, INK), None, 'translate(222 394) rotate(-16) scale(.86)') + head(*braid(OCHRE, INK), 206, 274, -9, False, .9)
                  + group(cup, None, 'translate(66 402) rotate(-14)')
                  + flag('italy', 350, 382, 40, -36) + caption(['SAMANTHA', 'CRISTOFORETTI'], 'ISS 42/43 · 2014-15', 18, 636), 'queen', 'clubs')


# --- jacks -----------------------------------------------------------------------------------------------------------
def jack_of_spades():
    cabin = (path('M150 330 C150 190 236 100 356 96 C450 94 510 140 510 180 L510 640 L160 640Z', INK)
             + ink((140, 640), (138, 330), (190, 180), (300, 100), (420, 84), (504, 120), w=6)
             + ''.join(ink((x, 190 if x > 250 else 300), (x + 8, 420), (x - 2, 628), w=4, fill=GREY) for x in (196, 440, 486))
             + ink((166, 350), (330, 330), (504, 344), w=4, fill=GREY) + ink((160, 500), (330, 488), (504, 498), w=4, fill=GREY)
             + ellipse(438, 190, 38, 38, GREY) + ellipse(438, 190, 26, 26, GREEN) + bolts(438, 190, 32, 32, 8, 3))
    chains = ribbon([(262, 420), (214, 398), (166, 402)], 8, OCHRE, .9) + ribbon([(404, 430), (450, 410), (506, 412)], 8, OCHRE, .9)
    tail = group(ribbon([(436, 606), (474, 590), (478, 546), (454, 520), (470, 494)], 24, PAPER, .6), 'tail')
    body = (path('M266 300 L252 400 L262 470 L246 630 L294 630 L310 530 L320 630 L366 630 L352 606 L372 630 L450 630 C472 580 450 500 412 440 C388 400 372 350 370 300Z', PAPER)
            + path('M372 380 L412 440 C440 484 456 530 458 570 L416 540 L380 470Z', OCHRE)
            + ink((246, 400), (254, 480), (240, 600), w=5, fill=INK) + ink((432, 516), (392, 512), (368, 548), (370, 604), w=5)
            + ink((310, 530), (312, 580), (320, 632), w=5) + ink((286, 470), (292, 520), (288, 590), w=4))
    dog = (path('M262 196 L340 186 L376 236 L364 316 L300 330 L262 310 L206 300 L196 276 L236 250Z', PAPER)
           + path('M296 188 L342 184 L378 236 L366 320 L322 326 L330 270 L304 238Z', OCHRE) + path('M262 194 L284 192 L276 236 L240 248Z', OCHRE)
           + group(path('M322 194 L346 120 L382 214 L356 236Z', OCHRE) + path('M342 158 L350 150 L366 206 L350 214Z', INK), 'ear')
           + path('M266 198 L246 140 L212 150 L204 184 L230 172 L246 208Z', OCHRE) + ink((250, 136), (212, 144), (200, 188), w=5, fill=GREY)
           + path('M196 274 L218 266 L224 284 L204 294Z', INK) + ink((206, 298), (238, 306), (268, 296), w=5)
           + group(ellipse(270, 240, 7, 9, INK), 'eyes') + group(ribbon([(256, 236), (270, 226), (286, 234)], 6, INK), 'eyelids')
           + ink((362, 320), (330, 336), (290, 336), w=5, fill=GREY))
    harness = (path('M262 330 L372 322 L376 350 L258 358Z', GREEN) + path('M254 430 L406 426 L424 460 L262 466Z', GREEN) + path('M300 352 L326 350 L334 430 L306 432Z', GREEN)
               + ink((254, 362), (320, 360), (382, 350), w=5) + ink((258, 472), (340, 470), (430, 460), w=5) + ellipse(319, 446, 11, 11, OCHRE))
    base = path('M120 630 L510 622 L510 656 L112 658Z', GREEN) + ink((106, 634), (300, 640), (504, 628), w=6)
    return finish(cabin + tail + chains + body + harness + group(dog, 'head') + base + flag('ussr', 384, 446, 38, -3)
                  + caption(['LAIKA'], 'SPUTNIK 2 · 1957', 26, 672), 'jack', 'spades')


def jack_of_hearts():
    ground = (path('M200 40 L510 20 L510 640 L140 640 L150 260Z', RED) + ink((204, 30), (150, 250), (132, 640), w=6) + ink((204, 30), (360, 26), (504, 10), w=6))
    couch = (path('M214 210 C220 110 300 78 372 90 C452 104 486 180 482 280 L486 600 L196 610Z', GREY) + path('M246 240 C250 150 310 122 368 130 C428 140 450 200 448 290 L450 590 L232 596Z', PAPER)
             + ink((206, 214), (240, 120), (330, 78), (430, 100), (484, 190), (492, 400), (488, 600), w=6) + bolts(348, 340, 134, 250, 0))
    body = (path('M270 330 L416 324 L442 400 L436 540 L250 548 L246 406Z', INK)
            + path('M286 336 L402 330 L420 400 L414 500 L272 506 L270 410Z', PAPER) + ink((264, 410), (268, 508), (418, 502), w=5)
            + ''.join(ink((290 + 26 * i, 350), (292 + 26 * i, 420), (288 + 27 * i, 494), w=3, fill=GREY) for i in range(5)))
    straps = (path('M280 334 L306 332 L362 470 L338 474Z', OCHRE) + path('M410 326 L384 328 L334 470 L356 476Z', OCHRE) + path('M256 460 L434 452 L436 486 L254 494Z', OCHRE)
              + ink((250, 498), (340, 496), (440, 486), w=5) + ellipse(347, 472, 17, 17, GREY) + ink(*arc(344, 475, 17, 17, 0, 320), w=4))
    legs = (limb([(290, 540, 72), (226, 560, 56), (250, 622, 40)], INK, w=0.1) + limb([(400, 536, 72), (462, 556, 56), (440, 618, 40)], INK, w=0.1)
            + path('M196 612 L262 606 L276 630 L190 634Z', OCHRE) + path('M424 604 L488 606 L500 630 L418 632Z', OCHRE) + ink((250, 574), (290, 556), (330, 560), w=5, fill=GREY) + ink((362, 558), (400, 552), (442, 572), w=5, fill=GREY))
    panel = (path('M84 452 L190 440 L204 556 L92 566Z', GREEN) + ink((78, 456), (188, 446), (200, 562), (86, 572), (78, 456), w=5)
             + ellipse(112, 476, 10, 10, PAPER) + ellipse(142, 473, 10, 10, OCHRE) + ellipse(172, 470, 10, 10, PAPER)
             + ''.join(ribbon([(x, 546), (x - 4, 508)], 9, INK, .9) + ellipse(x - 4, 506, 8, 8, INK) for x in (114, 144)))
    arm = (limb([(270, 372, 62), (212, 452, 48), (182, 518, 34)], INK, w=0.1) + path('M164 506 L196 510 L200 532 L176 546 L156 536Z', OCHRE) + ink((158, 520), (176, 526), (196, 520), w=3)
           + limb([(424, 368, 62), (470, 460, 48), (430, 520, 36)], INK, w=0.1) + path('M414 508 L442 520 L432 544 L402 540 L398 520Z', OCHRE) + ink((404, 524), (420, 530), (434, 534), w=3))
    ape = (group(path('M254 206 L236 188 L214 204 L216 242 L240 262 L262 250Z', OCHRE) + ink((242, 206), (228, 220), (240, 244), w=4), 'ear')
           + path('M430 200 L448 182 L472 198 L470 238 L446 256 L426 246Z', OCHRE) + ink((444, 200), (458, 214), (446, 238), w=4)
           + path('M252 220 L266 150 L312 116 L380 114 L424 148 L434 214 L418 300 L372 334 L308 336 L266 304Z', INK)
           + path('M278 214 L300 186 L340 200 L384 184 L408 210 L402 254 L414 288 L380 322 L310 326 L276 292 L288 256Z', OCHRE)
           + path('M300 262 L344 246 L388 260 L402 290 L374 314 L314 318 L288 292Z', PAPER)
           + group(ellipse(314, 226, 7, 9, INK) + ellipse(372, 224, 7, 9, INK), 'eyes')
           + group(ribbon([(300, 224), (312, 212), (328, 215)], 6, INK) + ribbon([(358, 214), (374, 210), (386, 222)], 6, INK), 'eyelids')
           + ellipse(335, 262, 4, 3, INK) + ellipse(352, 261, 4, 3, INK) + ink((306, 292), (344, 300), (384, 288), w=6))
    return finish(ground + couch + body + straps + legs + panel + arm + group(ape, 'head') + flag('usa', 392, 414, 38, -3)
                  + caption(['HAM'], 'MERCURY-REDSTONE 2 · 1961', 26, 664), 'jack', 'hearts')


def jack_of_diamonds():
    cone = (path('M296 -10 L404 -10 C470 120 506 300 510 460 L510 640 L150 640 C150 420 204 150 296 -10Z', RED)
            + ink((286, -8), (200, 170), (150, 400), (140, 640), w=6) + ink((240, 90), (340, 100), (452, 84), w=5) + bolts(346, 60, 60, 0, 0)
            + path('M218 330 C222 200 290 150 356 152 C430 156 474 240 472 350 L470 600 L214 606Z', GREY)
            + ink((208, 336), (232, 220), (300, 152), (380, 148), (452, 220), (478, 350), (476, 600), w=6)
            + ''.join(ellipse(x, y, 4, 4, INK) for x, y in ((262, 74), (310, 82), (380, 78), (428, 68), (190, 330), (182, 420), (490, 330), (494, 420))))
    seat = path('M250 400 L450 392 L464 600 L240 606Z', GREEN) + ink((242, 404), (236, 500), (232, 606), w=5) + ink((456, 398), (470, 500), (470, 600), w=5)
    tail = group(ribbon([(404, 584), (470, 594), (484, 530), (456, 470), (466, 410), (490, 400)], 22, INK, .55), 'tail')
    body = (path('M298 372 L392 366 L414 440 L420 560 L282 566 L280 446Z', INK) + path('M304 376 L386 370 L396 430 L350 470 L296 434Z', OCHRE)
            + limb([(300, 546, 62), (240, 520, 44), (262, 594, 30)], INK, w=.1) + limb([(396, 542, 62), (442, 510, 44), (424, 590, 30)], INK, w=.1)
            + path('M226 588 L276 584 L284 606 L220 610Z', PAPER) + path('M404 584 L452 582 L460 602 L402 606Z', PAPER)
            + ink((272, 548), (300, 526), (330, 540), w=4, fill=GREY) + ink((374, 536), (400, 522), (424, 538), w=4, fill=GREY))
    straps = (path('M306 372 L320 368 L356 492 L340 494Z', PAPER) + path('M392 366 L378 364 L340 492 L356 494Z', PAPER) + path('M282 482 L418 474 L420 504 L280 512Z', PAPER)
              + ink((276, 516), (350, 514), (424, 504), w=5) + ink((276, 486), (350, 484), (420, 476), w=4) + ellipse(348, 494, 13, 13, OCHRE) + ink(*arc(346, 496, 13, 13, 0, 320), w=4))
    arms = (path('M300 340 L396 336 L404 392 L292 396Z', INK)
            + limb([(302, 392, 46), (258, 456, 36), (314, 486, 26)], INK, w=.1) + path('M306 472 L330 474 L336 490 L314 500 L300 492Z', PAPER) + ink((258, 432), (254, 456), (286, 476), w=4, fill=OCHRE)
            + limb([(396, 388, 46), (440, 452, 36), (430, 520, 26)], INK, w=.1) + path('M416 512 L444 510 L446 530 L426 538 L412 528Z', PAPER) + ink((428, 412), (446, 450), (442, 486), w=4, fill=OCHRE))
    monkey = (path('M262 250 L246 236 L232 254 L240 284 L266 288Z', OCHRE) + group(path('M424 240 L442 224 L456 242 L450 272 L426 280Z', OCHRE), 'ear')
              + path('M258 268 L262 206 L300 172 L352 160 L402 170 L434 206 L432 268 L406 330 L352 356 L296 336Z', OCHRE)
              + path('M270 210 L298 172 L336 150 L352 164 L370 148 L404 172 L426 208 L380 206 L348 236 L314 208Z', INK)
              + path('M280 236 L312 214 L347 242 L382 212 L414 232 L408 284 L384 326 L348 340 L308 328 L286 288Z', PAPER)
              + group(ellipse(318, 258, 8, 11, INK) + ellipse(378, 256, 8, 11, INK), 'eyes')
              + group(ribbon([(302, 258), (314, 244), (330, 246)], 6, INK) + ribbon([(364, 245), (380, 241), (392, 255)], 6, INK), 'eyelids')
              + path('M340 286 L358 285 L350 296Z', INK) + ink((322, 312), (348, 318), (374, 309), w=5) + ink((252, 282), (292, 342), (340, 364), w=5))
    return finish(cone + seat + tail + body + arms + straps + group(group(monkey, 'head'), None, 'translate(0 16)') + flag('argentina', 386, 424, 32, -3)
                  + caption(['JUAN'], 'CANOPUS II · 1969', 26, 664), 'jack', 'diamonds')


# --- aces: the craft in front of its suit, both large --------------------------------------------------------------
def big_suit(suit, x, y, size):
    return core.suit(suit, x, y, size, COLOUR[suit])


def ace_of_spades():
    craft = group(
        path('M60 -96 L140 -132 L236 -78 L236 78 L140 132 L60 96Z', GREEN) + ink((60, -102), (138, -138), (242, -82), w=6) + ink((56, 100), (138, 140), (240, 84), w=6)
        + ink((140, -132), (132, 0), (140, 132), w=5) + path('M236 -44 L266 -30 L266 30 L236 44Z', INK)
        + ''.join(ellipse(x, y, 19, 19, GREY) + ink(*arc(x - 3, y + 3, 19, 19, 0, 320), w=4) for x, y in ((92, -92), (114, -54), (122, -10), (114, 36), (92, 78)))
        + ellipse(0, 0, 112, 112, OCHRE) + ink(*arc(-6, 6, 113, 113, 20, 350, 15), w=7)
        + ellipse(-34, -22, 40, 42, PAPER) + ink(*arc(-38, -18, 40, 42, -30, 320), w=5) + bolts(-36, -20, 33, 35, 8)
        + ellipse(22, 60, 15, 15, INK) + group(path('M16 54 L26 50 L22 62Z', PAPER), 'visor-glint')
        + group(ink((150, -128), (176, -200), (160, -262), w=8, ends=.6, fill=PAPER) + ink((150, -128), (216, -176), (236, -236), w=8, ends=.6, fill=PAPER) + ellipse(150, -128, 10, 10, PAPER), 'antenna'), 'craft')
    return finish(big_suit('spades', 318, 300, 470) + group(craft, None, 'translate(228 420) rotate(24)')
                  + caption(['VOSTOK'], 'USSR', 26, 660), 'ace', 'spades')


def ace_of_hearts():
    leg = lambda s: (ribbon([(s * 96, 60), (s * 170, 150)], 12, INK, .9) + ribbon([(s * 60, 124), (s * 168, 150)], 9, INK, .9) + ribbon([(s * 170, 146), (s * 176, 188)], 11, INK, .9)
                     + path(f'M{s * 146} 186 L{s * 208} 186 L{s * 196} 200 L{s * 158} 200Z', GREY) + ink((s * 142, 204), (s * 176, 208), (s * 210, 202), w=5))
    craft = group(
        leg(-1) + leg(1) + path('M-22 122 L22 122 L36 160 L-36 160Z', INK)
        + path('M-112 34 L-86 6 L88 2 L114 32 L108 104 L84 126 L-84 128 L-110 104Z', OCHRE) + ink((-118, 38), (-114, 106), (-86, 134), (82, 132), (110, 108), w=6) + ink((-40, 6), (-42, 126), w=4) + ink((40, 6), (44, 126), w=4)
        + path('M-86 2 L-104 -50 L-62 -112 L52 -118 L98 -58 L84 0Z', PAPER) + path('M52 -118 L98 -58 L84 0 L48 2 L40 -60Z', GREY)
        + ink((-92, 6), (-110, -50), (-66, -118), (50, -124), (104, -58), (88, 4), w=6)
        + path('M-66 -92 L-14 -96 L-40 -50Z', INK) + group(path('M-58 -88 L-44 -89 L-50 -76Z', PAPER), 'visor-glint') + ellipse(18, -84, 11, 11, INK) + ink((-4, -104), (2, -60), (-6, -20), w=4)
        + path('M-2 -46 L36 -48 L38 0 L-4 2Z', INK) + ''.join(ink((-88, y), (-62, y - 1), w=5, ends=.9) for y in (54, 74, 94)) + ink((-90, 38), (-94, 118), w=4) + ink((-60, 38), (-62, 120), w=4) + path('M96 -40 L128 -46 L128 -12 L92 -10Z', GREY) + ink((98, -44), (132, -50), (130, -10), w=4)
        + group(ribbon([(46, -118), (62, -150)], 7, INK, .9) + path('M34 -164 L90 -184 L84 -146 L56 -142Z', GREY) + ink((30, -164), (62, -148), (94, -188), w=5), 'antenna'), 'craft')
    moon = path('M-10 626 L200 610 L510 588 L510 736 L-10 736Z', GREY) + ink((-6, 632), (200, 604), (504, 594), w=6) + ink(*arc(410, 690, 44, 9, 0, 330), w=4)
    return finish(big_suit('hearts', 336, 276, 410) + moon + group(craft, None, 'translate(284 418) rotate(-2) scale(1.06)')
                  + caption(['LUNAR MODULE'], 'USA', 26, 668), 'ace', 'hearts')


def ace_of_diamonds():
    wing = lambda s: group(path(f'M-18 {s * 40} L30 {s * 40} L40 {s * 216} L-10 {s * 222}Z', INK) + ''.join(ink((-14, s * y), (34, s * (y - 2)), w=4, fill=GREY) for y in (74, 110, 146, 182))
                           + ink((12, s * 44), (18, s * 216), w=4, fill=GREY), 'wing-a' if s < 0 else 'wing-b')
    craft = group(
        group(wing(-1), None, 'translate(96 0)') + group(wing(1), None, 'translate(96 0)')
        + path('M-190 -36 L-96 -42 L-96 42 L-190 36Z', PAPER) + path('M-190 6 L-96 8 L-96 42 L-190 36Z', GREY) + path('M-214 -16 L-188 -20 L-188 20 L-214 16Z', INK)
        + ink((-196, 34), (-196, -40), (-144, -45), (-94, -46), w=6) + ink((-196, 40), (-140, 46), (-94, 47), w=6) + ellipse(-146, -8, 12, 12, INK)
        + path('M-94 -26 L-20 -56 L-20 56 L-94 26Z', OCHRE) + ink((-98, -30), (-24, -64), w=6) + ink((-98, 32), (-24, 64), w=6) + ellipse(-48, -8, 10, 10, INK)
        + path('M-16 -52 L150 -52 L176 -66 L176 66 L150 52 L-16 52Z', PAPER) + path('M-16 10 L176 14 L176 66 L150 52 L-16 52Z', GREY)
        + ink((-20, -58), (148, -58), (180, -74), (182, 70), (148, 60), (-20, 60), w=7) + ink((-18, -56), (-14, 0), (-18, 58), w=6) + ink((146, -54), (150, 0), (146, 56), w=5)
        + path('M176 -26 L202 -34 L202 34 L176 26Z', INK), 'craft')
    return finish(big_suit('diamonds', 330, 300, 560) + group(craft, None, 'translate(294 392) rotate(-32) scale(1.02)')
                  + caption(['SHENZHOU'], 'CHINA', 26, 660), 'ace', 'diamonds')


def ace_of_clubs():
    craft = group(
        path('M-176 -78 L128 -90 L128 90 L-176 80Z', PAPER) + path('M-176 20 L128 16 L128 90 L-176 80Z', GREY)
        + path('M-176 -78 L-212 -44 L-212 46 L-176 80Z', OCHRE) + path('M-212 -26 L-236 -26 L-236 28 L-212 28Z', INK) + path('M128 -90 L160 -52 L160 54 L128 90Z', OCHRE) + path('M160 -30 L184 -30 L184 32 L160 32Z', INK)
        + ink((-216, -48), (-180, -86), (-20, -92), (126, -98), (164, -54), w=7) + ink((-216, 50), (-180, 88), (-20, 92), (126, 98), (164, 58), w=7)
        + ''.join(ink((x, -86), (x + 6, 0), (x, 86), w=5) for x in (-176, -96, 48, 126))
        + ellipse(-24, -8, 40, 40, GREEN) + ink(*arc(-28, -4, 41, 41, 0, 330), w=6) + bolts(-24, -8, 49, 49, 10, 3.5) + group(path('M-48 -14 L-34 -32 L-26 -26 L-40 -8Z', PAPER), 'visor-glint')
        + ''.join(ink((x, -58), (x + 26, -60), w=7, ends=.9) for x in (-150, 76)) + ''.join(ink((x, 52), (x + 26, 50), w=7, ends=.9) for x in (-150, 76))
        + group(ribbon([(88, -92), (100, -140)], 9, GREY, .9) + path('M58 -176 L142 -164 L118 -132 L82 -136Z', GREY) + ink((54, -180), (96, -152), (146, -168), w=5) + ink((100, -154), (108, -190), w=4), 'antenna')
        + path('M-140 82 L-60 86 L-72 128 L-126 126Z', INK) + path('M-120 92 L-82 94 L-86 116 L-116 114Z', GREEN), 'craft')
    return finish(big_suit('clubs', 316, 290, 480) + group(craft, None, 'translate(290 440) rotate(-16) scale(.98)')
                  + caption(['STATION MODULE'], 'EUROPE', 26, 660), 'ace', 'clubs')


# --- numbers, trump cards, back -----------------------------------------------------------------------------------
def number(rank, suit):
    """The traditional pips: one shape, placed again and again, so the file stays small."""
    one = core.suit(suit, 0, 0, 92, COLOUR[suit])
    x0, y0, x1, y1 = 160, 90, 420, 636
    places = ''.join(f'<use href="#pip" transform="translate({x0 + (x1 - x0) * c:.0f} {y0 + (y1 - y0) * r:.0f})' + (' scale(1 -1)' if r > .5 else '') + '"/>'
                     for c, r in core.PIPS[int(rank)])
    return finish(f'<defs><g id="pip">{one}</g></defs>{places}', rank, suit)


def trump(suit):
    """One big suit symbol on a gold ground; gold marks trump and is used nowhere else."""
    return core.card(path('M36 372 C30 226 120 130 262 134 C394 140 474 230 466 366 C460 508 372 594 246 590 C118 586 42 500 36 372Z', core.GOLD)
                     + ink(*arc(242, 372, 216, 230, 100, 430, 19), w=7)
                     + core.suit(suit, 250, 362, 300 if suit == 'hearts' else 350, COLOUR[suit]), PAPER)


def back():
    half = (ink(*arc(250, 363, 214, 300, 186, 352, 17), w=5, fill=GREY)
            + ink(*arc(250, 363, 176, 258, 200, 340, 15), w=4, fill=GREEN)
            + path('M-10 -10 L240 -10 L150 60 L70 170 L-10 250Z', GREEN) + ink((-6, 262), (80, 180), (160, 66), (256, -6), w=5, fill=PAPER)
            + group(helmet(), None, 'translate(92 98) rotate(-18) scale(1.02)')
            + group(little_vostok(), None, 'translate(404 84) rotate(-32) scale(.95)'))
    return core.card(half + group(half, None, 'rotate(180 250 363)'), INK)


# --- motion ----------------------------------------------------------------------------------------------------------
sway = lambda t: math.sin(math.tau * t) * math.sin(math.pi * t)
BLINK = {'eyes': lambda cy: (f'0 {cy}px', lambda t: shut(t) and f'scaleY({1 - .88 * shut(t):.2f})'),
         'lids': lambda drop: ('', lambda t: shut(t) and f'translateY({drop * shut(t):.1f}px)')}


def drift(x, y, turn):
    """Slowly away and back again."""
    return ('', lambda t: f'translate({x * swell(t):.1f}px,{y * swell(t):.1f}px) rotate({turn * swell(t):.1f}deg)')


def turn(origin, degrees, late=0.0):
    """A small swing one way, then the other; `late` lets it start later than the rest."""
    return (origin, lambda t: '' if t <= late else f'rotate({degrees * sway((t - late) / (1 - late)):.1f}deg)')


def flick(origin, degrees, start, length=.24):
    """One short twitch, for an ear."""
    return (origin, lambda t: f'rotate({degrees * math.sin(math.pi * (t - start) / length):.1f}deg)' if start < t < start + length else '')


HUMAN = {'eyes': BLINK['eyes'](4), 'eyelids': BLINK['lids'](9)}
GLINT = ('', lambda t: f'translate({30 * swell(t):.1f}px,{-3 * swell(t):.1f}px)')
MOTION = {
    'queen_of_spades': None,                                    # dir_1's own, already approved
    'king_of_spades': {**HUMAN, 'wave': turn('440px 212px', 9), 'craft': drift(26, 10, 0), 'hair-strand': turn('-24px -92px', 14)},
    'king_of_hearts': {**HUMAN, 'visor-glint': GLINT, 'helmet': drift(0, -4, 4), 'hair-strand': turn('-24px -92px', 16)},
    'king_of_diamonds': {**HUMAN, 'wave': turn('90px 370px', 9), 'craft': drift(-8, -4, 5), 'hair-strand': turn('12px -100px', 14)},
    'king_of_clubs': {**HUMAN, 'craft': drift(-10, 8, -4), 'hair-strand': turn('20px -112px', 14)},
    'queen_of_hearts': {**HUMAN, 'helmet': drift(5, -14, -9), 'visor-glint': GLINT, 'hair-strand': turn('60px -60px', 9)},
    'queen_of_diamonds': {**HUMAN, 'fish': drift(-7, -4, 6), 'fin': ('30px 0px', lambda t: f'scaleX({1 - .35 * abs(math.sin(3 * math.tau * t)) * math.sin(math.pi * t):.2f})'),
                          'helmet': drift(-4, -9, 8), 'hair-strand': turn('-26px -98px', 14)},
    'queen_of_clubs': {**HUMAN, 'cup': drift(3, -12, 12), 'drops': drift(3, -8, 0), 'hair-strand': turn('72px -40px', 8)},
    'jack_of_spades': {'tail': turn('440px 604px', 10), 'ear': flick('352px 222px', -12, .2), 'eyes': BLINK['eyes'](240), 'eyelids': BLINK['lids'](8)},
    'jack_of_hearts': {'head': turn('346px 330px', 3), 'ear': flick('256px 226px', 10, .22), 'eyes': BLINK['eyes'](226), 'eyelids': BLINK['lids'](9)},
    'jack_of_diamonds': {'tail': turn('410px 584px', 8), 'head': turn('350px 350px', -4), 'eyes': BLINK['eyes'](258), 'eyelids': BLINK['lids'](10)},
    'jack_of_clubs': {'tail': turn('420px 596px', 9), 'head': turn('300px 320px', 2.5, .1), 'eyes': BLINK['eyes'](250), 'eyelids': BLINK['lids'](10)},
    'ace_of_spades': {'craft': drift(6, -8, 3), 'antenna': turn('150px -128px', 5), 'visor-glint': ('', lambda t: f'translate({-8 * swell(t):.1f}px,{8 * swell(t):.1f}px)')},
    'ace_of_hearts': {'antenna': turn('46px -118px', 14), 'visor-glint': ('', lambda t: f'translate({8 * swell(t):.1f}px,{3 * swell(t):.1f}px)')},
    'ace_of_diamonds': {'craft': drift(-10, -4, 2), 'wing-a': ('', lambda t: f'scaleX({1 - .3 * swell(t):.2f})'), 'wing-b': ('', lambda t: f'scaleX({1 - .3 * swell(t):.2f})')},
    'ace_of_clubs': {'craft': drift(4, -7, -3), 'antenna': turn('88px -92px', 14), 'visor-glint': ('', lambda t: f'translate({22 * swell(t):.1f}px,{-2 * swell(t):.1f}px)')},
}


# --- output ----------------------------------------------------------------------------------------------------------
def check(svg, name):
    """dir_1's rules; gold only on trump cards; every moving part exists in the drawing."""
    allowed = set(d.PALETTE) | ({core.GOLD} if name.startswith('trump') else set())
    bad = re.findall(r'<(?:linearGradient|radialGradient|filter|text|image|mask)\b|opacity|blend|style=|url\(', svg)
    alien = set(re.findall(r'#[0-9A-Fa-f]{6}\b', svg)) - allowed
    missing = [n for n in re.findall(r'#([a-z-]+)\{', svg) if f'id="{n}"' not in svg]
    if bad or alien or missing or len(svg.encode()) > 60_000:
        raise ValueError(f'{name}: banned {bad}, colours {alien}, missing ids {missing}, {len(svg.encode())} bytes')


def deck():
    cards = {}
    for suit in ('spades', 'hearts', 'diamonds', 'clubs'):
        for rank in core.RANKS:
            name = f'{rank}_of_{suit}'
            cards[name] = number(rank, suit) if rank.isdigit() else (globals().get(name) or getattr(d, name))()
    cards |= {f'trump_of_{s}': trump(s) for s in ('spades', 'hearts', 'diamonds', 'clubs')} | {'back': back()}
    moving = {f'{n}_play': animated(cards[n], d.queen_motion() if m is None else motion(m)) for n, m in MOTION.items()}
    return cards, moving


def shoot(html, png):
    page = OUT.parent / 'shot.html'
    page.write_text(html)
    subprocess.run(['node', str(core.HERE / 'shot.mjs'), str(page), str(png)], check=True)
    page.unlink()


def sheets(names):
    img = lambda n, w: f'<img src="full/{n}.svg" width="{w}" style="border-radius:4%">'
    style = '<!doctype html><meta charset="utf-8"><body style="margin:0;padding:10px;background:#1d2b24;width:880px;font-size:0">'
    shoot(style + ''.join(f'<span style="display:inline-block;margin:3px">{img(n, 104)}</span>' for n in names), OUT.parent / 'full.png')
    hand = ''.join(f'<div style="margin:12px 0">' + ''.join(f'<span style="display:inline-block;width:{22 * w / 100:.1f}px">{img(n, w)}</span>' for n in names[i:i + 13]) + '</div>'
                   for w in (60, 32) for i in range(0, 52, 13))
    shoot(style + ''.join(f'<span style="display:inline-block;margin:2px">{img(n, w)}</span>' for w in (60, 32) for n in names) + hand, OUT.parent / 'full-small.png')


def main():
    cards, moving = deck()
    out = GAME if '--game' in sys.argv else OUT
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob('*.svg'):
        old.unlink()
    for name, svg in {**cards, **moving}.items():
        check(svg, name)
        (out / f'{name}.svg').write_text(svg)
    size = sum(f.stat().st_size for f in out.glob('*.svg'))
    print(f'{len(cards)} cards, {len(moving)} animated, {size / 1024 / 1024:.2f} MB, largest {max(len(s.encode()) for s in moving.values()) / 1024:.0f} KB')
    if size > 2.2 * 1024 * 1024:
        raise SystemExit('over the 2.2 MB limit of a deck')
    if out == GAME:
        print('raise ?v= of the "pioneers" deck in web/themes/space/theme.json (three paths) and of its back in back.css')
        return
    sheets(list(cards))
    data = json.dumps({n: [cards[n], moving[f'{n}_play']] for n in MOTION}).replace('</', '<\\/')
    (OUT.parent / 'full-anim.html').write_text(Path(__file__).with_name('deck-anim.template.html').read_text().replace('__CARDS__', data))


if __name__ == '__main__':
    main()
