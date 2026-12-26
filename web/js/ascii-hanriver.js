// A backdrop of the ASCII design (theme.json "effects": { "backdrop": "hanriver" }): sunset over the Han river, a
// tower on the hill, the city and a bridge behind the water, willows and grass in front. A JavaScript port of the
// Python animation by @leo.code.art:
//   Copyright (c) 2026 leo.code.art
//   You may use and modify this code in your projects. Please credit @leo.code.art in posts and commercial work.
// The maths and the colours are the original's. Changed: the picture is laid out for any screen shape (the original
// is 180 × 120 cells), and the random numbers come from our own seeded generator, so details differ.

import { run } from './ascii-scene.js';
import { seeded } from './ascii-backdrop.js';

const { sin, cos, exp, abs, max, min, PI, floor, round, ceil, hypot, sqrt, log, log1p } = Math;
const TAU = 2 * PI;

const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (v) => { const k = sat(v); return k * k * (3 - 2 * k); };
const mod = (a, n) => ((a % n) + n) % n;
const code = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const ramp = (chars, v) => chars[(sat(v) * (chars.length - 0.001)) | 0];
const hex = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
const palette = (s) => s.split(' ').map(hex);
// the colour at v (0..1) along a palette, written into out
function tint(colours, v, out) {
  const g = sat(v) * (colours.length - 1);
  const i = min(g | 0, colours.length - 2);
  for (let k = 0; k < 3; k++) out[k] = colours[i][k] + (colours[i + 1][k] - colours[i][k]) * (g - i);
  return out;
}

const SKY_CHARS = code('  ...:;~+ox%XW8@');
const CORE_CHARS = code('M88@@');
const LAND_CHARS = code('~rx+=;:.');
const WATER_CHARS = code('   ..,:~-~=++oX');
const LIT_CHARS = code('~==+xooO8MW@@');
const SKY_TINT = palette('091621 284459 63869b a9b9ba d79965 f6d99f fff6d5');
const SUN_TINT = palette('efbc72 ffedc2 ffffeb');
const SLATE = palette('061526 112c43 274d6b 557f9b 8eafc1 bedeeb');
const VEIL = palette('161e27 493f3c 866f57 b99a70 fce4b6');
const SPARK = palette('b67b42 eeb05d ffda93 fff7dc ffffff');
const TOWER = ['  +  ', '  !  ', '  |  ', '  i  ', ' .|. ', '/===\\', '[###]', ' \\=/ ', '  H  ', '  H  ', '  H  ', ' /H\\ ', '/MMM\\'];
const WILLOWS = [
  [-10, 9, 59], [1, 14, 38], [8, 1, 46], [11, 19, 63], [16, 9, 56], [24, 7, 33], [23, 20, 45], [30, 20, 48], [39, 18, 31],
  [43, 8, 25], [51, 19, 36], [62, 11, 22], [70, 13, 12], [158, 21, 17], [174, -5, 28], [182, -6, 36],
];
const REEDS = [[2, 16, 17], [17, 10, 10], [30, 11, 7], [44, 6, 8], [61, 6, 5], [79, 4, 8], [121, 5, 5], [155, 7, 7], [173, 10, 12]];

// brighter midtones: how each of red, green and blue is lifted in the sky, on the water and in warm (golden) places
const LEVELS = [0, 12, 26, 48, 76, 106, 145, 184, 220, 240, 255];
function curves(rows) {
  return rows.map((points) => Float32Array.from({ length: 256 }, (_, v) => {
    let i = 1;
    while (v > LEVELS[i]) i++;
    return points[i - 1] + ((points[i] - points[i - 1]) * (v - LEVELS[i - 1])) / (LEVELS[i] - LEVELS[i - 1]);
  }));
}
const SKY = curves([
  [0, 16, 40, 84, 127, 165, 205, 234, 248, 253, 255],
  [0, 14, 37, 79, 123, 159, 194, 227, 246, 252, 255],
  [0, 13, 33, 74, 118, 158, 192, 220, 242, 251, 255],
]);
const WATER = curves([
  [0, 14, 37, 76, 116, 151, 194, 225, 244, 251, 255],
  [0, 17, 45, 89, 130, 172, 208, 231, 245, 251, 255],
  [0, 16, 41, 84, 132, 175, 213, 236, 248, 253, 255],
]);
const GOLD = curves([
  [0, 14, 42, 90, 148, 190, 224, 244, 251, 254, 255],
  [0, 14, 35, 72, 109, 147, 183, 217, 242, 251, 255],
  [0, 13, 30, 58, 91, 128, 171, 211, 238, 249, 255],
]);

const breeze = (phase, x, h) => 0.93 * sin(phase * 2 - 0.022 * x - 0.7 * h)
  + 0.39 * sin(3 * phase - 0.036 * x - 1.14 * h) + 0.25 * sin(5 * phase - 0.089 * x - 0.73 * h);

function normals(random, n) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const r = sqrt(-2 * log(1 - random())), a = TAU * random();
    out[i] = r * cos(a);
    if (i + 1 < n) out[i + 1] = r * sin(a);
  }
  return out;
}

// a gaussian blur, one direction after the other, mirrored at the edges. Each line is first laid out with its
// mirrored ends, so that the long sum runs over it without looking for the edge (this is where the time goes).
function blurPass(out, sigma, n, lines, step, lineStep, first = 0, end = lines) {
  const radius = floor(4 * sigma + 0.5);
  if (!radius) return;
  const size = 2 * radius + 1;
  const kernel = Float32Array.from({ length: size }, (_, i) => exp(-0.5 * ((i - radius) / sigma) ** 2));
  let total = 0;
  for (let k = 0; k < size; k++) total += kernel[k];
  const from = Int32Array.from({ length: n + 2 * radius }, (_, i) => {
    const j = mod(i - radius, 2 * n);
    return j >= n ? 2 * n - 1 - j : j;
  });
  const line = new Float32Array(n + 2 * radius);
  for (let l = first; l < end; l++) {
    const base = l * lineStep;
    for (let i = 0; i < line.length; i++) line[i] = out[base + from[i] * step];
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = 0; k < size; k++) sum += line[i + k] * kernel[k];
      out[base + i * step] = sum / total;
    }
  }
}
function blur(data, rows, cols, sy, sx) {
  const out = Float32Array.from(data);
  blurPass(out, sy, rows, cols, cols, 1);
  blurPass(out, sx, cols, rows, 1, cols);
  return out;
}

function standardize(data) {
  let mean = 0, square = 0;
  for (const v of data) mean += v;
  mean /= data.length;
  for (const v of data) square += (v - mean) ** 2;
  const spread = sqrt(square / data.length);
  return data.map((v) => (v - mean) / spread);
}

// the water's five noise pictures (a pair each), made once: the same for every screen size
const FIELD_ROWS = 234, FIELD_COLS = 290;
let fields = null;
function* makeFields() {
  const random = seeded(416);
  const all = [];
  for (const [length, width, cycles] of [[18, 2.7, 1], [10, 1.01, 2], [5, 0.62, 3], [2.05, 0.42, 5], [1.08, 0.21, 7]]) {
    const pair = [];
    for (let n = 0; n < 2; n++) {
      const field = normals(random, FIELD_ROWS * FIELD_COLS);
      yield;
      blurPass(field, width * 2, FIELD_ROWS, FIELD_COLS, FIELD_COLS, 1);
      yield;
      // the long kernels of this direction take the longest: some rows at a time
      for (let r = 0; r < FIELD_ROWS; r += 40) {
        blurPass(field, length, FIELD_COLS, FIELD_ROWS, 1, FIELD_COLS, r, min(r + 40, FIELD_ROWS));
        yield;
      }
      pair.push(field);
    }
    all.push({ pair, cycles });
  }
  return all;
}
const making = makeFields();
function seaFields() {
  while (!fields) { const next = making.next(); if (next.done) fields = next.value; }
  return fields;
}
// the same in pieces, the page answering in between
export function prepare() {
  return new Promise((done) => {
    const piece = () => {
      const until = performance.now() + 12;
      while (!fields && performance.now() < until) { const next = making.next(); if (next.done) fields = next.value; }
      if (fields) done(); else setTimeout(piece);
    };
    piece();
  });
}

// the water's seven wave layers on `cols` × `deep` cells: a cosine and a sine part and how many turns per loop
function spectrum(cols, deep) {
  const random = seeded(417);
  const cells = cols * deep;
  const layers = seaFields().map(({ pair, cycles }) => {
    const parts = pair.map((field) => {
      const out = new Float32Array(cells);
      for (let r = 0; r < deep; r++) {
        const u = r / (deep - 1), z = 61 * log1p(r / 28), scale = 1.24 - 0.47 * u;
        for (let c = 0; c < cols; c++) {
          const x = c - cols / 2 + 90; // the original's x, from the middle of the screen
          const bends = sin(0.074 * x + 0.116 * z) * 0.46 + 0.32 * sin(0.18 * x - 0.31 * z);
          const fy = mod(17 + 2 * (z + bends * 0.46), FIELD_ROWS - 1), fx = mod(145 + (x - 90) * scale, FIELD_COLS - 1);
          const i = fx | 0, j = fy | 0, a = fx - i, b = fy - j, k = j * FIELD_COLS + i;
          out[r * cols + c] = (field[k] * (1 - a) + field[k + 1] * a) * (1 - b)
            + (field[k + FIELD_COLS] * (1 - a) + field[k + FIELD_COLS + 1] * a) * b;
        }
      }
      return standardize(out);
    });
    return { ca: parts[0], sa: parts[1], cycles };
  });
  for (const cycles of [3, 6]) {
    const [ca, sa] = [0, 1].map(() => standardize(blur(normals(random, cells), deep, cols, 0.19, cycles === 3 ? 3.8 : 1.28)));
    layers.push({ ca, sa, cycles });
  }
  return layers;
}

/** The scene on a grid of cols × rows cells. */
export function create(cols, rows) {
  const cells = cols * rows;
  const H = max(30, round((rows * 35) / 120)); // the far shore
  const deep = rows - H;
  const wide = min(1, cols / 180), tall = min(1, rows / 120); // smaller screens: everything nearer together
  // the original's sun is at 102 of 180; on wide screens it stands further right, clear of the menu in the middle
  const sun = round(cols * (cols > rows * 2 ? 0.72 : 102 / 180));
  const towerX = min(cols - 6, round((cols * 147) / 180));
  // a place in the original's 180 columns: the left half stays at the left edge, the right half at the right
  const place = (x) => (x < 90 ? x * wide : cols - (180 - x) * wide);
  const random = seeded(339);
  const grain = Float32Array.from({ length: cells }, random);

  const letters = new Uint8Array(cells);
  const rgb = new Uint8ClampedArray(cells * 3);
  const rgbf = new Float32Array(cells * 3);
  const colour = [0, 0, 0], other = [0, 0, 0];
  const set = (i, ch, r, g, b) => {
    letters[i] = ch;
    rgbf[i * 3] = r;
    rgbf[i * 3 + 1] = g;
    rgbf[i * 3 + 2] = b;
  };
  // the tower, the city and the bridge never move: put together once, then only copied
  const fixed = new Uint8Array(H * cols);
  const fixedRgb = new Float32Array(H * cols * 3);
  const put = (x, y, text, colourHex) => {
    const [r, g, b] = hex(colourHex);
    for (let u = 0; u < text.length; u++) {
      const c = x + u;
      if (c >= 0 && c < cols && y >= 0 && y < H && text[u] !== ' ') {
        fixed[y * cols + c] = text.charCodeAt(u);
        fixedRgb.set([r, g, b], (y * cols + c) * 3);
      }
    }
  };

  // the city: the same houses and lit windows every time
  const houses = [];
  const r110 = seeded(110);
  const between = (lo, hi) => lo + floor(r110() * (hi - lo));
  for (let i = -1; i < cols;) {
    const x = (i * 180) / cols;
    const top = between(x < 73 || x > 124 ? 24 : 28, 33) - 35 + H;
    const w = between(2, 7);
    for (let y = top; y < H; y++) {
      houses.push([i, y, '|' + 'H'.repeat(w - 1), '0a182d']);
      for (let k = 1; k < w; k++) {
        if (r110() < 0.2) houses.push([i + k, y, '+', ['e48b4c', 'ffe39b', '75baff'][between(0, 3)]]);
      }
    }
    i += w + between(0, 2);
  }

  TOWER.forEach((line, j) => {
    const text = line.trim();
    const pad = 5 - text.length;
    put(towerX + floor(pad / 2), H - 26 + j, text, j < 2 ? ['ff6047', 'ffb26a'][j % 2] : '122333');
  });
  put(towerX, H - 20, '-:::=', 'ffd184');
  for (const [x, y, text, c] of houses) put(x, y, text, c);
  for (let x = 0; x < cols; x++) { // the bridge
    const q = mod(x - 7, 29);
    put(x, H - 3, '_', x % 7 ? '9c7963' : 'ffe8a6');
    put(x, H - 2, '=', '102039');
    put(x, H - 1, q < 3 ? 'H' : '-', q < 3 ? '213049' : '458ba1');
  }

  // where the hills begin in each column
  const hills = Float64Array.from({ length: cols }, (_, x) => {
    const xo = (x * 180) / cols;
    return ((26.7 - 7.2 * exp(-(((xo - 149) / 19) ** 2)) - 5 * exp(-(((xo - 37) / 23) ** 2))
      + 0.6 * sin(x * 0.26) + 0.22 * sin(x * 0.63)) - 35) + H;
  });
  // the three slow waves of the sky: each cell's part of their angles, as sine and cosine
  const silks = new Float64Array(H * cols * 6);
  for (let y = 0; y < H; y++) {
    const yo = (y * 35) / H;
    for (let x = 0; x < cols; x++) {
      const p = 0.235 * x + yo * 1.7, q = 0.081 * x + 2.2 * yo, r = 0.17 * x + 5 * yo;
      silks.set([sin(p), cos(p), sin(q), cos(q), sin(r), cos(r)], (y * cols + x) * 6);
    }
  }

  function sky(t) {
    const a = (t * TAU) / 16;
    const sy = ((16.6 - 0.22 * sin(a)) * H) / 35;
    const s1 = sin(a), c1 = cos(a), s2 = sin(2 * a), c2 = cos(2 * a);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (fixed[i]) { // behind the tower, a house or the bridge
          set(i, fixed[i], fixedRgb[i * 3], fixedRgb[i * 3 + 1], fixedRgb[i * 3 + 2]);
          continue;
        }
        const dx = x - sun, dy = (y - sy) * 1.66;
        const d = sqrt(dx * dx + dy * dy);
        const g = grain[i];
        if (y >= hills[x]) {
          const k = exp(-d / 19);
          set(i, ramp(LAND_CHARS, g), 36 + (212 - 36) * k, 76 + (128 - 76) * k, 117 + (84 - 117) * k);
          continue;
        }
        let ch, c;
        const j = i * 6;
        let wash = 0.12 + (0.42 * y) / H + 0.4 * exp(-d / 32) + 0.09 * g;
        const silk = silks[j] * c1 - silks[j + 1] * s1 + (silks[j + 2] * c2 - silks[j + 3] * s2)
          + 0.7 * (silks[j + 4] * c1 - silks[j + 5] * s1);
        wash += 0.04 * silk + 0.24 * exp(-d / 9);
        if (d < 9.2) {
          ch = ramp(CORE_CHARS, g);
          c = tint(SUN_TINT, (sy + 7 - y) / 10, colour);
        } else {
          ch = ramp(SKY_CHARS, wash * 0.95 + 0.12 * g);
          c = tint(SKY_TINT, wash, colour);
        }
        set(i, ch, c[0], c[1], c[2]);
      }
    }
    for (let i = 0; i < H * cols; i++) {
      if (letters[i] === 32) rgbf[i * 3] = rgbf[i * 3 + 1] = rgbf[i * 3 + 2] = 0;
      else {
        rgbf[i * 3] *= 0.91;
        rgbf[i * 3 + 1] *= 0.91;
        rgbf[i * 3 + 2] *= 0.91;
      }
    }
  }

  const layers = spectrum(cols, deep);
  const water = deep * cols;
  const value7 = new Float32Array(7);
  const bright = new Float32Array(water), flux = new Float32Array(water), shoulder = new Float32Array(water);
  // a layer's angle is cycles × a + shift: the time's part once per picture, the cell's part once per cell
  const turns = Float64Array.from(layers, (l) => l.cycles);
  const cosT = new Float64Array(7), sinT = new Float64Array(7);
  const cosNow = layers.map((l) => l.ca), sinNow = layers.map((l) => l.sa);
  // the first part of each cell's shift
  const sinS = new Float64Array(water), cosS = new Float64Array(water);
  for (let y = 0; y < deep; y++) {
    for (let x = 0; x < cols; x++) {
      const angle = 0.22 * y - 0.024 * (x - cols / 2 + 90);
      sinS[y * cols + x] = sin(angle);
      cosS[y * cols + x] = cos(angle);
    }
  }

  // the seven layers at one cell, into value7 (a function of its own, like the next one: the browser inlines
  // more that way, which is much faster)
  function waves(i, shift) {
    const cs = cos(shift), ss = sin(shift);
    for (let n = 0; n < 7; n++) {
      value7[n] = 0.707 * (cosNow[n][i] * (cosT[n] * cs - sinT[n] * ss) + sinNow[n][i] * (sinT[n] * cs + cosT[n] * ss));
    }
  }

  // one cell of the water: its letter, colour and how strongly it glitters
  function ripple(x, y, u, shadow, spread, dim, a) {
    const i = y * cols + x;
    const long = value7[0], swale = value7[1], short = value7[2], f0 = value7[3], fine0 = value7[4], cap = value7[5];
    const g = value7[6];
    const moving = 0.53 * sin(y * 1.54 + 0.063 * (x - cols / 2 + 90) + swale * 0.66 - 3 * a + 0.16 * long);
    const facet = 0.62 * f0 + 0.61 * cap + 0.39 * moving;
    const fine = 0.66 * fine0 + 0.61 * g;
    const slope = 0.25 * long + 0.52 * swale + 0.55 * short + 0.35 * facet + 0.6 * moving + 0.41 * cap;

    const offset = x - sun + 2.3 * long + 1.8 * slope + 2.45 * facet;
    const path = exp(-((offset / spread) ** 2));
    const fringe = exp(-abs(offset) / (20 + 11 * u));
    const value = 0.48 + 0.157 * slope + 0.035 * long + 0.027 * fine + dim - shadow;
    const slate = tint(SLATE, value, colour);
    const veil = tint(VEIL, value, other);
    const k = sat(0.54 * fringe + 0.46 * path);
    set((y + H) * cols + x, ramp(WATER_CHARS, value + 0.041 * facet),
      slate[0] + (veil[0] - slate[0]) * k, slate[1] + (veil[1] - slate[1]) * k, slate[2] + (veil[2] - slate[2]) * k);

    const surface = 0.42 + 0.235 * slope + 0.31 * facet + 0.24 * fine + 0.045 * long;
    const glint = sat((0.29 * slope + 0.56 * facet + 0.75 * fine - 0.66) * 1.38) ** 2;
    const sparks = glint === 0 ? 0 : fringe ** 1.6 * glint;
    const micro = sat((0.64 * fine + 0.52 * facet + 0.27 * slope - 1.18) * 2.12) ** 2;
    flux[i] = (path * 0.87 + 0.21 * fringe) * max(0, surface) + 0.72 * sparks + micro * fringe * 1.35;
    bright[i] = sat(flux[i] - 0.52);
  }

  function river(t) {
    const a = (t * TAU) / 16;
    for (let n = 0; n < 7; n++) {
      cosT[n] = cos(turns[n] * a);
      sinT[n] = sin(turns[n] * a);
    }
    const sa = sin(a), ca = cos(a);
    for (let y = 0; y < deep; y++) {
      const u = y / (deep - 1);
      const shadow = exp(-y / 4) * 0.24;
      const spread = 8.05 + 5.8 * u + 3.4 * exp(-y / 7);
      const dim = 0.09 * (1 - u);
      const far = 0.075 * u ** 3;
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        waves(i, 0.31 * (sinS[i] * ca + cosS[i] * sa) + 0.17 * cos(2 * a + 0.085 * (x - cols / 2 + 90)));
        ripple(x, y, u, shadow + far, spread, dim, a);
      }
    }
    shoulder.set(bright);
    blurPass(shoulder, 0.42, deep, cols, cols, 1);
    blurPass(shoulder, 1.46, cols, deep, 1, cols);
    for (let i = 0; i < water; i++) {
      const lit = flux[i] + 0.48 * shoulder[i];
      const at = i + H * cols;
      const k = ease((lit - 0.03) * 2.65);
      if (k > 0) {
        const spark = tint(SPARK, sat((lit - 0.12) * 1.22), colour);
        for (let j = 0; j < 3; j++) rgbf[at * 3 + j] += (spark[j] - rgbf[at * 3 + j]) * k;
      }
      if (lit > 0.15) letters[at] = ramp(LIT_CHARS, (lit - 0.15) * 1.31);
      if (letters[at] === 32) rgbf[at * 3] = rgbf[at * 3 + 1] = rgbf[at * 3 + 2] = 0;
    }
  }

  // the willow branches: every character with its place at rest and how much it flutters
  const r134 = seeded(134);
  const uniform = (lo, hi) => lo + (hi - lo) * r134();
  const sprays = WILLOWS.map(([x0, run0, h0]) => {
    const x = place(x0), lean = run0 * wide, h = max(8, round(h0 * tall));
    const phi = uniform(0, TAU);
    const knots = [];
    for (let j = -4; j < h; j++) {
      const u = j / h;
      const base = x + lean * (1 - (1 - u) ** 2) + 1.35 * sin(j * 0.2 + phi);
      knots.push([base, j, j > h * 0.8 ? '/' : '|', 0, 0]);
      if (mod(j, 3) !== 0) continue;
      for (const side of [1, -1]) {
        if (r134() < 0.4) continue;
        const span = uniform(2.7, 9.7) * (1 - u * 0.45) * max(0.6, wide);
        const length = 5 + floor(r134() * 8);
        for (let i = 0; i < length; i++) {
          const v = i / length;
          const mid = base + side * span * (v + 0.29 * sin(v * 3));
          const half = sin(v * 3.14) ** 0.65 * uniform(1.05, 1.85);
          for (let k = -floor(half); k <= floor(half); k++) {
            const rim = k === floor(half) && side > 0;
            knots.push([mid + k, j + i, side > 0 ? '\\' : '/', rim, side * v * v]);
          }
        }
      }
    }
    return { h, phi, knots };
  });

  // the same as a list of numbers, with all of each character's sway that does not depend on the time: the sines
  // and cosines of its parts of the angles (the time's parts are made once per picture)
  const EACH = 16;
  const parts = [];
  for (const { h, phi, knots } of sprays) {
    const anchor = knots[0][0];
    for (const [xx, y, k, rim, tip] of knots) {
      if (y < 0 || y >= rows) continue;
      const u = y / h;
      parts.push(xx, y * cols, k.charCodeAt(0), rim ? 1 : 0, tip, max(0, u) ** 1.46);
      for (const angle of [-0.022 * anchor - 0.7 * u, -0.036 * anchor - 1.14 * u, -0.089 * anchor - 0.73 * u, phi - u, phi - 0.11 * y]) {
        parts.push(sin(angle), cos(angle));
      }
    }
  }
  const sway = Float64Array.from(parts);
  const flutters = Float64Array.from({ length: (sway.length / EACH) * 2 }, (_, n) => {
    const angle = -0.15 * (sway[(n >> 1) * EACH + 1] / cols);
    return n & 1 ? cos(angle) : sin(angle);
  });

  function willows(t) {
    const a = (t * TAU) / 16;
    const s2 = sin(2 * a), c2 = cos(2 * a), s3 = sin(3 * a), c3 = cos(3 * a), s5 = sin(5 * a), c5 = cos(5 * a);
    for (let o = 0, n = 0; o < sway.length; o += EACH, n += 2) {
      const gust = 0.93 * (s2 * sway[o + 7] + c2 * sway[o + 6]) + 0.39 * (s3 * sway[o + 9] + c3 * sway[o + 8])
        + 0.25 * (s5 * sway[o + 11] + c5 * sway[o + 10]);
      const bend = sway[o + 5] * (2.25 * gust + 0.87 * (s3 * sway[o + 13] + c3 * sway[o + 12]));
      const tip = sway[o + 4];
      const flutter = tip === 0 ? 0 : tip * (0.68 * (s5 * sway[o + 15] + c5 * sway[o + 14])
        + 0.78 * (s2 * flutters[n + 1] + c2 * flutters[n]));
      const x = round(sway[o] + bend + flutter);
      if (x < 0 || x >= cols) continue;
      if (sway[o + 3]) set(sway[o + 1] + x, sway[o + 2], 44, 65, 72);
      else set(sway[o + 1] + x, sway[o + 2], 3, 8, 15);
    }
  }

  // the grass on the near bank
  const r998 = seeded(998);
  const spanOf = (lo, hi) => lo + (hi - lo) * r998();
  const reeds = [];
  for (const [origin, size0, count] of REEDS) {
    const size = size0 * max(0.6, tall);
    for (let i = 0; i < count; i++) {
      const x = place(origin) + spanOf(-9, 10);
      const length = spanOf(0.45, 1.03) * size;
      reeds.push([x, length, spanOf(-0.97, 1.18) * length, spanOf(-4, 4), spanOf(0, TAU)]);
    }
  }
  const edge = Float32Array.from({ length: cols }, (_, x) => {
    const xo = (x * 180) / cols;
    return rows - 2.6 + 0.049 * xo + 1.6 * sin(0.027 * xo - 1) - 0.00095 * max(xo - 103, 0) ** 2
      + 0.62 * sin(0.19 * x) + 0.44 * grain[x];
  });

  function grasses(t) {
    const phase = (t * TAU) / 16;
    for (let x = 0; x < cols; x++) {
      for (let y = max(0, ceil(edge[x])); y < rows; y++) set(y * cols + x, 32, 0, 0, 0);
    }
    for (const [x0, size, lean, bow, p] of reeds) {
      const base = round(min(rows + 1.5, edge[mod(round(x0), cols)] + 1.7));
      const h = max(3, round(size));
      let last = round(x0);
      for (let j = 0; j <= h; j++) {
        const u = j / h;
        const bend = 1.05 * breeze(phase, x0, u) + 0.45 * sin(phase * 3 + p - 0.94 * u);
        const x = round(x0 + lean * u ** 1.55 + bow * u * (1 - u) * 2 + (bend * u * u * size) / 9);
        const y = base - j;
        const sym = (x > last ? '/' : x < last ? '\\' : '|').charCodeAt(0);
        const light = 0.19 + 0.81 * u * u;
        const [R, G, B] = p < 1.92 ? [166, 137, 99] : [83, 100, 103];
        for (let k = min(x, last); k <= max(x, last); k++) {
          if (k < 0 || k >= cols || y < 0 || y >= rows) continue;
          if (u < 0.59 && k > 0) set(y * cols + k - 1, sym, 8, 12, 15);
          set(y * cols + k, sym, R * light, G * light, B * light);
        }
        last = x;
      }
    }
  }

  return function draw(time) {
    const t = mod(time, 16);
    sky(t);
    river(t);
    willows(t);
    grasses(t);
    for (let i = 0; i < cells; i++) {
      if (letters[i] === 32) { // black: the colours are all 0 there
        rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = 0;
        continue;
      }
      const R = round(rgbf[i * 3]), G = round(rgbf[i * 3 + 1]), B = round(rgbf[i * 3 + 2]);
      const warm = sat((R - B + 16) / 40);
      const curve = i < H * cols ? SKY : WATER;
      for (let k = 0; k < 3; k++) {
        const v = k === 0 ? R : k === 1 ? G : B;
        rgb[i * 3 + k] = curve[k][v] + warm * (GOLD[k][v] - curve[k][v]);
      }
    }
    return { letters, rgb };
  };
}

export function start() {
  return run({
    fps: 12,
    gameFps: 8, // during a game and in a replay: two thirds of the frames (the one scene too costly at its full rate)
    stillAt: 7,
    halo: 0,
    ready: prepare(), // the page stays usable while the water's noise is made
    cell(width, height) {
      const w = max(5, min(8, round(width / 200)));
      return [w, max(round(w * 1.67), ceil((height + 100) / 130))];
    },
    create(cols, rows) {
      let draw = null;
      const none = { letters: new Uint8Array(cols * rows).fill(32), rgb: new Uint8ClampedArray(cols * rows * 3) };
      return (t) => (fields ? (draw ||= create(cols, rows))(t) : none);
    },
  });
}
