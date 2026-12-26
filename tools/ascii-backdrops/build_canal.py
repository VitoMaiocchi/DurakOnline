#!/usr/bin/env python3
"""Makes the files of the ASCII design's "Canal City" backdrop (played by web/js/ascii-canal.js) from
canal_city.py, @leo.code.art's animation (unchanged; its licence is at its top). Too much per-pixel work to compute
live on a phone, so it is rendered once.

    python3 tools/ascii-backdrops/build_canal.py                    renders, then packs
    python3 tools/ascii-backdrops/build_canal.py --save FILE.npz    also keeps the rendered frames
    python3 tools/ascii-backdrops/build_canal.py --from FILE.npz    packs kept frames again (only numpy and Pillow)

Rendering needs numpy, scipy, Pillow, pycairo, fontTools, brotli and a C++ compiler.

Writes into web/themes/ascii/canal/:
  still.js      one picture (and what the player needs to know), loaded with the player: visible at once
  0.png … 5.png the loop in pieces of 3 seconds, fetched one after another; it starts on the still picture
The piece addresses carry a hash of their content (still.js "id"), so a browser never mixes old and new ones; after a
change of the format raise VERSION in web/js/ascii-canal.js.

Packing: of each of the 180 × 156 characters a letter and a colour, both as an index (+ 1) into a list, or 0 where
it is as in the frame before. A piece is a grey PNG used as a plain byte stream (compressed with zlib): all letters,
cell after cell with each cell's frames together (that compresses much better than frame after frame), then the
colours the same way, then a second byte for every colour from 251 up (the list is sorted by use: few are).
"""
import argparse
import base64
import hashlib
import io
import json
import shutil
import struct
import sys
import tempfile
import zlib
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ROWS, COLS = 156, 180
CELLS = ROWS * COLS
RENDER_FPS, SECONDS = 10, 18
STEP = 24     # rendered colours are rounded to it
STILL_AT = 7  # seconds into the original: the still picture, where the loop starts here
PIECE = 3     # seconds in one file
ESCAPE = 251  # from this value a colour takes a second byte
WIDTH = 1024  # of the byte stream's PNG
RAMP = ' .:;/+irxvzoakuwXSZ4A0HKN8%#@MWB'  # canal_city's letters from thin to full

# What can be changed (each one changes how it looks):
FPS = 10          # 10 or 5 frames a second
COLOURS = 250     # 0: every rendered colour (about 1000); else the frames are reduced to this many (at most 250)
BOUNCE = True     # drop changes that are undone in the very next frame (flicker)
COLOUR_STEP = 16  # keep a cell's colour while no channel is further off than this
LETTER_STEP = 1   # keep a cell's letter while it is this close in RAMP


def render():
    """The original's frames: colours [frame, row, column, rgb] and letters [frame, row, column]."""
    from fontTools.ttLib import TTFont

    with tempfile.TemporaryDirectory() as work:
        # the original loads IBM Plex Mono from beside itself: our JetBrains Mono stands in for it
        shutil.copy(HERE / 'canal_city.py', work)
        face = TTFont(ROOT / 'web/fonts/jetbrains-mono-500.woff2')
        face.flavor = None
        for weight in ('Medium', 'Bold'):
            face.save(Path(work) / f'IBMPlexMono-{weight}.ttf')
        sys.path.insert(0, work)
        sys.dont_write_bytecode = True
        import canal_city

        score = canal_city.Score(work)
        colours, letters = [], []
        for n in range(SECONDS * RENDER_FPS):
            cells = score.frame(n * canal_city.FPS // RENDER_FPS)  # letters, then red, green, blue
            colour = cells[1:].T.reshape(ROWS, COLS, 3).astype(int)
            colours.append(np.clip((colour + STEP // 2) // STEP * STEP, 0, 255).astype(np.uint8))
            letters.append(cells[0].reshape(ROWS, COLS).astype(np.uint8))
    return np.array(colours), np.array(letters)


def by_use(values):
    """The different values, most used first, and every value's place in that list."""
    found, place, count = np.unique(values, return_inverse=True, return_counts=True)
    order = np.argsort(-count, kind='stable')
    rank = np.empty_like(order)
    rank[order] = np.arange(len(order))
    return found[order], rank[place.reshape(values.shape)]


def reduce_colours(colour, palette, k):
    """k-means over the palette, weighted by use: the reduced palette and every cell's place in it."""
    points = palette.astype(float)
    weight = np.bincount(colour.ravel(), minlength=len(palette)).astype(float)
    centres = [points[0]]
    far = ((points - centres[0]) ** 2).sum(1)
    for _ in range(k - 1):
        j = np.argmax(far * np.sqrt(weight))
        centres.append(points[j])
        far = np.minimum(far, ((points - points[j]) ** 2).sum(1))
    centres = np.array(centres)
    for _ in range(25):
        near = ((points[:, None] - centres[None]) ** 2).sum(2).argmin(1)
        for i in range(k):
            if (near == i).any():
                centres[i] = np.average(points[near == i], axis=0, weights=weight[near == i])
    near = ((points[:, None] - centres[None]) ** 2).sum(2).argmin(1)
    used, colour = by_use(near[colour])
    return np.round(centres[used]).astype(np.uint8), colour


def steady(colour, letters, palette, bounce, colour_step, letter_step):
    """Lossy: leaves out small changes, always measured against what is on show (so errors never add up)."""
    colour, letters = colour.copy(), letters.copy()
    if bounce:
        for t in range(1, len(colour) - 1):
            for x in (colour, letters):
                undone = (x[t - 1] == x[t + 1]) & (x[t] != x[t - 1])
                x[t][undone] = x[t - 1][undone]
    place = np.full(128, -100)
    place[[ord(ch) for ch in RAMP]] = np.arange(len(RAMP))
    rgb = palette.astype(int)
    for t in range(1, len(colour)):
        if colour_step:
            keep = np.abs(rgb[colour[t]] - rgb[colour[t - 1]]).max(-1) <= colour_step
            colour[t][keep] = colour[t - 1][keep]
        if letter_step:
            a, b = place[letters[t]], place[letters[t - 1]]
            keep = (np.abs(a - b) <= letter_step) & (a >= 0) & (b >= 0)
            letters[t][keep] = letters[t - 1][keep]
    return colour, letters


def changes(x):
    """[frame, cell] places in a list → place + 1 where it differs from the frame before, else 0 (first: all)."""
    out = x + 1
    out[1:][x[1:] == x[:-1]] = 0
    return out


def png(stream):
    """A grey PNG whose pixels are the bytes of stream (padded with zeros), rows unfiltered."""
    height = -(-len(stream) // WIDTH)
    pixels = np.zeros((height, WIDTH + 1), np.uint8)  # each row starts with its filter: 0, none
    pixels[:, 1:].flat[:len(stream)] = stream
    squeeze = zlib.compressobj(9, zlib.DEFLATED, 15, 9)
    data = squeeze.compress(pixels.tobytes()) + squeeze.flush()

    def chunk(kind, body):
        return struct.pack('>I', len(body)) + kind + body + struct.pack('>I', zlib.crc32(kind + body))

    head = struct.pack('>IIBBBBB', WIDTH, height, 8, 0, 0, 0, 0)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', head) + chunk(b'IDAT', data) + chunk(b'IEND', b'')


def piece(letters, colour):
    """[frame, cell] changes of letters and colours → the PNG of one piece."""
    letters, colour = letters.T.ravel(), colour.T.ravel()
    high = colour >= ESCAPE
    first = np.where(high, ESCAPE + ((colour - ESCAPE) >> 8), colour)
    second = (colour[high] - ESCAPE) & 255
    return png(np.concatenate([letters, first, second]).astype(np.uint8))


def pack(colours, letters, out, fps=FPS, k=COLOURS, bounce=BOUNCE, colour_step=COLOUR_STEP, letter_step=LETTER_STEP):
    assert RENDER_FPS % fps == 0 and (not k or k < ESCAPE)
    order = (STILL_AT * RENDER_FPS + np.arange(0, len(letters), RENDER_FPS // fps)) % len(letters)
    colours, letters = colours[order], letters[order].copy()
    key = (colours[..., 0].astype(int) << 16) | (colours[..., 1].astype(int) << 8) | colours[..., 2]
    values, colour = by_use(key)
    palette = np.stack([values >> 16, values >> 8 & 255, values & 255], 1).astype(np.uint8)
    if k:
        palette, colour = reduce_colours(colour, palette, k)
    if bounce or colour_step or letter_step:
        colour, letters = steady(colour, letters, palette, bounce, colour_step, letter_step)
    alphabet, letter = by_use(letters)
    assert len(alphabet) < 255 and len(palette) < ESCAPE + 256 * (256 - ESCAPE)
    colour, letter = colour.reshape(len(order), CELLS), letter.reshape(len(order), CELLS)

    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob('*.png'):
        old.unlink()
    moved_letter, moved_colour = changes(letter), changes(colour)
    per = PIECE * fps
    hashed = hashlib.sha256(palette.tobytes() + alphabet.tobytes())
    for n in range(len(order) // per):
        part = slice(n * per, (n + 1) * per)
        data = piece(moved_letter[part], moved_colour[part])
        (out / f'{n}.png').write_bytes(data)
        hashed.update(data)
    still = piece(changes(letter[:1]), changes(colour[:1]))
    info = dict(id=hashed.hexdigest()[:8], fps=fps, frames=len(order), perPiece=per,
                letters=''.join(chr(c) for c in alphabet),
                palette=base64.b64encode(palette.tobytes()).decode(),
                picture='data:image/png;base64,' + base64.b64encode(still).decode())
    (out / 'still.js').write_text(
        '// Made by tools/ascii-backdrops/build_canal.py from the animation by @leo.code.art:\n'
        '//   Copyright (c) 2026 leo.code.art\n'
        '//   You may use and modify this code in your projects. Please credit @leo.code.art in posts and commercial work.\n'
        f'export default {json.dumps(info)};\n')
    size = sum(f.stat().st_size for f in out.iterdir())
    print(f'{size / 2**20:.2f} MiB in {out}: {len(order)} frames, {len(palette)} colours')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--from', dest='source', help='pack frames kept with --save instead of rendering')
    ap.add_argument('--save', help='keep the rendered frames in this .npz file')
    ap.add_argument('--out', default=ROOT / 'web/themes/ascii/canal', type=Path)
    ap.add_argument('--fps', type=int, default=FPS)
    ap.add_argument('--colours', type=int, default=COLOURS)
    ap.add_argument('--bounce', action='store_true', default=BOUNCE)
    ap.add_argument('--colour-step', type=int, default=COLOUR_STEP)
    ap.add_argument('--letter-step', type=int, default=LETTER_STEP)
    a = ap.parse_args()
    if a.source:
        frames = np.load(a.source)
        colours, letters = frames['colours'], frames['letters']
    else:
        colours, letters = render()
    if a.save:
        np.savez_compressed(a.save, colours=colours, letters=letters)
    pack(colours, letters, a.out, a.fps, a.colours, a.bounce, a.colour_step, a.letter_step)
