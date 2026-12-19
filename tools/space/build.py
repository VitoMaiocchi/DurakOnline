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
             central part resampled to 2000 px. Region, size and exposure are parameters below.
  horizon    web/themes/space/assets/horizon/{full,lite}.png: our own hills-and-trees silhouette (seeded noise,
             no outside source), repeats seamlessly sideways.
  preview    tools/space/raw/preview/home-preview.jpg: stars, a Moon frame and the horizon put together at a
             chosen view angle, to judge sharpness and balance (not shipped).
Needs numpy, Pillow, OpenEXR and ffmpeg.
"""
import json
import math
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
# A5 (Noah, 2026-12-19, test page): brightness on the sRGB values (like CSS brightness()), from x2.0 at new moon down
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
STAR_SRGB_GAIN = 3.14                  # A5 (Noah, test page): then x3.14 on the sRGB values, like CSS brightness()
STAR_QUALITY = {"full": 85, "lite": 82}
SOURCE_STARS = "https://svs.gsfc.nasa.gov/4851 (starmap_2020_64k.exr)"
CREDIT_STARS = (CREDIT_SVS + "; data: Hipparcos, Tycho-2, UCAC3 (USNO), Gaia DR2 (Gaia team/ESA)")

HORIZON_SIZES = {"full": (4096, 512), "lite": (2048, 256)}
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
    brightness Noah chose on the A5 test page is baked in this way, so the pictures look exactly as he saw them."""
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
    lite = resize_linear(lin[m:h - m, m:w - m], (STAR_LITE_PX, STAR_LITE_PX))
    for tier, img in (("full", lin), ("lite", lite)):
        name = f"stars/{tier}.jpg"
        save_jpeg(linear_to_srgb8(img, STAR_SRGB_GAIN), OUT / name, STAR_QUALITY[tier])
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
    """Hills with groups of conifers and a few round trees, drawn at ss x size and scaled down (smooth edges).
    Returns the alpha channel (uint8). Same seed, same shape at every size."""
    rng = np.random.default_rng(HORIZON_SEED)
    W, H = width * ss, height * ss
    ridge = (0.42 + 0.10 * periodic_noise(rng, W, [(2, 0.5), (5, 0.25), (13, 0.1), (31, 0.04)]) / 1.6) * H
    im = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(im)
    d.polygon([(0, H)] + [(x, H - ridge[x]) for x in range(0, W, ss)] + [(W - 1, H - ridge[-1]), (W, H)], fill=255)
    # tree groups: positions as fractions of the width, so every size gets the same trees
    for _ in range(26):
        centre = rng.uniform(0, 1)
        count = int(rng.integers(3, 18))
        for _ in range(count):
            fx = (centre + rng.normal(0, 0.012)) % 1
            base = H - ridge[int(fx * W) % W] + 0.01 * H
            tall = rng.uniform(0.10, 0.30) * H
            conifer = rng.random() < 0.8
            wide = tall * rng.uniform(0.28, 0.4)
            blobs = [(rng.normal(0, 0.35), rng.normal(0, 0.3), rng.uniform(0.5, 0.8)) for _ in range(6)]
            for x in (fx * W - W, fx * W, fx * W + W):  # also one width left and right: the strip repeats
                if conifer:  # a stack of narrowing triangles on a short trunk
                    for i in range(5):
                        t0 = base - tall * i / 5.5
                        w0 = wide * (1 - i / 6)
                        d.polygon([(x - w0 / 2, t0), (x + w0 / 2, t0), (x, t0 - tall * 0.42)], fill=255)
                    d.rectangle([x - wide * 0.04, base - tall * 0.1, x + wide * 0.04, base + 0.02 * H], fill=255)
                else:        # a round tree: overlapping blobs on a trunk
                    r = tall * 0.28
                    d.rectangle([x - r * 0.08, base - tall * 0.5, x + r * 0.08, base + 0.02 * H], fill=255)
                    for bx, by, br in blobs:
                        cx, cy, rr = x + bx * r, base - tall * 0.62 + by * r, br * r
                        d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=255)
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
    hz = Image.open(OUT / "horizon/full.png")
    hz = hz.resize((round(hz.width * W / hz.width * 2), round(hz.height * W / hz.width * 2)), Image.LANCZOS)
    sheet.paste(hz.crop((0, 0, W, hz.height)), (0, H - hz.height), hz.crop((0, 0, W, hz.height)))
    ImageDraw.Draw(sheet).text((10, 8), f"preview, {PREVIEW_FOV:.0f} deg across; Moon {moon_px * 2 * disc['r']:.0f}"
                               f" px; star map stretched {k:.1f}x", fill=(255, 200, 120))
    PREVIEW.mkdir(parents=True, exist_ok=True)
    sheet.save(PREVIEW / "home-preview.jpg", quality=92)
    big = stars.crop((left + W // 2 - 240, top + H // 2 - 135, left + W // 2 + 240, top + H // 2 + 135))
    big.resize((1920, 1080), Image.NEAREST).save(PREVIEW / "stars-zoom.jpg", quality=92)
    print(f"preview: {(PREVIEW / 'home-preview.jpg').relative_to(REPO)} (+ stars-zoom.jpg, 4x zoom of its centre)")


PARTS = ["moon", "stars", "horizon"]


def main():
    """build.py              everything (new moons, moon, stars, horizon, preview)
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
    path.write_text(json.dumps(manifest, indent=1) + "\n")
    if "moon" in manifest:
        home_preview(manifest)


if __name__ == "__main__":
    main()
