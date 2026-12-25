"""Contact sheets of the whole retro space deck: full/deck.png (all 57 cards) and full/deck-small.png (60 px, 32 px and
mixed hands on the table), and the sizes.

    python3 deck_sheet.py           the sheets
    python3 deck_sheet.py --game    copies the 57 cards to the deck the game uses (web/themes/space/cards-retro/)
"""
import random
import shutil
import sys

from PIL import Image

import core

FULL = core.ROOT / 'tools/card-art/space/samples/retro-dark/full'
GAME = core.ROOT / 'web/themes/space/cards-retro'
SUITS = ['spades', 'hearts', 'clubs', 'diamonds']
RANKS = [*core.RANKS, 'trump']


def fit(name, w):
    return Image.open(FULL / f'{name}.jpg').convert('RGB').resize((w, round(w * core.H / core.W)), Image.LANCZOS)


def grid(page, w, top, gap):
    h = round(w * core.H / core.W) + gap
    for row, suit in enumerate(SUITS):
        for i, rank in enumerate(RANKS):
            page.paste(fit(f'{rank}_of_{suit}', w), (gap + i * (w + gap), top + row * h))
    page.paste(fit('back', w), (gap + 14 * (w + gap), top))
    return top + 4 * h


def to_game():
    names = [f'{r}_of_{s}.jpg' for s in SUITS for r in RANKS] + ['back.jpg']
    size = sum((FULL / n).stat().st_size for n in names)
    if size > 2.2 * 1024 * 1024:
        raise SystemExit(f'{size} bytes: over the 2.2 MB limit of a deck')
    GAME.mkdir(parents=True, exist_ok=True)
    for old in GAME.iterdir():
        old.unlink()
    for n in names:
        shutil.copyfile(FULL / n, GAME / n)
    print(f'{len(names)} cards, {size / 1024 / 1024:.2f} MB, copied to {GAME.relative_to(core.ROOT)}')
    print('changed cards: raise ?v= of the "retro" deck in web/themes/space/theme.json (two paths) and of its back in back.css')


def main():
    page = Image.new('RGB', (15 * 132 + 12, 4 * 186 + 12), '#101A16')
    grid(page, 120, 12, 12)
    page.save(FULL / 'deck.png')

    small = Image.new('RGB', (15 * 68 + 8, 786), '#1B2A22')
    y = grid(small, 60, 8, 8)
    y = grid(small, 32, y + 12, 8) + 12
    faces = [f'{r}_of_{s}' for s in SUITS for r in core.RANKS]
    random.Random(4).shuffle(faces)
    courts = [f'{r}_of_{s}' for r in ('jack', 'queen', 'king', 'ace') for s in SUITS]
    for w, x, hand in ((60, 8, faces[:13]), (60, 300, courts), (60, 640, faces[13:26]), (32, 8, faces[26:39]), (32, 300, courts)):
        for i, name in enumerate(hand):
            small.paste(fit(name, w), (x + round(i * w * .27), y if w == 60 else y + 100))
    small.save(FULL / 'deck-small.png')

    names = [f'{r}_of_{s}' for s in SUITS for r in RANKS] + ['back']
    size = {n: (FULL / f'{n}.jpg').stat().st_size for n in names}
    for s in SUITS:
        print(s, round(sum(v for n, v in size.items() if n.endswith(s)) / 14000, 1), 'KB mean')
    print(len(size), 'cards,', sum(size.values()), 'bytes; largest', sorted(size.items(), key=lambda kv: -kv[1])[:3])


if __name__ == '__main__':
    to_game() if '--game' in sys.argv else main()
