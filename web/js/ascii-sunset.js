// The ASCII design's "Winter sunset" backdrop (theme.json "backdrops": "winter-bright"): the sun going down behind
// snowy hills, a big bare tree on the left, a fence along a trodden path that leads to a cottage with warm windows
// and a smoking chimney, clouds drifting and snow falling. Our own picture, drawn in code (gradients, noise,
// recursive branches, simple shapes), never from a picture. Drawn by web/js/ascii-scene.js, like the sea and the
// river.
//
// The sky and everything that stands still are worked out once per size; every frame adds the clouds, the glitter
// on the snow, the windows, the smoke and the flakes.

import { run } from './ascii-scene.js';
import { seeded } from './ascii-backdrop.js';

const { sin, cos, exp, abs, max, min, floor, round, ceil, hypot, atan2, PI } = Math;
const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const step = (a, b, v) => { const k = sat((v - a) / (b - a)); return k * k * (3 - 2 * k); };
const mod = (a, n) => ((a % n) + n) % n;
const code = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const ramp = (chars, v) => chars[(sat(v) * (chars.length - 0.001)) | 0];
const C = (s) => s.charCodeAt(0);
const mix = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
// the colour at v (0..1) along a list of [place, red, green, blue]
function along(stops, v) {
  let i = 1;
  while (i < stops.length - 1 && v > stops[i][0]) i++;
  const [p, ...a] = stops[i - 1], [q, ...b] = stops[i];
  return mix(a, b, sat((v - p) / (q - p)));
}

const SKY_CHARS = code('  ..::-~=+*o%#8@');
const CLOUD_CHARS = code('-~=+*%#8@');
const SUN_CHARS = code('8M@@@');
const SNOW_CHARS = code('  ..,:-~=+*%#8@');
const ROOF_CHARS = code('%#8@');
const BARK_CHARS = code('#%8#');
const SKY = [
  [0, 34, 20, 96], [0.22, 78, 30, 140], [0.42, 156, 34, 150], [0.62, 236, 50, 118],
  [0.8, 255, 100, 66], [1, 255, 176, 62],
];
const WHITE = [255, 246, 250], GOLD = [255, 196, 78], PINK = [255, 108, 156], EMBER = [255, 128, 44];

// a random number from 0 to 1 for two whole numbers, always the same one
function hash(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// smooth random hills of values from 0 to 1; period: repeats after so many steps in x
function noise(x, y, period = 1 << 30) {
  const xi = floor(x), yi = floor(y);
  let fx = x - xi, fy = y - yi;
  fx *= fx * (3 - 2 * fx);
  fy *= fy * (3 - 2 * fy);
  const x0 = mod(xi, period), x1 = mod(xi + 1, period);
  const a = hash(x0, yi), b = hash(x1, yi), c = hash(x0, yi + 1), d = hash(x1, yi + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
const fbm = (x, y, p = 1 << 30) => 0.55 * noise(x, y, p) + 0.3 * noise(x * 2 + 5, y * 2 + 1.3, p * 2)
  + 0.15 * noise(x * 4 + 9, y * 4 + 7.1, p * 4);

/** The scene on cols × rows cells of cw × ch CSS px, of which the top `view` rows are on screen. */
export function create(cols, rows, cw, ch, view) {
  const cells = cols * rows;
  const V = min(rows, view);
  const width = cols * cw, height = V * ch;
  const portrait = width < height * 0.8;
  const horizon = round(V * (portrait ? 0.5 : 0.57)); // the first row of snow
  // the sun stands left of the middle, clear of the menu and the table; on a phone held upright above the
  // cottage, clear of the tree
  const sunC = cols * (portrait ? 0.47 : 0.285);
  const sunR = max(4, V * (portrait ? 0.062 : 0.115)); // in rows
  const sunY = horizon - V * (portrait ? 0.215 : 0.175);
  const aspect = cw / ch;
  const sunDist = (c, r) => hypot((c - sunC) * aspect, r - sunY);

  const letters = new Uint8Array(cells);
  const rgb = new Uint8ClampedArray(cells * 3);
  const paint = (i, char, colour, light = 1) => {
    letters[i] = char;
    rgb[i * 3] = colour[0] * light;
    rgb[i * 3 + 1] = colour[1] * light;
    rgb[i * 3 + 2] = colour[2] * light;
  };
  const inside = (c, r) => c >= 0 && r >= 0 && c < cols && r < rows;

  // ---- the sky: colour and how full, without the clouds ----
  const skyCells = horizon * cols;
  const skyColour = new Float32Array(skyCells * 3);
  const skyFull = new Float32Array(skyCells);
  const grain = Float32Array.from({ length: cells }, seeded(91));
  for (let r = 0; r < horizon; r++) {
    const f = r / horizon;
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const d = sunDist(c, r) / V;
      const glow = exp(-d / 0.2);
      const rays = 0.5 + 0.5 * sin(atan2(r - sunY, (c - sunC) * aspect) * 14);
      let colour = along(SKY, f + 0.16 * glow);
      colour = mix(colour, GOLD, sat(exp(-d / 0.11)));
      skyColour.set(colour, i * 3);
      skyFull[i] = 0.17 + 0.42 * f ** 1.6 + 0.5 * glow + 0.07 * rays * exp(-d / 0.45) + 0.16 * (grain[i] - 0.5);
    }
  }

  // ---- the clouds: long streaks that drift, a field that repeats sideways ----
  const CLOUD_W = max(cols, 160);
  const period = max(4, round((CLOUD_W * cw) / 230));
  const cloud = new Float32Array(CLOUD_W * (horizon + 2));
  for (let r = 0; r < horizon + 2; r++) {
    const f = r / horizon;
    const band = step(0.04, 0.3, f) * (1 - step(0.84, 1.02, f));
    for (let c = 0; c < CLOUD_W; c++) {
      const x = (c / CLOUD_W) * period;
      cloud[r * CLOUD_W + c] = step(0.53, 0.76, fbm(x, (r * ch) / 27 + 0.6 * noise(x * 2, 3.3, period * 2), period)) * band;
    }
  }

  // ---- everything that stands still, drawn over the sky: mask 1 = covers it (letter 32: a gap) ----
  const mask = new Uint8Array(cells);
  const fixed = new Uint8Array(cells);
  const fixedRgb = new Uint8ClampedArray(cells * 3);
  const put = (c, r, char, colour, light = 1) => {
    c = round(c); r = round(r);
    if (!inside(c, r)) return;
    const i = r * cols + c;
    mask[i] = 1;
    fixed[i] = char;
    fixedRgb[i * 3] = colour[0] * light;
    fixedRgb[i * 3 + 1] = colour[1] * light;
    fixedRgb[i * 3 + 2] = colour[2] * light;
  };

  // two rows of hills, higher on the left and lowest where the sun goes down
  const ridge = (c, high, seed) => {
    const x = (c * cw) / 170;
    const dip = 1 - 0.55 * exp(-(((c - sunC) / (cols * 0.09)) ** 2));
    return horizon - round(high * (0.3 + 0.9 * fbm(x + seed, seed)) * (1.2 - (0.5 * c) / cols) * dip);
  };
  const HILLS = [
    { high: V * 0.14, seed: 3.7, body: [128, 44, 150], deep: [70, 28, 118], crest: [255, 150, 170] },
    { high: V * 0.065, seed: 9.1, body: [72, 48, 162], deep: [44, 34, 116], crest: [236, 214, 255] },
  ];
  for (const { high, seed, body, deep, crest } of HILLS) {
    for (let c = 0; c < cols; c++) {
      const top = ridge(c, high, seed);
      const slope = ridge(c + 1, high, seed) - top;
      const near = exp(-abs(c - sunC) / (cols * 0.16));
      put(c, top - 1, 32, [0, 0, 0]);
      put(c, top, C(slope < 0 ? '/' : slope > 0 ? '\\' : '='), mix(crest, GOLD, near));
      put(c, top + 1, C('%'), mix(crest, PINK, 0.5), 0.9);
      for (let r = top + 2; r < horizon; r++) {
        const u = (r - top) / max(1, horizon - top);
        // snow lying in gullies that run down from the crest
        const gully = noise((c * cw) / 26 + (r * ch) / 40 + seed, (r * ch) / 60);
        const snow = step(0.55, 0.8, gully) * (1 - u);
        const colour = mix(mix(body, deep, u), mix(crest, PINK, 0.4), snow);
        const full = 0.46 - 0.16 * u + 0.45 * snow + 0.2 * (hash(c, r) - 0.5);
        put(c, r, ramp(SNOW_CHARS, max(0.15, full)), mix(colour, EMBER, near * 0.45));
      }
    }
  }

  // the cottage and the door come first: the warm light on the snow needs to know where they are
  const roofH = max(5, min(16, round(min(max(width * 0.072, 54), height * 0.18) / ch)));
  const sideW = round(roofH * (portrait ? 2.2 : 2.9));
  const ax = round(cols * (portrait ? 0.64 : 0.835) - sideW / 2); // the apex of the gable
  const base = horizon + max(3, round(V * 0.06)); // the row below the walls
  const ay = base - 2 * roofH;
  const wallTop = ay + roofH;
  const right = ax + roofH + sideW;
  const door = ax + roofH + round(sideW * 0.45);

  // ---- the snow ----
  // the game's buttons and hints stand on the lower middle without a panel: there the snow is drawn thinner
  const calm = (c, r) => step(0.66, 0.73, r / V) * (1 - step(0.86, 0.93, r / V))
    * (portrait ? 1 : 1 - step(0.27, 0.36, abs(c / cols - 0.5)));
  const thin = (full, q) => full - q * max(0, full - 0.26) * 0.75;
  const glitter = []; // cells that sparkle
  for (let r = horizon; r < rows; r++) {
    const g = (r - horizon) / max(1, V - horizon);
    for (let c = 0; c < cols; c++) {
      const x = c * cw, y = r * ch;
      // soft drifts: lit on the side towards the sun, blue in their shadow
      const drift = (dy) => fbm(x / 260 + 11, (y + dy) / (26 + 60 * g));
      const h = drift(0);
      const slope = sat(0.5 + (h - drift(9 + 16 * g)) * 4.5);
      const pathX = sunC - (r - horizon) * 0.35;
      const spread = 3 + cols * 0.02 + g * cols * 0.05;
      const sunPath = exp(-(((c - pathX + 7 * (h - 0.5)) / spread) ** 2)) * (1 - 0.45 * g);
      const band = step(0.5, 0.7, h) * step(0.45, 0.8, slope);
      let colour = mix([52, 40, 156], [104, 76, 224], slope);
      colour = mix(colour, PINK, band);
      colour = mix(colour, [255, 190, 156], band * step(0.64, 0.78, h));
      colour = mix(colour, GOLD, sat(sunPath * 1.15));
      // warm light from the windows and the open door
      const spill = exp(-(((c - door) / (roofH * 1.5)) ** 2) - (((r - base - 1) / (roofH * 0.55)) ** 2));
      colour = mix(colour, EMBER, sat(spill));
      const ripple = sin(y / 5.5 + 5 * fbm(x / 90, y / 34));
      const full = 0.24 + 0.2 * slope + 0.34 * band + 0.55 * sunPath + 0.6 * spill + 0.07 * ripple + 0.16 * (grain[r * cols + c] - 0.5);
      const q = calm(c, r);
      put(c, r, ramp(SNOW_CHARS, thin(full, q)), colour, 1 - 0.18 * q);
      const spark = hash(c + 51, r);
      if (spark < (0.012 + 0.11 * sunPath) * (1 - q)) glitter.push({ i: r * cols + c, speed: 1 + 3 * hash(c, r + 9), phase: spark * 997 });
    }
  }

  // ---- trees ----
  // a straight piece of wood from (x0, y0) to (x1, y1) in CSS px, `thick` px wide; lit: the side towards the sun
  const limb = (x0, y0, x1, y1, thick, colours, snow) => {
    const dx = x1 - x0, dy = y1 - y0;
    const steps = max(1, ceil(max(abs(dx) / cw, abs(dy) / ch) * 1.6));
    const a = mod((atan2(dy, dx) * 180) / PI, 180); // 0 = flat, 90 = upright
    const char = C(a < 22 || a > 158 ? '-' : a < 68 ? '\\' : a < 112 ? '|' : '/');
    const wide = max(1, round(thick / cw));
    const toSun = sunC * cw > x0 ? 1 : -1;
    for (let k = 0; k <= steps; k++) {
      const x = x0 + (dx * k) / steps, y = y0 + (dy * k) / steps;
      const r = floor(y / ch), from = floor(x / cw - (wide - 1) / 2);
      if (wide > 2) { put(from - 1, r, 32, [0, 0, 0]); put(from + wide, r, 32, [0, 0, 0]); }
      for (let j = 0; j < wide; j++) {
        const lit = wide > 1 && j === (toSun > 0 ? wide - 1 : 0);
        const shade = wide > 1 && !lit;
        const overSun = sunDist(from + j, r) < sunR * 1.7;
        put(from + j, r, shade ? ramp(BARK_CHARS, hash(from + j, r)) : char,
          lit ? colours.lit : shade ? colours.wood : overSun ? colours.dark : colours.twig);
      }
      if (snow && (a < 60 || a > 120) && hash(from, r) < 0.45 && r > 0 && fixed[(r - 1) * cols + from] !== char) put(from, r - 1, C('.'), WHITE);
    }
  };
  // a bare tree: the trunk splits again and again, always reaching upwards
  const tree = (x, y, high, depth, thick, colours, snow, random) => {
    const twigs = [], wood = [];
    const grow = (x0, y0, length, angle, d) => {
      angle = min(-0.5, max(-PI + 0.5, angle));
      const x1 = x0 + cos(angle) * length, y1 = y0 + sin(angle) * length;
      const t = thick * (d / depth) ** 2.4;
      (t >= cw * 1.5 ? wood : twigs).push([x0, y0, x1, y1, t, colours, snow && d >= depth - 3]);
      if (d <= 1) return;
      const children = d === depth ? 3 : 2;
      for (let k = 0; k < children; k++) {
        const spread = (k / (children - 1) - 0.5) * (d === depth ? 1.35 : 0.75 + random() * 0.3);
        grow(x1, y1, length * (0.72 + random() * 0.1), angle + spread + (random() - 0.5) * 0.25, d - 1);
      }
    };
    grow(x, y, high * 0.28, -PI / 2 + (random() - 0.5) * 0.1, depth);
    // the thin branches first: the heavy ones stand in front of them
    for (const piece of twigs) limb(...piece);
    for (const piece of wood) limb(...piece);
  };

  // small bare trees far away
  const far = { wood: [60, 24, 100], lit: [190, 70, 130], twig: [84, 30, 116], dark: [84, 30, 116] };
  const farTrees = portrait ? [[right + 3, 0.8], [cols * 0.05, 0.6]] : [[right + 5, 1], [right + 13, 0.75], [cols * 0.035, 0.7], [cols * 0.44, 0.55]];
  for (const [c, k] of farTrees) tree(c * cw, (horizon + 2) * ch, height * 0.15 * k, 5, cw, far, false, seeded(round(c * 7 + 3)));

  // the big tree on the left: dark against the sky, its sun side glowing, snow on the lower limbs
  const treeX = width * (portrait ? 0.13 : 0.125);
  const treeY = (horizon + (V - horizon) * 0.22) * ch;
  const bark = { wood: [134, 62, 140], lit: [255, 176, 110], twig: [204, 164, 255], dark: [120, 40, 110] };
  const crown = min(treeY * 0.95, height * (portrait ? 0.3 : 0.62));
  tree(treeX, treeY, crown, width > 1200 ? 7 : 6, crown * (portrait ? 0.1 : 0.115), bark, true, seeded(5));
  // roots and the shadow the tree throws away from the sun
  for (let k = -3; k <= 3; k++) put(treeX / cw + k, treeY / ch, C(k < -1 ? '/' : k > 1 ? '\\' : '#'), bark.wood);
  for (let k = 3; k < roofH * 2; k++) put(treeX / cw - k, treeY / ch + k * 0.18, C('='), [52, 30, 120]);

  // ---- the fence: from beside the tree down to the bottom left, posts growing as they come nearer ----
  const f0 = { x: treeX + width * 0.1, y: treeY - ch }, f1 = { x: -cw * 2, y: height * 0.93 };
  const wood = { wood: [150, 62, 104], lit: [255, 150, 120], twig: [214, 112, 140], dark: [214, 112, 140] };
  let prev = null;
  for (let s = 0; s <= 1.0001; s += 0.12) {
    const e = s * s * 0.5 + s * 0.5;
    const x = f0.x + (f1.x - f0.x) * e, y = f0.y + (f1.y - f0.y) * e;
    const tall = height * (0.02 + 0.055 * e);
    if (prev) {
      for (const h of [0.82, 0.45]) limb(prev.x, prev.y - prev.tall * h, x, y - tall * h, cw, wood, h > 0.5);
    }
    limb(x, y, x, y - tall, cw * (e > 0.45 ? 2 : 1), wood, false);
    put(x / cw, (y - tall) / ch - 1, C('='), WHITE);
    put(x / cw + 1, y / ch, C('~'), [70, 50, 170]);
    prev = { x, y, tall };
  }

  // ---- the cottage: a gable end with the door side running back to the right under a thick roof of snow ----
  for (let r = ay - 1; r < base; r++) { // nothing of the sky or the hills inside it, and a dark gap round it
    const k = max(0, r - ay);
    for (let c = ax - min(k, roofH) - 3; c <= (r < wallTop ? ax + k + sideW : right) + 3; c++) put(c, r, 32, [0, 0, 0]);
  }
  const plank = (c, r, lit) => {
    const seam = (r - ay) % 2;
    put(c, r, C(seam ? '=' : ':'), lit ? [172, 62, 76] : [96, 38, 98], 0.85 + 0.3 * hash(c, r));
  };
  for (let r = wallTop; r < base; r++) {
    for (let c = ax - roofH + 1; c < ax + roofH; c++) plank(c, r, true);
    for (let c = ax + roofH + 1; c < right; c++) plank(c, r, false);
    put(ax - roofH, r, C('|'), [255, 156, 108]);
    put(ax + roofH, r, C('|'), [214, 92, 128]);
    put(right, r, C('|'), [130, 60, 150]);
  }
  for (let k = 2; k < roofH; k++) for (let c = ax - k + 2; c < ax + k - 1; c++) plank(c, ay + k, true);
  // the roof: a long slope of snow, white along the ridge, pink towards the eave, its shadow below
  for (let k = 0; k < roofH; k++) {
    const u = k / roofH;
    for (let c = ax + k + 1; c <= ax + k + sideW; c++) {
      const tile = noise(c / 4, k / 1.5);
      put(c, ay + k, ramp(ROOF_CHARS, hash(c, k)), mix(WHITE, [255, 140, 190], sat(u * 0.9 + tile - 0.7)), 1 - 0.1 * u);
    }
    put(ax + k + sideW + 1, ay + k, C('\\'), [224, 190, 255]);
  }
  for (let c = ax + roofH; c <= right + 1; c++) {
    put(c, wallTop, C('='), [255, 214, 232]);
    if (c > ax + roofH && c < right) put(c, wallTop + 1, C('-'), [70, 26, 72]);
  }
  for (let c = ax + 1; c <= ax + sideW; c++) put(c, ay - 1, C('='), WHITE);
  // the two edges of the gable, heavy with snow
  for (let k = 0; k < roofH; k++) {
    put(ax - k - 1, ay + k, C('/'), WHITE);
    put(ax - k, ay + k, C('@'), WHITE);
    put(ax + k, ay + k, C('\\'), WHITE);
    put(ax + k + 1, ay + k, C('8'), [255, 196, 226]);
  }
  put(ax - roofH - 1, wallTop, C('='), WHITE);

  const lights = []; // glass, redrawn every frame (flicker)
  const glass = (c, r) => { put(c, r, C('8'), GOLD); if (inside(c, r)) lights.push({ i: r * cols + c, phase: hash(c >> 2, r >> 2) * 6.3 }); };
  const pane = (c, r, w, h) => {
    for (let y = -2; y <= h + 1; y++) { // warm light on the wall round the window
      for (let x = -3; x <= w + 2; x++) {
        const far2 = max(0, -x, x - w + 1) + max(0, -y, y - h + 1);
        if (far2 > 1 && far2 < 4) put(c + x, r + y, C(far2 > 2 ? ':' : '+'), EMBER, far2 > 2 ? 0.55 : 0.85);
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) glass(c + x, r + y);
      put(c - 1, r + y, C('['), [255, 224, 180]);
      put(c + w, r + y, C(']'), [255, 224, 180]);
    }
    for (let x = -1; x <= w; x++) {
      put(c + x, r - 1, C('_'), [255, 224, 180]);
      put(c + x, r + h, C('='), WHITE);
    }
  };
  const winW = max(2, round(roofH * 0.34)), winH = max(1, round(roofH * 0.24));
  const low = wallTop + max(2, round((roofH - winH) * 0.45));
  pane(ax - (winW >> 1), ay + round(roofH * 0.62), winW, winH);
  pane(ax - round(roofH * 0.55) - (winW >> 1), low, winW, winH);
  pane(ax + round(roofH * 0.55) - (winW >> 1), low, winW, winH);
  const doorW = max(2, round(roofH * 0.3)), doorH = max(3, round(roofH * 0.6));
  for (let c = ax + roofH + 3; c + winW < right - 1; c += winW + 5) {
    if (c + winW + 2 < door || c > door + doorW + 2) pane(c, low, winW, winH);
  }
  for (let r = base - doorH; r < base; r++) {
    put(door - 1, r, C('|'), [255, 224, 180]);
    put(door + doorW, r, C('|'), [255, 224, 180]);
    for (let k = 0; k < doorW; k++) glass(door + k, r);
  }
  for (let k = -1; k <= doorW; k++) put(door + k, base - doorH - 1, C('_'), [255, 224, 180]);
  // snow banked against the walls, with the warm light spilling on it
  for (let c = ax - roofH - 2; c <= right + 2; c++) {
    const lit = exp(-(((c - door) / (roofH * 0.9)) ** 2));
    put(c, base, c >= door && c < door + doorW ? C('=') : C('~'), mix([238, 214, 255], GOLD, lit));
  }
  // the chimney on the ridge
  const chim = ax + round(sideW * 0.65), stack = max(2, round(roofH * 0.35)), thick = max(2, round(roofH * 0.25));
  for (let k = 0; k < thick; k++) {
    for (let r = ay - 1 - stack; r < ay; r++) put(chim + k, r, C(k ? '#' : '|'), k ? [176, 52, 88] : [255, 130, 100]);
    put(chim + k, ay - 2 - stack, C('='), WHITE);
  }
  const chimney = { x: (chim + thick / 2) * cw, y: (ay - 2.5 - stack) * ch };

  // ---- the path of trodden snow from the bottom to the door, wider near the viewer, with footprints ----
  const doorX = door + doorW / 2;
  const bottomX = cols * (portrait ? 0.42 : 0.58);
  for (let r = base + 1; r < rows; r++) {
    const s = (r - base) / max(1, V - 1 - base);
    const mid = doorX + (bottomX - doorX) * step(0, 1, min(1, s)) + sin(s * 3.5) * cols * 0.03;
    const half = 0.8 + s * cols * (portrait ? 0.13 : 0.045);
    const warm = exp(-s * 3);
    for (let c = ceil(mid - half); c <= floor(mid + half); c++) {
      const edge = abs(c - mid) / half;
      const colour = mix(mix([206, 92, 186], [146, 84, 216], s), EMBER, warm);
      const q = calm(c, r);
      put(c, r, ramp(SNOW_CHARS, thin(0.86 - 0.2 * edge * edge + 0.14 * (hash(c, r + 3) - 0.5), q)), mix(colour, [255, 190, 200], 0.3), 1 - 0.18 * q);
    }
    for (let k = 1; k <= 2; k++) { put(mid - half - k, r, 32, [0, 0, 0]); put(mid + half + k, r, 32, [0, 0, 0]); }
    if (r % 3) put(mid + (r % 2 ? -0.6 : 0.6) * max(1, half * 0.35), r, C(s > 0.45 ? 'O' : 'o'), [60, 30, 130]);
  }

  // ---- what the moving sky needs to know about each of its cells ----
  const fromSun = new Float64Array(skyCells), overSun = new Float64Array(skyCells), glowAt = new Float64Array(skyCells);
  for (let r = 0; r < horizon; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const d = sunDist(c, r);
      fromSun[i] = d;
      overSun[i] = 0.2 + 0.8 * step(sunR * 0.8, sunR * 1.5, d); // thinner over the sun, so that it stays a disc
      glowAt[i] = exp(-d / (V * 0.3));
    }
  }

  // ---- what moves ----
  const random = seeded(23);
  const flakes = Array.from({ length: round((width * height) / 6500) }, () => {
    const depth = random();
    const near = depth > 0.85, mid = depth > 0.45;
    return {
      x: random() * width,
      speed: near ? 70 + random() * 40 : mid ? 40 + random() * 22 : 22 + random() * 14, // CSS px a second
      char: C(near ? '*' : mid ? (random() < 0.5 ? "'" : '+') : '.'),
      light: near ? 1 : mid ? 0.82 : 0.55,
      land: mid ? horizon * ch + random() * (height - horizon * ch) : height + ch,
      rest: mid ? 2 + random() * 3 : 0, // seconds a landed flake lies before it melts
      sway: 6 + random() * 14,
      swing: 0.6 + random() * 1.2,
      offset: random() * 60,
    };
  });
  const stars = [];
  for (let k = round((cols * horizon) / 190); k > 0; k--) {
    const c = floor(random() * cols), r = floor(random() * horizon * 0.34);
    stars.push({ i: r * cols + c, speed: 0.6 + random() * 1.4, phase: random() * 6.3 });
  }

  const set = (x, y, char, colour, light = 1) => {
    const c = floor(x / cw), r = floor(y / ch);
    if (inside(c, r)) paint(r * cols + c, char, colour, light);
  };

  return function draw(t) {
    letters.fill(32);
    rgb.fill(0);

    // the sky, the sun and the clouds drifting over both
    const shift = (t * 8) / cw; // 8 CSS px a second
    for (let r = 0; r < horizon; r++) {
      const f = r / horizon;
      const move = shift * (0.6 + 0.5 * f);
      const whole = floor(move), part = move - whole;
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (mask[i]) continue; // something that stands still covers it
        const j = mod(c - whole, CLOUD_W), k = mod(j - 1, CLOUD_W);
        const at = r * CLOUD_W;
        const d = fromSun[i];
        const thick = (cloud[at + j] * (1 - part) + cloud[at + k] * part) * overSun[i];
        const ring = d > sunR && d < sunR + 2.2;
        const glow = glowAt[i];
        let char, R, G, B;
        if (thick > 0.12) {
          // lit from below: bright where the cloud ends underneath, purple where it is thick above
          const below = cloud[at + 2 * CLOUD_W + j] * (1 - part) + cloud[at + 2 * CLOUD_W + k] * part;
          const rim = sat((thick - below) * 1.8);
          const body = f < 0.45 ? 0 : (f - 0.45) * 1.6;
          R = 112 + 80 * body + 60 * glow;
          G = 30 + 26 * body + 40 * glow;
          B = 138 - 40 * body - 40 * glow;
          const warm = sat(f * 1.2 + glow - 0.35);
          R += (255 - R) * rim;
          G += (96 + 110 * warm - G) * rim;
          B += (176 - 90 * warm - B) * rim;
          char = ramp(CLOUD_CHARS, thick * 0.42 + rim * 0.52 + 0.14 * (grain[i] - 0.5));
        } else {
          R = skyColour[i * 3];
          G = skyColour[i * 3 + 1];
          B = skyColour[i * 3 + 2];
          char = ramp(SKY_CHARS, (ring ? 0.3 : skyFull[i]) + 0.05 * sin(c * 0.23 + r * 1.7 - t * 1.3) + 0.04 * sin(c * 0.08 - r * 2.2 + t * 0.8));
        }
        if (d < sunR && thick < 0.55) {
          // the sun: white gold above, orange below, cut by thin dark lines near the horizon
          const u = (r - sunY + sunR) / (2 * sunR);
          const line = u > 0.55 && (r - round(sunY)) % 3 === 0;
          const k = sat(thick * 1.6);
          R += (255 - R) * (1 - k);
          G += (244 - 120 * u - G) * (1 - k);
          B += (182 - 130 * u - B) * (1 - k);
          char = line ? C('=') : ramp(SUN_CHARS, grain[i] + 0.3 * (1 - d / sunR));
        }
        letters[i] = char;
        rgb[i * 3] = R;
        rgb[i * 3 + 1] = G;
        rgb[i * 3 + 2] = B;
      }
    }
    for (const s of stars) {
      const twinkle = sin(t * s.speed + s.phase);
      paint(s.i, C(twinkle > 0.9 ? '+' : twinkle > 0.5 ? '*' : '.'), WHITE, 0.6 + 0.4 * twinkle);
    }

    // all that stands still
    for (let i = 0; i < cells; i++) {
      if (!mask[i]) continue;
      letters[i] = fixed[i];
      rgb[i * 3] = fixedRgb[i * 3];
      rgb[i * 3 + 1] = fixedRgb[i * 3 + 1];
      rgb[i * 3 + 2] = fixedRgb[i * 3 + 2];
    }

    // glitter on the snow (only where nothing stands on it)
    for (const s of glitter) {
      const twinkle = sin(t * s.speed + s.phase);
      if (twinkle > 0.55 && letters[s.i] === fixed[s.i]) paint(s.i, C(twinkle > 0.9 ? '*' : '+'), [255, 236, 214]);
    }

    // the windows flicker like a fire inside: two slow waves and a rare dip
    for (const w of lights) {
      const f = sin(t * 1.7 + w.phase) + 0.6 * sin(t * 4.3 + w.phase * 2.1);
      paint(w.i, C(f < -1.1 ? '#' : f > 0.9 ? '@' : '8'), f > 0.9 ? [255, 236, 150] : f < -1.1 ? [255, 128, 40] : GOLD);
    }

    // smoke rises from the chimney, spreads, leans with the wind and fades
    const EVERY = 0.45, LIFE = 6;
    const newest = floor(t / EVERY);
    for (let k = 0; k * EVERY < LIFE; k++) {
      const n = newest - k;
      const age = t - n * EVERY;
      const life = age / LIFE;
      const wobble = sin(age * 1.4 + hash(n, 3) * 6) * (3 + age * 2);
      const x = chimney.x + age * 6 + age * age * 1.1 + wobble;
      const y = chimney.y - age * 20;
      const radius = (9 + age * 5) * (cw / 8);
      const colour = mix([255, 236, 236], [182, 130, 232], sat(life * 1.3));
      for (let dy = -radius; dy <= radius; dy += ch) {
        for (let dx = -radius; dx <= radius; dx += cw) {
          const far2 = hypot(dx, dy) / radius;
          if (far2 > 1 || hash(n * 31 + round(dx), round(dy)) < life * 0.6) continue;
          const char = life < 0.2 ? (far2 < 0.6 ? '@' : 'o') : life < 0.45 ? (dx < 0 ? '(' : ')') : life < 0.75 ? '~' : '.';
          set(x + dx, y + dy, C(char), colour, 1 - 0.25 * life);
        }
      }
    }

    // snow: far flakes are small and slow, near ones big and fast; the nearer ones land, lie a moment and melt
    const wind = 10 + 6 * sin(t * 0.13);
    for (const f of flakes) {
      const fall = (f.land + ch) / f.speed;
      const p = (t + f.offset) % (fall + f.rest);
      const flying = p < fall;
      const pf = min(p, fall);
      const x = mod(f.x + wind * pf + f.sway * sin(pf * f.swing + f.offset), width);
      if (flying) set(x, pf * f.speed - ch, f.char, WHITE, f.light);
      else set(x, f.land, C(p - fall < f.rest / 2 ? ',' : '.'), WHITE, f.light * (1 - (p - fall) / f.rest));
    }
    return { letters, rgb };
  };
}

export function start() {
  let cell = [8, 13], view = 0;
  return run({
    fps: 12,
    stillAt: 47,
    halo: 0.3,
    cell(width, height) {
      const w = max(5, min(8, round(width / 210)));
      cell = [w, round(w * 1.65)];
      view = ceil(height / cell[1]);
      return cell;
    },
    create: (cols, rows) => create(cols, rows, cell[0], cell[1], view),
  });
}
