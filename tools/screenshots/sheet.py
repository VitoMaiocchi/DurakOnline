"""Puts frames (or any PNGs) side by side on one sheet, labelled (tools/README.md).

    python3 tools/screenshots/sheet.py <out.jpg> <dir_or_png> [<dir_or_png> ...] [--cols 4] [--width 640]

A directory stands for its PNGs in name order; frames.mjs names them f00100.png = 100 ms, labelled "100 ms".
Several directories (e.g. two versions of an animation) become one row each, labelled with the directory name.
Needs Pillow.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw


def label(path):
    name = path.stem
    return f'{int(name[1:])} ms' if name.startswith('f') and name[1:].isdigit() else name


def main():
    args = sys.argv[1:]
    cols, width = 4, 640
    if '--cols' in args:
        i = args.index('--cols'); cols = int(args[i + 1]); del args[i:i + 2]
    if '--width' in args:
        i = args.index('--width'); width = int(args[i + 1]); del args[i:i + 2]
    if len(args) < 2:
        sys.exit(__doc__)
    out, sources = Path(args[0]), [Path(a) for a in args[1:]]
    rows = []   # (row label or None, [png paths])
    dirs = [s for s in sources if s.is_dir()]
    if len(dirs) > 1:
        rows = [(d.name, sorted(d.glob('*.png'))) for d in dirs]
        cols = max(len(files) for _, files in rows)
    else:
        files = sorted(sources[0].glob('*.png')) if sources[0].is_dir() else sources
        rows = [(None, files[i:i + cols]) for i in range(0, len(files), cols)]
    first = Image.open(rows[0][1][0])
    height = round(first.height * width / first.width)
    head, gap, side = 26, 10, (150 if rows[0][0] else 0)
    sheet = Image.new('RGB', (side + cols * (width + gap), len(rows) * (height + head + gap)), (50, 50, 50))
    draw = ImageDraw.Draw(sheet)
    for r, (name, files) in enumerate(rows):
        y = r * (height + head + gap)
        if name:
            draw.text((8, y + head + height // 2), name, fill=(255, 255, 255))
        for c, path in enumerate(files):
            x = side + c * (width + gap)
            sheet.paste(Image.open(path).convert('RGB').resize((width, height)), (x, y + head))
            draw.text((x + 4, y + 6), label(path), fill=(255, 255, 255))
    sheet.save(out, quality=88)
    print(out)


main()
