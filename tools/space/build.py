#!/usr/bin/env python3
"""Builds the space design's pictures from the NASA originals (docs/space/ROADMAP.md, step A4; plan in
docs/space/plans/A4.md). Run tools/space/fetch.sh first. Writes into web/themes/space/assets/.

Parts so far:
  new moons  web/themes/space/assets/new-moons.json: every new moon 2026-12 .. 2040 (UT, Unix seconds),
             from Meeus, "Astronomical Algorithms" (2nd ed.), ch. 49, with the Espenak-Meeus Delta-T polynomial.
             Checked against NASA's published times; the build stops if one is more than 2 minutes off.
  moon       web/themes/space/assets/moon/{full,lite}/moon-NN.jpg: 30 frames of NASA SVS 5691 (the 2027 film,
             frame n = hour n of 2027 UT), one per 1/30 of the lunation that starts 2027-01-07. Checks first that
             the film's dark phases line up with the new-moon table. Each frame is cropped around its disc at one
             common scale (the Moon's own 14 % size change is kept). NASA's film already shows earthshine on the
             dark side, so the whole disc stands out from the black background and is fitted as one circle.
             Disc centre and radius per frame go into manifest.json for the page's CSS mask.
             Preview for checking by eye: tools/space/raw/preview/moon-contact.jpg.
  stars      web/themes/space/assets/stars/{full,lite}.jpg: a crop of NASA SVS 4851 (Deep Star Maps 2020, 64k,
             celestial; step A5, D7). Full is cut at the map's 182 px per degree (never resampled); Lite is the
             central part shrunk to 2000 px by nearest pixel, so it looks like Full on screen. Region, size and exposure are parameters below.
  horizon    web/themes/space/assets/horizon/{full,lite}.png: our own low-hills silhouette (seeded noise,
             no outside source; A7), as wide as the screen's longer side.
  preview    tools/space/raw/preview/home-preview.jpg: stars, a Moon frame and the horizon put together at a
             chosen view angle, to judge sharpness and balance (not shipped).
  approach   web/themes/space/assets/approach/{full,lite}/approach-K.jpg: 7 nested straight-down views from the whole
             globe to 3 km around the Apollo 17 lander (step B2), from NASA's CGI Moon Kit colour map and LRO mosaics.
             Preview: tools/space/raw/preview/approach-contact.jpg. Test page: tools/space/approach-test.html.
Needs numpy, Pillow, OpenEXR and ffmpeg.
"""
import json
import math
import multiprocessing
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "web/themes/space/assets"
RAW = REPO / "tools/space/raw"
PREVIEW = RAW / "preview"

FILM = RAW / "phases_2027_plain_2160p30.mp4"
FILM_W, FILM_H = 3840, 2160
MOON_FRAMES = 30
MOON_SIZES = {"full": 256, "lite": 128}    # px; at 15 deg across the long side the Moon is at most ~135 device px (D7)
MOON_QUALITY = {"full": 84, "lite": 82}
# A5 (the owner, 2026-12-19, test page): brightness on the sRGB values (like CSS brightness()), from x2.0 at new moon down
# to x1.0 at full moon, in proportion to the lit share of the disc
MOON_GAIN_NEW, MOON_GAIN_FULL = 2.0, 1.0
DISC_THRESHOLD = 3       # 0..255: brighter pixels belong to the disc (background 0, earthshine side ~5-25)
LIT_THRESHOLD = 40       # 0..255: brighter pixels count as the sunlit part (only for the "lit" share in the manifest)
MAX_RADIUS_JUMP = 0.02   # neighbouring frames (~1 day apart): the true size changes at most ~1.6 % a day
CREDIT_SVS = "NASA's Scientific Visualization Studio (Ernie Wright)"
LICENCE_NASA = "public domain (NASA)"
SOURCE_FILM = "https://svs.gsfc.nasa.gov/5691 (phases_2027_plain_2160p30.mp4)"

STAR_MAP = RAW / "starmap_2020_64k.exr"
STAR_MAP_W, STAR_MAP_H = 65536, 32768  # equirectangular, RA 0h in the middle, RA increasing to the left, north up
# A5 (D7): a faint stretch of Pisces on the ecliptic, no famous constellation. The page shows 15 deg across the
# screen's longer side (theme.css sizes the layer in vmax); Full is 18 deg square (room for A7's drift), Lite 16 deg.
STAR_RA, STAR_DEC = 355.0, -2.0        # centre of the crop, degrees
STAR_W_DEG, STAR_H_DEG = 18.0, 18.0    # size of the Full crop, degrees (182 px per degree, never resampled)
STAR_LITE_DEG, STAR_LITE_PX = 16.0, 2000  # Lite: the central 16 deg, resampled to 2000 px square (4 MP)
STAR_STRIP = 256                       # rows read at once from the 64k map (~100 MB, not 1.9 GB)
STAR_EXPOSURE = 0.1                    # linear gain relative to the crop's 99.9th brightness percentile
STAR_SRGB_GAIN = 3.14                  # A5 (the owner, test page): then x3.14 on the sRGB values, like CSS brightness()
STAR_QUALITY = {"full": 85, "lite": 90}
SOURCE_STARS = "https://svs.gsfc.nasa.gov/4851 (starmap_2020_64k.exr)"
CREDIT_STARS = (CREDIT_SVS + "; data: Hipparcos, Tycho-2, UCAC3 (USNO), Gaia DR2 (Gaia team/ESA)")

HORIZON_SIZES = {"full": (4096, 640), "lite": (2048, 320)}  # 6.4:1; theme.css: 100vmax wide
HORIZON_COLOUR = (0, 0, 0)             # black: the sky behind must be brighter (A7 adds a horizon glow)
HORIZON_SEED = 17
PREVIEW_FOV = 15.0                     # degrees across the 1920 px preview (D7's telephoto view)

FIRST_YEAR, LAST_YEAR = 2027, 2040

# NASA / Espenak, https://eclipse.gsfc.nasa.gov/phase/phases2001.html (UT, to the minute)
REFERENCE_NEW_MOONS = [
    "2026-12-09 00:52",
    "2027-01-07 20:24", "2027-02-06 15:56", "2027-03-08 09:29", "2027-04-06 23:51", "2027-05-06 10:58",
    "2027-06-04 19:40", "2027-07-04 03:02", "2027-08-02 10:05", "2027-08-31 17:41", "2027-09-30 02:36",
    "2027-10-29 13:36", "2027-11-28 03:24", "2027-12-27 20:12",
    "2028-01-26 15:12",
]
MAX_ERROR_S = 120


# --- new moons (Meeus ch. 49) -------------------------------------------------------------------------------

def _sin(deg):
    return math.sin(math.radians(deg))


def new_moon_jde(k):
    """Julian Ephemeris Day (TT) of the new moon with integer lunation number k (k = 0: 2000-01-06)."""
    T = k / 1236.85
    jde = (2451550.09766 + 29.530588861 * k + 0.00015437 * T**2 - 0.000000150 * T**3
           + 0.00000000073 * T**4)
    E = 1 - 0.002516 * T - 0.0000074 * T**2
    M = 2.5534 + 29.10535670 * k - 0.0000014 * T**2 - 0.00000011 * T**3            # Sun's mean anomaly
    Mp = (201.5643 + 385.81693528 * k + 0.0107582 * T**2 + 0.00001238 * T**3
          - 0.000000058 * T**4)                                                     # Moon's mean anomaly
    F = (160.7108 + 390.67050284 * k - 0.0016118 * T**2 - 0.00000227 * T**3
         + 0.000000011 * T**4)                                                      # argument of latitude
    Om = 124.7746 - 1.56375588 * k + 0.0020672 * T**2 + 0.00000215 * T**3          # ascending node
    jde += (-0.40720 * _sin(Mp) + 0.17241 * E * _sin(M) + 0.01608 * _sin(2 * Mp)
            + 0.01039 * _sin(2 * F) + 0.00739 * E * _sin(Mp - M) - 0.00514 * E * _sin(Mp + M)
            + 0.00208 * E * E * _sin(2 * M) - 0.00111 * _sin(Mp - 2 * F) - 0.00057 * _sin(Mp + 2 * F)
            + 0.00056 * E * _sin(2 * Mp + M) - 0.00042 * _sin(3 * Mp) + 0.00042 * E * _sin(M + 2 * F)
            + 0.00038 * E * _sin(M - 2 * F) - 0.00024 * E * _sin(2 * Mp - M) - 0.00017 * _sin(Om)
            - 0.00007 * _sin(Mp + 2 * M) + 0.00004 * _sin(2 * Mp - 2 * F) + 0.00004 * _sin(3 * M)
            + 0.00003 * _sin(Mp + M - 2 * F) + 0.00003 * _sin(2 * Mp + 2 * F)
            - 0.00003 * _sin(Mp + M + 2 * F) + 0.00003 * _sin(Mp - M + 2 * F)
            - 0.00002 * _sin(Mp - M - 2 * F) - 0.00002 * _sin(3 * Mp + M) + 0.00002 * _sin(4 * Mp))
    planetary = [  # (coefficient, A_i) for A1..A14
        (325, 299.77 + 0.107408 * k - 0.009173 * T**2), (165, 251.88 + 0.016321 * k),
        (164, 251.83 + 26.651886 * k), (126, 349.42 + 36.412478 * k), (110, 84.66 + 18.206239 * k),
        (62, 141.74 + 53.303771 * k), (60, 207.14 + 2.453732 * k), (56, 154.84 + 7.306860 * k),
        (47, 34.52 + 27.261239 * k), (42, 207.19 + 0.121824 * k), (40, 291.34 + 1.844379 * k),
        (37, 161.72 + 24.198154 * k), (35, 239.56 + 25.513099 * k), (23, 331.55 + 3.592518 * k),
    ]
    jde += sum(c * 1e-6 * _sin(a) for c, a in planetary)
    return jde


def delta_t(year):
    """TT - UT in seconds, Espenak & Meeus polynomial for 2005-2050."""
    t = year - 2000
    return 62.92 + 0.32217 * t + 0.005589 * t * t


def new_moon_unix(k):
    jde = new_moon_jde(k)
    unix_tt = (jde - 2440587.5) * 86400
    year = 1970 + unix_tt / (365.2425 * 86400)
    return unix_tt - delta_t(year)


def new_moons(first_year, last_year):
    """Unix seconds (UT) of all new moons from the last one before first_year to the first one after last_year."""
    start = datetime(first_year, 1, 1, tzinfo=timezone.utc).timestamp()
    end = datetime(last_year + 1, 1, 1, tzinfo=timezone.utc).timestamp()
    k = math.floor((first_year - 2000) * 12.3685) - 2
    out = []
    while True:
        t = new_moon_unix(k)
        if t >= start and not out:
            out.append(new_moon_unix(k - 1))
        if out:
            out.append(t)
        if t >= end:
            return [round(x) for x in out]
        k += 1


def check_new_moons(table):
    worst = 0
    for ref in REFERENCE_NEW_MOONS:
        t = datetime.strptime(ref, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc).timestamp()
        err = min(abs(x - t) for x in table)
        worst = max(worst, err)
        if err > MAX_ERROR_S:
            sys.exit(f"new moons: {ref} UT is {err:.0f} s from the nearest computed new moon (limit {MAX_ERROR_S} s)")
    print(f"new moons: {len(REFERENCE_NEW_MOONS)} NASA times matched, largest difference {worst:.0f} s "
          f"(NASA rounds to the minute)")


def build_new_moons():
    table = new_moons(FIRST_YEAR, LAST_YEAR)
    check_new_moons(table)
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / "new-moons.json"
    doc = {"about": "New moons, UT, Unix seconds. Meeus ch. 49 + Espenak-Meeus Delta-T; tools/space/build.py",
           "newMoons": table}
    path.write_text(json.dumps(doc, separators=(",", ":")) + "\n")
    print(f"new moons: {len(table)} written to {path.relative_to(REPO)} ({path.stat().st_size} bytes)")
    return table


# --- Moon frames (NASA SVS 5691) ----------------------------------------------------------------------------

YEAR_START = datetime(2027, 1, 1, tzinfo=timezone.utc).timestamp()


def film_frames(select=None, scale=None, gray=False):
    """Yields decoded film frames as uint8 arrays (TV range -> full range, BT.709)."""
    w, h = scale or (FILM_W, FILM_H)
    vf = []
    if select is not None:
        vf.append("select=" + "+".join(f"eq(n\\,{n})" for n in select))
    vf.append(f"scale={w}:{h}:flags=area:in_color_matrix=bt709:in_range=limited:out_range=full")
    vf.append("format=" + ("gray" if gray else "rgb24"))
    cmd = ["ffmpeg", "-v", "error", "-i", str(FILM), "-vf", ",".join(vf), "-vsync", "0",
           "-f", "rawvideo", "-"]
    size = w * h * (1 if gray else 3)
    with subprocess.Popen(cmd, stdout=subprocess.PIPE) as p:
        while True:
            buf = p.stdout.read(size)
            if len(buf) < size:
                break
            yield np.frombuffer(buf, np.uint8).reshape((h, w) if gray else (h, w, 3))
    if p.returncode:
        sys.exit(f"moon: ffmpeg failed on {FILM}")


def check_film_timing(table):
    """Frame n must be hour n of 2027 UT. The darkest frame is a poor marker (the curve is flat for a day around
    new moon), so: per lunation, the midpoint between the waning and the waxing crossing of 5 % brightness."""
    lum = np.array([f.sum(dtype=np.int64) for f in film_frames(scale=(192, 108), gray=True)], float)
    if len(lum) != 8760:
        sys.exit(f"moon: the film has {len(lum)} frames, expected 8760 (one per hour of 2027)")
    lum -= np.percentile(lum, 0.5)
    level = 0.05 * lum.max()
    offsets = []
    for t in table:
        h = (t - YEAR_START) / 3600
        i = int(round(h))
        if i < 150 or i + 150 >= len(lum):
            continue
        down = [j + (lum[j] - level) / (lum[j] - lum[j + 1]) for j in range(i - 150, i)
                if lum[j] >= level > lum[j + 1]]
        up = [j + (level - lum[j]) / (lum[j + 1] - lum[j]) for j in range(i, i + 150)
              if lum[j] < level <= lum[j + 1]]
        if down and up:
            offsets.append((down[-1] + up[0]) / 2 - h)
    mean = float(np.mean(offsets))
    print(f"moon: film timing checked on {len(offsets)} lunations, mean offset {mean:+.2f} h "
          f"(single lunations {min(offsets):+.1f} .. {max(offsets):+.1f} h: the Moon's changing orbital speed)")
    if len(offsets) < 10 or abs(mean) > 1.5:
        sys.exit("moon: the film's frames do not line up with the new-moon table (limit 1.5 h): has NASA changed it?")


def limb_points(mask, start=(FILM_W / 2, FILM_H / 2), rays=1440, run=4):
    """The outermost disc pixel on each of `rays` rays from `start` (a point inside the disc). The disc is convex,
    so that pixel is on the limb; holes inside (the darkest maria on the earthshine side) do not matter. A run of
    `run` disc samples must end there, so single noisy pixels are ignored."""
    h, w = mask.shape
    th = np.linspace(0, 2 * np.pi, rays, endpoint=False)
    rr = np.arange(0, 1400, 0.5)
    X = start[0] + np.outer(np.cos(th), rr)
    Y = start[1] + np.outer(np.sin(th), rr)
    inside = (X >= 0) & (X < w) & (Y >= 0) & (Y < h)
    m = np.zeros(X.shape, bool)
    m[inside] = mask[Y[inside].astype(int), X[inside].astype(int)]
    ok = m.copy()
    for k in range(1, run):
        ok[:, k:] &= m[:, :-k]
        ok[:, :k] = False
    has = ok.any(1)
    last = rr.size - 1 - np.argmax(ok[:, ::-1], 1)
    return X[has, last[has]], Y[has, last[has]]


def fit_circle(xs, ys):
    """Least-squares circle; points more than 3 px off are dropped and the fit repeated.
    Returns (cx, cy, r, rms in px, share of points used)."""
    keep = np.ones(len(xs), bool)
    for _ in range(5):
        x, y = xs[keep], ys[keep]
        c = np.linalg.lstsq(np.column_stack([x, y, np.ones_like(x)]), x * x + y * y, rcond=None)[0]
        cx, cy = c[0] / 2, c[1] / 2
        r = math.sqrt(c[2] + cx * cx + cy * cy)
        d = np.hypot(xs - cx, ys - cy) - r
        keep = np.abs(d) < 3
    return cx, cy, r, float(np.sqrt(np.mean(d[keep] ** 2))), float(keep.mean())


def radius_about(xs, ys, cx, cy):
    """Disc radius about a known centre: the median limb distance, outliers (> 3 px off) dropped."""
    d = np.hypot(xs - cx, ys - cy)
    r = float(np.median(d))
    return float(np.median(d[np.abs(d - r) < 3]))


def srgb_to_linear(a):
    a = a.astype(np.float32) / 255
    return np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def linear_to_srgb8(a, gain=1.0):
    """sRGB bytes of linear light. `gain` multiplies the sRGB values before clipping, like CSS brightness(): the
    brightness the owner chose on the A5 test page is baked in this way, so the pictures look exactly as they saw them."""
    a = np.clip(a, 0, 1)
    s = np.where(a <= 0.0031308, a * 12.92, 1.055 * a ** (1 / 2.4) - 0.055)
    return (np.clip(s * gain, 0, 1) * 255 + 0.5).astype(np.uint8)


def resize_linear(lin, size, box=None):
    """Resizes a linear-light RGB float image channel by channel (resampling in sRGB would darken the edges)."""
    return np.dstack([np.asarray(Image.fromarray(lin[..., c].astype(np.float32), "F")
                                 .resize(size, Image.LANCZOS, box=box)) for c in range(3)])


def crop_linear(frame, cx, cy, half, size):
    """The square of half-side `half` around (cx, cy) of a uint8 film frame, black beyond the frame's edge,
    resampled to size x size in linear light."""
    x0, y0 = math.floor(cx - half) - 2, math.floor(cy - half) - 2
    x1, y1 = math.ceil(cx + half) + 2, math.ceil(cy + half) + 2
    win = np.zeros((y1 - y0, x1 - x0, 3), np.uint8)
    h, w = frame.shape[:2]
    sx0, sy0, sx1, sy1 = max(x0, 0), max(y0, 0), min(x1, w), min(y1, h)
    win[sy0 - y0:sy1 - y0, sx0 - x0:sx1 - x0] = frame[sy0:sy1, sx0:sx1]
    return resize_linear(srgb_to_linear(win), (size, size),
                         box=(cx - half - x0, cy - half - y0, cx + half - x0, cy + half - y0))


def save_jpeg(rgb8, path, quality):
    """Baseline JPEG with no EXIF, XMP, ICC profile or comment (Pillow adds none unless asked)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb8, "RGB").save(path, "JPEG", quality=quality, optimize=True, progressive=True,
                                      subsampling="4:2:0")


def build_moon(table, manifest):
    check_film_timing(table)
    t0 = next(t for t in table if t >= datetime(2027, 1, 7, tzinfo=timezone.utc).timestamp())
    t1 = table[table.index(t0) + 1]
    frames = [round((t0 + j / MOON_FRAMES * (t1 - t0) - YEAR_START) / 3600) for j in range(MOON_FRAMES)]

    fits, limbs, lit, raw = [], [], [], []
    for frame in film_frames(select=frames):
        g = frame.mean(2)
        xs, ys = limb_points(g > DISC_THRESHOLD)
        cx, cy, r, rms, used = fit_circle(xs, ys)
        if rms > 2 or used < 0.4:
            sys.exit(f"moon: frame {frames[len(fits)]}: the disc outline is not a circle "
                     f"(rms {rms:.1f} px, {used:.0%} of the limb points fit)")
        fits.append((cx, cy, r, rms))
        limbs.append((xs, ys))
        lit.append(min((g > LIT_THRESHOLD).sum() / (math.pi * r * r), 1.0))
        raw.append(frame.copy())
    if len(raw) != MOON_FRAMES:
        sys.exit(f"moon: ffmpeg gave {len(raw)} of {MOON_FRAMES} frames")
    # NASA keeps the Moon centred: one centre for all frames, the median of the fits; then each radius about it
    mcx, mcy = float(np.median([f[0] for f in fits])), float(np.median([f[1] for f in fits]))
    for j, f in enumerate(fits):
        if math.hypot(f[0] - mcx, f[1] - mcy) > 6:
            sys.exit(f"moon: frame {frames[j]}: disc centre ({f[0]:.0f}, {f[1]:.0f}) is more than 6 px from the "
                     f"common centre ({mcx:.0f}, {mcy:.0f})")
    discs = [(mcx, mcy, radius_about(xs, ys, mcx, mcy)) for xs, ys in limbs]
    rmss = [f[3] for f in fits]
    for j in range(1, MOON_FRAMES):
        jump = abs(discs[j][2] / discs[j - 1][2] - 1)
        if jump > MAX_RADIUS_JUMP:
            sys.exit(f"moon: disc radius jumps {jump:.1%} between frames {j - 1} and {j}: a bad fit")
    r_max = max(d[2] for d in discs)
    half = r_max * 1.02  # half the side of every crop, in film pixels: one common scale for all frames
    full_j = int(np.argmax(lit))
    gains = [MOON_GAIN_NEW - (MOON_GAIN_NEW - MOON_GAIN_FULL) * lit[j] / lit[full_j] for j in range(MOON_FRAMES)]
    entries = []
    for tier, size in MOON_SIZES.items():
        scale = size / (2 * half)
        yy, xx = np.mgrid[0:size, 0:size] + 0.5
        for j, frame in enumerate(frames):
            cx, cy, r = discs[j]
            img = crop_linear(raw[j], cx, cy, half, size)
            img[np.hypot(xx - size / 2, yy - size / 2) > r * scale + 1.5] = 0  # pure black outside the disc
            name = f"moon/{tier}/moon-{j:02d}.jpg"
            save_jpeg(linear_to_srgb8(img, gains[j]), OUT / name, MOON_QUALITY[tier])
            entries.append({"file": name, "width": size, "height": size, "tier": tier, "screen": "home",
                            "oneOf": "moon",
                            "bytes": (OUT / name).stat().st_size, "source": f"{SOURCE_FILM}, frame {frame}",
                            "licence": LICENCE_NASA, "credit": CREDIT_SVS})
    manifest["files"] += entries
    manifest["moon"] = {
        "frames": MOON_FRAMES,
        "about": "Frame j shows the Moon at age j/frames of a lunation (new moon = 0). The disc's centre and "
                 "radius are fractions of the picture's width, for the CSS mask; north is up.",
        "discs": [{"frame": f"moon-{j:02d}", "filmFrame": frames[j], "lit": round(lit[j], 4), "gain": round(gains[j], 3), "cx": 0.5, "cy": 0.5,
                   "r": round(discs[j][2] / (2 * half), 4)} for j in range(MOON_FRAMES)],
    }
    sizes = {t: sum(e["bytes"] for e in entries if e["tier"] == t) for t in MOON_SIZES}
    print("moon: " + ", ".join(f"{t} {MOON_FRAMES} frames {s / 1024:.0f} KB (avg {s / MOON_FRAMES / 1024:.0f} KB)"
                               for t, s in sizes.items())
          + f"; disc radius {min(d[2] for d in discs):.0f}..{r_max:.0f} film px; full moon = frame {full_j}; fit rms {min(rmss):.1f}..{max(rmss):.1f} px")
    contact_sheet(manifest["moon"]["discs"])


def contact_sheet(discs):
    tile = 256
    sheet = Image.new("RGB", (6 * tile, 5 * tile))
    draw = ImageDraw.Draw(sheet)
    for j, d in enumerate(discs):
        im = Image.open(OUT / f"moon/full/{d['frame']}.jpg").resize((tile, tile), Image.LANCZOS)
        x, y = j % 6 * tile, j // 6 * tile
        sheet.paste(im, (x, y))
        draw.text((x + 6, y + 4), f"{j:02d}  day {j / MOON_FRAMES * 29.53:4.1f}  lit {d['lit'] * 100:.0f}%",
                  fill=(255, 200, 120))
        draw.ellipse([x + tile * (d["cx"] - d["r"]), y + tile * (d["cy"] - d["r"]),
                      x + tile * (d["cx"] + d["r"]), y + tile * (d["cy"] + d["r"])], outline=(60, 90, 160))
    PREVIEW.mkdir(parents=True, exist_ok=True)
    sheet.save(PREVIEW / "moon-contact.jpg", quality=90)
    print(f"moon: contact sheet {(PREVIEW / 'moon-contact.jpg').relative_to(REPO)}")


# --- star field crop (NASA SVS 4851) ------------------------------------------------------------------------

def read_star_crop():
    """Linear RGB float32 of the crop. Only the crop's rows are read, STAR_STRIP rows at a time, and only its columns
    are kept, so memory stays near the crop's own size."""
    import Imath
    import OpenEXR
    ppd = STAR_MAP_W / 360
    nh, nw = round(STAR_H_DEG * ppd), round(STAR_W_DEG * ppd)  # one rounding per side: an 18 x 18 deg crop is square
    y0 = round((90 - STAR_DEC) * ppd - nh / 2)
    y1 = y0 + nh
    f = OpenEXR.InputFile(str(STAR_MAP))
    half = Imath.PixelType(Imath.PixelType.HALF)
    xc = STAR_MAP_W / 2 - STAR_RA * ppd
    x0 = round(xc - nw / 2)
    cols = np.arange(x0, x0 + nw) % STAR_MAP_W
    out = np.empty((y1 - y0, len(cols), 3), np.float32)
    for a in range(y0, y1, STAR_STRIP):
        b = min(a + STAR_STRIP, y1)
        for i, c in enumerate("RGB"):
            rows = np.frombuffer(f.channel(c, half, a, b - 1), np.float16).reshape(-1, STAR_MAP_W)
            out[a - y0:b - y0, :, i] = rows[:, cols]
    return out


def add_file(manifest, name, tier, source, licence, credit, screen="home"):
    with Image.open(OUT / name) as im:
        w, h = im.size
    manifest["files"].append({"file": name, "width": w, "height": h, "tier": tier, "screen": screen,
                              "bytes": (OUT / name).stat().st_size, "source": source,
                              "licence": licence, "credit": credit})


def build_stars(manifest):
    lin = read_star_crop()
    lin = lin * (STAR_EXPOSURE / np.percentile(lin.mean(2), 99.9))
    h, w = lin.shape[:2]
    ppd = STAR_MAP_W / 360
    m = round((STAR_W_DEG - STAR_LITE_DEG) / 2 * ppd)  # Lite: the central STAR_LITE_DEG of the Full crop
    full = linear_to_srgb8(lin, STAR_SRGB_GAIN)
    # Lite takes every nearest pixel of Full, without averaging: that is how Full looks on screen, where the browser
    # shrinks it and faint point stars drop out. A proper (linear-light) resize keeps them all and showed about twice
    # as many stars as Full (A9, DECISIONS.md 2026-12-19).
    lite = np.asarray(Image.fromarray(full[m:h - m, m:w - m]).resize((STAR_LITE_PX, STAR_LITE_PX), Image.NEAREST))
    for tier, img in (("full", full), ("lite", lite)):
        name = f"stars/{tier}.jpg"
        save_jpeg(img, OUT / name, STAR_QUALITY[tier])
        add_file(manifest, name, tier, SOURCE_STARS, LICENCE_NASA, CREDIT_STARS)
    manifest["stars"] = {"ra": STAR_RA, "dec": STAR_DEC, "widthDeg": STAR_W_DEG, "heightDeg": STAR_H_DEG,
                         "liteDeg": STAR_LITE_DEG,
                         "about": "Centre and size of the crop in degrees (RA, Dec J2000); north up, east left."}
    print("stars: " + ", ".join(f"{e['tier']} {e['width']}x{e['height']} {e['bytes'] / 1024:.0f} KB"
                                 for e in manifest["files"] if e["file"].startswith("stars/"))
          + f"; {ppd:.1f} px per degree")


# --- horizon silhouette (our own) ---------------------------------------------------------------------------

def periodic_noise(rng, n, octaves):
    """Sum of sines with whole numbers of periods over n samples, so the result repeats seamlessly."""
    x = np.arange(n) / n * 2 * np.pi
    out = np.zeros(n)
    for k, amp in octaves:
        for _ in range(3):
            out += amp * np.sin(k * rng.uniform(0.8, 1.25) // 1 * x + rng.uniform(0, 2 * np.pi))
    return out


def draw_horizon(width, height, ss=4):
    """Low, soft hills (A7: no trees, DECISIONS.md), drawn at ss x size and scaled down (smooth edges): a far ridge
    and a nearer, lower one with more relief; the silhouette is their union. Returns the alpha channel (uint8).
    The ridge stays below 62 % of the height (A7, the owner: a bit higher than first drawn): CSS crops the empty top on wide screens. Same seed, same shape at every size."""
    rng = np.random.default_rng(HORIZON_SEED)
    W, H = width * ss, height * ss
    far = 0.40 + 0.09 * periodic_noise(rng, W, [(2, 0.6), (4, 0.3), (9, 0.12), (23, 0.04)]) / 2.0
    near = 0.31 + 0.13 * periodic_noise(rng, W, [(3, 0.5), (6, 0.3), (14, 0.1)]) / 1.8
    rough = 0.004 * periodic_noise(rng, W, [(97, 0.5), (211, 0.3), (433, 0.2)])  # bushes and rocks, ~1 px high
    ridge = np.clip(np.maximum(far, near) + rough, 0.12, 0.62) * H
    im = Image.new("L", (W, H), 0)
    ImageDraw.Draw(im).polygon([(0, H)] + [(x, H - ridge[x]) for x in range(W)] + [(W, H - ridge[-1]), (W, H)],
                               fill=255)
    return np.asarray(im.resize((width, height), Image.LANCZOS))


def build_horizon(manifest):
    for tier, (w, h) in HORIZON_SIZES.items():
        alpha = draw_horizon(w, h)
        rgba = np.zeros((h, w, 4), np.uint8)
        rgba[..., :3] = HORIZON_COLOUR
        rgba[..., 3] = alpha
        name = f"horizon/{tier}.png"
        (OUT / name).parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(rgba, "RGBA").save(OUT / name, "PNG", optimize=True)  # no text chunks, no ICC
        add_file(manifest, name, tier, "own work (tools/space/build.py)", "own work",
                 "Durak Online contributors")
    print("horizon: " + ", ".join(f"{e['tier']} {e['width']}x{e['height']} {e['bytes'] / 1024:.0f} KB"
                                   for e in manifest["files"] if e["file"].startswith("horizon/")))


# --- preview (not shipped) ----------------------------------------------------------------------------------

def home_preview(manifest, moon_frame=8):
    """1920 x 1080 picture of the home screen at PREVIEW_FOV degrees across: stars scaled to that view, today's
    kind of Moon at its true 0.52 degrees, the horizon along the bottom. Shows what the player would see."""
    W, H = 1920, 1080
    ppd = W / PREVIEW_FOV
    stars = Image.open(OUT / "stars/full.jpg")
    k = ppd / (STAR_MAP_W / 360)
    stars = stars.resize((round(stars.width * k), round(stars.height * k)), Image.BICUBIC)
    left, top = (stars.width - W) // 2, (stars.height - H) // 2
    sheet = stars.crop((left, top, left + W, top + H))
    disc = manifest["moon"]["discs"][moon_frame]
    moon_px = 0.52 * ppd / (2 * disc["r"])           # picture size so that the disc is 0.52 degrees across
    moon = Image.open(OUT / f"moon/full/moon-{moon_frame:02d}.jpg").resize((round(moon_px),) * 2, Image.LANCZOS)
    mask = Image.new("L", moon.size, 0)
    rr = disc["r"] * moon.width
    ImageDraw.Draw(mask).ellipse([moon.width / 2 - rr, moon.height / 2 - rr, moon.width / 2 + rr,
                                  moon.height / 2 + rr], fill=255)
    sheet.paste(moon, (int(W * 0.68), int(H * 0.22)), mask)
    hz = Image.open(OUT / "horizon/full.png")         # as wide as the screen (theme.css); no glow here
    hz = hz.resize((W, round(hz.height * W / hz.width)), Image.LANCZOS)
    sheet.paste(hz, (0, H - hz.height), hz)
    ImageDraw.Draw(sheet).text((10, 8), f"preview, {PREVIEW_FOV:.0f} deg across; Moon {moon_px * 2 * disc['r']:.0f}"
                               f" px; star map stretched {k:.1f}x", fill=(255, 200, 120))
    PREVIEW.mkdir(parents=True, exist_ok=True)
    sheet.save(PREVIEW / "home-preview.jpg", quality=92)
    big = stars.crop((left + W // 2 - 240, top + H // 2 - 135, left + W // 2 + 240, top + H // 2 + 135))
    big.resize((1920, 1080), Image.NEAREST).save(PREVIEW / "stars-zoom.jpg", quality=92)
    print(f"preview: {(PREVIEW / 'home-preview.jpg').relative_to(REPO)} (+ stars-zoom.jpg, 4x zoom of its centre)")


# --- Moon approach (step B2) --------------------------------------------------------------------------------
# Nested squares, all in one view: straight down (orthographic) over the Apollo 17 lander, north up. Picture k is
# APPROACH_RATIO times narrower than picture k-1, so the page only has to scale them about their common centre.
# Each pixel takes the finest source that has data there; sources are matched in brightness and feathered.

SITE_LAT, SITE_LON = 20.1908, 30.7717   # the Apollo 17 lander
MOON_R = 1737400.0                      # metres
APPROACH_N = 7
APPROACH_FIRST_M = 2 * MOON_R / 0.9     # picture 0: the whole globe, filling 90 % of the width
APPROACH_LAST_M = 3000.0                # picture 6: 3 km, 1.95 m per pixel at 1536 (the data has 2 m)
APPROACH_RATIO = (APPROACH_FIRST_M / APPROACH_LAST_M) ** (1 / (APPROACH_N - 1))
APPROACH_SIZES = {"full": 1536, "lite": 1024}
APPROACH_QUALITY = {"full": 80, "lite": 80}
COLOUR_MAP = RAW / "lroc_color_poles.tif"
CREDIT_LRO = "NASA/GSFC/Arizona State University"
DETAIL_M = 150.0                        # metres: larger shapes keep the wide camera's tones
DETAIL_MAX = 2.2                        # times the local mean: the brightest a detail may be
HOLE_SHADE = 0.6                        # times the local mean: how bright such a hole is drawn
SHADOW_DN = 40.0                        # 2 m mosaic values below this around a hole: it lies in shadow
HOLE_M = 200.0                          # metres: holes in the 2 m mosaic up to this wide lie in deep shadow
FEATHER_M = 300.0                       # metres: how far a source's data fades in from its edges
# Edges between the passes of the narrow camera's mosaics, read by eye from them: (east, north) in metres from the
# site, first those running north-south, then east-west. Each is snapped to the strongest step close by.
SEAM_GRID_M, SEAM_GRID_PX = 34000.0, 3400   # the view the snapping reads: 10 m per pixel
SEAM_SNAP_M = 80.0                      # how far from the listed line the step is looked for
SEAM_CUT_M = 20.0                       # this far on both sides of a seam the brightness step is dropped
SEAMS_NS = [
    ((-13330, 17000), (-13330, 14000), (-13540, 12500), (-13550, 10000), (-13380, 9000), (-13460, 5000), (-13470, 2000), (-13440, -200), (-13610, -2200), (-13350, -3000), (-12950, -5000), (-13100, -7500), (-13300, -9000), (-13630, -11660)),
    ((-8970, 17000), (-9030, 14500), (-8970, 13500), (-9050, 11000), (-8950, 8800), (-9070, 6650)),
    ((-10180, 6650), (-10220, 1000), (-10180, 0), (-10320, -1000), (-10320, -1800), (-10050, -4000), (-9780, -6000), (-10100, -11000), (-10350, -13000), (-10380, -17000)),
    ((-5450, 6700), (-5580, 4000), (-5620, 1000), (-5650, -200), (-5600, -4000), (-5480, -5300), (-5630, -6500), (-5750, -10500), (-5550, -12500), (-5680, -17000)),
    ((-1050, 17000), (-1600, 12800), (-1780, 9500), (-1880, 7000), (-2080, 6000), (-1950, 4000), (-1850, 2800)),
    ((-1850, 2800), (-1900, 0), (-1900, -6000), (-1900, -13000), (-1950, -17000)),
    ((-2230, -1500), (-2230, -14000)),
    ((2200, 17000), (2450, 14000), (2620, 12800)),
    ((5650, 12800), (5650, 0), (5700, -6900)),
    ((6050, -6900), (6050, -10000)),
    ((2680, 5500), (2500, 3500), (2380, -1000), (2400, -6000), (2400, -17000)),
]
SEAMS_EW = [
    ((-10180, 6650), (-5450, 6720)),
    ((2600, 12880), (5650, 12880)),
    ((-2050, 6850), (150, 6880), (2000, 6940)),
    ((-13630, -11660), (-11400, -11660)),
    ((5700, -6900), (6050, -6900)),
]
SOURCE_APPROACH = ("NASA SVS 4720 (CGI Moon Kit); LRO PDS archive: WAC_GLOBAL_E300N0450_100M, "
                   "NAC_DTM_APOLLO17 5 m and 2 m orthophoto mosaics")


class Source:
    """A greyscale map in equirectangular projection: x = R cos(lat0) (lon - lon0), y = R lat."""

    def __init__(self, data, scale, col0, row0, lat0=0.0, lon0=0.0):
        self.data, self.scale, self.col0, self.row0 = data, scale, col0, row0
        self.kx, self.lon0 = MOON_R * math.cos(math.radians(lat0)), lon0
        self.zero = 0.0                 # the data's value for black

    def pixels(self, lat, lon):
        col = self.col0 + np.radians(lon - self.lon0) * self.kx / self.scale
        row = self.row0 - np.radians(lat) * MOON_R / self.scale
        return col, row

    def sample(self, lat, lon, step):
        """Values (NaN where there is no data) at the given points, spaced `step` metres apart: the source is
        block-averaged down to that spacing first (no aliasing), then read bilinearly."""
        col, row = self.pixels(lat, lon)
        h, w = self.data.shape[:2]
        out = np.full(lat.shape, np.nan, np.float32)
        x0, x1 = max(int(col.min()) - 2, 0), min(int(col.max()) + 3, w)
        y0, y1 = max(int(row.min()) - 2, 0), min(int(row.max()) + 3, h)
        if x1 - x0 < 2 or y1 - y0 < 2:
            return out
        f = max(1, int(step / self.scale))
        f = min(f, x1 - x0, y1 - y0)
        ny, nx = (y1 - y0) // f, (x1 - x0) // f
        acc = np.empty((ny, nx), np.float32)
        for i in range(0, ny, 256):
            part = np.asarray(self.data[y0 + i * f:y0 + min(i + 256, ny) * f, x0:x0 + nx * f], np.float32)
            if part.ndim == 3:
                part = part[..., :3] @ np.float32([0.2126, 0.7152, 0.0722])
            part = np.where(part > 0, part, np.nan)  # 0 and the PDS null values: no data
            acc[i:i + part.shape[0] // f] = part.reshape(-1, f, nx, f).mean((1, 3))
        cx, cy = (col - x0 + 0.5) / f - 0.5, (row - y0 + 0.5) / f - 0.5
        inside = (cx >= -0.5) & (cy >= -0.5) & (cx <= nx - 0.5) & (cy <= ny - 0.5)
        cx, cy = np.clip(cx, 0, nx - 1.001), np.clip(cy, 0, ny - 1.001)
        ix, iy = cx.astype(np.int32), cy.astype(np.int32)
        fx, fy = (cx - ix).astype(np.float32), (cy - iy).astype(np.float32)
        v = ((acc[iy, ix] * (1 - fx) + acc[iy, ix + 1] * fx) * (1 - fy)
             + (acc[iy + 1, ix] * (1 - fx) + acc[iy + 1, ix + 1] * fx) * fy)
        out[inside] = np.maximum(v[inside] - self.zero, 1.0) if self.zero else v[inside]
        return out


def pds_label(path):
    with open(path, "rb") as f:
        text = f.read(20000).decode("latin1").split("\nEND\r")[0]
    out = {}
    for line in text.splitlines():
        if "=" in line:
            key, value = line.split("=", 1)
            out.setdefault(key.strip(), value.split("<")[0].strip().strip('"'))
    return out


def pds_source(label_file, data=None):
    lab = pds_label(label_file)
    lines, samples = int(lab["LINES"]), int(lab["LINE_SAMPLES"])
    if data is None:
        kind = {("PC_REAL", "32"): "<f4", ("LSB_INTEGER", "16"): "<i2", ("MSB_INTEGER", "16"): ">i2",
                ("UNSIGNED_INTEGER", "8"): "u1", ("LSB_UNSIGNED_INTEGER", "16"): "<u2"}[
                    (lab["SAMPLE_TYPE"], lab["SAMPLE_BITS"])]
        offset = (int(lab["^IMAGE"]) - 1) * int(lab["RECORD_BYTES"])
        data = np.memmap(label_file, kind, "r", offset, (lines, samples))
    elif data.shape[:2] != (lines, samples):
        sys.exit(f"approach: {label_file.name} label says {samples} x {lines}, the picture is {data.shape}")
    return Source(data, float(lab["MAP_SCALE"]), float(lab["SAMPLE_PROJECTION_OFFSET"]),
                  float(lab["LINE_PROJECTION_OFFSET"]), float(lab["CENTER_LATITUDE"]), float(lab["CENTER_LONGITUDE"]))


def approach_sources():
    """Coarsest first. The 2 m mosaic comes as a TIFF with the same grid as its PDS image; the grid's numbers are
    taken from that image's label."""
    Image.MAX_IMAGE_PIXELS = None
    colour = np.asarray(Image.open(COLOUR_MAP))
    h, w = colour.shape[:2]
    deg_m = math.radians(1) * MOON_R
    globe = Source(colour, 360 / w * deg_m, w / 2 - 0.5, h / 2 - 0.5)
    wac = pds_source(RAW / "WAC_GLOBAL_E300N0450_100M.IMG")
    nac5 = pds_source(RAW / "NAC_DTM_APOLLO17_MOSAIC_5M.IMG")
    nac2 = np.asarray(Image.open(RAW / "NAC_DTM_APOLLO17_2M_MOSAIC_2M.TIF"))
    lab = Source(nac2, 2.0, 2132956.5, 314975.5, 20.0, 180.0)  # from NAC_DTM_APOLLO17_2M_MOSAIC_2M.IMG's label
    if nac2.shape[:2] != (19760, 12049):
        sys.exit(f"approach: the 2 m TIFF is {nac2.shape}, its PDS label says 12049 x 19760")
    # The 5 m mosaic's values do not start at black (its label says offset 0): without taking that off, its detail
    # comes out less than half as strong as the 2 m one's. The offset is read from the ground both cover.
    at = view_latlon(20000.0, 2000)
    fine, coarse = lab.sample(*at, 10.0), nac5.sample(*at, 10.0)
    both = np.isfinite(fine) & np.isfinite(coarse)
    gain, nac5.zero = (float(n) for n in np.polyfit(fine[both].astype(np.float64), coarse[both].astype(np.float64), 1))
    print(f"approach: 5 m mosaic = {gain:.2f} x 2 m mosaic + {nac5.zero:.0f} (taken off)")
    return [("colour", globe), ("wac", wac), ("nac5", nac5), ("nac2", lab)]


def view_latlon(width_m, size):
    """Latitude and longitude of every pixel of a straight-down square view; NaN beside the globe."""
    c = (np.arange(size) + 0.5) / size - 0.5
    x, y = np.meshgrid(c * width_m, -c * width_m)
    rho = np.hypot(x, y)
    with np.errstate(invalid="ignore"):
        cc = np.arcsin(rho / MOON_R)
    p0 = math.radians(SITE_LAT)
    ratio = np.divide(y, rho, out=np.zeros_like(y), where=rho > 0)
    lat = np.arcsin(np.cos(cc) * math.sin(p0) + ratio * np.sin(cc) * math.cos(p0))
    lon = np.arctan2(x * np.sin(cc), rho * np.cos(cc) * math.cos(p0) - y * np.sin(cc) * math.sin(p0))
    return np.degrees(lat), (SITE_LON + np.degrees(lon) + 180) % 360 - 180


def box_blur(a, r):
    s = np.cumsum(np.cumsum(np.pad(a, ((r + 1, r), (r + 1, r)), mode="edge"), 0), 1)
    n = 2 * r + 1
    return (s[n:, n:] - s[:-n, n:] - s[n:, :-n] + s[:-n, :-n]) / (n * n)


def snap_seams(source):
    """The listed seams moved onto the step in the source's data: per seam (positions along it, across it)."""
    size, step = SEAM_GRID_PX, SEAM_GRID_M / SEAM_GRID_PX
    v = source.sample(*view_latlon(SEAM_GRID_M, size), step)
    along_m = (np.arange(size) + 0.5) * step - SEAM_GRID_M / 2        # west to east; reversed: north to south
    out = []
    for north_south, lines in ((True, SEAMS_NS), (False, SEAMS_EW)):
        # rows of `a` run along the seam, its columns across it
        a = v if north_south else v.T
        where = -along_m if north_south else along_m
        across = along_m if north_south else -along_m
        for line in lines:
            pts = sorted((y, x) if north_south else (x, y) for x, y in line)
            at, pos = zip(*pts)
            rows = np.nonzero((where >= at[0]) & (where <= at[-1]))[0]
            guess = np.interp(where[rows], at, pos)
            col = np.round((guess - across[0]) / (across[1] - across[0])).astype(int)
            reach = int(SEAM_SNAP_M / step)
            found = np.zeros(len(rows))
            for i, (r, c) in enumerate(zip(rows, col)):
                part = a[r, max(c - reach - 4, 0):c + reach + 5]
                if len(part) < 2 * reach + 9:
                    continue
                m4 = np.lib.stride_tricks.sliding_window_view(part, 4).mean(1)
                jump = np.nan_to_num(np.abs(m4[4:] - m4[:-4]) / (m4[4:] + m4[:-4]))   # steps between two 4s
                if jump.max() > 0:
                    found[i] = across[c - reach + int(jump.argmax())] - (across[1] - across[0]) / 2 - guess[i]
            off = np.array([np.median(found[max(i - 15, 0):i + 16]) for i in range(len(rows))])
            order = np.argsort(where[rows])
            out.append((north_south, where[rows][order], (guess + off)[order]))
    return out


def drop_seams(v, have, width_m, seams):
    """v with the brightness steps across the seams removed (up to one overall factor): the differences between
    neighbours of log v, set to zero across a seam, integrated again (least squares: a Poisson equation)."""
    from scipy.fft import dctn, idctn      # only this part needs SciPy
    size = v.shape[0]
    step = width_m / size
    log = np.log(np.where(have, v, 1.0) + 0.01 * float(np.mean(v[have])))
    gx, gy = np.diff(log, axis=1), np.diff(log, axis=0)
    gx[~(have[:, 1:] & have[:, :-1])] = 0
    gy[~(have[1:] & have[:-1])] = 0
    centres = (np.arange(size) + 0.5) * step - width_m / 2
    band = max(1, round(SEAM_CUT_M / step))
    for north_south, at, pos in seams:
        where = -centres if north_south else centres                  # rows run north to south
        for i in np.nonzero((where >= at[0]) & (where <= at[-1]))[0]:
            p = np.interp(where[i], at, pos)
            c = int(((p if north_south else -p) + width_m / 2) / step)
            lo, hi = max(c - band, 0), max(c + band + 1, 0)
            if north_south:
                gx[i, lo:hi] = 0
            else:
                gy[lo:hi, i] = 0
    div = np.zeros((size, size), np.float32)
    div[:, :-1] += gx
    div[:, 1:] -= gx
    div[:-1] += gy
    div[1:] -= gy
    eig = (2 * np.cos(np.pi * np.arange(size) / size) - 2).astype(np.float32)
    den = eig[:, None] + eig[None, :]
    den[0, 0] = 1
    spec = dctn(div, norm="ortho") / den
    spec[0, 0] = 0
    return np.exp(idctn(spec, norm="ortho"))


def compose(sources, gains, width_m, size, seams):
    """One view in the colour map's brightness, plus the list of sources used. `gains` (name -> (a, b), value ->
    a * value + b) is filled the first time a source overlaps what is below it, and reused for every narrower view,
    so neighbouring pictures agree. A margin around the picture is composed too and cut off, so that the blurs see
    the same ground at its edges as in the wider pictures."""
    margin = math.ceil(2 * max(DETAIL_M, FEATHER_M) * size / width_m) + 2
    width_m, size = width_m * (size + 2 * margin) / size, size + 2 * margin
    lat, lon = view_latlon(width_m, size)
    on = np.isfinite(lat)
    lat, lon = np.where(on, lat, 0), np.where(on, lon, 0)
    out, used = np.zeros((size, size), np.float32), []
    step = width_m / size
    for name, src in sources:
        v = src.sample(lat, lon, step)
        have = np.isfinite(v) & on
        if have.mean() < 0.01 or (name != "colour" and step > 40 * src.scale):
            continue
        holes = np.zeros_like(have)
        if name == "nac5":
            # In deep shadow the 2 m mosaic has small holes where the 5 m one holds stray bright values: shadow there too.
            from scipy.ndimage import maximum_filter, minimum_filter
            near = dict(sources)["nac2"].sample(lat, lon, step) if "nac2" in dict(sources) else v
            fine = np.isfinite(near)
            k = 2 * round(HOLE_M / step / 2) + 1
            holes = minimum_filter(maximum_filter(fine, k), k) & ~fine & have
            # only where the ground around is dark: the pointed ends of the wider gaps lie on lit ground
            around = box_blur(np.where(fine, near, 0).astype(np.float64), k) / np.maximum(box_blur(fine * 1.0, k), 1e-6)
            holes &= around < SHADOW_DN
            if holes.any():
                v = np.where(holes, np.minimum(v, np.percentile(v[have], 2)), v)
        if name.startswith("nac"):
            # The narrow camera's mosaics are passes of very different brightness (rectangles with hard edges), the
            # wide camera's map is even. So: the tones from what is below, only the detail (the ratio to the local
            # mean, over DETAIL_M on the ground) from here.
            d = max(round(DETAIL_M / step), 2)
            filled = np.where(have, drop_seams(np.nan_to_num(v), have, width_m, seams), 0)
            local = box_blur(box_blur(filled, d), d) / np.maximum(box_blur(box_blur(have * 1.0, d), d), 1e-6)
            base = box_blur(box_blur(out * 1.0, d), d)
            # capped: the deep shadows of the 5 m mosaic hold a few stray bright values, far above their dark surroundings
            new = base * np.minimum(filled / np.maximum(local, 1e-6), np.where(holes, HOLE_SHADE, DETAIL_MAX))
        else:
            if name not in gains:
                if name == "colour":
                    gains[name] = (1.0, 0.0)
                else:
                    a = float(out[have].std() / v[have].std())
                    gains[name] = (a, float(out[have].mean() - a * v[have].mean()))
            a, b = gains[name]
            new = a * np.nan_to_num(v) + b
        # feather into what is below over FEATHER_M of this source's data: the same ground width in every picture
        r = max(round(FEATHER_M / step), 1)
        w = np.clip(box_blur(have.astype(np.float64), r) * 2 - 1, 0, 1).astype(np.float32)
        if name == "colour":
            w = have.astype(np.float32)
        out = np.where(have, out * (1 - w) + new * w, out).astype(np.float32)
        used.append(name)
    return np.clip(out[margin:-margin, margin:-margin], 0, 255), used


def approach_tier(tier):
    """Writes one tier's pictures; returns one report line per picture."""
    size, gains, lines = APPROACH_SIZES[tier], {}, []
    for k, width in enumerate(_approach_widths):
        img, used = compose(_approach_sources, gains, width, size, _approach_seams)
        path = OUT / f"approach/{tier}/approach-{k}.jpg"
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray((img + 0.5).astype(np.uint8), "L").save(
            path, "JPEG", quality=APPROACH_QUALITY[tier], optimize=True, progressive=True)
        lines.append(f"approach: {tier} {k}: {width / 1000:8.1f} km, {width / size:7.1f} m/px, "
                     f"{path.stat().st_size / 1024:4.0f} KB, from {'+'.join(used)}")
    return lines


def build_approach(manifest):
    sources = approach_sources()
    widths = [APPROACH_FIRST_M / APPROACH_RATIO ** k for k in range(APPROACH_N)]
    # the two tiers don't depend on each other: one process each (forked, so they share the loaded sources)
    global _approach_sources, _approach_widths, _approach_seams
    _approach_sources, _approach_widths = sources, widths
    _approach_seams = snap_seams(dict(sources)["nac5"])
    with multiprocessing.get_context("fork").Pool(len(APPROACH_SIZES)) as pool:
        for tier, lines in zip(APPROACH_SIZES, pool.map(approach_tier, APPROACH_SIZES)):
            for k, line in enumerate(lines):
                add_file(manifest, f"approach/{tier}/approach-{k}.jpg", tier, SOURCE_APPROACH, LICENCE_NASA,
                         CREDIT_SVS + "; " + CREDIT_LRO, "lobby")
                print(line)
    manifest["approach"] = {"widthsM": [round(w) for w in widths], "ratio": round(APPROACH_RATIO, 4),
                            "about": "Width on the ground of picture k; straight down over the Apollo 17 lander, north up."}
    PREVIEW.mkdir(parents=True, exist_ok=True)
    sheet = Image.new("L", (4 * 512, 2 * 512))
    for k in range(APPROACH_N):
        sheet.paste(Image.open(OUT / f"approach/full/approach-{k}.jpg").resize((512, 512), Image.LANCZOS),
                    (k % 4 * 512, k // 4 * 512))
    sheet.save(PREVIEW / "approach-contact.jpg", quality=90)


# --- arrival: landing and flag planting (step B4 part 2) -----------------------------------------------------
# Blender renders (tools/space/blender.py -- landing) packed per tier for web/js/space/landing.js. The ground and the
# panorama are textures of the landing shader; the planting frames and the two stills (landscape, upright phone) are
# plain pictures. Screens in the manifest: the stills belong to the lobby, the other two sets are decoded one phase at
# a time ("arrival-landing", "arrival-plant"), so each is checked against the screen limit on its own.

LANDING_RAW = RAW / "blender/landing"
LANDING_SIZES = {   # tier: (ground, panorama, planting frame, still landscape, still upright), widths in px
    "full": (2048, 4096, 960, 1280, 606),
    "lite": (1024, 2048, 640, 960, 454),
}
LANDING_PLANT_TALL = {"full": 454, "lite": 340}   # width of the upright planting pictures
LANDING_LITE = [0, 3, 5, 8, 10, 13, 15, 17, 18, 20, 22, 23]   # the pictures Lite has (landing.js PLANT_LITE)
LANDING_QUALITY = {"near": 87, "sky": 87, "plant": 80, "still": 84}
LANDING_SOURCE = "own work (tools/space/blender.py: ground, lander and flag are our own scene)"
GLOVE_SOURCE = ("own scene (tools/space/blender.py) with the glove of \"Apollo 11 Lunar Extravehicular Gloves\", "
                "https://skfb.ly/6RINF, changed (tools/space/glove_pose.py)")
GLOVE_LICENCE = "CC BY 4.0"
GLOVE_CREDIT = "Glove model: Andriano Milanovic (andriano82), CC BY 4.0"


def landing_picture(name, size, quality, tier, out_name, screen, manifest):
    im = Image.open(LANDING_RAW / f"{name}.png").convert("RGB")
    if im.size != size:
        im = im.resize(size, Image.LANCZOS)
    path = OUT / "landing" / tier / out_name
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, "JPEG", quality=quality, optimize=True, progressive=True, subsampling="4:2:0")
    # the planting pictures hold the CC BY glove; the ground, the sky and the stills (no hand in them) are all ours
    about = ((GLOVE_SOURCE, GLOVE_LICENCE, GLOVE_CREDIT) if name.startswith("plant-")
             else (LANDING_SOURCE, "own work", "Durak Online contributors"))
    add_file(manifest, f"landing/{tier}/{out_name}", tier, *about, screen)


def build_landing(manifest):
    for tier, (ground, sky, plant, still, tall) in LANDING_SIZES.items():
        landing_picture("near", (ground, ground), LANDING_QUALITY["near"], tier, "near.jpg", "arrival-landing", manifest)
        landing_picture("sky", (sky, sky // 8), LANDING_QUALITY["sky"], tier, "sky.jpg", "arrival-landing", manifest)
        frames = LANDING_LITE if tier == "lite" else range(24)
        for k, src in enumerate(frames):
            landing_picture(f"plant-{src}", (plant, plant * 9 // 16), LANDING_QUALITY["plant"], tier,
                            f"plant-{k}.jpg", "arrival-plant", manifest)
            upright = LANDING_PLANT_TALL[tier]
            landing_picture(f"plant-tall-{src}", (upright, upright * 1280 // 606), LANDING_QUALITY["plant"], tier,
                            f"plant-tall-{k}.jpg", "arrival-plant-tall", manifest)
        landing_picture("still", (still, still * 9 // 16), LANDING_QUALITY["still"], tier, "still.jpg", "lobby", manifest)
        landing_picture("still-tall", (tall, tall * 1280 // 606), LANDING_QUALITY["still"], tier, "still-tall.jpg",
                        "lobby", manifest)
    mine = [e for e in manifest["files"] if e["file"].startswith("landing/")]
    for tier in LANDING_SIZES:
        print(f"landing: {tier} {sum(e['bytes'] for e in mine if e['tier'] == tier) / 1e6:.2f} MB in "
              f"{sum(1 for e in mine if e['tier'] == tier)} pictures")


# --- the camp, step B6: the game screen's ground and tabletop ---------------------------------------------------
# The ground is camp.py's "play" render (straight down, high sun, nothing on it), darkened so the page's light text
# reads on it; the page draws the table itself (theme.css), with this seamless dull paint on top.

CAMP_RAW = RAW / "blender/camp"
CAMP_SIZES = {"full": 1920, "lite": 1280}       # the square ground, px
CAMP_GAIN = 0.42                                # on the render's sRGB values, like CSS brightness()
CAMP_QUALITY = 80
TABLE_TILE, TABLE_COLOUR = 256, (30, 35, 33)    # px; dull dark grey-green


def table_tile():
    """Seamless matte paint: noise filtered in Fourier space repeats by construction."""
    gen = np.random.default_rng(6)
    f = np.hypot(np.fft.fftfreq(TABLE_TILE)[:, None], np.fft.fftfreq(TABLE_TILE)[None, :])

    def noise(low, high):
        n = np.fft.ifft2(np.fft.fft2(gen.normal(size=(TABLE_TILE, TABLE_TILE))) * ((f >= low) & (f < high))).real
        return n / n.std()

    shade = 2.2 * noise(0.15, 0.5) + 1.3 * noise(0.008, 0.04)     # grain and faint wear
    return np.clip(np.array(TABLE_COLOUR) + shade[:, :, None], 0, 255).astype(np.uint8)


def build_camp(manifest):
    ground = np.asarray(Image.open(CAMP_RAW / "play.png").convert("RGB"), np.float32) * CAMP_GAIN
    ground = Image.fromarray(np.rint(ground).astype(np.uint8))
    for tier, side in CAMP_SIZES.items():
        name = f"camp/{tier}/ground.jpg"
        (OUT / name).parent.mkdir(parents=True, exist_ok=True)
        ground.resize((side, side), Image.LANCZOS).save(OUT / name, "JPEG", quality=CAMP_QUALITY, optimize=True,
                                                        progressive=True, subsampling="4:2:0")
        add_file(manifest, name, tier, "own work (tools/space/camp.py)", "own work", "Durak Online contributors", "game")
    name = "camp/table.jpg"                     # one small tile for both tiers, so it counts under Lite
    save_jpeg(table_tile(), OUT / name, 85)
    add_file(manifest, name, "lite", "own work (tools/space/build.py)", "own work", "Durak Online contributors", "game")
    for e in manifest["files"]:
        if e["file"].startswith("camp/"):
            print(f"camp: {e['file']} {e['bytes'] / 1e3:.0f} KB")


ARRIVAL_SIZES = {"full": 1920, "lite": 1280}   # the stage's width, px; height 9/16 of it
ARRIVAL_HORIZON = 0.40                         # of the height: above it nothing casts a shadow on anything
ARRIVAL_SPECK = 120                            # render px: smaller patches of faint alpha are noise
ARRIVAL_TABLE_SHADOW = 165                     # of 255: the catcher makes shadows on the table black, the full render not
ARRIVAL_STEP = 8                               # colours of the cut-outs are rounded to this: PNG packs them far better


def clean_layer(path):
    """One transparent render of camp.py's layers without its noise, in two parts: the things themselves, and the
    shadows they cast, as smooth black. Shadow pixels come out of the catcher pure black; nothing lit does."""
    from scipy import ndimage
    rgba = np.array(Image.open(path).convert("RGBA"))
    alpha = rgba[..., 3]
    body = ndimage.binary_opening((alpha > 200) & (rgba[..., :3].max(2) > 8))
    horizon = int(ARRIVAL_HORIZON * len(alpha))
    body[:horizon] |= alpha[:horizon] > 200          # nothing casts shadows up there: black cloth is still cloth
    body = ndimage.binary_fill_holes(ndimage.binary_closing(body, iterations=2))
    patches, _ = ndimage.label(body)
    body &= np.bincount(patches.ravel())[patches] >= ARRIVAL_SPECK       # no lone glints floating above the heads
    edge = ndimage.binary_dilation(body, iterations=2)                    # takes the soft outline with it
    thing = rgba.copy()
    thing[~edge | (alpha == 0)] = 0
    soft = ndimage.median_filter(alpha, 3)
    soft[(soft < 16) | body] = 0
    soft[:int(ARRIVAL_HORIZON * len(soft))] = 0
    patches, _ = ndimage.label(soft > 0)
    soft[np.bincount(patches.ravel())[patches] < ARRIVAL_SPECK] = 0
    shadow = np.zeros_like(rgba)
    shadow[..., 3] = soft
    return Image.fromarray(thing), Image.fromarray(shadow)


def build_arrival(manifest):
    """The arrival view as the page will stack it: the ground, and on transparency flag, table and seats, each cropped
    to what is in it. layout.json says where each belongs, in pixels of the stage of its tier."""
    raw = CAMP_RAW / "arrival"
    layout = {}
    for tier, width in ARRIVAL_SIZES.items():
        size = (width, width * 9 // 16)
        folder = OUT / "arrival" / tier
        folder.mkdir(parents=True, exist_ok=True)
        for old in folder.iterdir():
            old.unlink()
        layout[tier] = {"size": size, "layers": {}}
        Image.open(raw / "bg.png").convert("RGB").resize(size, Image.LANCZOS).save(
            folder / "bg.jpg", "JPEG", quality=CAMP_QUALITY, optimize=True, progressive=True, subsampling="4:2:0")
        names = [("bg.jpg", None)]
        def keep(stem, layer):
            layer = layer.resize(size, Image.LANCZOS)
            box = layer.getchannel("A").getbbox()
            part = layer.crop(box)
            pixels = np.array(part)
            pixels[..., :3] = np.minimum((pixels[..., :3].astype(int) + ARRIVAL_STEP // 2) // ARRIVAL_STEP * ARRIVAL_STEP, 255)
            pixels[pixels[..., 3] == 0] = 0
            part = Image.fromarray(pixels)
            if not pixels[..., :3].any():
                part = part.convert("LA")                       # a shadow: black, only its strength differs
            part.save(folder / f"{stem}.png", "PNG", optimize=True)
            layout[tier]["layers"][stem] = [box[0], box[1], box[2] - box[0], box[3] - box[1]]
            kind = stem.split("-")[0]
            names.append((f"{stem}.png", f"arrival-{kind}" if kind in ("table", "flag") else None))

        table = np.asarray(clean_layer(raw / "table-l.png")[0].getchannel("A")) > 200

        for path in sorted(raw.glob("*.png")):
            if path.stem == "bg":
                continue
            thing, shadow = clean_layer(path)
            if not path.stem.startswith("seat"):                # flag and table lie under every figure: one picture
                keep(path.stem, Image.alpha_composite(shadow, thing))
                continue
            seat, frame = path.stem.split("-")
            if frame == "0":                                    # one picture per seat; other raw renders are ignored
                keep(path.stem, thing)
                pixels = np.array(shadow)
                pixels[..., 3][table] = np.minimum(pixels[..., 3][table], ARRIVAL_TABLE_SHADOW)
                keep(f"{seat}-shadow", Image.fromarray(pixels))
        for name, group in names:
            add_file(manifest, f"arrival/{tier}/{name}", tier, "own work (tools/space/camp.py)", "own work",
                     "Durak Online contributors", "arrival")
            if group:
                manifest["files"][-1]["oneOf"] = group
    text = json.dumps(layout, separators=(",", ":"))
    (OUT / "arrival/layout.json").write_text(text + "\n")
    (RAW / "arrival-layout.js").write_text(f"window.LAYOUT = {text};\n")     # the test page cannot fetch a file
    for tier in ARRIVAL_SIZES:
        total = sum(f.stat().st_size for f in (OUT / "arrival" / tier).iterdir())
        print(f"arrival: {tier} {total / 1e3:.0f} KB")


# B7: the walk's pictures. Ground plates from above (camp.py PLATES: centre and side in metres), the hills through a
# narrower lens, and the binoculars in two hands
WALK_SIZES = {"full": {"near": 1536, "far": 1536, "hills": 2560, "binos": 1920},
              "lite": {"near": 1024, "far": 1024, "hills": 1600, "binos": 1280}}
WALK_PLATES = {"near": (0.0, 6.0, 14.0), "far": (0.0, -3.5, 33.0)}


def build_walk(manifest):
    raw = CAMP_RAW / "walk"
    far = Image.open(raw / "walk-far.png").convert("RGB")
    # the near plate shows only the ground the arrival picture was made from, which starts at the viewer's feet: past
    # its edges the far plate's ground is put underneath, so that the plate is one opaque picture
    near = Image.open(raw / "walk-near.png").convert("RGBA")
    (nx, ny, ns), (fx, fy, fs) = WALK_PLATES["near"], WALK_PLATES["far"]
    per = far.width / fs
    left, top = (nx - ns / 2 - (fx - fs / 2)) * per, ((fy + fs / 2) - (ny + ns / 2)) * per
    under = far.resize(near.size, Image.BICUBIC, box=(left, top, left + ns * per, top + ns * per)).convert("RGBA")
    near = Image.alpha_composite(under, near).convert("RGB")
    plates = {"near": near, "far": far, "hills": Image.open(raw / "hills.png").convert("RGB")}
    binos = Image.open(raw / "binos.png").convert("RGBA")
    for tier, sizes in WALK_SIZES.items():
        folder = OUT / "walk" / tier
        folder.mkdir(parents=True, exist_ok=True)
        for name, picture in plates.items():
            width = sizes[name]
            picture.resize((width, width * picture.height // picture.width), Image.LANCZOS).save(
                folder / f"{name}.jpg", "JPEG", quality=CAMP_QUALITY, optimize=True, progressive=True, subsampling="4:2:0")
        width = sizes["binos"]
        pixels = np.array(binos.resize((width, width * 9 // 16), Image.LANCZOS))
        pixels[..., :3] = np.minimum((pixels[..., :3].astype(int) + 4) // 8 * 8, 255)
        pixels[pixels[..., 3] < 8] = 0
        Image.fromarray(pixels).save(folder / "binos.png", "PNG", optimize=True)
        for name in ("near.jpg", "far.jpg", "hills.jpg", "binos.png"):
            add_file(manifest, f"walk/{tier}/{name}", tier, "own work (tools/space/camp.py)", "own work",
                     "Durak Online contributors", "walk")
        print(f"walk: {tier} {sum(f.stat().st_size for f in folder.iterdir()) / 1e3:.0f} KB")


PARTS = ["moon", "stars", "horizon", "approach", "landing", "camp", "arrival", "walk"]


def main():
    """build.py              everything (new moons, moon, stars, horizon, approach, preview)
    build.py stars horizon  only these parts; the others stay as they are in manifest.json"""
    parts = sys.argv[1:] or PARTS
    if any(p not in PARTS for p in parts):
        sys.exit(f"usage: build.py [{' | '.join(PARTS)} ...]")
    path = OUT / "manifest.json"
    manifest = {"about": "Every picture in this folder: size, tier, screen, source, licence, credit. Files with the "
                         "same oneOf are alternatives: a page shows one at a time. tools/space/build.py",
                "files": []}
    if len(parts) < len(PARTS) and path.exists():
        manifest = json.loads(path.read_text())
        manifest["files"] = [e for e in manifest["files"] if e["file"].split("/")[0] not in parts]
    table = build_new_moons()
    if "moon" in parts:
        build_moon(table, manifest)
    if "stars" in parts:
        build_stars(manifest)
    if "horizon" in parts:
        build_horizon(manifest)
    if "approach" in parts:
        build_approach(manifest)
    if "landing" in parts:
        build_landing(manifest)
    if "camp" in parts:
        build_camp(manifest)
    if "arrival" in parts:
        build_arrival(manifest)
    if "walk" in parts:
        build_walk(manifest)
    path.write_text(json.dumps(manifest, indent=1) + "\n")
    if "moon" in manifest:
        home_preview(manifest)


if __name__ == "__main__":
    main()
