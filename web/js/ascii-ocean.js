// A backdrop of the ASCII design (theme.json "effects": { "backdrop": "ocean" }): waves running up a beach, seen
// from above. A JavaScript port of the Python animation by @leo.code.art:
//   Copyright (c) 2026 leo.code.art
//   You may use and modify this code in your projects. Please credit @leo.code.art in posts and commercial work.
// The maths and the colours are the original's. Changed: it fills any screen shape instead of 135 × 160 cells,
// and the random numbers come from our own seeded generator, so the foam's pattern differs in detail.

import { run } from './ascii-scene.js';
import { seeded } from './ascii-backdrop.js';

const { sin, cos, exp, abs, max, min, PI, floor, round } = Math;
const DROPS = 940;

const clip = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
function step(a, b, v) {
  let k = (v - a) / (b - a);
  k = k < 0 ? 0 : k > 1 ? 1 : k;
  return k * k * (3 - 2 * k);
}
const bell = (x) => exp(-x * x);
const mod = (a, n) => ((a % n) + n) % n; // as Python's %
const code = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const pick = (chars, level) => chars[clip(level * chars.length, 0, chars.length - 1) | 0];
const BED = code(" ...'.,.:;+x");
const SPECK = code('+:o*');
const MARKS = code("  .'.-~=:+ix");
const FOAM = code(' .:~+oxO08@');
const THICK = code('oO8@%#*');
const GLASS = code('-=~');
const MOTE = code('.:+*o');
const FILM = code('.:o+');
const SPRAY = code('..:+*o');

/** The random numbers the scene is built from: field (256 × 256, -1..1), 5 per cell, 7 per droplet. */
export function randoms(cells) {
  const r = seeded(218493);
  const fill = (n, lo, hi) => Float32Array.from({ length: n }, () => lo + (hi - lo) * r());
  const field = fill(65536, -1, 1);
  const [seed, grain, glint, lit, frag] = Array.from({ length: 5 }, () => fill(cells, 0, 1));
  const pos = fill(DROPS, -93, 93);
  const emission = fill(DROPS, 0, 1).map((v) => 0.24 + 1.96 * v ** 1.36);
  const life = fill(DROPS, 0.23, 0.63);
  const kicks = fill(DROPS, 6, 32);
  const cross = fill(DROPS, -11, 11);
  const spark = fill(DROPS, 0, 1);
  return { field, seed, grain, glint, lit, frag, pos, emission, life, kicks, cross, spark };
}

/** The scene on a grid of cols × rows cells, `unit` of the original's units wide and 1.5 × unit tall. */
export function create(cols, rows, unit, random = randoms(cols * rows)) {
  const { field, seed, grain, glint, lit, frag, pos, emission, life, kicks, cross, spark } = random;
  const cells = cols * rows;
  const midX = (cols - 1) / 2, midY = (rows - 1) / 2;

  function noise(x, y) {
    x += 512;
    y += 512;
    const i = x | 0, j = y | 0;
    let a = x - i, b = y - j;
    a = a * a * (3 - 2 * a);
    b = b * b * (3 - 2 * b);
    const i0 = i & 255, i1 = (i + 1) & 255, j0 = (j & 255) * 256, j1 = ((j + 1) & 255) * 256;
    return ((1 - a) * field[j0 + i0] + a * field[j0 + i1]) * (1 - b) + ((1 - a) * field[j1 + i0] + a * field[j1 + i1]) * b;
  }

  // what only depends on the place along the shore
  const bevelAt = (s) => 3.8 * sin(0.083 * s + 0.6) + 2.7 * sin(0.141 * s - 1.7) + 2.3 * noise(s / 14, 4.1);
  const phaseAt = (s) => 0.0049 * s + 0.16 * sin(s * 0.056 + 1.7) + 0.033 * sin(s * 0.3);
  const coarseAt = (s) => noise(s / 6, 2.3);

  const still = () => new Float32Array(cells);
  const S = still(), D = still(), bevel = still(), phase = still(), coarse = still();
  const dune = still(), sandshine = still(), fringe = still(), bed = new Uint8Array(cells);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const x = (c - midX) * unit, y = (r - midY) * unit * 1.5;
      const s = 0.607 * x - 0.795 * y, d = 0.795 * x + 0.607 * y;
      S[i] = s;
      D[i] = d;
      bevel[i] = bevelAt(s);
      phase[i] = phaseAt(s);
      coarse[i] = coarseAt(s);
      const ripples = noise(0.064 * s, 0.28 * d + 0.85 * sin(s * 0.093));
      dune[i] = noise(0.046 * s, 0.075 * d) + 0.41 * ripples + 0.2 * noise(s * 0.15, d * 0.58);
      sandshine[i] = 0.39 + 0.42 * grain[i] + 0.18 * dune[i] + 0.13 * lit[i];
      fringe[i] = step(80, 31, d + 4 * dune[i] + 7 * grain[i]) * step(114, 80, abs(s));
      bed[i] = pick(BED, 0.08 + 0.65 * glint[i] + 0.13 * dune[i]);
    }
  }
  const dropPhase = Float32Array.from(pos, phaseAt);
  const dropBevel = Float32Array.from(pos, bevelAt);
  const dropCoarse = Float32Array.from(pos, coarseAt);

  const letters = new Uint8Array(cells);
  const rgb = new Uint8ClampedArray(cells * 3);
  let flow = 0; // the second result of pulse()

  function pulse(t, top, start, span, retreat) {
    const u = (t - start) / span;
    const f = step(-0.25, 0.22, u);
    const up = 1 - max(0, 1 - u) ** 1.72;
    const v = (t - start - span) / retreat;
    flow = f * step(0.23, -0.12, v);
    return -17 + (top + 17) * f * (up - step(0, 1.1, v));
  }

  return function draw(time) {
    const T = mod(time, 14);
    const w = (2 * PI * T) / 14;
    for (let i = 0; i < cells; i++) {
      const s = S[i], d = D[i], g = grain[i];
      // where the water's edge is, and how hard it rushes
      const tp = T + phase[i];
      const a = pulse(mod(tp + 3, 14) - 3, 2, -0.84, 3.02, 3.42);
      const pa = flow;
      const b = pulse(mod(tp + 0.55, 14) - 0.55, 47, 5.62, 3.13, 4.15);
      const rush = max(pa, flow);
      const reach = max(a, b);
      const theta = (2 * PI * tp) / 14;
      const arc = bevel[i] + 2.5 * sin(0.23 * s + 2 * theta) + 1.2 * sin(0.59 * s - 4 * theta);
      const lipNoise = noise(s * 0.83, 3 * sin(theta) + s * 0.09 + reach * 0.14);
      const edge = reach + arc + 1.5 * lipNoise + 1.6 * coarse[i];
      const z = edge - d;

      // the sand: only seen where the water isn't, so only drawn there
      let ch = 32, R = 0, G = 0, B = 0;
      const dry = d - edge;
      if (dry > 0) {
        const high = mod(T - 7.29 + phase[i], 14);
        const low = mod(T - 1.12 + phase[i], 14);
        let wet = step(0.2, 1.19, high) * step(8.4, 1, high) * step(52, 41, d - bevel[i]);
        wet = max(wet, step(7, -1, d - bevel[i]) * step(0.05, 0.84, low) * step(5.6, 1, low));
        wet = max(wet, 0.8 * step(13, 0, dry));
        const light = fringe[i] * sandshine[i] * (0.91 + 0.23 * bell((d - 19) / 23));
        const gain = light * (1 - 0.53 * wet);
        ch = g > 0.93 ? pick(SPECK, lit[i]) : bed[i];
        if (gain < 0.115 || seed[i] > fringe[i]) ch = 32;
        const k = clip(g * 0.85 + 0.25 * dune[i], 0, 1);
        const damp = wet * 0.49;
        R = 129 + (255 - 129) * k;
        G = 62 + (184 - 62) * k;
        B = 34 + (90 - 34) * k;
        R = (R + (189 - R) * damp) * gain * 1.42;
        G = (G + (104 - G) * damp) * gain * 1.42;
        B = (B + (61 - B) * damp) * gain * 1.42;
        const reflected = wet * (0.6 + 0.37 * sin(s * 0.13 - d * 0.33 + 4 * w)) * step(29, 2, dry);
        R += (44 + (111 - 44) * g) * reflected;
        G += (95 + (226 - 95) * g) * reflected;
        B += (138 + (230 - 138) * g) * reflected;
        if (ch === 32) R = G = B = 0;
        else {
          R = clip(R, 0, 255);
          G = clip(G, 0, 255);
          B = clip(B, 0, 255);
        }
      }

      // the sea (z >= 0 below the edge; a little spray flies ahead of it, where -14 < z < 0)
      if (z > -14) {
        const q = s + 0.85 * sin(0.47 * d - 4 * w) + 1.93 * sin(d * 0.21 + 2 * w + s * 0.16);
        const advect = step(-52, -7, d) * 0.74 + 0.12;
        const v = d - advect * edge + 0.065 * d * sin(s * 0.069 + 2 * w);
        const dx = noise(q * 0.124 + 1.12 * cos(2 * w), v * 0.103 + 1.07 * sin(2 * w));
        const dy = noise(q * 0.084 - 1.7 * sin(w), v * 0.137 + 1.2 * cos(w));
        const p = q + dx * 4;
        const r = v + dy * 3.6;
        const eddy = noise(0.25 * p + sin(w), r * 0.27 - cos(2 * w));
        const fines = noise(p * 0.59 + cos(3 * w), r * 0.54 + sin(2 * w));
        const lace = abs(eddy + 0.24 * fines + 0.37 * dx);
        const net = step(0.27, 0.015, lace);

        const swell = d + 0.9 * sin(s * 0.51 - 3 * w) + 2.4 * sin(0.094 * s + 3 * w) + 1.08 * coarse[i];
        const satin = noise(s / 8 + 0.64 * sin(3 * w), swell * 0.55 + 3 * cos(2 * w));
        const streak = sin(0.81 * swell - 16 * w + 2.4 * satin);
        const ray = bell((s + 11 + 13 * sin(0.068 * d + 2 * w)) / 23);
        const offshore = step(-84, -26, d + 7 * dx) * step(122, 88, abs(s));
        const shallow = step(-40, 8, d - bevel[i]);
        const wave = step(0.39, 1, streak) * step(0.04, 0.86, satin + 0.53 * glint[i]);
        let water = 0.16 + 0.26 * shallow + 0.31 * (dy + 0.55) + 0.095 * fines + wave * (0.59 + 0.48 * ray);
        const glints = step(0.31, 0.96, cos(0.36 * swell - 8 * w + dy + dx * 0.83)) * step(-0.56, 0.76, dx + 0.43 * eddy);
        water += glints * (0.49 + 0.38 * ray);
        water *= 0.89 + 0.21 * sin(0.22 * swell - 6 * w + 1.1 * dx);

        let trail = 0, lip = 0, glimmer = 0;
        for (let j = 0; j < 2; j++) {
          const start = j ? 5.62 : -0.84, speed = j ? 19 : 16;
          const age = mod(T + phase[i] - start + 8, 14) - 8;
          const center = -17 + speed * age + bevel[i] * 0.75 + 2.3 * sin(s * 0.15 - 3 * w + j) + 1.5 * coarse[i];
          const dz = center - d + eddy * 1.7 + fines * 0.7;
          const rising = step(-4.2, -1, age) * step(0.76, -0.04, age);
          const wake = step(0.08, -0.2, age) * step(-5, -0.5, age);
          trail += wake * (0.45 * bell((dz + 3) / 7) + 0.31 * bell((dz + 19) / 3.7));
          const bright = step(-1.15, -0.84, age - abs(s + 16) * 0.007);
          lip += rising * bell(dz / (1.8 + 3.2 * bright)) * (0.39 + 1.12 * bright);
          glimmer += step(-0.34, 0.03, age - abs(s + 16) * 0.008) * step(2.44, 0.77, age);
        }

        const arrival = 5.68 + 0.0077 * abs(s + 13) + 0.062 * sin(s * 0.19);
        const flash = step(-0.08, 0.17, T - arrival) * step(2.37, 0.32, T - arrival);
        const energy = (0.26 + 0.74 * rush) * (0.7 + 0.6 * glimmer) + 0.59 * flash;

        const band = bell((z - 1.2) / 2.35);
        const bubbly = step(-0.5, 2, z) * bell((z - 5) / (7 + 9 * rush + 5 * dy));
        const veil = bell((z - 11 - 4 * dx - 2 * dy) / (13 + 6 * rush));
        const pocket = step(0.18, 0.73, lace - 0.28 * fines);
        const tidepool = step(-0.72, 0.34, dy + 0.43 * dx + 0.13 * eddy);
        const cord = bell((z - 17 - 7 * dx - 3 * eddy) / (2 + 1.6 * dy));
        let white = band * (0.71 + 0.43 * energy + 0.22 * g) + bubbly * (0.34 + 0.6 * energy) * (1 - 0.88 * pocket);
        white += veil * (0.35 + 0.42 * energy) * (1.08 * net + 0.48 * eddy + 0.44 * dy);
        white += cord * tidepool * (0.29 + 0.45 * rush) + lip + 0.22 * step(0.86, 1.5, water);
        white *= clip(0.76 + 0.52 * eddy + 0.33 * fines + 0.42 * net + 0.34 * glint[i], 0.12, 1.44);
        white += flash * bell((z - 6) / 11) * (0.59 * net + 0.18 + 0.25 * eddy);
        white = max(0, white);
        let blue = water + 0.86 * trail + bell((z - 5) / 19) * (0.35 + 0.21 * energy) + lip * 0.31;
        blue *= 1 - 0.57 * pocket * veil;
        const power = clip(0.78 * blue + white, 0, 1.17) * offshore;

        let mark = pick(MARKS, 0.03 + 0.56 * blue + 0.23 * lit[i]);
        if (white > 0.21) mark = pick(FOAM, 0.07 + white * 0.61 + 0.24 * lit[i] + 0.11 * fines);
        if (white > 0.87 && frag[i] < 0.51) mark = pick(THICK, glint[i]);
        if (white < 0.11 && streak > 0.37 && blue > 0.48) mark = pick(GLASS, frag[i]);
        if (z < 0 || power < 0.083) mark = 32;
        const spray = step(0, -1, z) * step(-3.4 - 10 * energy, -0.6, z) * (0.14 + 0.38 * energy) * (0.9 + 0.63 * eddy);
        const mote = frag[i] < spray && z < 0;
        if (mote) mark = pick(MOTE, g);

        const film = step(0.05, 1.8, -z) * step(13, 2, -z) * step(0.5, 0.03, rush);
        const fleck = film * step(0.8, 1, g) * step(-0.39, 0.69, dy + 0.35 * eddy);
        const filmy = fleck > 0.18 && !mote;
        if (filmy) mark = pick(FILM, lit[i]);

        if (mark !== 32) {
          ch = mark;
          if (mote) {
            const k = step(-0.01, 0.09, spray - frag[i]);
            R = (37 + (231 - 37) * g) * k;
            G = (141 + (255 - 141) * g) * k;
            B = (187 + (253 - 187) * g) * k;
          } else if (filmy) {
            const k = clip(fleck, 0, 1);
            R = 61 + (167 - 61) * k;
            G = 127 + (236 - 127) * k;
            B = 158 + (255 - 158) * k;
          } else {
            let k = step(0.09, 1.2, 0.16 + 0.21 * dy + blue * 0.74);
            R = 20 + (14 - 20) * k;
            G = 35 + (147 - 35) * k;
            B = 102 + (217 - 102) * k;
            k = step(0.1, 0.66, white + 0.29 * tidepool);
            R += (29 - R) * k;
            G += (231 - G) * k;
            B += (224 - B) * k;
            k = step(0.14, 0.92, flash) * bell((z - 12) / 26) * 0.52;
            R += (117 - R) * k;
            G += (236 - G) * k;
            B += (255 - B) * k;
            k = step(0.36, 1.04, white);
            R += (240 - R) * k;
            G += (253 - G) * k;
            B += (255 - B) * k;
            R = clip(R * power, 0, 255);
            G = clip(G * power, 0, 255);
            B = clip(B * power, 0, 255);
          }
        }
      }
      letters[i] = ch;
      // cut off, not rounded, as the original's bytes are
      rgb[i * 3] = floor(R);
      rgb[i * 3 + 1] = floor(G);
      rgb[i * 3 + 2] = floor(B);
    }

    // droplets thrown up by the two waves
    for (let j = 0; j < 2; j++) {
      const start = j ? 5.62 : -0.84, top = (j ? 47 : 2) + 17, span = j ? 3.13 : 3.02;
      for (let n = 0; n < DROPS; n++) {
        const u = emission[n];
        const a = mod(T - start - u + 3, 14) - 3;
        if (!(a > 0 && a < life[n])) continue;
        const p = pos[n];
        const location = u + dropPhase[n];
        const angle = (2 * PI * (location + start)) / 14;
        const f = step(-0.25, 0.22, location / span);
        const rest = max(0, 1 - location / span);
        const head = -17 + top * f * (1 - rest ** 1.72) + dropBevel[n] + 2.5 * sin(0.23 * p + 2 * angle)
          + 1.2 * sin(0.59 * p - 4 * angle) + 1.6 * dropCoarse[n];
        const speed = (top * 1.72 * max(0, 1 - location / span) ** 0.72) / span;
        const stretch = a / life[n];
        const d = head + a * (speed * 0.8 + kicks[n]) * (1 - 0.36 * stretch);
        const across = p + a * cross[n];
        const c = round((0.607 * across + 0.795 * d) / unit + midX);
        const r = round((-0.795 * across + 0.607 * d - 27 * a * (life[n] - a)) / (1.5 * unit) + midY);
        if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
        const factor = step(0, 0.14, stretch) * step(1, 0.46, stretch);
        const R = (121 + (245 - 121) * spark[n]) * factor;
        const G = (219 + (255 - 219) * spark[n]) * factor;
        const B = (245 + (255 - 245) * spark[n]) * factor;
        const i = r * cols + c;
        if (max(R, G, B) <= max(33, rgb[i * 3 + 1])) continue;
        letters[i] = pick(SPRAY, spark[n]);
        rgb[i * 3] = floor(R);
        rgb[i * 3 + 1] = floor(G);
        rgb[i * 3 + 2] = floor(B);
      }
    }
    return { letters, rgb };
  };
}

export function start() {
  return run({
    fps: 15,
    stillAt: 7,
    halo: 0.3,
    cell(width, height) {
      const w = clip(round(min(width, height) / 100) + 1, 6, 9);
      return [w, w * 1.5];
    },
    // the original shows 135 × 150 of its units; show about as much, whatever the screen's shape
    create: (cols, rows) => create(cols, rows, 142 / Math.sqrt(cols * rows * 1.5)),
  });
}
