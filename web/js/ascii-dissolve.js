// How cards move in the ASCII design (theme.json "effects": { "play": "dissolve" }, loaded by web/js/effects.js,
// called by web/js/motion.js). A card falls apart into its characters and they move on their own:
//   play  the card falls apart in the hand (or the characters stream out of an opponent's seat), the characters fly
//         to the table, each on its own curved path, flickering on the way, and settle into the card again
//   take  picked up: every card on the table falls apart at once and the characters are pulled in a swirl into the
//         defender's seat (they vanish there) or into my hand (the cards form again there)
//   burn  beaten: the card catches fire at its bottom edge; the flame runs up, every character flares up and rises
//         as a spark, yellow → orange → red, and goes out like smoke
//
// The card's own picture is cut into a grid of cells; each cell becomes one character: its colour is the cell's
// colour, its character comes from how much the cell stands out from the card's background. Everything is drawn
// on one canvas above the page that never takes clicks. The game never waits: if a picture is not ready, the normal
// flight of motion.js is used instead.

import { setCardEffects, readMotion } from './motion.js';
import { cardImage } from './protocol.js';

const COLS = 22;                       // characters across a card
const ROWS = 20;                       // and down (a character cell is about 1.6 times as tall as it is wide)
const RATIO = 1.452;                   // a card's height / width
const PLAY_MS = 1000;
const TAKE_MS = 1100;
const BURN_MS = 1300;
const RAMP = '.:-=+*#%@';
const FLICKER = '#%&@$*+=?!/\\|<>{}01';
const FONT = "700 Xpx 'JetBrains Mono', ui-monospace, monospace";
const GLOW = 'rgb(77,227,255)';        // the design's accent: the background of a card travels in it
// a spark as it burns out: character and colour by its age (0 → 1)
const SPARK = [[0.12, '#', '#fff3b0'], [0.3, '*', '#ffd166'], [0.55, '^', '#ff8c42'], [0.8, "'", '#ff4d5a'], [1, '.', '#7a6870']];

let canvas = null;
let ctx = null;
const running = [];                    // the cards on their way
let frame = 0;
const pictures = new Map();            // picture url -> img, the cards seen on the table (for take and burn)

export function start() {
  setCardEffects({ play, take, burn });
  return {
    // every render: keep the pictures of the cards on the table, they are gone once the table is cleared
    setScreen(screen) {
      if (screen !== 'game') return;
      if (pictures.size > 60) pictures.clear(); // another deck was picked: start over
      for (const img of document.querySelectorAll('#app .slots img[data-card]')) {
        if (!pictures.has(img.src)) pictures.set(img.src, img);
      }
    },
    stop() {
      setCardEffects(null);
      for (const job of running.splice(0)) job.onLand();
      cancelAnimationFrame(frame);
      frame = 0;
      canvas?.remove();
      canvas = null;
      pictures.clear();
    },
  };
}

// ---- the three effects ----

/** A played card: hand or seat → table (exported for trying it out from the browser's console). */
export function play(flight) {
  const img = document.querySelector(`#app .slots:not(.slots-leaving) img[data-card="${flight.card}"]`);
  ready(img, flight, (picture) => {
    add({
      ...flight, kind: 'fly', ms: PLAY_MS, img: picture,
      src: flight.fromHand ? { rect: flight.from, angle: 0, image: true } : { scatter: flight.from },
      dst: { rect: unturned(flight.to, flight.spin, img.offsetWidth), angle: flight.spin, image: true },
      towards: Math.sign(flight.to.left - flight.from.left) || 1, bendMax: 160, swirl: false,
    });
  });
}

/** Picked up: table → my hand (the card forms again) or a seat (the characters vanish into it). */
export function take(flight) {
  ready(picture(flight.card), flight, (img) => {
    add({
      ...flight, kind: 'fly', ms: TAKE_MS, img,
      src: { rect: unturned(flight.from, flight.angle), angle: flight.angle, image: true },
      dst: flight.toHand ? { rect: flight.to, angle: 0, image: true } : { point: flight.to },
      towards: Math.sign(flight.to.left - flight.from.left) || 1, bendMax: 220, swirl: true,
    });
  });
}

/** Beaten: the card burns from its bottom edge up and goes up in sparks. */
export function burn(flight) {
  ready(picture(flight.card), flight, (img) => {
    add({ ...flight, kind: 'burn', ms: BURN_MS, img, src: { rect: unturned(flight.from, flight.angle), angle: flight.angle, image: true } });
  });
}

// ---- getting the picture ----

function picture(card) {
  const url = new URL(cardImage(card), location.href).href;
  let img = pictures.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    pictures.set(url, img);
  }
  return img;
}

// the picture is usually ready (in the browser's cache): wait a moment if not, never long
function ready(img, flight, go) {
  if (!img || readMotion() !== 'on') { flight.fallback(); return; }
  if (img.complete && img.naturalWidth) { go(img); return; }
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    if (img.naturalWidth) go(img); else flight.fallback();
  };
  img.decode().then(once, once);
  setTimeout(once, 150);
}

// the card's picture as a grid of characters (null if it can not be read)
function cut(img) {
  try {
    const sample = document.createElement('canvas');
    sample.width = COLS;
    sample.height = ROWS;
    const s = sample.getContext('2d', { willReadFrequently: true });
    s.drawImage(img, 0, 0, COLS, ROWS);
    const data = s.getImageData(0, 0, COLS, ROWS).data;
    const at = (c, r) => { const i = (r * COLS + c) * 4; return [data[i], data[i + 1], data[i + 2]]; };
    // the card's background: the mean of four cells near the corners (inside the border)
    const corners = [at(2, 2), at(COLS - 3, 2), at(2, ROWS - 3), at(COLS - 3, ROWS - 3)];
    const bg = corners.reduce((a, b) => a.map((v, k) => v + b[k] / 4), [0, 0, 0]);
    const cells = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const colour = at(c, r);
        const stand = Math.min(1, Math.hypot(colour[0] - bg[0], colour[1] - bg[1], colour[2] - bg[2]) / 160);
        // the drawing gets bright characters in its own colours (lit up: they glow on the way), the background
        // of the card dim ones in the glow colour of the design, so the whole card travels and not only its pips
        const faint = stand < 0.12;
        const lift = faint ? 0 : 235 / Math.max(40, ...colour);
        const glow = faint ? GLOW : `rgb(${colour.map((v) => Math.min(255, Math.round(v * lift))).join(',')})`;
        cells.push({ c, r, char: faint ? ':' : RAMP[Math.round(stand * (RAMP.length - 1))], colour: glow, faint });
      }
    }
    return cells;
  } catch {
    return null;
  }
}

// ---- geometry ----

// the card's own rectangle (not turned) inside the box it takes on the screen while turned by `angle` degrees
function unturned(box, angle = 0, knownWidth = 0) {
  const a = (Math.abs(angle) * Math.PI) / 180;
  const width = knownWidth || box.width / (Math.cos(a) + RATIO * Math.sin(a));
  const height = width * RATIO;
  return { left: box.left + box.width / 2 - width / 2, top: box.top + box.height / 2 - height / 2, width, height };
}

// the middle of cell (c, r) of a card lying in `rect`, turned by `angle` degrees around its middle
function cellPoint(rect, angle, c, r) {
  const a = (angle * Math.PI) / 180;
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
  const dx = (c + 0.5) * (rect.width / COLS) - rect.width / 2, dy = (r + 0.5) * (rect.height / ROWS) - rect.height / 2;
  return { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
}

// ---- the cards on their way ----

function add(job) {
  const cells = cut(job.img);
  if (!cells) { job.fallback(); return; }
  const random = seeded(job.card * 7919 + job.ms);
  const { src, dst } = job;
  if (job.kind === 'fly') {
    const cellH = (end) => end.rect.height / ROWS;
    job.sizeFrom = src.rect ? cellH(src) : cellH(dst) * 0.6;
    job.sizeTo = dst.rect ? cellH(dst) : job.sizeFrom * 0.5;
  }
  job.bits = cells.map((cell) => {
    const bit = { ...cell, seed: random() };
    if (job.kind === 'burn') {
      // the flame front: the bottom row first, uneven across the card
      bit.home = cellPoint(src.rect, src.angle, cell.c, cell.r);
      bit.ignite = 0.1 + 0.5 * (1 - (cell.r + 0.5) / ROWS) + 0.08 * Math.sin(cell.c * 1.7 + job.card) + 0.05 * random();
      bit.rise = 40 + 60 * random();
      bit.sway = (random() - 0.5) * 30;
      return bit;
    }
    bit.start = src.rect ? cellPoint(src.rect, src.angle, cell.c, cell.r)
      : { x: src.scatter.left + random() * src.scatter.width, y: src.scatter.top + random() * src.scatter.height };
    bit.end = dst.rect ? cellPoint(dst.rect, dst.angle, cell.c, cell.r)
      : { x: dst.point.left + dst.point.width * (0.3 + 0.4 * random()), y: dst.point.top + dst.point.height * (0.3 + 0.4 * random()) };
    // the side of the card that faces where it goes leaves first
    const lead = job.towards > 0 ? 1 - cell.c / COLS : cell.c / COLS;
    bit.leave = 0.12 + 0.2 * lead + 0.1 * random();
    bit.arrive = bit.leave + 0.36 + 0.12 * random();
    const way = Math.hypot(bit.end.x - bit.start.x, bit.end.y - bit.start.y);
    // picked up: all characters bend the same way, so the cards swirl in; played: each its own way
    bit.bend = job.swirl ? (0.6 + 0.5 * random()) * Math.min(job.bendMax, way * 0.6) : (random() - 0.5) * Math.min(job.bendMax, way * 0.5);
    return bit;
  });
  job.born = performance.now() + job.delay;
  running.push(job);
  if (!frame) frame = requestAnimationFrame(draw);
}

function surface() {
  if (canvas?.isConnected) return;
  canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', zIndex: '41', pointerEvents: 'none' });
  document.body.append(canvas);
  ctx = canvas.getContext('2d');
}

function draw(now) {
  frame = 0;
  surface();
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(window.innerWidth * scale), h = Math.round(window.innerHeight * scale);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = running.length - 1; i >= 0; i--) {
    const job = running[i];
    const t = (now - job.born) / job.ms;
    if (t < 0) {
      // waiting for its turn: a card that is already gone from the screen stays where it was until then
      if (job.src.rect && job.src.image) wholeCard(job.img, job.src.rect, job.src.angle, 1);
      continue;
    }
    if (t >= 1) { running.splice(i, 1); job.onLand(); continue; }
    if (job.kind === 'burn') drawBurn(job, t, now); else drawFly(job, t, now);
  }
  if (running.length) frame = requestAnimationFrame(draw);
  else ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
}

function wholeCard(img, rect, angle, alpha) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(rect.left + rect.width / 2, rect.top + rect.height / 2);
  ctx.rotate((angle * Math.PI) / 180);
  ctx.drawImage(img, -rect.width / 2, -rect.height / 2, rect.width, rect.height);
  ctx.restore();
}

let font = '';
function setFont(size) {
  const next = FONT.replace('X', Math.max(6, Math.round(size)));
  if (next !== font) { ctx.font = next; font = next; }
}

function drawFly(job, t, now) {
  const { src, dst, img, bits } = job;
  font = '';
  // 1. the whole card fades where it was, as its characters light up
  if (src.image && t < 0.2) wholeCard(img, src.rect, src.angle, 1 - smooth(t / 0.2));
  // 3. the whole card appears where it goes, as its characters settle
  if (dst.image && t > 0.78) wholeCard(img, dst.rect, dst.angle, smooth((t - 0.78) / 0.22));
  // 2. the characters on their way, added to the light below them (they glow where they cross)
  ctx.globalCompositeOperation = 'lighter';
  const lightUp = smooth(Math.min(1, t / (src.image ? 0.14 : 0.25)));
  for (const bit of bits) {
    const p = smooth(Math.min(1, Math.max(0, (t - bit.leave) / (bit.arrive - bit.leave))));
    const moving = p > 0 && p < 1;
    // along a curve: the middle of the way bends sideways and a little up
    const mx = (bit.start.x + bit.end.x) / 2 - (bit.end.y - bit.start.y) * (bit.bend / 400);
    const my = (bit.start.y + bit.end.y) / 2 + (bit.end.x - bit.start.x) * (bit.bend / 400) - Math.abs(bit.bend) * 0.4;
    const x = (1 - p) * (1 - p) * bit.start.x + 2 * (1 - p) * p * mx + p * p * bit.end.x;
    const y = (1 - p) * (1 - p) * bit.start.y + 2 * (1 - p) * p * my + p * p * bit.end.y;
    // they grow a little on the way, so they read as characters and not as dust
    setFont(((1 - p) * job.sizeFrom + p * job.sizeTo) * (1 + 0.5 * Math.sin(Math.PI * p)));
    // the end: settling into the card, or (into a seat) going out where they arrive
    const fadeOut = dst.image ? (t > 0.82 ? 1 - smooth((t - 0.82) / 0.18) : 1) : 1 - smooth(Math.max(0, (p - 0.75) / 0.25));
    const char = moving && !bit.faint ? FLICKER[Math.floor(bit.seed * 97 + now / 70) % FLICKER.length] : bit.char;
    ctx.globalAlpha = lightUp * fadeOut * (bit.faint ? 0.45 : 1);
    ctx.fillStyle = bit.colour;
    ctx.fillText(char, x, y);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function drawBurn(job, t, now) {
  const { src, img, bits } = job;
  font = '';
  // the whole card turns into its characters first
  if (t < 0.12) wholeCard(img, src.rect, src.angle, 1 - smooth(t / 0.12));
  ctx.globalCompositeOperation = 'lighter';
  const lightUp = smooth(Math.min(1, t / 0.1));
  const size = (src.rect.height / ROWS) * 0.95;
  for (const bit of bits) {
    const age = (t - bit.ignite) / 0.4;
    if (age < 0) {
      // not burning yet; just before the flame reaches it, it glows with the heat
      const heat = Math.max(0, 1 + age * 6);
      setFont(size);
      ctx.globalAlpha = lightUp * (bit.faint && heat < 0.3 ? 0.45 : 1);
      ctx.fillStyle = heat > 0.3 ? '#ffb347' : bit.colour;
      ctx.fillText(heat > 0.6 ? '#' : bit.char, bit.home.x, bit.home.y);
      continue;
    }
    if (age >= 1) continue; // burnt out
    // a spark: up, swaying, cooling down through the colours of a fire
    const [, char, colour] = SPARK.find(([until]) => age <= until);
    const x = bit.home.x + bit.sway * age + 4 * Math.sin(now / 120 + bit.seed * 20) * age;
    const y = bit.home.y - bit.rise * age * (0.6 + 0.4 * age);
    setFont(size * (1 + 0.3 * (1 - age)));
    ctx.globalAlpha = (1 - age * age) * (bit.faint ? 0.55 : 1);
    ctx.fillStyle = colour;
    ctx.fillText(char, x, y);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

function smooth(f) {
  return f * f * (3 - 2 * f);
}

function seeded(seed) {
  let s = Math.abs(Math.floor(seed)) % 2147483646 + 1;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}
