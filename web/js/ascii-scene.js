// Draws a full-page ASCII scene in any colour per character, for the backdrops ported from @leo.code.art
// (web/js/ascii-ocean.js, web/js/ascii-hanriver.js). A scene fills one letter and one colour per cell; here each
// character's pixels are written in that colour into one picture of the whole page (many times faster than drawing
// thousands of characters one by one). One canvas behind everything (z-index -1, no clicks); dimmed by the canvas opacity. Nothing runs
// while the tab is hidden; with Settings → Animations off it shows one still picture.

import { readMotion, onMotionChange } from './motion.js';

const FAMILY = "'JetBrains Mono', ui-monospace, monospace";
// how strong the scene is on each screen: the game needs calm around the table
const STRENGTH = { game: 0.34, replay: 0.34, lobby: 0.6, login: 0.8, gameover: 0.8, durak: 0.8 };

/**
 * scene: { fps, stillAt, halo, cell(width, height) → [cellWidth, cellHeight] in CSS px,
 *          create(cols, rows) → (t) → { letters: Uint8Array, rgb: Uint8ClampedArray (3 per cell) } }
 */
export function run(scene) {
  const canvas = document.createElement('canvas');
  canvas.className = 'backdrop';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', left: '0', top: '0', zIndex: '-1', pointerEvents: 'none' });
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  const glow = document.createElement('canvas'); // one pixel per cell, as strong as its character is full: the halo

  let cols = 0, rows = 0, gw = 0, gh = 0, size = '';
  let glyphs = null, cover = null, draw = null, picture = null, pixels = null, halos = null;
  let timer = 0, waiting = 0, stopped = false;
  const begin = performance.now();

  function layout() {
    const w = window.innerWidth, h = window.innerHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    // a phone's address bar comes and goes: the same width and nearly the same height needs no new scene
    const next = `${w}x${Math.ceil(h / 100)}@${scale}`;
    if (next === size) return;
    size = next;
    const [cw, ch] = scene.cell(w, h);
    gw = Math.round(cw * scale);
    gh = Math.round(ch * scale);
    cols = Math.ceil((w * scale) / gw);
    rows = Math.ceil((Math.ceil(h / 100) * 100 * scale) / gh);
    canvas.width = cols * gw;
    canvas.height = rows * gh;
    canvas.style.width = `${canvas.width / scale}px`;
    canvas.style.height = `${canvas.height / scale}px`;
    glow.width = cols;
    glow.height = rows;
    picture = ctx.createImageData(canvas.width, canvas.height);
    pixels = new Uint32Array(picture.data.buffer);
    halos = glow.getContext('2d').createImageData(cols, rows);
    makeAtlas();
    draw = scene.create(cols, rows);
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

  function frame(t) {
    const { letters, rgb } = draw(t);
    pixels.fill(0);
    for (let i = 0; i < letters.length; i++) {
      const n = letters[i];
      const R = rgb[i * 3], G = rgb[i * 3 + 1], B = rgb[i * 3 + 2];
      const p = i * 4;
      halos.data[p] = R;
      halos.data[p + 1] = G;
      halos.data[p + 2] = B;
      halos.data[p + 3] = 255 * (cover[n] || 0);
      if (n <= 32) continue;
      const colour = (B << 16) | (G << 8) | R; // a pixel's bytes are red, green, blue, alpha
      const first = Math.floor(i / cols) * gh * canvas.width + (i % cols) * gw;
      const { at, alpha } = glyphs[n];
      for (let k = 0; k < at.length; k++) pixels[first + at[k]] = alpha[k] | colour;
    }
    ctx.putImageData(picture, 0, 0);
    if (scene.halo) {
      glow.getContext('2d').putImageData(halos, 0, 0);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = scene.halo;
      ctx.drawImage(glow, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  function tick() {
    timer = 0;
    if (stopped) return;
    const moving = readMotion() === 'on';
    const start = performance.now();
    frame(moving ? (start - begin) / 1000 : scene.stillAt);
    // a slow device draws fewer frames and keeps at least half its time for the game
    if (moving && !document.hidden) {
      const wait = Math.max(1000 / scene.fps, (performance.now() - start) * 2);
      timer = setTimeout(() => { waiting = requestAnimationFrame(tick); }, wait);
    }
  }
  function restart() {
    clearTimeout(timer);
    cancelAnimationFrame(waiting);
    tick();
  }
  function resized() {
    layout();
    restart();
  }

  layout();
  // the font may arrive later than the first picture: draw the atlas again then
  document.fonts?.load(`500 14px ${FAMILY}`).then(() => { if (!stopped) { makeAtlas(); restart(); } }, () => {});
  window.addEventListener('resize', resized);
  document.addEventListener('visibilitychange', restart);
  const offMotion = onMotionChange(restart);
  restart();

  return {
    setScreen(name) {
      canvas.style.opacity = STRENGTH[name] ?? 0.8;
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
