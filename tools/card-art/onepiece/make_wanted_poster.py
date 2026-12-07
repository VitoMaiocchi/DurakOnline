"""The empty wanted poster for the Durak end screen (web/themes/onepiece/img/wanted-durak.jpg).

Takes a reference poster (Robin.jpg), erases its name and bounty digits (the paper is rebuilt from the paper
between the letters, plus grain from a clean margin strip), fills the photo frame with paper and prints the
durak_end.png drawing into it in dark brown ink. Writes base-empty.png, base-fit.png and base-big.png (the one
in use) into <out_dir>. Positions are for Robin.jpg (736 x 981). Run with the card-art venv (OpenCV):

  tools/card-art/.venv/bin/python tools/card-art/onepiece/make_wanted_poster.py <out_dir> <Robin.jpg> Client/resources/icons/durak_end.png

Then: save base-big.png as JPG (quality 86) to img/wanted-durak.jpg; the mask (wanted-durak-mask.png) cuts away
the black around the torn paper. A changed picture needs a new file name (browsers keep images for a day).
"""
import cv2, numpy as np, sys
S, SRC, DURAK = sys.argv[1], sys.argv[2], sys.argv[3]
rng = np.random.default_rng(7)
im = cv2.imread(SRC).astype(np.float32)
H, W = im.shape[:2]
clean = im[228:620, 44:76]                         # a clean strip of the margin
grain = clean - cv2.GaussianBlur(clean, (0, 0), 6)

def grain_fill(h, w):
    out = np.zeros((h, w, 3), np.float32)
    for y in range(0, h, 24):
        for x in range(0, w, 24):
            sy = rng.integers(0, clean.shape[0] - 24); sx = rng.integers(0, clean.shape[1] - 24)
            blk = grain[sy:sy + 24, sx:sx + 24]
            if rng.random() < .5: blk = blk[:, ::-1]
            out[y:y + 24, x:x + 24] = blk[:min(24, h - y), :min(24, w - x)]
    return cv2.GaussianBlur(out, (0, 0), 0.6)

def erase(img, x0, y0, x1, y1):
    # paper tone from the paper pixels around and between the letters (masked average keeps the stains)
    m = 40
    reg = img[y0 - m:y1 + m, x0 - m:x1 + m]
    g = cv2.cvtColor(np.clip(reg, 0, 255).astype(np.uint8), cv2.COLOR_BGR2GRAY)
    paper = (cv2.dilate((g < 125).astype(np.uint8), np.ones((9, 9), np.uint8)) == 0).astype(np.float32)
    low = reg.copy()
    for sig in (5, 10, 20, 40):   # fine where there is paper nearby, coarser further inside the letters
        num = cv2.GaussianBlur(reg * paper[..., None], (0, 0), sig)
        den = cv2.GaussianBlur(paper, (0, 0), sig)[..., None]
        est = num / np.maximum(den, 1e-3)
        w = np.clip(den / 0.25, 0, 1)
        low = est * w + (low if sig > 5 else est) * (1 - w) if sig > 5 else est
    fill = low + grain_fill(*reg.shape[:2])
    mask = np.zeros(reg.shape[:2], np.float32); mask[m:-m, m:-m] = 1
    mask = cv2.GaussianBlur(mask, (0, 0), 3)[..., None]
    img[y0 - m:y1 + m, x0 - m:x1 + m] = reg * (1 - mask) + fill * mask

def mottle(h, w):
    n = np.zeros((h, w), np.float32)
    for sig, amp in ((30, 4), (10, 2)):
        z = cv2.GaussianBlur(rng.standard_normal((h, w)).astype(np.float32), (0, 0), sig)
        n += z / z.std() * amp
    return n[..., None] * np.array([0.8, 0.95, 1.0], np.float32)

out = im.copy()
erase(out, 104, 699, 652, 809)      # the name
erase(out, 152, 817, 662, 881)      # the bounty digits (the Berry sign stays)

fx0, fy0, fx1, fy1 = 82, 216, 666, 632   # inside the photo frame
small = cv2.resize(out, (W // 8, H // 8), interpolation=cv2.INTER_AREA)
mask = np.zeros(small.shape[:2], np.uint8); mask[(fy0 - 4) // 8:(fy1 + 4) // 8 + 1, (fx0 - 4) // 8:(fx1 + 4) // 8 + 1] = 255
low = cv2.inpaint(np.clip(small, 0, 255).astype(np.uint8), mask, 9, cv2.INPAINT_TELEA).astype(np.float32)
low = cv2.GaussianBlur(cv2.resize(low, (W, H), interpolation=cv2.INTER_CUBIC), (0, 0), 10)
base = out.copy(); base[fy0:fy1, fx0:fx1] = low[fy0:fy1, fx0:fx1] + grain_fill(fy1 - fy0, fx1 - fx0) + mottle(fy1 - fy0, fx1 - fx0)
cv2.imwrite(f'{S}/base-empty.png', np.clip(base, 0, 255).astype(np.uint8))

d = cv2.imread(DURAK, cv2.IMREAD_GRAYSCALE)[178:1457, 98:1108].astype(np.float32) / 255
ink = np.array([28, 38, 52], np.float32)      # BGR, dark brown
def place(scale_h, dy):
    fh, fw = fy1 - fy0, fx1 - fx0
    h = int(fh * scale_h); w = int(d.shape[1] * h / d.shape[0])
    dd = cv2.resize(d, (w, h), interpolation=cv2.INTER_AREA)
    x = (fw - w) // 2; y = (fh - h) // 2 + dy
    # clip the drawing to the frame
    sy0, sy1 = max(0, -y), min(h, fh - y); sx0, sx1 = max(0, -x), min(w, fw - x)
    res = base.copy(); reg = res[fy0:fy1, fx0:fx1]
    tgt = reg[y + sy0:y + sy1, x + sx0:x + sx1]
    a = (1 - dd[sy0:sy1, sx0:sx1])[..., None]
    reg[y + sy0:y + sy1, x + sx0:x + sx1] = tgt * (1 - a) + np.minimum(tgt, ink) * a
    return res
for name, sc, dy in [('fit', 0.94, 4), ('big', 1.2, 40)]:
    cv2.imwrite(f'{S}/base-{name}.png', np.clip(place(sc, dy), 0, 255).astype(np.uint8))
print('ok')
