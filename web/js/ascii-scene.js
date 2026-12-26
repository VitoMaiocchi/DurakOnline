// Draws a full-page ASCII scene in any colour per character, for the backdrops ported from @leo.code.art
// (web/js/ascii-ocean.js, web/js/ascii-hanriver.js). A scene fills one letter and one colour per cell; here each
// character's pixels are written in that colour into one picture of the whole page (many times faster than drawing
// thousands of characters one by one), and only the cells that changed since the last frame are written again.
// Behind everything (z-index -1, no clicks); dimmed by the opacity of the wrapper. The glow around the characters
// is a second canvas of one pixel per cell that the browser stretches and adds on top (mixing it into the big
// canvas here cost more than everything else together). Nothing runs while the tab is hidden; with
// Settings → Animations off it shows one still picture.

import { readMotion, onMotionChange } from './motion.js';

const FAMILY = "'JetBrains Mono', ui-monospace, monospace";
// how strong the scene is on each screen: the game needs calm around the table
const STRENGTH = { game: 0.34, replay: 0.34, lobby: 0.6, login: 0.8, gameover: 0.8, durak: 0.8 };

// What the backdrop may cost while cards are on the table. Each of these changes how it looks.
const BUSY = new Set(['game', 'replay']);
const GAME_REST = 2;        // the pause after a frame is at least this many times the time it took
const GAME_SCALE = 2;       // canvas pixels per CSS pixel, at most (2 is what the other screens use)
const GAME_FREEZE = false;  // true: one still picture while playing
const CELL_ZOOM = 1;        // size of the characters, all screens (1.25: about a third fewer cells)
// with a bigger share of the cells changed than this, the whole picture is sent at once (cheaper than in pieces)
const WHOLE_FROM = 0.2;

/**
 * scene: { fps, gameFps? (fewer frames while cards are on the table), stillAt, halo, cell(width, height) → [cellWidth, cellHeight] in CSS px,
 *          create(cols, rows) → (t) → { letters: Uint8Array, rgb: Uint8ClampedArray (3 per cell) },
 *          ready?: a promise, when there is something to load first }
 */
export function run(scene) {
  const box = document.createElement('div');
  box.className = 'backdrop-box';
  box.setAttribute('aria-hidden', 'true');
  Object.assign(box.style, { position: 'fixed', left: '0', top: '0', zIndex: '-1', pointerEvents: 'none', isolation: 'isolate' });
  const canvas = document.createElement('canvas');
  canvas.className = 'backdrop';
  canvas.style.display = 'block';
  const glow = document.createElement('canvas'); // one pixel per cell, as strong as its character is full: the halo
  glow.className = 'backdrop backdrop-glow';
  Object.assign(glow.style, { position: 'absolute', left: '0', top: '0', mixBlendMode: 'plus-lighter', opacity: scene.halo });
  box.append(canvas);
  if (scene.halo) box.append(glow);
  document.body.prepend(box);
  const ctx = canvas.getContext('2d');
  const glowCtx = glow.getContext('2d');

  // the grid and its size on the page are fixed by the window; `scale` (canvas pixels per CSS pixel) may differ by screen
  let cols = 0, rows = 0, cw = 0, ch = 0, size = '';
  let gw = 0, gh = 0, scale = 0;
  let glyphs = null, cover = null, draw = null, picture = null, pixels = null, halos = null, halo32 = null;
  let shownLetters = null, shownColours = null, everything = true; // what is on the canvas now
  let last = null; // the latest picture of the scene, to paint again at another scale
  let timer = 0, waiting = 0, stopped = false, busy = false;
  let begin = performance.now(), frozen = 0, time = 0;

  const wantedScale = () => Math.min(window.devicePixelRatio || 1, busy ? GAME_SCALE : 2);

  function layout() {
    const w = window.innerWidth, h = window.innerHeight;
    const base = Math.min(window.devicePixelRatio || 1, 2);
    // a phone's address bar comes and goes: the same width and nearly the same height needs no new scene
    const next = `${w}x${Math.ceil(h / 100)}@${base}`;
    if (next === size) return;
    size = next;
    const cell = scene.cell(w, h);
    const bw = Math.round(cell[0] * CELL_ZOOM * base), bh = Math.round(cell[1] * CELL_ZOOM * base);
    cw = bw / base;
    ch = bh / base;
    cols = Math.ceil((w * base) / bw);
    rows = Math.ceil((Math.ceil(h / 100) * 100 * base) / bh);
    for (const element of [canvas, glow]) {
      element.style.width = `${cols * cw}px`;
      element.style.height = `${rows * ch}px`;
    }
    glow.width = cols;
    glow.height = rows;
    halos = glowCtx.createImageData(cols, rows);
    halo32 = new Uint32Array(halos.data.buffer);
    shownLetters = new Uint8Array(cols * rows);
    shownColours = new Int32Array(cols * rows);
    last = null;
    scale = 0;
    resolution();
    draw = scene.create(cols, rows);
  }

  // the big canvas at the resolution this screen gets
  function resolution() {
    if (scale === wantedScale()) return false;
    scale = wantedScale();
    gw = Math.round(cw * scale);
    gh = Math.round(ch * scale);
    canvas.width = cols * gw;
    canvas.height = rows * gh;
    picture = ctx.createImageData(canvas.width, canvas.height);
    pixels = new Uint32Array(picture.data.buffer);
    makeAtlas();
    return true;
  }

  // every printable character once: which pixels of a cell it covers (and how much), and how full the cell is
  function makeAtlas() {
    const one = document.createElement('canvas');
    one.width = gw;
    one.height = gh;
    const a = one.getContext('2d', { willReadFrequently: true });
    const px = Math.min(gw / 0.6, gh * 0.95);
    a.font = `500 ${px}px ${FAMILY}`;
    a.textAlign = 'center';
    a.textBaseline = 'middle';
    a.fillStyle = a.strokeStyle = '#fff';
    a.lineWidth = px * 0.05;
    everything = true;
    cover = new Float32Array(128);
    glyphs = [];
    for (let n = 33; n < 127; n++) {
      a.clearRect(0, 0, gw, gh);
      a.fillText(String.fromCharCode(n), gw / 2, gh / 2);
      a.strokeText(String.fromCharCode(n), gw / 2, gh / 2);
      const data = a.getImageData(0, 0, gw, gh).data;
      const at = [], alpha = [];
      let sum = 0;
      for (let p = 0; p < gw * gh; p++) {
        const v = data[p * 4 + 3];
        if (!v) continue;
        at.push(Math.floor(p / gw) * gw * cols + (p % gw)); // where it is, from the cell's first pixel
        alpha.push((v << 24) >>> 0);
        sum += v;
      }
      glyphs[n] = { at: Int32Array.from(at), alpha: Uint32Array.from(alpha) };
      cover[n] = sum / (255 * gw * gh);
    }
  }

  // writes the cells that differ from what is on the canvas, and sends those stretches to it
  function paint({ letters, rgb }) {
    if (everything) pixels.fill(0);
    const width = cols * gw;
    const stretches = []; // [column, row, columns]
    let changed = 0;
    for (let r = 0, i = 0; r < rows; r++) {
      let from = -1, to = -1;
      for (let c = 0; c < cols; c++, i++) {
        let n = letters[i];
        if (n <= 32 || n > 126) n = 0;
        const colour = n ? (rgb[i * 3 + 2] << 16) | (rgb[i * 3 + 1] << 8) | rgb[i * 3] : 0; // a pixel's bytes are red, green, blue, alpha
        const was = shownLetters[i];
        if (!everything && n === was && colour === shownColours[i]) continue;
        shownLetters[i] = n;
        shownColours[i] = colour;
        changed++;
        halo32[i] = n ? (Math.round(255 * cover[n]) << 24) | colour : 0;
        const first = r * gh * width + c * gw;
        if (!everything) {
          // only the old character's pixels need clearing (the same character is simply written over)
          if (was && was !== n) {
            const { at } = glyphs[was];
            for (let k = 0; k < at.length; k++) pixels[first + at[k]] = 0;
          }
          // changed cells close to each other go in one stretch
          if (from >= 0 && c - to > 4) {
            stretches.push(from, r, to - from + 1);
            from = -1;
          }
          if (from < 0) from = c;
          to = c;
        }
        if (!n) continue;
        const { at, alpha } = glyphs[n];
        for (let k = 0; k < at.length; k++) pixels[first + at[k]] = alpha[k] | colour;
      }
      if (from >= 0) stretches.push(from, r, to - from + 1);
    }
    if (!changed) return;
    if (everything || changed > cols * rows * WHOLE_FROM) ctx.putImageData(picture, 0, 0);
    else {
      for (let k = 0; k < stretches.length; k += 3) {
        ctx.putImageData(picture, 0, 0, stretches[k] * gw, stretches[k + 1] * gh, stretches[k + 2] * gw, gh);
      }
    }
    if (scene.halo) glowCtx.putImageData(halos, 0, 0);
    everything = false;
  }

  function frame(t) {
    last = draw(t);
    paint(last);
  }

  function tick() {
    timer = 0;
    if (stopped) return;
    const moving = readMotion() === 'on';
    const still = busy && GAME_FREEZE;
    const start = performance.now();
    time = moving ? (still ? frozen : (start - begin) / 1000) : scene.stillAt;
    frame(time);
    // a slow device draws fewer frames and keeps time for the game: half of it, more while cards are on the table
    if (moving && !still && !document.hidden) {
      const fps = busy ? Math.min(scene.fps, scene.gameFps ?? scene.fps) : scene.fps;
      const wait = Math.max(1000 / fps, (performance.now() - start) * (busy ? GAME_REST : 2));
      timer = setTimeout(() => { waiting = requestAnimationFrame(tick); }, wait);
    }
  }
  function restart() {
    clearTimeout(timer);
    cancelAnimationFrame(waiting);
    tick();
  }
  // a browser may throw a canvas away in the background: paint every cell again, not only the changed ones
  function redraw() {
    everything = true;
    restart();
  }
  function resized() {
    layout();
    restart();
  }

  layout();
  scene.ready?.then(() => { if (!stopped) restart(); }); // pictures the scene had to load first
  // the font may arrive later than the first picture: draw the atlas again then
  document.fonts?.load(`500 14px ${FAMILY}`).then(() => { if (!stopped) { makeAtlas(); restart(); } }, () => {});
  window.addEventListener('resize', resized);
  document.addEventListener('visibilitychange', redraw);
  for (const element of [canvas, glow]) element.addEventListener('contextrestored', redraw);
  const offMotion = onMotionChange(restart);
  restart();

  return {
    setScreen(name) {
      box.style.opacity = STRENGTH[name] ?? 0.8;
      if (BUSY.has(name) === busy) return;
      busy = !busy;
      if (GAME_FREEZE) {
        // the scene goes on afterwards from where it stopped
        if (busy) frozen = time;
        else begin = performance.now() - frozen * 1000;
      }
      // the same scene, only painted again if this screen has another resolution
      if (resolution() && last) paint(last);
      if (GAME_FREEZE) restart();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      cancelAnimationFrame(waiting);
      window.removeEventListener('resize', resized);
      document.removeEventListener('visibilitychange', redraw);
      offMotion();
      box.remove();
    },
  };
}
