// The backdrop of the ASCII design (theme.json "effects": { "backdrop": "suits" }, loaded by web/js/effects.js):
// big card suits made of characters drift slowly across the page, with a little dust that twinkles.
//
// One canvas behind everything (z-index -1, no clicks). The page is a grid of character cells; every frame each
// suit adds its light to the cells it covers, and each lit cell gets a character from a ramp (" .:-=+*#%@") and
// an alpha, both by its light. The characters are drawn once into an atlas and copied from there.
// In the lobby a big suit turns in 3D next to the room (two, one on each side, when there is room; on phones one
// behind the panel): a solid suit made of characters, lit from the top left; each time it is edge-on it becomes
// the next suit, hearts → spades → diamonds → clubs.
// About 12 frames a second (GAME_FPS during a game), only the cells that changed are drawn again; nothing runs while the tab is hidden. With Settings → Animations off (or the system
// asking for less motion) it shows one still picture.

import { readMotion, onMotionChange } from './motion.js';

const FPS = 12;
const GAME_FPS = 12;
const GAME_SCREENS = ['game', 'replay'];
// the character grid
export const CELL_W = 10;   // CSS px of one character cell
export const CELL_H = 18;
export const FONT = "500 14px 'JetBrains Mono', ui-monospace, monospace";
const RAMP = ' .:-=+*#%@';
const LEVELS = [0.08, 0.13, 0.19, 0.26, 0.34];   // alpha of the characters, from faint to bright
const COLOURS = {
  hearts: '#ff4060', diamonds: '#ff8048', spades: '#4de3ff', clubs: '#bef5e1', dust: '#4de3ff',
};
const SUITS = ['hearts', 'diamonds', 'spades', 'clubs'];
const MASK = 64;            // suit shapes are sampled from a MASK × MASK picture
// how strong the backdrop is on each screen: the game needs calm around the table
const STRENGTH = { game: 0.55, replay: 0.55, lobby: 0.6, login: 1, gameover: 1, durak: 1 };
// the turning suit of the lobby
const TURN = ['hearts', 'spades', 'diamonds', 'clubs'];
const SPIN_W = 8, SPIN_H = 14;           // its finer character cells, CSS px
const SPIN_FONT = "700 12px 'JetBrains Mono', ui-monospace, monospace";
const SPIN_RAMP = '.,-~:;=!*#$@';
const HALF_TURN = 5;                     // seconds from one suit to the next
const DEPTH = 0.09;                      // half the thickness of the solid, in suit sizes
const LIGHT = norm([-0.45, -0.55, 0.7]); // towards the light: top left, in front

export function start() {
  const canvas = document.createElement('canvas');
  canvas.className = 'backdrop';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', zIndex: '-1', pointerEvents: 'none' });
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');

  const masks = Object.fromEntries(SUITS.map((suit) => [suit, suitMask(suit)]));
  const solids = Object.fromEntries(SUITS.map((suit) => [suit, solid(masks[suit])]));
  let screen = '';
  let atlas = null;
  let cols = 0, rows = 0, scale = 1;
  let light = new Float32Array(0);
  let colour = new Uint8Array(0);
  let floaters = [];
  let dust = [];
  let strength = 1;
  let drawn = null;          // what each cell of the canvas shows now; null: draw everything
  let timer = 0;
  let waiting = 0;           // the frame asked for, so that restart() and stop() can cancel it
  let stopped = false;
  const begin = performance.now();

  function layout() {
    scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(window.innerWidth * scale);
    canvas.height = Math.round(window.innerHeight * scale);
    cols = Math.ceil(window.innerWidth / CELL_W);
    rows = Math.ceil(window.innerHeight / CELL_H);
    light = new Float32Array(cols * rows);
    colour = new Uint8Array(cols * rows);
    atlas = makeAtlas(scale);
    drawn = null;
    // about one suit per 330 × 330 px, at least 4
    const count = Math.max(4, Math.min(12, Math.round((window.innerWidth * window.innerHeight) / 110000)));
    const random = seeded(7);
    floaters = Array.from({ length: count }, (_, i) => ({
      suit: i % 4,
      x: random() * window.innerWidth,
      y: random() * window.innerHeight,
      size: 120 + random() * 190,
      vx: (random() - 0.5) * 10,
      vy: -(5 + random() * 9),           // upwards, slowly
      phase: random() * Math.PI * 2,
    }));
    dust = Array.from({ length: Math.round(cols * rows / 45) }, () => ({
      at: Math.floor(random() * cols * rows), phase: random() * Math.PI * 2, speed: 0.4 + random() * 0.9,
    }));
  }

  function frame(time) {
    const t = (time - begin) / 1000;
    light.fill(0);
    const w = window.innerWidth, h = window.innerHeight;
    for (const f of floaters) {
      const size = f.size * (1 + 0.04 * Math.sin(t * 0.7 + f.phase));
      const span = w + 2 * size, tall = h + 2 * size;
      // the suit's middle, wrapping around the page with room to leave it completely
      const cx = ((((f.x + f.vx * t + 18 * Math.sin(t * 0.3 + f.phase)) + size) % span) + span) % span - size;
      const cy = ((((f.y + f.vy * t) + size) % tall) + tall) % tall - size;
      paint(f.suit, cx, cy, size);
    }
    for (const d of dust) {
      const glow = 0.5 + 0.5 * Math.sin(t * d.speed + d.phase);
      if (glow > 0.75 && light[d.at] < 0.2) { light[d.at] = (glow - 0.75) * 1.6; colour[d.at] = 4; }
    }
    draw();
    if (screen === 'lobby') for (const spinner of spinners()) spin(spinner, t);
  }

  // where the turning suits go: beside the lobby panel if there is room, else one behind it
  function spinners() {
    const panel = document.querySelector('.lobby-panel')?.getBoundingClientRect();
    const w = window.innerWidth, h = window.innerHeight;
    if (!panel) return [];
    const side = Math.min(panel.left, w - panel.right);
    if (side >= 220) {
      const size = Math.min(side * 0.78, h * 0.5, 360);
      const y = Math.min(h, panel.bottom) * 0.45 + Math.max(0, panel.top) * 0.55;
      return [
        { x: panel.left / 2, y, size, step: 0, way: 1 },
        { x: panel.right + (w - panel.right) / 2, y, size, step: 1, way: -1 },
      ];
    }
    return [{ x: w / 2, y: h * 0.42, size: Math.min(w * 0.85, h * 0.45, 340), step: 0, way: 1 }];
  }

  // one turning suit: the points of the solid are turned, projected onto a grid of cells, the nearest wins
  function spin(spinner, t) {
    const { x, y, size, step, way } = spinner;
    const p = t / HALF_TURN;
    const n = Math.floor(p);
    const turn = smooth(Math.min(1, Math.max(0, (p - n - 0.4) / 0.6))); // facing the room a while, then turning
    const angle = way * (Math.PI * (n + turn) + 0.22 * Math.sin(t * 0.8));
    // the suit changes each time it is edge-on
    const half = Math.floor((Math.abs(angle) + Math.PI / 2) / Math.PI);
    const suit = TURN[(half + step) % TURN.length];
    const tilt = 0.18 + 0.06 * Math.sin(t * 0.5);
    const cs = Math.cos(angle), sn = Math.sin(angle), ct = Math.cos(tilt), st = Math.sin(tilt);
    const box = size * 1.25;
    const cols = Math.ceil(box / SPIN_W), rows = Math.ceil(box / SPIN_H);
    const left = x - (cols * SPIN_W) / 2, top = y - (rows * SPIN_H) / 2;
    const depth = new Float32Array(cols * rows).fill(-Infinity);
    const bright = new Float32Array(cols * rows);
    const pts = solids[suit];
    for (let i = 0; i < pts.length; i += 6) {
      const px = pts[i], py = pts[i + 1], pz = pts[i + 2];
      const nx = pts[i + 3], ny = pts[i + 4], nz = pts[i + 5];
      // turn around the upright axis, then lean back a little
      const x1 = px * cs + pz * sn, z1 = -px * sn + pz * cs;
      const y2 = py * ct - z1 * st, z2 = py * st + z1 * ct;
      const mx = nx * cs + nz * sn, mz1 = -nx * sn + nz * cs;
      const my = ny * ct - mz1 * st, mz = ny * st + mz1 * ct;
      if (mz < -0.05) continue; // facing away
      const persp = 3 / (3 - z2);
      const c = Math.floor((x + x1 * size * persp - left) / SPIN_W);
      const r = Math.floor((y + y2 * size * persp - top) / SPIN_H);
      if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
      const k = r * cols + c;
      if (z2 <= depth[k]) continue;
      depth[k] = z2;
      bright[k] = 0.14 + 0.86 * Math.max(0, mx * LIGHT[0] + my * LIGHT[1] + mz * LIGHT[2]);
    }
    ctx.save();
    ctx.scale(scale, scale);
    ctx.clearRect(left, top, cols * SPIN_W, rows * SPIN_H); // no drifting suit through this one
    ctx.font = SPIN_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = COLOURS[suit];
    for (let k = 0; k < depth.length; k++) {
      if (depth[k] === -Infinity) continue;
      const b = bright[k];
      ctx.globalAlpha = 0.3 + 0.62 * b;
      ctx.fillText(SPIN_RAMP[Math.min(SPIN_RAMP.length - 1, Math.round(b * (SPIN_RAMP.length - 1)))],
        left + ((k % cols) + 0.5) * SPIN_W, top + (Math.floor(k / cols) + 0.55) * SPIN_H);
    }
    ctx.restore();
  }

  // adds one suit to the cells it covers
  function paint(suit, cx, cy, size) {
    const mask = masks[SUITS[suit]];
    const c0 = Math.max(0, Math.floor((cx - size / 2) / CELL_W)), c1 = Math.min(cols - 1, Math.ceil((cx + size / 2) / CELL_W));
    const r0 = Math.max(0, Math.floor((cy - size / 2) / CELL_H)), r1 = Math.min(rows - 1, Math.ceil((cy + size / 2) / CELL_H));
    for (let r = r0; r <= r1; r++) {
      const v = ((r + 0.5) * CELL_H - cy) / size + 0.5;
      if (v < 0 || v >= 1) continue;
      for (let c = c0; c <= c1; c++) {
        const u = ((c + 0.5) * CELL_W - cx) / size + 0.5;
        if (u < 0 || u >= 1) continue;
        const inside = mask[Math.floor(v * MASK) * MASK + Math.floor(u * MASK)];
        if (!inside) continue;
        // lit from the top left: bright near the light, dim at the far edge, so the characters vary
        const spot = Math.max(0, 1 - 1.5 * Math.hypot(u - 0.36, v - 0.3));
        let shade = inside * (0.3 + 0.7 * spot ** 1.5);
        if (inside < 0.97) shade = Math.max(shade, 0.42 * inside + 0.1); // the outline stays visible
        const i = r * cols + c;
        if (shade > light[i]) { light[i] = shade; colour[i] = suit; }
      }
    }
  }

  // Most cells stay the same from one picture to the next, so only the changed ones are cleared and drawn. Not where
  // a cell is not a whole number of pixels (its neighbours would get seams), nor in the lobby (the turning suits
  // are drawn over the grid).
  function draw() {
    const gw = CELL_W * scale, gh = CELL_H * scale;
    const all = !drawn || screen === 'lobby' || !Number.isInteger(gw) || !Number.isInteger(gh);
    if (all) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawn = new Uint16Array(light.length);
    }
    for (let i = 0; i < light.length; i++) {
      const l = light[i] * strength;
      let ch = 0, row = 0;
      if (l >= 0.05) {
        ch = Math.min(RAMP.length - 1, 1 + Math.floor(l * (RAMP.length - 1)));
        row = colour[i] * LEVELS.length + Math.min(LEVELS.length - 1, Math.floor(l * LEVELS.length));
      }
      const look = ch && row * RAMP.length + ch; // 0: empty
      if (look === drawn[i]) continue;
      const x = (i % cols) * gw, y = Math.floor(i / cols) * gh;
      if (drawn[i]) ctx.clearRect(x, y, gw, gh);
      if (look) ctx.drawImage(atlas, ch * gw, row * gh, gw, gh, x, y, gw, gh);
      drawn[i] = look;
    }
    if (screen === 'lobby') drawn = null;
  }

  function tick() {
    timer = 0;
    waiting = 0;
    if (stopped) return;
    frame(performance.now());
    const fps = GAME_SCREENS.includes(screen) ? GAME_FPS : FPS;
    if (readMotion() === 'on' && !document.hidden) timer = setTimeout(() => { waiting = requestAnimationFrame(tick); }, 1000 / fps);
  }
  // draws everything anew now; only ever one timer or frame is waiting afterwards
  function restart() {
    clearTimeout(timer);
    cancelAnimationFrame(waiting);
    drawn = null;
    tick();
  }
  function resized() {
    layout();
    restart();
  }

  layout();
  // the font may arrive later than the first picture: draw the atlas again then
  Promise.all([document.fonts?.load(FONT), document.fonts?.load(SPIN_FONT)]).then(() => { if (!stopped) { atlas = makeAtlas(scale); restart(); } }, () => {});
  window.addEventListener('resize', resized);
  document.addEventListener('visibilitychange', restart);
  const offMotion = onMotionChange(restart);
  restart();

  return {
    setScreen(name) {
      const next = STRENGTH[name] ?? 1;
      if (next !== strength || name !== screen) { strength = next; screen = name; restart(); }
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      cancelAnimationFrame(waiting);
      window.removeEventListener('resize', resized);
      document.removeEventListener('visibilitychange', restart);
      offMotion();
      canvas.remove();
    },
  };
}

function makeAtlas(scale) {
  return glyphAtlas(RAMP, [...SUITS, 'dust'].map((name) => COLOURS[name]), LEVELS, scale);
}

/** Every character in every colour and alpha, in one picture: a column per character, a row per colour and alpha
 *  (row = colour * levels.length + level), each cell CELL_W × CELL_H CSS px at the given device pixel ratio. */
export function glyphAtlas(chars, colours, levels, scale) {
  const atlas = document.createElement('canvas');
  const gw = CELL_W * scale, gh = CELL_H * scale;
  atlas.width = Math.ceil(gw * chars.length);
  atlas.height = Math.ceil(gh * colours.length * levels.length);
  const a = atlas.getContext('2d');
  a.scale(scale, scale);
  a.font = FONT;
  a.textAlign = 'center';
  a.textBaseline = 'middle';
  colours.forEach((colour, n) => {
    levels.forEach((alpha, l) => {
      a.globalAlpha = alpha;
      a.fillStyle = colour;
      for (let k = 0; k < chars.length; k++) {
        if (chars[k] !== ' ') a.fillText(chars[k], (k + 0.5) * CELL_W, ((n * levels.length + l) + 0.55) * CELL_H);
      }
    });
  });
  return atlas;
}

// a suit as MASK × MASK numbers from 0 to 1 (drawn with the same shapes as the cards: tools/card-art/build_cards.py)
function suitMask(suit) {
  const c = document.createElement('canvas');
  c.width = c.height = MASK;
  const g = c.getContext('2d');
  g.scale(MASK, MASK);
  g.fillStyle = '#fff';
  const heart = (flip, k, dy) => {
    g.beginPath();
    for (let i = 0; i <= 120; i++) {
      const t = (2 * Math.PI * i) / 120;
      const x = 16 * Math.sin(t) ** 3;
      const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
      const px = 0.5 + (x / 33) * k, py = 0.5 + ((flip ? y : -y) / 33 + dy) * k;
      if (i) g.lineTo(px, py); else g.moveTo(px, py);
    }
    g.fill();
  };
  if (suit === 'hearts') heart(false, 0.95, 0.03);
  if (suit === 'diamonds') {
    g.beginPath(); g.moveTo(0.5, 0.02); g.lineTo(0.86, 0.5); g.lineTo(0.5, 0.98); g.lineTo(0.14, 0.5); g.fill();
  }
  if (suit === 'spades') {
    heart(true, 0.82, -0.08);
    g.beginPath(); g.moveTo(0.5, 0.55); g.lineTo(0.34, 0.95); g.lineTo(0.66, 0.95); g.fill();
  }
  if (suit === 'clubs') {
    for (const [x, y] of [[0.5, 0.27], [0.27, 0.55], [0.73, 0.55]]) { g.beginPath(); g.arc(x, y, 0.21, 0, Math.PI * 2); g.fill(); }
    g.beginPath(); g.arc(0.5, 0.48, 0.13, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.moveTo(0.5, 0.5); g.lineTo(0.34, 0.97); g.lineTo(0.66, 0.97); g.fill();
  }
  const data = g.getImageData(0, 0, MASK, MASK).data;
  const out = new Float32Array(MASK * MASK);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3] / 255;
  return out;
}

// the points of a suit made solid: front and back faces and the side walls, each [x, y, z, normal x, y, z],
// with x, y from -0.5 to 0.5 (y down) and z towards the viewer. The faces are rounded like a pillow (the height is
// the blurred shape), so the light runs across them.
function solid(mask) {
  const out = [];
  const at = (c, r) => (c < 0 || r < 0 || c >= MASK || r >= MASK ? 0 : mask[r * MASK + c]);
  const height = blur(mask, 4, 3);
  const hat = (c, r) => (c < 0 || r < 0 || c >= MASK || r >= MASK ? 0 : height[r * MASK + c]);
  const BULGE = 0.07;
  for (let r = 0; r < MASK; r++) {
    for (let c = 0; c < MASK; c++) {
      if (at(c, r) < 0.5) continue;
      const x = (c + 0.5) / MASK - 0.5, y = (r + 0.5) / MASK - 0.5;
      const z = DEPTH + BULGE * hat(c, r);
      const gx = ((hat(c + 1, r) - hat(c - 1, r)) / 2) * MASK * BULGE;
      const gy = ((hat(c, r + 1) - hat(c, r - 1)) / 2) * MASK * BULGE;
      const [fx, fy, fz] = norm([-gx, -gy, 1]);
      out.push(x, y, z, fx, fy, fz, x, y, -z, fx, fy, -fz);
      const edge = at(c - 1, r) < 0.5 || at(c + 1, r) < 0.5 || at(c, r - 1) < 0.5 || at(c, r + 1) < 0.5;
      if (!edge) continue;
      const [nx, ny] = norm([at(c - 1, r) - at(c + 1, r), at(c, r - 1) - at(c, r + 1)]); // outwards
      for (let d = 1; d < 16; d++) out.push(x, y, DEPTH * (2 * d / 16 - 1), nx || 0, ny || 0, 0);
    }
  }
  return new Float32Array(out);
}

// box blur, a few times over (close to a Gaussian)
function blur(values, radius, times) {
  let a = Float32Array.from(values);
  for (let pass = 0; pass < times * 2; pass++) {
    const b = new Float32Array(a.length);
    const across = pass % 2 === 0;
    for (let r = 0; r < MASK; r++) {
      for (let c = 0; c < MASK; c++) {
        let sum = 0;
        for (let d = -radius; d <= radius; d++) {
          const cc = across ? c + d : c, rr = across ? r : r + d;
          if (cc >= 0 && rr >= 0 && cc < MASK && rr < MASK) sum += a[rr * MASK + cc];
        }
        b[r * MASK + c] = sum / (2 * radius + 1);
      }
    }
    a = b;
  }
  return a;
}

function norm(v) {
  const length = Math.hypot(...v) || 1;
  return v.map((a) => a / length);
}

function smooth(f) {
  return f * f * (3 - 2 * f);
}

/** Random numbers from a seed: the same layout at every visit (and in every screenshot). */
export function seeded(seed) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}
