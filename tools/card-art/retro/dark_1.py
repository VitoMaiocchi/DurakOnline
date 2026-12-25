"""Dark design 1, "Cel fighters": 1990s cel painting. Every craft is a small 3D model made here, seen in strong
perspective, cut into hard tones with key lines, and traced to flat SVG shapes (no picture inside the SVG).

    python3 dark_1.py [rank ...]       all hearts and the trump card (or only the named ones, e.g. jack trump) as JPG
                                       in retro-dark/full/, and the contact sheet full/hearts.png
    python3 dark_1.py samples          the three samples of round 2, as SVG

Suits (J, Q, K are craft of growing size with the pilot in view; A is the flagship, built from the suit's shape):
  hearts    Racers, scarlet and cream       J one-engine sprint sled, Q twin-pod racer, K head-on grand tourer,
                                            A mother ship with a heart-shaped hull
  diamonds  Prospectors, rust orange        J one-man grab pod, Q survey cutter with folded arms, K ore hauler,
                                            A refinery ship cut like a crystal
  spades    Night patrol, slate and cream   J dart, Q blade-winged interceptor, K heavy gunship,
                                            A cruiser whose bow is a spade
  clubs     Explorers, bone and sea green   J lander, Q long-range scout with one round hull, K two-hull survey ship,
                                            A three round hulls on a flared drive: the club itself
In the mixed deck this design is the hearts suit: its J, Q, K and A are modelled, and the A of clubs as a sample.
"""
import math
import random
import subprocess
import sys
import tempfile
from pathlib import Path

import contourpy
import cv2
import numpy as np
from PIL import Image

import core

QUALITY = 70
OUT = core.ROOT / 'tools/card-art/space/samples/retro-dark'
W, H, S = core.W, core.H, 3
SKY, INK, CREAM, RED, EDGE = '#07080D', '#050509', '#F2E6C9', '#E8442E', '#5A6072'
KEEP = (0, 0, 92, 244)          # the index: no star and no art in here

# deep shade, shade, base, light
MAT = {
    'red': ('#26060F', '#8C151E', '#DE2F22', '#F9583A'),
    'cream': ('#6B5F63', '#A89A8E', '#EFE2C6', '#FFFAEC'),
    'steel': ('#2B3440', '#566576', '#A3B4C0', '#EAF3F4'),
    'dark': ('#0B0C12', '#14161F', '#242938', '#46506A'),
    'black': ('#050509',) * 4,
    'green': ('#0C3136', '#145156', '#2B8C84', '#74CDB8'),
    'bone': ('#4C4650', '#857C7C', '#DCD0B4', '#FBF3DC'),
    'pilot': ('#6B5F63', '#A89A8E', '#F6EBD2', '#FFFFFF'),
    'suit': ('#3A1418', '#7C2A22', '#D96A34', '#F29A5C'),
    'visor': ('#07131A', '#0E2A33', '#174955', '#7FD6D2'),
    'cockpit': ('#081A20', '#0B252D', '#0F333C', '#15434D'),
    'glass': ('#0F4550', '#1B7480', '#48B9B8', '#E6FFF8'),
    'flame': ('#4FB9C4',) * 4,
    'core': ('#F4FFF8',) * 4,
    'window': ('#8FE3D6',) * 4,
}


# ---------------------------------------------------------------- model

class Model:
    def __init__(self):
        self.parts = []

    def grid(self, p, mat, u=None, v=None, name='', lines=(), edge=False, closed=False):
        """A patch of points (n, m, 3); u runs along n and v along m."""
        p = np.asarray(p, float)
        n, m = p.shape[:2]
        if u is None:
            u = np.linspace(0, 1, n)
        if v is None:
            v = np.linspace(0, 1, m)
        du = np.gradient(p, axis=0)
        if closed:
            wrap = np.concatenate([p[:, -2:-1], p, p[:, 1:2]], 1)
            dv = np.gradient(wrap, axis=1)[:, 1:-1]
        else:
            dv = np.gradient(p, axis=1)
        nor = np.cross(du, dv)
        size = np.linalg.norm(nor, axis=2, keepdims=True)
        nor = nor / np.maximum(size, 1e-9)
        # a pole has no normal of its own: take the neighbour's mean
        for row, near in ((0, 1), (-1, -2)):
            if size[row].max() < 1e-6:
                nor[row] = nor[near].mean(0) / max(np.linalg.norm(nor[near].mean(0)), 1e-9)
        self.parts.append(dict(p=p, n=nor, u=np.broadcast_to(np.asarray(u)[:, None], (n, m)),
                               v=np.broadcast_to(np.asarray(v)[None, :], (n, m)),
                               mat=mat, name=name, lines=list(lines), edge=edge))

    def loft(self, sections, mat, power=2.2, n=70, m=72, **kw):
        """A hull along x. Section: x, y, z, half width, height above, height below. u = x, v = 0..1 round (0 = left,
        .25 = top)."""
        s = np.array(sorted(sections), float)
        t = np.linspace(0, 1, n)
        t = .5 - .5 * np.cos(math.pi * t) * (1 - .25 * np.sin(math.pi * t) ** 2)
        x = s[0, 0] + (s[-1, 0] - s[0, 0]) * t
        f = [pchip(s[:, 0], s[:, k], x) for k in range(1, 6)]
        a = np.linspace(0, math.tau, m)
        c, d = np.cos(a), np.sin(a)
        c, d = np.sign(c) * abs(c) ** (2 / power), np.sign(d) * abs(d) ** (2 / power)
        y = f[0][:, None] + f[2][:, None] * c
        z = f[1][:, None] + np.where(d > 0, f[3][:, None], f[4][:, None]) * d
        self.grid(np.stack([np.broadcast_to(x[:, None], y.shape), y, z], 2), mat, x, a / math.tau, closed=True, **kw)

    def lathe(self, profile, mat, centre, axis=(1, 0, 0), m=56, sub=6, **kw):
        """A turned shape: profile of (along, radius) about an axis through centre."""
        pr = np.array(profile, float)
        k = np.linspace(0, len(pr) - 1, (len(pr) - 1) * sub + 1)
        al, r = np.interp(k, range(len(pr)), pr[:, 0]), np.interp(k, range(len(pr)), pr[:, 1])
        ax = np.array(axis, float) / np.linalg.norm(axis)
        e1 = np.cross(ax, (0, 0, 1) if abs(ax[2]) < .9 else (0, 1, 0))
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(ax, e1)
        a = np.linspace(0, math.tau, m)
        ring = np.cos(a)[:, None] * e1 + np.sin(a)[:, None] * e2
        self.grid(np.array(centre) + al[:, None, None] * ax + r[:, None, None] * ring[None], mat, k, a / math.tau,
                  closed=True, **kw)

    def ball(self, c, r, mat, squash=(1, 1, 1), axis=(0, 0, 1), **kw):
        t = np.linspace(0, math.pi, 25)
        n0 = len(self.parts)
        self.lathe([(-math.cos(a), math.sin(a)) for a in t], mat, (0, 0, 0), axis, sub=1, **kw)
        q = self.parts[n0]
        q['p'] = q['p'] * np.array(squash) * r + np.array(c)
        q['n'] = q['n'] / np.array(squash)
        q['n'] /= np.linalg.norm(q['n'], axis=2, keepdims=True)

    def wing(self, stations, mat, up=(0, 0, 1), top_lines=(), low=None, name='wing', edge=True):
        """A blade: stations of (front point, back point, thickness), root to tip. u = span 0..1, v = chord 0..1."""
        up = np.array(up, float) / np.linalg.norm(up)
        a = np.array([s[0] for s in stations], float)
        b = np.array([s[1] for s in stations], float)
        th = np.array([s[2] for s in stations], float)
        k = np.linspace(0, len(stations) - 1, (len(stations) - 1) * 10 + 1)
        g = lambda q: np.stack([np.interp(k, range(len(q)), q[:, i]) for i in range(3)], 1)
        a, b, th = g(a), g(b), np.interp(k, range(len(th)), th)
        c = np.linspace(0, 1, 17)
        bulge = np.interp(c, [0, .08, .3, .7, 1], [0, .55, 1, .8, 0])
        mid = a[:, None] + (b - a)[:, None] * c[None, :, None]
        for side, mt in ((1, mat), (-1, low or mat)):
            self.grid(mid + side * (th[:, None] * bulge[None])[..., None] / 2 * up, mt, k / k[-1], c,
                      name=name + ('+' if side > 0 else '-'), lines=top_lines, edge=edge)
        tip = np.stack([mid[-1] + s * (th[-1] * bulge)[:, None] / 2 * up for s in (1, -1)])
        self.grid(tip, mat, name=name + 't')


def pchip(x, y, q):
    from scipy.interpolate import PchipInterpolator
    return PchipInterpolator(x, y)(q)


# ---------------------------------------------------------------- picture

def raster(parts, project, w, h):
    """z-buffer: nearest part, triangle attributes and depth for every pixel."""
    z = np.full((h, w), np.inf, np.float32)
    pid = np.full((h, w), -1, np.int16)
    att = np.zeros((h, w, 8), np.float32)          # normal 3, u, v, position 3
    for i, q in enumerate(parts):
        n, m = q['p'].shape[:2]
        scr = project(q['p'].reshape(-1, 3))
        scr[:, 2] -= q.get('front', 0)
        a = np.concatenate([q['n'], q['u'][..., None], q['v'][..., None], q['p']], 2).reshape(-1, 8)
        idx = np.arange(n * m).reshape(n, m)
        A, B, C, D = (k.ravel() for k in (idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]))
        for t in np.concatenate([np.stack([A, B, C], 1), np.stack([A, C, D], 1)]):
            P = scr[t]
            x0, x1 = max(int(P[:, 0].min()), 0), min(int(P[:, 0].max()) + 2, w)
            y0, y1 = max(int(P[:, 1].min()), 0), min(int(P[:, 1].max()) + 2, h)
            if x0 >= x1 or y0 >= y1:
                continue
            (ax, ay), (bx, by), (cx, cy) = P[:, :2]
            det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
            if abs(det) < 1e-9:
                continue
            X, Y = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1))
            wb = ((X - ax) * (cy - ay) - (cx - ax) * (Y - ay)) / det
            wc = ((bx - ax) * (Y - ay) - (X - ax) * (by - ay)) / det
            wa = 1 - wb - wc
            ok = (wa >= -1e-4) & (wb >= -1e-4) & (wc >= -1e-4)
            d = wa * P[0, 2] + wb * P[1, 2] + wc * P[2, 2]
            ok &= d < z[y0:y1, x0:x1]
            if ok.any():
                z[y0:y1, x0:x1][ok] = d[ok]
                pid[y0:y1, x0:x1][ok] = i
                att[y0:y1, x0:x1][ok] = (wa[ok, None] * a[t[0]] + wb[ok, None] * a[t[1]] + wc[ok, None] * a[t[2]])
    return z, pid, att


class Camera:
    def __init__(self, az, el, roll, dist, scale, at, target=(0, 0, 0)):
        """az: round from the nose (0 = looking at the nose, + = towards the ship's left); at: card point of target."""
        a, e, r = map(math.radians, (az, el, roll))
        self.back = np.array([math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e)])
        right = np.cross((0, 0, 1), self.back)
        right /= np.linalg.norm(right)
        up = np.cross(self.back, right)
        self.right = right * math.cos(r) + up * math.sin(r)
        self.up = up * math.cos(r) - right * math.sin(r)
        self.dist, self.scale, self.at, self.target = dist, scale, at, np.array(target, float)

    def __call__(self, p, s=S):
        q = p - self.target
        d = self.dist - q @ self.back
        k = self.scale * self.dist / d * s
        return np.stack([self.at[0] * s + q @ self.right * k, self.at[1] * s - q @ self.up * k, d], 1)

    def world(self, right, up, back):
        v = right * self.right + up * self.up + back * self.back
        return v / np.linalg.norm(v)


def shadow(parts, light, pos, on):
    """True where another part stands between a point and the light."""
    e1 = np.cross(light, (0, 0, 1))
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(light, e1)
    allp = np.concatenate([q['p'].reshape(-1, 3) for q in parts])
    lo = np.array([(allp @ e1).min(), (allp @ e2).min()])
    k = 1300 / max((allp @ e1).max() - lo[0], (allp @ e2).max() - lo[1])
    f = lambda p: np.stack([(p @ e1 - lo[0]) * k + 2, (p @ e2 - lo[1]) * k + 2, -(p @ light)], 1)
    z, _, _ = raster(parts, f, 1306, 1306)
    q = f(pos[on])
    out = np.zeros(on.shape, bool)
    out[on] = q[:, 2] > z[q[:, 1].astype(int).clip(0, 1305), q[:, 0].astype(int).clip(0, 1305)] + .16
    return out


def trace(mask, fill, blur=1.3, eps=.16, least=2.5):
    """A mask at S times card size as one flat path."""
    f = np.pad(cv2.GaussianBlur(mask.astype(np.float32), (0, 0), blur), 1)
    d = []
    for line in contourpy.contour_generator(z=f).lines(.5):
        pts = ((line - 1) / S).astype(np.float32)
        if len(pts) < 4 or abs(cv2.contourArea(pts)) < least:
            continue
        pts = np.round(cv2.approxPolyDP(pts, eps, True)[:, 0] * 10).astype(int)
        if len(pts) < 3:
            continue
        step = np.diff(pts, axis=0)
        d.append(f'M{pts[0][0]} {pts[0][1]}l' + ' '.join(f'{x} {y}' for x, y in step) + 'z')
    return f'<path fill="{fill}" d="{"".join(d).replace(" -", "-")}"/>' if d else ''


def paint(model, cam, light=(-.75, .62, .22), spec=.984, decals=(), cuts=(.05, .86), glass=None, line=2.0):
    """The model as SVG paths (in tenths of a card unit) and its silhouette."""
    parts, w, h = model.parts, W * S, H * S
    solid = [q for q in parts if q['mat'] != 'glass']
    z, pid, att = raster(solid, cam, w, h)
    on = pid >= 0
    nor, u, v, pos = att[..., :3], att[..., 3], att[..., 4], att[..., 5:]
    nor = nor / np.maximum(np.linalg.norm(nor, axis=2, keepdims=True), 1e-9)
    eye = cam.target + cam.back * cam.dist - pos
    eye /= np.linalg.norm(eye, axis=2, keepdims=True)
    raw = nor
    nor = np.where((np.sum(nor * eye, 2) < 0)[..., None], -nor, nor)
    L = cam.world(*light)
    lit = nor @ L
    half = eye + L
    half /= np.linalg.norm(half, axis=2, keepdims=True)
    shine = np.sum(nor * half, 2)
    dark = shadow([q for q in solid if q['mat'] not in ('flame', 'core')], L, pos + nor * .03, on)
    tone = np.where(lit > cuts[1], 3, np.where(lit > cuts[0], 2, 1))
    tone[(tone == 1) & (lit < -.36)] = 0
    tone[dark & (tone > 1)] = 1
    names = np.array([q['mat'] for q in solid] + ['none'], 'U12')[pid]
    pname = np.array([q['name'] for q in solid] + [''])[pid]
    for test, mat in [(lambda p, u, v, q: (p == 'helmet') & (abs(q[..., 1]) < .075), 'red'), *decals]:
        hit = on & test(pname, u, v, pos)
        names[hit] = mat
    white = on & (shine > spec) & (tone > 1)
    # leading edges catch the light in long tapering strokes
    for i, q in enumerate(solid):
        if q['edge']:
            here = pid == i
            reach = .05 * np.clip(np.sin(np.clip(u * 1.12, 0, 1) * math.pi) * 1.5, 0, 1) + .012
            gap = (abs(u - .63) < .018) | (abs(u - .70) < .008)
            white |= here & (v < reach) & ~gap & (tone > 1)

    # key lines: part borders, creases, panel lines
    key = np.zeros((h, w), bool)
    r = max(1, round(line * S / 2 / 2))
    for ax in (0, 1):
        for a, b in ((pid, np.roll(pid, 1, ax)),):
            jump = (a != b) & (a >= 0) & (b >= 0)
            key |= jump
        crease = (np.sum(raw * np.roll(raw, 1, ax), 2) < .80) & on & np.roll(on, 1, ax)
        step = abs(np.where(on, z, 0) - np.where(np.roll(on, 1, ax), np.roll(z, 1, ax), 0)) > .35
        key |= crease | (step & on & np.roll(on, 1, ax))
    ball = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))
    key = cv2.dilate(key.astype(np.uint8), ball) > 0
    with np.errstate(all='ignore'):
        gu, gv = (np.hypot(*np.gradient(k)) for k in (u, v))
        for i, q in enumerate(solid):
            if not q['lines']:
                continue
            here = pid == i
            for kind, at, lo, hi, wide in q['lines']:
                a, g, b = (u, gu, v) if kind == 'u' else (v, gv, u)
                key |= here & (abs(a - at) < g * wide * S / 2) & (b >= lo) & (b <= hi) & (g < .2)
    fire = np.isin(names, ('flame', 'core'))
    key &= on & ~(cv2.erode(fire.astype(np.uint8), ball) > 0)
    white &= ~fire & (pname != 'neck') & ~((pname == 'stem') & (u < 2.1))

    gl = np.zeros((h, w), bool)
    if any(q['mat'] == 'glass' for q in parts):
        gparts = [q for q in parts if q['mat'] == 'glass']
        gz, gpid, ga = raster(gparts, cam, w, h)
        gl = (gpid >= 0) & (gz < z)
        gn = ga[..., :3] / np.maximum(np.linalg.norm(ga[..., :3], axis=2, keepdims=True), 1e-9)
        gn = np.where((np.sum(gn * cam.back, 2) < 0)[..., None], -gn, gn)
        inside = np.isin(names, ('pilot', 'suit', 'visor', 'seat'))
        names[gl & ~inside] = 'cockpit'
        tone[gl & ~inside] = 2
        white &= ~(gl & ~inside)
        key &= ~(gl & ~inside & ~(cv2.dilate((gl & inside).astype(np.uint8), ball) > 0))

    full = on | gl
    out = [trace(full, INK, eps=.2)]
    for mat in sorted(set(names[full])):
        if mat == 'none':
            continue
        cols = MAT[mat]
        area = full & (names == mat)
        grown = cv2.dilate(area.astype(np.uint8), np.ones((3, 3), np.uint8)) > 0
        out.append(trace(grown & full, cols[2]))
        if len(set(cols)) > 1:
            out.append(trace(area & (tone <= 1), cols[1]))
            out.append(trace(area & (tone == 0), cols[0]))
            out.append(trace(area & (tone == 3), cols[3]))
    out.append(trace(key, INK, blur=1.0, eps=.14, least=3))
    out.append(trace(white & ~key, '#FFF6EA', blur=1.0, least=1.5))
    if gl.any():
        crew = cv2.dilate(inside.astype(np.uint8), ball, iterations=2) > 0
        out.append(glazing(gl, gn, ga, cam, glass or {}, crew))
    return ''.join(out), full


def glazing(gl, gn, ga, cam, opt, crew):
    """Canopy: a rim, frames, and hard reflections. The inside stays in view."""
    ink = cv2.erode(gl.astype(np.uint8), np.ones((3, 3), np.uint8), iterations=5) == 0
    x, v = ga[..., 3], ga[..., 4]
    gx = np.hypot(*np.gradient(x))
    frame = np.zeros_like(gl)
    for at in opt.get('frames', ()):
        frame |= gl & (abs(x - at) < gx * 5.5) & (gx < .5)
    face, bare = gn @ cam.back, gl & ~crew
    sky = bare & (gn @ cam.world(-.62, .75, .2) > .80)
    streak = bare & (gn @ cam.world(-.80, .55, .25) > .95)
    return (trace(gl & (face < .42), MAT['glass'][1]) + trace(sky, MAT['glass'][2])
            + trace(streak, MAT['glass'][3]) + trace(gl & (ink | frame), INK, blur=1))


# ---------------------------------------------------------------- sky

def star4(x, y, r, fill, k=.09):
    p = [(x + (r if i % 2 == 0 else r * k * 1.4) * math.cos(i * math.pi / 4),
          y + (r if i % 2 == 0 else r * k * 1.4) * math.sin(i * math.pi / 4)) for i in range(8)]
    return core.poly(p, fill)


def stars(seed, count, avoid=None, sparkles=(), band=None):
    """Dust to bright stars, thicker along `band` (x, y, angle, width); none in the index or in `avoid`."""
    rnd = random.Random(seed)
    groups = {}
    kinds = [(1.3, '#6A7282', .30), (1.7, '#A3ABBA', .32), (2.3, '#DDE0E6', .23), (3.3, '#F4EFE2', .09),
             (2.8, '#E58A5C', .03), (2.8, '#7CC7C4', .03)]
    done = 0
    while done < count:
        x, y = rnd.uniform(2, W - 2), rnd.uniform(2, H - 2)
        if band and rnd.random() < .62:
            t, o = rnd.uniform(-600, 600), rnd.gauss(0, band[3])
            a = math.radians(band[2])
            x, y = band[0] + t * math.cos(a) - o * math.sin(a), band[1] + t * math.sin(a) + o * math.cos(a)
            if not (2 < x < W - 2 and 2 < y < H - 2):
                continue
        done += 1
        if x < KEEP[2] and y < KEEP[3] or avoid and avoid(x, y):
            continue
        size, col, _ = rnd.choices(kinds, [k[2] for k in kinds])[0]
        groups.setdefault((size, col), []).append(f'M{x:.0f} {y:.0f}h0')
    out = ''.join(f'<path stroke="{c}" stroke-width="{s}" stroke-linecap="round" d="{"".join(d)}"/>'
                  for (s, c), d in groups.items())
    return out + ''.join(star4(x, y, r, c) for x, y, r, c in sparkles)


# ---------------------------------------------------------------- craft

def bust(m, x, z, k=1.0):
    m.ball((x, 0, z), .29 * k, 'pilot', (1.08, .92, 1.05), name='helmet')
    m.ball((x + .10 * k, 0, z + .04 * k), .245 * k, 'visor', (1, 1.06, .62), name='visor')


def burn(m, at, r, length, axis=(-1, 0, 0)):
    """An engine flame: two hard-edged flat shapes, no glow."""
    for k, mat in ((1, 'flame'), (.62, 'core')):
        m.lathe([(0, r * k), (length * .12, r * 1.12 * k), (length * .4 * k, r * .75 * k), (length * k, .001)], mat, at, axis,
                m=30, name=mat)
        if mat == 'core':          # in front of the outer flame from every side
            m.parts[-1]['front'] = r * .55


def pod(m, at, k=1.0, flame=2.0, name='barrel'):
    """An engine pod: cream lip, dark throat, red barrel, ribbed nozzle. About 6.4 k long, its middle near `at`."""
    X, y, z = at
    f = lambda pr: [(a * k, max(b * k, .001)) for a, b in pr]
    m.lathe(f([(2.55, .40), (2.72, .44), (2.70, .51), (2.3, .59), (2.0, .57)]), 'cream', (X, y, z - .1 * k), name='lip')
    m.lathe(f([(2.55, .40), (1.7, .32)]), 'black', (X, y, z - .1 * k), name='throat')
    m.lathe(f([(2.0, .22), (2.62, .11), (2.0, 0)]), 'steel', (X, y, z - .1 * k), name='cone')
    m.loft([(X + a * k, y, z + b * k, c * k, d * k, e * k) for a, b, c, d, e in (
        (2.25, -.1, .585, .585, .585), (1.2, -.1, .68, .70, .66), (-.4, -.08, .66, .70, .62), (-2.2, -.04, .48, .50, .46),
        (-3.0, 0, .37, .38, .37))], 'red', 2.1, name=name,
           lines=[('u', X + a * k, 0, 1, 1.3) for a in (1.55, -.95, -2.2)]
           + [('v', v, X - .95 * k, X + .35 * k, 1.2) for v in (.12, .38)])
    m.lathe(f([(-2.95, .38), (-3.1, .30), (-3.8, .37), (-3.82, .31), (-3.3, .2)]), 'steel', (X, y, z), name='nozzle',
            lines=[('v', i / 14, 0, 16, 1.0) for i in range(14)])
    burn(m, (X - 3.7 * k, y, z), .30 * k, flame * k)


def pod_bands(name, X, k):
    """Decals of a pod: the cream band behind the lip and the black vents near the tail."""
    def band(p, u, v, q):
        a = (u - X) / k
        return (p == name) & (a < 1.55) & (a > 1.34)

    def vents(p, u, v, q):
        a = (u - X) / k
        return ((p == name) & (np.mod(a, .24) < .12) & (a > -1.9) & (a < -.98)
                & ((abs(v - .20) < .045) | (abs(v - .30) < .045)))
    return [(band, 'cream'), (vents, 'black')]


def heart_sled():
    """J of hearts: a sprint sled. One big engine; the pilot rides on top of it behind a small canopy."""
    m = Model()
    pod(m, (0, 0, 0), 1.45, 2.6)
    m.loft([(2.7, 0, .74, .05, .05, .2), (2.2, 0, .80, .30, .16, .3), (1.0, 0, .92, .44, .24, .4), (-.6, 0, .94, .42, .30, .4),
            (-2.4, 0, .80, .16, .18, .3), (-3.2, 0, .66, .04, .04, .2)], 'cream', name='saddle',
           lines=[('u', 1.9, 0, 1, 1.3), ('u', -1.2, 0, 1, 1.3)])
    m.loft([(1.75, 0, .92, .05, .05, .1), (1.35, 0, .96, .30, .34, .1), (.6, 0, 1.02, .40, .60, .1),
            (0, 0, 1.06, .38, .56, .1), (-.5, 0, 1.08, .30, .40, .1)], 'glass', name='canopy')
    bust(m, .38, 1.24, .86)
    m.loft([(-.15, 0, 1.0, .34, .52, .1), (-.7, 0, 1.0, .32, .46, .1), (-2.3, 0, .9, .10, .14, .1)], 'red', name='spine')
    for s in (1, -1):
        # front blades swept forward, a runner on each tip
        m.wing([((1.2, .85 * s, -.1), (-1.4, .85 * s, -.05), .26), ((2.0, 2.0 * s, -.4), (.2, 2.0 * s, -.4), .18),
                ((3.5, 3.1 * s, -.8), (2.3, 3.1 * s, -.8), .08)], 'red', name='blade',
               top_lines=[('u', .30, 0, 1, 1.3), ('v', .72, .3, .8, 1.3)])
        m.wing([((-2.2, .65 * s, .3), (-3.9, .5 * s, .25), .16), ((-3.9, 1.7 * s, 1.0), (-4.8, 1.7 * s, .95), .06)],
               'red', up=(0, -.55 * s, 1), name='tail', top_lines=[('u', .25, 0, 1, 1.3)])
        for k in range(3):
            m.lathe([(-.05, .001), (-.05, .15), (.18, .15), (.22, .10), (.22, .001)], 'steel',
                    (-1.5 - .38 * k, .52 * s, .74), (0, .6 * s, 1), m=24, sub=2, name='cap')
    m.wing([((-1.9, 0, .9), (-3.7, 0, .6), .16), ((-3.9, 0, 2.5), (-4.8, 0, 2.45), .06)], 'red', up=(0, 1, 0), name='fin',
           top_lines=[('u', .22, 0, 1, 1.3), ('v', .68, .22, 1, 1.3)])
    return m


def tips(p, u, v, q):
    return ((np.char.startswith(p, 'blade') & (u > .80)) | (np.char.startswith(p, 'fin') & (u > .78))
            | (np.char.startswith(p, 'tail') & (u > .78)))


def heart_tourer():
    """K of hearts: a grand tourer, met head-on. One huge intake, the pilot above it, a crown of radiator plates behind
    him and a heavy pod on each side."""
    m = Model()
    m.lathe([(2.50, 1.45), (2.80, 1.52), (2.86, 1.72), (2.62, 1.98), (2.1, 2.08)], 'cream', (0, 0, 0), m=100, name='mouth')
    m.lathe([(2.55, 1.46), (1.2, 1.30)], 'black', (0, 0, 0), m=80, name='throat')
    m.lathe([(1.30, 1.40), (1.42, .50)], 'dark', (0, 0, 0), m=80, name='fan', lines=[('v', i / 18, 0, 1, 2.2) for i in range(18)])
    m.lathe([(1.35, .56), (1.75, .50), (2.25, .26), (2.4, .001)], 'red', (0, 0, 0), name='cone')
    m.loft([(2.3, 0, 0, 2.05, 2.05, 2.05), (1.0, 0, 0, 2.20, 2.18, 2.10), (-1.5, 0, 0, 2.12, 2.05, 1.95),
            (-4.5, 0, .05, 1.6, 1.5, 1.4), (-6.5, 0, .1, 1.1, 1.05, 1.0)], 'red', 2.1, name='hull',
           lines=[('u', a, 0, 1, 1.5) for a in (1.55, -.4, -2.4)] + [('v', v, -2.4, 1.55, 1.3) for v in (.08, .42)])
    m.loft([(2.0, 0, 1.85, .10, .08, .3), (1.5, 0, 1.92, .72, .62, .4), (.8, 0, 1.98, .92, 1.10, .4),
            (0, 0, 2.0, .90, 1.16, .4), (-.6, 0, 2.0, .80, 1.0, .4)], 'glass', name='canopy')
    bust(m, .55, 2.55, 1.45)
    m.loft([(-.35, 0, 1.9, .86, 1.12, .3), (-1.2, 0, 1.9, .84, 1.05, .3), (-4.5, 0, 1.3, .3, .4, .3)], 'red', name='spine')
    for deg in (34, 62, 90, 118, 146):                  # the crown
        t = math.radians(deg)
        out, side = np.array((0, math.cos(t), math.sin(t))), np.array((0, -math.sin(t), math.cos(t)))
        long = 5.1 if deg == 90 else 4.75 if deg in (62, 118) else 4.4
        at = lambda r, w, x: (tuple(np.array((x, 0, 0)) + out * r + side * w), tuple(np.array((x, 0, 0)) + out * r - side * w))
        m.wing([(*at(1.8, .56, -1.0), .16), (*at(3.3, .82, -1.3), .14), (*at(long, .10, -1.9), .06)], 'red', up=(1, 0, 0),
               name='crown', top_lines=[('v', .5, 0, .74, 1.4)], edge=False)
        m.ball(tuple(np.array((-1.92, 0, 0)) + out * long), .20, 'cream', name='bead')
    for s in (1, -1):
        m.wing([((1.1, 1.8 * s, -.35), (-3.0, 1.8 * s, -.3), .95), ((1.0, 2.8 * s, -.85), (-2.2, 2.8 * s, -.8), .60)], 'red',
               name='arm', top_lines=[('u', .45, 0, 1, 1.4)])
        pod(m, (-1.0, 3.4 * s, -1.05), 1.6, 2.0, 'side')
        m.wing([((.4, 4.2 * s, -1.3), (-2.6, 4.2 * s, -1.25), .3), ((1.2, 5.3 * s, -2.5), (-.6, 5.3 * s, -2.5), .1)], 'red',
               name='blade', top_lines=[('u', .3, 0, 1, 1.4)])
        m.wing([((.9, 1.1 * s, -1.7), (-1.6, 1.1 * s, -1.6), .24), ((-.2, 1.9 * s, -3.3), (-1.4, 1.9 * s, -3.2), .1)], 'red',
               up=(0, 1, .5 * s), name='fin')
    burn(m, (-6.4, 0, .1), 1.0, 4)
    return m


def heart_flagship():
    """A of hearts: the mother ship. Its hull is a heart: two round bows ahead, the drive at the point."""
    m = Model()
    R = 3.6
    t = np.linspace(0, math.tau, 181)
    hx = (13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t)) / 17
    hy = 16 * np.sin(t) ** 3 / 17

    def deck(profile, mat, name, lines=(), sub=6):
        """The heart outline scaled by k at height z, for each (k, z) of the profile."""
        pr = np.array(profile, float)
        u = np.linspace(0, len(pr) - 1, (len(pr) - 1) * sub + 1)
        k, z = np.interp(u, range(len(pr)), pr[:, 0]), np.interp(u, range(len(pr)), pr[:, 1])
        p = np.stack([R * (k[:, None] * (hx + .12)[None] - .12), R * k[:, None] * hy[None], np.repeat(z[:, None], len(t), 1)], 2)
        m.grid(p, mat, u, t / math.tau, name=name, lines=lines, closed=True)
    spokes = lambda n, a, b: [('v', (i + .5) / n, a, b, 1.2) for i in range(n)]
    deck([(1, .34), (1.03, 0), (1, -.34)], 'cream', 'rim')
    deck([(1, -.34), (.8, -.7), (.05, -.8)], 'red', 'belly')
    deck([(1, .34), (.93, .48), (.70, .54)], 'red', 'deck', [('u', 1, 0, 1, 1.5)] + spokes(28, 1, 2))
    deck([(.70, .54), (.68, .86)], 'steel', 'wall', spokes(56, 0, 1))
    deck([(.68, .86), (.62, .95), (.36, 1.0)], 'red', 'upper', [('u', 1, 0, 1, 1.4)] + spokes(16, 1, 2))
    deck([(.36, 1.0), (.34, 1.30)], 'steel', 'wall2', spokes(30, 0, 1))
    deck([(.34, 1.30), (.28, 1.38), (.02, 1.42)], 'cream', 'top', [('u', 1, 0, 1, 1.4)])
    # bridge: a stepped tower, its windows in a dark band
    m.lathe([(0, .50), (.22, .48), (.24, .42), (.50, .40), (.52, .46), (.62, .42), (.66, 0.001)], 'red', (-.25, 0, 1.38), (0, 0, 1), name='tower')
    # drive: a main bell at the point, two each side along the flanks
    for x, y, k in ((-R * 1.0, 0, 1.0), (-R * .74, 1.0, .72), (-R * .74, -1.0, .72), (-R * .47, 1.9, .55), (-R * .47, -1.9, .55)):
        burn(m, (x - .42 * k, y, 0), .52 * k, 2.9 * k)
        m.lathe([(.7 * k, .50 * k), (.2 * k, .46 * k), (.1 * k, .50 * k), (-.5 * k, .72 * k), (-.53 * k, .64 * k), (0, .4 * k)],
                'steel', (x, y, 0), name=f'bell{y}', lines=[('v', i / 14, 12, 30, 1.0) for i in range(14)])
    return m


def flagship_decals():
    def windows(p, u, v, q):
        return (p == 'rim') & (abs(u - .72) < .16) & (np.mod(v * 90, 1) < .5)

    def bays(p, u, v, q):          # hangar mouths in the wall between the decks
        return (p == 'wall') & (np.mod(v * 14, 1) < .5) & (u > .25) & (u < .8)

    def band(p, u, v, q):
        return ((p == 'deck') & (u > .55) & (u < 1.0)) | ((p == 'upper') & (abs(q[..., 1]) < .16) & (q[..., 0] > 0))
    return [(band, 'cream'), (windows, 'black'), (lambda p, u, v, q: (p == 'tower') & (u > 2.1) & (u < 2.9) & (np.mod(v * 16, 1) < .72), 'black'), (bays, 'black')]


def heart_racer():
    """Q of hearts: a catamaran racer. Two engine pods reach ahead of the cockpit on forward-swept arms and the hull
    runs out to a point behind: from above, the outline of a heart."""
    m = Model()
    m.loft([(5.2, 0, -.30, .03, .03, .03), (4.9, 0, -.28, .20, .10, .10), (3.9, 0, -.18, .42, .22, .22), (2.4, 0, -.05, .64, .36, .34),
            (1.0, 0, 0, .80, .52, .46), (-.8, 0, .04, .86, .66, .52), (-2.6, 0, .08, .66, .58, .46),
            (-4.0, 0, .1, .46, .44, .40)], 'red', name='hull',
           lines=[('u', 4.05, 0, 1, 1.5), ('u', 2.95, 0, 1, 1.3), ('u', -.55, 0, 1, 1.3), ('u', -2.1, 0, 1, 1.3),
                  ('v', .05, -.55, 2.95, 1.2), ('v', .45, -.55, 2.95, 1.2), ('v', .10, -4, -2.1, 1.2), ('v', .40, -4, -2.1, 1.2)])
    m.loft([(2.55, 0, .22, .05, .05, .1), (2.1, 0, .28, .38, .36, .1), (1.3, 0, .40, .54, .62, .1),
            (.4, 0, .50, .52, .62, .1), (-.3, 0, .56, .44, .5, .1)], 'glass', name='canopy')
    bust(m, .95, .74, .95)
    # fairing behind the canopy, open machinery on both sides of it
    m.loft([(.15, 0, .5, .46, .64, .1), (-.5, 0, .56, .46, .60, .1), (-2.0, 0, .58, .30, .46, .1),
            (-4.1, 0, .46, .10, .12, .1)], 'red', name='spine', lines=[('u', -.75, 0, 1, 1.3)])
    for s in (1, -1):
        for k in range(4):
            m.lathe([(-.05, .001), (-.05, .15), (.16, .15), (.2, .10), (.2, .001)], 'steel',
                    (-1.0 - .36 * k, .50 * s - .03 * k * s, .58), (0, .5 * s, 1), m=24, sub=2, name='cap')
    # main engine
    burn(m, (-4.9, 0, .1), .52, 3.2)
    m.lathe([(-3.85, .50), (-4.0, .42), (-4.25, .44), (-5.0, .66), (-5.05, .60), (-4.4, .3)], 'steel', (0, 0, .1), name='bell',
            lines=[('v', i / 16, 12, 30, 1.0) for i in range(16)])
    for s in (1, -1):
        y = 2.3 * s
        pod(m, (0, y, 0))
        # arm to the pod, and the blade outside it
        m.wing([((.5, .6 * s, .05), (-3.0, .5 * s, .1), .42), ((1.3, 2.2 * s, -.02), (-1.4, 2.2 * s, .02), .32)], 'red',
               top_lines=[('u', .38, 0, 1, 1.3), ('v', .74, 0, 1, 1.3)])
        m.wing([((1.1, 2.75 * s, -.1), (-1.9, 2.7 * s, -.06), .26), ((1.75, 3.9 * s, -.2), (-.5, 3.9 * s, -.18), .2),
                ((3.2, 5.2 * s, -.45), (1.8, 5.2 * s, -.45), .07)], 'red', name='blade',
               top_lines=[('u', .16, 0, 1, 1.3), ('v', .74, .16, .76, 1.3), ('u', .5, .74, 1, 1.3)])
        # swept fins on the pod tails
        m.wing([((-1.0, y, .5), (-2.8, y, .36), .16), ((-3.1, y + .3 * s, 1.75), (-3.9, y + .3 * s, 1.7), .06)],
               'red', up=(0, 1, -.22 * s), name='fin', top_lines=[('u', .22, 0, 1, 1.3), ('v', .68, .22, 1, 1.3)])
    return m


def in_heart(x, y):
    return (x * x + y * y - 1) ** 3 - x * x * y ** 3 < 0


def heart_decals():
    def cream(p, u, v, q):
        top = abs(v - .25) < .13
        return (((p == 'hull') & (u > 4.05)) | (np.char.startswith(p, 'blade') & (u > .80))
                | (np.char.startswith(p, 'fin') & (u > .80)) | ((p == 'barrel') & (u < 1.55) & (u > 1.34)))

    def heart(p, u, v, q):
        return (p == 'barrel') & (q[..., 1] > 0) & in_heart((v - .225) * 13.5, -(u - .28) / .46)

    def vents(p, u, v, q):
        slot = (np.mod(u, .24) < .12) & (u > -1.9) & (u < -.98)
        return (p == 'barrel') & slot & ((abs(v - .20) < .045) | (abs(v - .30) < .045))
    return [(cream, 'cream'), (heart, 'cream'), (vents, 'black')]


def planet(ident, cx, cy, r, cols, seed, turn=-25, lit=(-.55, -.6), craters=0, ring=None):
    """A painted planet: flat wavy bands, hard night side with a stippled edge. cols: night, shade, base, light, spot."""
    rnd = random.Random(seed)
    night, shade, base, light, spot = cols
    out = [f'<clipPath id="{ident}"><circle cx="{cx}" cy="{cy}" r="{r}"/></clipPath>']
    body = [f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{base}"/><g transform="rotate({turn} {cx} {cy})">']
    y = cy - r
    while y < cy + r:
        t, col = r * rnd.uniform(.05, .19), rnd.choice((light, spot, shade, base))
        f1, f2, p1, p2 = rnd.uniform(1.5, 3), rnd.uniform(4, 7), rnd.uniform(0, 6), rnd.uniform(0, 6)
        top, low = [], []
        for i in range(49):
            q = -1 + i / 24
            n = r * (.022 * math.sin(f1 * q * 3 + p1) + .013 * math.sin(f2 * q * 3 + p2))
            thick = t * (.5 + .5 * math.sin(f1 * q * 2 + p2) ** 2)
            bow = r * .10 * (1 - q * q)
            top.append((cx + q * r, y + n + bow))
            low.append((cx + q * r, y + n * .4 + bow + thick))
        if not craters:
            body.append(core.poly(top + low[::-1], col))
        y += t * rnd.uniform(1.1, 1.9)
    body.append('</g>')
    grit = {}
    for _ in range(int(r * 5)):                     # paint grit, so that the bands are not clean vector
        a, d = rnd.uniform(0, math.tau), r * math.sqrt(rnd.random())
        x, y = cx + d * math.cos(a), cy + d * math.sin(a)
        if 0 < x < W and 0 < y < H:
            grit.setdefault((rnd.choice((shade, light, light)), rnd.choice((1, 1.5, 2.2))), []).append(f'M{x:.0f} {y:.0f}h{rnd.randint(0, 5)}')
    body += [f'<path stroke="{c}" stroke-width="{w}" stroke-linecap="round" d="{"".join(d)}"/>' for (c, w), d in grit.items()]
    for _ in range(craters):
        a, d, q = rnd.uniform(0, math.tau), r * math.sqrt(rnd.random()) * .97, r * rnd.choice((.03, .04, .06, .09, .15))
        x, y, sq = cx + d * math.cos(a), cy + d * math.sin(a), max(.3, math.sqrt(1 - (d / r) ** 2))
        e = f'rotate({math.degrees(a):.0f} {x:.1f} {y:.1f})'
        body.append(f'<ellipse cx="{x:.1f}" cy="{y:.1f}" rx="{q * sq:.1f}" ry="{q:.1f}" transform="{e}" fill="{shade}"/>'
                    f'<ellipse cx="{x - lit[0] * q * .22:.1f}" cy="{y - lit[1] * q * .22:.1f}" rx="{q * sq * .82:.1f}" ry="{q * .82:.1f}" transform="{e}" fill="{rnd.choice((spot, light))}"/>')
    # night: the disc less a shifted, larger disc
    k, R = r * .62, r * 1.12
    ox, oy = cx + lit[0] * k, cy + lit[1] * k
    big = 3 * r
    body.append(f'<path fill="{night}" fill-rule="evenodd" d="M{cx - big} {cy - big}h{2 * big}v{2 * big}h{-2 * big}z'
                f'M{ox - R:.1f} {oy:.1f}a{R:.1f} {R:.1f} 0 1 0 {2 * R:.1f} 0a{R:.1f} {R:.1f} 0 1 0 {-2 * R:.1f} 0z"/>')
    dots = {}
    for _ in range(int(r * 7)):
        a, d = rnd.uniform(0, math.tau), R - abs(rnd.gauss(0, r * .085))
        x, y = ox + d * math.cos(a), oy + d * math.sin(a)
        if (x - cx) ** 2 + (y - cy) ** 2 < r * r and 0 < x < W and 0 < y < H:
            dots.setdefault(rnd.choice((1.2, 1.8, 2.4)), []).append(f'M{x:.0f} {y:.0f}h0')
    body += [f'<path stroke="{night}" stroke-width="{w}" stroke-linecap="round" d="{"".join(d)}"/>' for w, d in dots.items()]
    out.append(f'<g clip-path="url(#{ident})">{"".join(body)}</g>')
    return ''.join(out)


TEAL = ('#0A1A20', '#14464C', '#1F6F70', '#3E9C90', '#2B8480')
SLATE = ('#0C0F18', '#2F3A50', '#4A5A74', '#6B7D96', '#56677F')


def clear_of(sil, *discs):
    """No stars on the craft (they would only be hidden bytes) nor on the planets."""
    return lambda x, y: sil[int(y * S), int(x * S)] or any((x - a) ** 2 + (y - b) ** 2 < (c + 2) ** 2 for a, b, c in discs)


def queen_of_hearts():
    cam = Camera(az=38, el=36, roll=-34, dist=11, scale=53, at=(252, 396), target=(.1, 0, 0))
    body, sil = paint(heart_racer(), cam, decals=heart_decals(), glass=dict(frames=(1.95, .35)))
    disc = (398, 74, 142)
    sky = stars(3, 800, clear_of(sil, disc), [(150, 62, 13, '#F4EFE2'), (52, 300, 8, '#7CC7C4'), (424, 676, 12, '#F4EFE2')],
                band=(200, 420, -58, 60))
    return sky + planet('p', *disc, TEAL, 5), body, sil


def club_flagship():
    """A of clubs: the flagship. Three round pressure hulls on a flared drive section: the club itself."""
    m = Model()
    for i, (y, z) in enumerate(((0, 2.15), (1.72, -.55), (-1.72, -.55))):
        c = (0, y, z)
        m.lathe([(.70, .001), (.70, .20), (.62, .30), (.56, .98), (.40, 1.30), (.16, 1.55), (-.16, 1.55), (-.42, 1.28),
                 (-.62, .9), (-.7, .001)][::-1], 'bone', c, m=90, name='disc',
                lines=[('u', 1.0, 0, 1, 1.4), ('u', 2, 0, 1, 1.6), ('u', 3, 0, 1, 1.6), ('u', 5, 0, 1, 1.5), ('u', 6, 0, 1, 1.5),
                       ('u', 7, 0, 1, 1.4)] + [('v', k / 12, 5.0, 7.0, 1.2) for k in range(12)])
    m.ball((0, 0, .35), .78, 'steel', (.8, 1, 1), (1, 0, 0), name='hub')
    m.lathe([(-.4, .001), (-.4, .42), (.9, .42), (1.05, .30), (1.05, .001)], 'green', (0, 0, .35), name='port')
    for y, z in ((0, 1.0), (.75, .05), (-.75, .05)):
        m.lathe([(-.6, .34), (.6, .34)], 'steel', (.05, y, z), (0, y or .001, z - .35), m=30, name='neck')
    # stem: spine, tanks, flared skirt, engines
    m.lathe([(-.2, .42), (.8, .42), (1.0, .56), (2.2, .62), (3.4, 1.10), (3.75, 1.22), (3.9, 1.16), (3.9, .001)], 'bone', (0, 0, -.2),
            (0, 0, -1), m=80, name='stem', lines=[('u', 2, 0, 1, 1.4), ('u', 3, 0, 1, 1.4), ('u', 4, 0, 1, 1.5), ('u', 5, 0, 1, 1.4)]
            + [('v', k / 10, 3, 4, 1.2) for k in range(10)])
    for a in range(5):
        t = math.tau * a / 5 + .3
        x, y = .66 * math.cos(t), .66 * math.sin(t)
        m.lathe([(0, .16), (.12, .16), (.5, .32), (.52, .27), (.2, .1)], 'steel', (x, y, -4.05), (0, 0, -1), m=26, name=f'bell{a}')
        burn(m, (x, y, -4.5), .25, 1.7, (0, 0, -1))
    for s in (1, -1):                                   # radiators and mast
        m.wing([((.05, .5 * s, -2.0), (.05, .5 * s, -3.1), .07), ((.05, 1.9 * s, -2.55), (.05, 1.9 * s, -3.35), .05)], 'green',
               up=(1, 0, 0), name='vane', top_lines=[('u', k / 5, 0, 1, 1.2) for k in range(1, 5)])
    m.lathe([(0, .07), (1.5, .02)], 'steel', (0, 0, 3.65), (0, 0, 1), m=12, name='mast')
    return m


def tender(x, y, k):
    """A small escort craft and its trail, for scale."""
    p = lambda pts, c: core.poly([(x + (a * .92 + b * .39) * k, y + (b * .92 - a * .39) * k) for a, b in pts], c)
    return (p([(-64, -1), (-14, -2.2), (-14, 2.2), (-64, 1)], '#4FB9C4') + p([(-34, -.8), (-12, -1.4), (-12, 1.4), (-34, .8)], '#F4FFF8')
            + p([(-15, -11), (-4, -3), (16, 0), (-4, 3), (-15, 11), (-11, 0)], '#F1E6CC')
            + p([(-4, 3), (16, 0), (-11, 0), (-15, 11)], '#857C7C') + p([(1, -1.6), (7, -.6), (1, 0)], '#174955'))


def club_decals():
    def green(p, u, v, q):
        return ((p == 'disc') & (u > 6.0) & (u < 7) & (np.mod(v * 3 + .25, 1) < .5)) | ((p == 'disc') & (u > 8.0)) | ((p == 'stem') & (u > 4.0) & (u < 5.0)) | ((p == 'stem') & (u > 2.1) & (u < 2.35))

    def slots(p, u, v, q):
        return (p == 'disc') & (u > 3.38) & (u < 3.62) & (np.mod(v * 30, 1) < .55)

    def lights(p, u, v, q):
        return (((p == 'disc') & (u > 5.35) & (u < 5.65) & (np.mod(v * 48, 1) < .5))
                | ((p == 'stem') & (u > 2.5) & (u < 2.75) & (np.mod(v * 30, 1) < .5)))
    return [(green, 'green'), (slots, 'dark'), (lights, 'black')]


def ace_of_clubs():
    cam = Camera(az=34, el=-16, roll=-14, dist=13, scale=66, at=(282, 330), target=(0, 0, -.2))
    body, sil = paint(club_flagship(), cam, decals=club_decals())
    disc = (70, 716, 236)
    sky = stars(8, 850, clear_of(sil, disc), [(446, 84, 14, '#F4EFE2'), (452, 520, 9, '#F4EFE2')],
                band=(260, 330, 38, 60))
    return sky + planet('p', *disc, SLATE, 11, lit=(-.42, -.62), craters=46) + ''.join(tender(*t) for t in ((98, 306, .95), (52, 282, .55), (66, 366, .75))), body, sil


DUSK = ('#0D101C', '#27324E', '#3C4A6E', '#5C6C92', '#4A5980')
BONE = ('#14141A', '#6E675F', '#A79C88', '#CFC3A8', '#BBAF97')


def jack_of_hearts():
    cam = Camera(az=-42, el=33, roll=26, dist=12, scale=55, at=(276, 414), target=(-.2, 0, .3))
    body, sil = paint(heart_sled(), cam, glass=dict(frames=(1.3,)), decals=[(tips, 'cream')] + pod_bands('barrel', 0, 1.45))
    disc = (398, 132, 78)
    sky = stars(31, 800, clear_of(sil, disc), [(160, 70, 13, '#F4EFE2'), (56, 660, 11, '#F4EFE2'), (446, 560, 8, '#7CC7C4')],
                band=(250, 380, 48, 60))
    return sky + planet('j', *disc, BONE, 7, craters=26), body, sil


def king_of_hearts():
    cam = Camera(az=17, el=13, roll=-7, dist=13, scale=47, at=(262, 474), target=(1, 0, 0))
    body, sil = paint(heart_tourer(), cam, glass=dict(frames=(1.35,)), decals=[
        (tips, 'cream'), (lambda p, u, v, q: np.char.startswith(p, 'crown') & (u > .62) & (u < .72), 'cream'),
        (lambda p, u, v, q: (p == 'hull') & (u < 1.2) & (u > .7), 'cream')] + pod_bands('side', -1.0, 1.6))
    disc = (322, 372, 234)
    sky = stars(41, 700, clear_of(sil, disc), [(150, 64, 13, '#F4EFE2'), (446, 82, 9, '#7CC7C4'), (52, 660, 11, '#F4EFE2')],
                band=(240, 200, 20, 80))
    return sky + planet('k', *disc, BONE, 14, craters=44), body, sil


def ace_of_hearts():
    cam = Camera(az=196, el=54, roll=-8, dist=15, scale=58, at=(272, 338), target=(0, 0, 0))
    body, sil = paint(heart_flagship(), cam, decals=flagship_decals())
    disc = (420, 760, 210)
    sky = stars(51, 800, clear_of(sil, disc), [(430, 66, 14, '#F4EFE2'), (60, 560, 10, '#F4EFE2')], band=(250, 380, 40, 60))
    return sky + planet('a', *disc, SLATE, 23, craters=40) + ''.join(
        tender(*t) for t in ((92, 640, 1.0), (56, 598, .6), (150, 676, .75))), body, sil


def corner(rank, suit_name, colour):
    """core.py's index, moved in from the edge line; the same step in all four suits."""
    return f'<g transform="translate(7 4)">{core.index(rank, suit_name, colour)}</g>'


def number_card(rank, suit_name, colour):
    """Pips on a quiet sky; the few stars keep clear of them."""
    spots = [(160 + 260 * c, 90 + 546 * r) for c, r in core.PIPS[rank]]
    calm = lambda x, y: any(abs(x - a) < 58 and abs(y - b) < 62 for a, b in spots)
    sky = stars(20 + rank, 400, calm).replace('#F4EFE2', '#A3ABBA').replace('#DDE0E6', '#8A92A3')
    return sky + core.pips(str(rank), suit_name, colour), '', None


def trump_of_hearts():
    """The suit as a cel-painted hull plate with a gold rim, on a quiet sky."""
    cx, cy, k = W / 2, H / 2, 330
    y, x = np.mgrid[0:H * S, 0:W * S] / S

    def plate(size, dx=0, dy=0):
        pts = np.array([((cx + dx + a * size) * S, (cy + dy + b * size) * S) for a, b in core.heart_points(1.0, 0.0)])
        m = np.zeros((H * S, W * S), np.uint8)
        cv2.fillPoly(m, [np.round(pts).astype(np.int32)], 1)
        return m > 0
    rim, ink, face, inner = plate(k), plate(k - 34), plate(k - 44), plate(k * .52)
    shade, deep = face & ~plate(k - 44, -16, -20), face & ~plate(k - 30, -36, -44)
    ring = cv2.morphologyEx(inner.astype(np.uint8), cv2.MORPH_GRADIENT, np.ones((7, 7), np.uint8)) > 0
    seams = face & ((abs(x - cx) < 1.1) | (abs(y - cy + 20) < 1.1)) & ~inner
    shine = face & plate(k - 74) & ~plate(k - 74, 9, 11) & (x < cx - 14) & (y < cy + 30) & (abs(y - cy + 6) > 5)
    lit = rim & ~plate(k, 5, 6)
    body = ''.join(trace(a, c) for a, c in ((rim, core.GOLD), (rim & ~plate(k, -7, -8), '#8A6420'), (lit, '#F6DE9A'), (ink, INK),
                                            (face, RED), (shade, '#A81F22'), (deep, '#5E0F1A'), (ring | seams, INK), (shine, '#FFF6EA')))
    bolts = ''.join(f'<circle cx="{(cx + a * (k - 72)) * 10:.0f}" cy="{(cy + b * (k - 72)) * 10:.0f}" r="38" fill="{INK}"/>'
                    for a, b in core.heart_points(1.0, 0.0)[4::9])
    sky = stars(77, 440, clear_of(rim)).replace('#F4EFE2', '#A3ABBA').replace('#DDE0E6', '#8A92A3')
    return sky, body + bolts, None


def draw(art, index=''):
    sky, body, sil = art
    if index and sil is not None and sil[:KEEP[3] * S, :92 * S].any():
        raise ValueError('art behind the index')
    svg = core.card(sky + f'<g transform="scale(.1)" fill-rule="evenodd">{body}</g>' + index
                    + f'<rect x="2" y="2" width="{W - 4}" height="{H - 4}" fill="none" stroke="{SKY}" stroke-width="4"/>'   # no art past the line
                    + f'<rect x="6" y="6" width="{W - 12}" height="{H - 12}" fill="none" stroke="{EDGE}" stroke-width="4"/>', SKY)
    if 'nan' in svg:
        raise ValueError('a broken path')
    return svg


def hearts(only=()):
    """The suit as JPG: Chrome draws the SVGs, one under the other, and Pillow cuts and packs them."""
    made = {'jack': jack_of_hearts, 'queen': queen_of_hearts, 'king': king_of_hearts, 'ace': ace_of_hearts}
    full = OUT / 'full'
    full.mkdir(parents=True, exist_ok=True)
    names = [str(n) for n in range(2, 11)] + [*made, 'trump']
    todo = [n for n in names if not only or n in only]
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        for n in todo:
            art = trump_of_hearts() if n == 'trump' else made[n]() if n in made else number_card(int(n), 'hearts', RED)
            (tmp / f'{n}.svg').write_text(draw(art, '' if n == 'trump' else corner(n, 'hearts', RED)))
        (tmp / 'page.html').write_text('<!doctype html><body style="margin:0">' + ''.join(
            f'<img src="{n}.svg" style="display:block;width:{W}px;height:{H}px">' for n in todo))
        subprocess.run(['node', str(core.HERE / 'shot.mjs'), str(tmp / 'page.html'), str(tmp / 'page.png')], check=True)
        page = Image.open(tmp / 'page.png').convert('RGB')
        for i, n in enumerate(todo):
            file = full / ('trump_of_hearts.jpg' if n == 'trump' else f'{n}_of_hearts.jpg')
            page.crop((0, i * H, W, (i + 1) * H)).save(file, quality=QUALITY, optimize=True, progressive=True, subsampling=0)
    files = [full / ('trump_of_hearts.jpg' if n == 'trump' else f'{n}_of_hearts.jpg') for n in names]
    files = [f for f in files if f.exists()]
    sizes = [f.stat().st_size for f in files]
    print({f.stem.split('_')[0]: round(z / 1000) for f, z in zip(files, sizes)}, 'mean KB', round(sum(sizes) / len(sizes) / 1000, 1))
    contact(files, full / 'hearts.png')


def contact(files, png):
    """All cards at 190 px, then the 60 and 32 px rows and the overlapped hand (left 22 %) on a dark table."""
    n = 7
    rows = -(-len(files) // n)
    big, gap = (190, 276), 12
    sheet = Image.new('RGB', (n * (big[0] + gap) + gap, rows * (big[1] + gap) + gap + 330), '#10141C')
    fit = lambda f, w: Image.open(f).convert('RGB').resize((w, round(w * H / W)), Image.LANCZOS)
    for i, f in enumerate(files):
        sheet.paste(fit(f, big[0]), (gap + i % n * (big[0] + gap), gap + i // n * (big[1] + gap)))
    y = rows * (big[1] + gap) + gap
    for w, step in ((60, 70), (32, 42), (60, 14), (32, 7)):
        for i, f in enumerate(files):
            sheet.paste(fit(f, w), (gap + i * step, y))
        y += round(w * H / W) + 14
    sheet.save(png)


def seven_of_spades():
    return number_card(7, 'spades', CREAM)


def save(name, art, rank, suit_name):
    sky, body, sil = art
    if sil is not None and sil[:KEEP[3] * S, :92 * S].any():
        raise ValueError(f'{name}: art behind the index')
    svg = core.card(sky + f'<g transform="scale(.1)" fill-rule="evenodd">{body}</g>'
                    + corner(rank, suit_name, RED if suit_name in core.RED_SUITS else CREAM), SKY)
    if len(svg) > 100_000 or '<image' in svg or 'nan' in svg:
        raise ValueError(f'{name}: {len(svg)} bytes')
    file = OUT / '1' / f'{name}.svg'
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_text(svg)
    print(name, len(svg))
    return file


CARDS = {'queen_of_hearts': (queen_of_hearts, 'queen', 'hearts'), '7_of_spades': (seven_of_spades, '7', 'spades'),
         'ace_of_clubs': (ace_of_clubs, 'ace', 'clubs')}

if __name__ == '__main__':
    if sys.argv[1:] == ['samples']:
        for key, (make, rank, suit_name) in CARDS.items():
            save(key, make(), rank, suit_name)
        core.sheet([OUT / '1' / f'{key}.svg' for key in CARDS], OUT / '1.png')
    else:
        hearts(sys.argv[1:])
