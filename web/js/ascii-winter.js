// A backdrop of the ASCII design (theme.json "effects": { "backdrop": "winter" }, loaded by web/js/effects.js):
// a winter evening in characters. A pink and orange sunset sky with clouds over distant hills, a big bare tree on
// the left, a fence along a trodden path that leads to a snowy cottage with warm windows and a smoking chimney.
// Snow falls in front of it all, drifting with a light wind; some flakes land and lie a moment before they melt.
//
// One canvas behind everything (z-index -1, no clicks), a grid of character cells like web/js/ascii-backdrop.js.
// The scene is drawn in code (gradients, noise, recursive branches, simple shapes), never from a picture: each cell
// gets a character, a colour and a brightness. That still picture is baked once (per size) into a canvas of its
// own; every frame copies it and then redraws only the few cells that move (snow, smoke, windows, stars).
// About 12 frames a second; nothing runs while the tab is hidden. With Settings → Animations off (or the system
// asking for less motion) it shows one still picture. The lobby has no turning suit here.
// Two looks of the same scene: "winter" leaves much of the sky dark and the shapes drawn in lines; "winter-bright"
// (startBright) fills every cell, the sky glowing, the cottage and the tree solid, a warm halo round the windows.

import { readMotion, onMotionChange } from './motion.js';
import { CELL_W, CELL_H, FONT, glyphAtlas, seeded } from './ascii-backdrop.js';

const FPS = 12;
const CHARS = " .,':-~=+*#%/\\|_()[]o";
const CH = Object.fromEntries([...CHARS].map((c, i) => [c, i]));
// alpha of the characters, from faint to bright: dim enough that panels and text on top stay easy to read
const LEVELS = [0.1, 0.16, 0.23, 0.32, 0.42, 0.55, 0.7];
const TOP = LEVELS.length - 1;
const COLOURS = {
  violet: '#7a48d0', plum: '#b03cb8', magenta: '#e8409a', rose: '#ff4d78', coral: '#ff7452', gold: '#ffbc60',
  cloud: '#ff5c8e', cloudLit: '#ff9a70', star: '#fff4fa',
  hill: '#6470d8', snow: '#aab2ff', snowPink: '#ff8cc4', white: '#eef0ff', print: '#7462d8',
  bark: '#a678e0', barkLit: '#e6dcff', farTree: '#9088e0', wood: '#c890b0',
  wall: '#d8d0f8', brick: '#d86e90', fire: '#ff5a3c', ember: '#ffb450', smoke: '#c8bcec',
};
const NAMES = Object.keys(COLOURS);
const C = Object.fromEntries(NAMES.map((n, i) => [n, i]));
// how strong the backdrop is on each screen: the game needs calm around the table (there only half the snow falls)
const LOOKS = {
  plain: { full: false, strength: { game: 0.5, replay: 0.5, lobby: 0.8 } },
  bright: { full: true, strength: { game: 0.4, replay: 0.4, lobby: 0.7 } },
};
const SMOKE_EVERY = 0.5;    // seconds between two puffs of smoke
const SMOKE_LIFE = 6;       // seconds a puff lasts

export function start() {
  return run(LOOKS.plain);
}
export function startBright() {
  return run(LOOKS.bright);
}

function run(look) {
  const canvas = document.createElement('canvas');
  canvas.className = 'backdrop';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', width: '100%', height: '100%', zIndex: '-1', pointerEvents: 'none' });
  document.body.prepend(canvas);
  const ctx = canvas.getContext('2d');
  const still = document.createElement('canvas'); // the baked scene without what moves
  const sctx = still.getContext('2d');

  let screen = '';
  let strength = 1;
  let atlas = null;
  let scale = 1, cols = 0, rows = 0, gw = 0, gh = 0;
  let scene = null;          // the composed cells and where the moving parts are, see compose()
  let flakes = [];
  let timer = 0;
  let stopped = false;
  const begin = performance.now();

  function layout() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // the atlas only depends on the pixel ratio (drawing it is a good part of a new layout)
    if (!atlas || dpr !== scale) atlas = glyphAtlas(CHARS, NAMES.map((n) => COLOURS[n]), LEVELS, dpr);
    scale = dpr;
    canvas.width = still.width = Math.round(window.innerWidth * scale);
    canvas.height = still.height = Math.round(window.innerHeight * scale);
    cols = Math.ceil(window.innerWidth / CELL_W);
    rows = Math.ceil(window.innerHeight / CELL_H);
    gw = CELL_W * scale;
    gh = CELL_H * scale;
    scene = compose(cols, rows, look.full);
    bake();
    flakes = makeFlakes(scene);
  }

  // the still picture: every composed cell copied from the atlas once
  function bake() {
    sctx.clearRect(0, 0, still.width, still.height);
    const { ch, colour, level } = scene;
    for (let i = 0; i < ch.length; i++) {
      if (!ch[i]) continue;
      sctx.drawImage(atlas, ch[i] * gw, (colour[i] * LEVELS.length + level[i]) * gh, gw, gh,
        (i % cols) * gw, Math.floor(i / cols) * gh, gw, gh);
    }
  }

  // one moving cell: what the still picture has there is replaced
  function cell(c, r, char, colour, level) {
    if (c < 0 || r < 0 || c >= cols || r >= rows || level < 0) return;
    const x = c * gw, y = r * gh;
    ctx.clearRect(x, y, gw, gh);
    ctx.drawImage(atlas, CH[char] * gw, (colour * LEVELS.length + Math.min(TOP, level)) * gh, gw, gh, x, y, gw, gh);
  }

  function frame(time) {
    const t = (time - begin) / 1000;
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = strength;
    ctx.drawImage(still, 0, 0);
    if (readMotion() !== 'on') return;
    // stars twinkle
    for (const s of scene.stars) {
      const glow = Math.sin(t * s.speed + s.phase);
      if (glow > 0.6) cell(s.c, s.r, glow > 0.9 ? '+' : '*', C.star, s.level + 1);
    }
    // the windows flicker like a fire inside: two slow waves and a rare dip
    for (const w of scene.lights) {
      const f = Math.sin(t * 1.7 + w.phase) + 0.6 * Math.sin(t * 4.3 + w.phase * 2.1);
      cell(w.c, w.r, '#', f > 0.9 ? C.ember : C.fire, TOP - (f < -1.1 ? 2 : f < 0.2 ? 1 : 0));
    }
    // smoke rises from the chimney, leans with the wind and fades
    const { chimney } = scene;
    const newest = Math.floor(t / SMOKE_EVERY);
    for (let k = 0; k * SMOKE_EVERY < SMOKE_LIFE; k++) {
      const n = newest - k;
      const age = t - n * SMOKE_EVERY;
      const life = age / SMOKE_LIFE;
      const wobble = Math.sin(age * 1.4 + hash(n, 3) * 6) * (3 + age * 2);
      const x = chimney.x + age * 7 + age * age * 1.2 + wobble;
      const y = chimney.y - age * 15;
      const char = life < 0.15 ? 'o' : life < 0.45 ? (n % 2 ? '(' : ')') : life < 0.75 ? '~' : '.';
      cell(Math.floor(x / CELL_W), Math.floor(y / CELL_H), char, C.smoke, Math.round(4 * (1 - life)));
    }
    // snow: far flakes are small and slow, near ones big and fast; the nearer ones land, lie a moment and melt
    const wind = 10 + 6 * Math.sin(t * 0.13);
    const w = window.innerWidth;
    for (let k = 0; k < flakes.length; k += screen === 'game' || screen === 'replay' ? 2 : 1) {
      const f = flakes[k];
      const fall = (f.land + CELL_H) / f.speed;
      const p = (t + f.offset) % (fall + f.rest);
      const flying = p < fall;
      const pf = Math.min(p, fall);
      const x = ((f.x + wind * pf + f.sway * Math.sin(pf * f.swing + f.offset)) % w + w) % w;
      const y = flying ? pf * f.speed - CELL_H : f.land;
      if (flying) cell(Math.floor(x / CELL_W), Math.floor(y / CELL_H), f.char, C.white, f.level);
      else cell(Math.floor(x / CELL_W), Math.floor(y / CELL_H), p - fall < f.rest / 2 ? ',' : '.', C.white, Math.round(f.level * (1 - (p - fall) / f.rest)));
    }
  }

  function tick() {
    timer = 0;
    if (stopped) return;
    frame(performance.now());
    if (readMotion() === 'on' && !document.hidden) timer = setTimeout(() => requestAnimationFrame(tick), 1000 / FPS);
  }
  function restart() {
    clearTimeout(timer);
    timer = 0;
    tick();
  }
  // a new layout costs tens of ms: wait until the size stops changing (a phone's address bar comes and goes)
  let resizing = 0;
  function resized() {
    clearTimeout(resizing);
    resizing = setTimeout(() => { layout(); restart(); }, 150);
  }

  layout();
  // the font may arrive later than the first picture: draw the atlas and the still picture again then
  document.fonts?.load(FONT).then(() => {
    if (stopped) return;
    atlas = glyphAtlas(CHARS, NAMES.map((n) => COLOURS[n]), LEVELS, scale);
    bake();
    restart();
  }, () => {});
  window.addEventListener('resize', resized);
  document.addEventListener('visibilitychange', restart);
  const offMotion = onMotionChange(restart);
  restart();

  return {
    setScreen(name) {
      const next = look.strength[name] ?? 1;
      if (next !== strength || name !== screen) { strength = next; screen = name; restart(); }
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(resizing);
      window.removeEventListener('resize', resized);
      document.removeEventListener('visibilitychange', restart);
      offMotion();
      canvas.remove();
    },
  };
}

// ---- the scene ----

// The whole picture as cells: ch (index into CHARS, 0 = empty), colour, level; plus where the stars, the lit
// windows and the chimney are, and where the snow begins (for the flakes that land). Later parts cover earlier ones.
// full: every cell filled and brighter, the bright look.
function compose(cols, rows, full) {
  const ch = new Uint8Array(cols * rows);
  const colour = new Uint8Array(cols * rows);
  const level = new Uint8Array(cols * rows);
  const put = (c, r, char, col, lvl) => {
    c = Math.round(c); r = Math.round(r);
    if (c < 0 || r < 0 || c >= cols || r >= rows) return;
    const i = r * cols + c;
    ch[i] = CH[char]; colour[i] = col; level[i] = Math.max(0, Math.min(TOP, Math.round(lvl)));
  };
  const clear = (c, r) => { if (c >= 0 && r >= 0 && c < cols && r < rows) ch[r * cols + c] = 0; };
  // draws a shape and empties the cells on both sides of it, so it stands out against the sky like a silhouette;
  // wide: a broader dark gap all round it (cells sideways, one above and below), for the dense bright sky
  const silhouette = (draw, wide = 0) => {
    const cells = [];
    draw((c, r, char, col, lvl) => cells.push([Math.round(c), Math.round(r), char, col, lvl]));
    for (const [c, r] of cells) {
      for (let d = 1; d <= 1 + wide; d++) { clear(c - d, r); clear(c + d, r); }
      if (wide) for (let d = -wide; d <= wide; d++) { clear(c + d, r - 1); clear(c + d, r + 1); }
    }
    for (const cell of cells) put(...cell);
  };
  const random = seeded(11);
  const portrait = cols * CELL_W < rows * CELL_H * 0.8;
  const horizon = Math.round(rows * (portrait ? 0.47 : 0.56));   // the first row of snow
  const sunC = cols * (portrait ? 0.5 : 0.43);
  const stars = [];
  const lights = [];

  // sky: dark violet at the top to pink and orange near the horizon, brightest where the sun has just set
  for (let r = 0; r < horizon; r++) {
    const f = r / horizon;
    for (let c = 0; c < cols; c++) {
      const dx = (c - sunC) / cols, dy = 1 - f;
      const glow = Math.exp(-(dx * dx * 7 + dy * dy * 9));
      // clouds: long streaks of noise, none at the very top, lit from below
      const band = smoothstep(0.05, 0.3, f) * (1 - smoothstep(0.85, 1, f));
      const cloud = Math.max(0, fbm(c / 22, r / 1.3) - (full ? 0.5 : 0.55)) * 4 * band;
      if (cloud > 0.06) {
        const lit = 0.3 + cloud + 0.4 * f + 0.3 * glow;
        if (full) put(c, r, ['=', '+', '*', '#', '%'][Math.min(4, Math.floor(cloud * 6))], f > 0.5 ? C.cloudLit : C.cloud, 2.5 + lit * 3);
        else put(c, r, ['-', '~', '=', '='][Math.min(3, Math.floor(cloud * 6))], f > 0.55 ? C.cloudLit : C.cloud, 1 + lit * 4.5);
        continue;
      }
      const b = 0.12 + 0.75 * f ** 1.4 + 0.45 * glow + (hash(c, r) - 0.5) * 0.07;
      const tint = glow > 0.7 ? C.gold : glow > 0.4 ? C.coral : f < 0.25 ? C.violet : f < 0.5 ? C.plum : f < 0.75 ? C.magenta : C.rose;
      if (full) {
        const lit = b + 0.35 * (1 - f);    // the high sky still glows
        put(c, r, ['-', '=', '=', '+', '*', '#', '%'][Math.min(6, Math.floor(lit * 5))], tint, 3 + lit * 3);
        continue;
      }
      if (b < 0.18) continue;
      put(c, r, [' ', '.', '.', ':', '-', '-', '=', '=', '+', '*', '#'][Math.min(10, Math.floor(b * 8))], tint, 1 + b * 5);
    }
  }
  // a few stars in the dark top of the sky
  for (let k = Math.round(cols * horizon / 260); k > 0; k--) {
    const c = Math.floor(random() * cols), r = Math.floor(random() * horizon * 0.3);
    put(c, r, '.', C.star, 3);
    stars.push({ c, r, level: 3, speed: 0.6 + random() * 1.2, phase: random() * 6.3 });
  }

  // two rows of hills along the horizon, higher on the left: dark shapes against the glow, snow on their crests
  const ridge = (c, height, seed) => horizon - Math.round(height * (0.35 + 0.65 * fbm(c / 14 + seed, seed)) * (1.25 - 0.6 * c / cols));
  for (const [height, seed, lvl] of [[rows * 0.12, 3.7, 4], [rows * 0.06, 9.1, 5]]) {
    for (let c = 0; c < cols; c++) {
      const top = ridge(c, height, seed);
      const slope = ridge(c + 1, height, seed) - top;
      put(c, top, slope < 0 ? '/' : slope > 0 ? '\\' : '_', lvl > 4 ? C.snow : C.hill, lvl);
      for (let r = top + 1; r < horizon; r++) {
        if (full) put(c, r, r === top + 1 ? '=' : ':', C.hill, r === top + 1 ? 3 : 2);
        else if (hash(c, r + 7) < 0.3) put(c, r, '.', C.hill, 2);
        else clear(c, r);
      }
    }
  }

  // the snow: sparse lilac grains, and long pink bands where the last light falls on it
  for (let r = horizon; r < rows; r++) {
    const g = (r - horizon) / Math.max(1, rows - horizon);
    for (let c = 0; c < cols; c++) {
      const pink = fbm(c / 26 + 40, r / (0.9 + g * 1.5)) + 0.12 * Math.exp(-6 * ((c - sunC) / cols) ** 2);
      if (full) {
        // lilac snow everywhere, bluer in the hollows, the pink light in long bright bands
        const shade = fbm(c / 11 + 7, r / 2.5);
        const b = 0.4 + 0.35 * g + (hash(c, r) - 0.5) * 0.4;
        if (pink > 0.57) put(c, r, ['-', '=', '+', '*'][Math.min(3, Math.floor((pink - 0.57) * 12))], C.snowPink, 2.5 + (pink - 0.57) * 12);
        else put(c, r, [':', '-', '=', '+'][Math.min(3, Math.floor(b * 4))], shade < 0.42 ? C.hill : C.snow, 2.5 + b * 3);
        continue;
      }
      if (pink > 0.62) put(c, r, ['-', '~', '=', '='][Math.min(3, Math.floor((pink - 0.62) * 16))], C.snowPink, 2 + (pink - 0.62) * 16);
      else if (hash(c, r) < 0.5 - 0.2 * g) put(c, r, hash(r, c) < 0.7 ? '.' : '-', C.snow, 2 + g);
    }
  }

  // the cottage, on the right (in the middle on phones), a little below the horizon: a gable end with the door
  // side running back to the right under a thick roof of snow
  const roofH = Math.max(4, Math.min(10, Math.round(Math.min(cols * 0.06, rows * 0.16))));
  const sideW = Math.round(roofH * (portrait ? 2.4 : 2.8));
  const wallH = roofH;
  const ax = Math.round(cols * (portrait ? 0.62 : 0.84) - sideW / 2);   // the apex of the gable
  const base = horizon + Math.max(2, Math.round(rows * 0.05));           // the row below the walls
  const ay = base - wallH - roofH;
  const wallTop = ay + roofH;
  const right = ax + roofH + sideW;
  // walls: a faint pale grain inside (lit and solid in the bright look), clear edges
  for (let r = ay + 1; r < base; r++) for (let c = ax - roofH; c < right; c++) clear(c, r);
  const grain = (r, from, to) => {
    if (full) for (let c = from - 1; c <= to; c++) put(c, r, c >= ax + roofH ? '=' : ':', C.wall, c >= ax + roofH ? 2 : 3);
    else for (let c = from; c < to; c += 2) put(c, r, '.', C.wall, 1);
  };
  for (let r = wallTop; r < base; r++) {
    grain(r, ax - roofH + 1, right);
    put(ax - roofH - 1, r, '|', C.wall, 4);
    put(ax + roofH - 1, r, '|', C.wall, 4);
    put(right, r, '|', C.wall, 4);
  }
  for (let k = 1; k < roofH; k++) grain(ay + k, ax - k + 1, ax + k - 1);
  // the roof: a long slope of snow, pink where it faces the sunset, the ridge on top
  for (let k = 0; k < roofH; k++) {
    for (let c = ax + k + 1; c <= ax + k + sideW; c++) {
      if (full) put(c, ay + k, k === roofH - 1 ? '=' : hash(c, k) < 0.6 ? '#' : '%', k < roofH * 0.6 ? C.white : C.snowPink, 6 - k / roofH);
      else put(c, ay + k, k === roofH - 1 ? '=' : hash(c, k) < 0.7 ? '~' : '-', k < roofH / 2 ? C.white : C.snowPink, 6 - (k / roofH) * 2);
    }
    put(ax + k + sideW + 1, ay + k, '\\', C.white, 5);
  }
  for (let c = ax + 1; c <= ax + sideW; c++) put(c, ay - 1, '_', C.white, 6);
  // the two edges of the gable, heavy with snow
  for (let k = 0; k < roofH; k++) {
    put(ax - k - 1, ay + k, '/', C.white, 6);
    put(ax + k, ay + k, '\\', C.white, 6);
  }
  for (let c = ax - roofH - 1; c < ax + roofH; c++) put(c, wallTop, '-', C.wall, 3);   // where gable and wall meet
  // warm windows ([##]) and the lit door; their cells are redrawn every frame (flicker)
  const glass = (c, r) => { put(c, r, '#', C.fire, TOP); lights.push({ c, r, phase: hash(c, r) * 6.3 }); };
  const pane = (c, r, width) => {
    // the bright look: a soft warm halo on the wall round the window
    if (full) for (let dr = -1; dr <= 1; dr++) for (let dc = -2; dc <= width + 1; dc++) put(c + dc, r + dr, dr ? ':' : '+', C.ember, dr ? 2 : 3);
    put(c - 1, r, '[', C.wall, 4);
    put(c + width, r, ']', C.wall, 4);
    for (let k = 0; k < width; k++) glass(c + k, r);
  };
  pane(ax - 1, ay + roofH - 2, 2);
  const lower = wallTop + 1 + Math.floor((wallH - 2) / 3);
  pane(ax - roofH + 1, lower, 2);
  if (roofH >= 5) pane(ax + roofH - 4, lower, 2);
  const door = ax + roofH + Math.round(sideW * 0.45);
  for (let c = ax + roofH + 2; c < right - 3; c += 5) if (c + 3 < door || c > door + 3) pane(c, lower, 2);
  for (let r = base - 3; r < base; r++) {
    put(door - 1, r, '|', C.wall, 4);
    put(door + 2, r, '|', C.wall, 4);
    glass(door, r);
    glass(door + 1, r);
  }
  put(door - 1, base - 4, '_', C.wall, 4); put(door, base - 4, '_', C.wall, 4);
  put(door + 1, base - 4, '_', C.wall, 4); put(door + 2, base - 4, '_', C.wall, 4);
  // snow banked against the walls, with the warm light spilling on it
  for (let c = ax - roofH - 2; c <= right + 2; c++) put(c, base, c >= door - 1 && c <= door + 2 ? '_' : '~', C.white, 5);
  for (let c = ax - roofH; c <= right; c++) if (full || hash(c, base + 1) < 0.5) put(c, base + 1, full ? '=' : '.', C.ember, 3);
  // the chimney on the ridge; the smoke starts above it
  const chim = ax + Math.round(sideW * 0.65);
  for (let r = ay - 2; r < ay; r++) { put(chim, r, '|', C.brick, 5); put(chim + 1, r, '|', C.brick, 5); }
  put(chim, ay - 3, '_', C.white, 5);
  put(chim + 1, ay - 3, '_', C.white, 5);
  const chimney = { x: (chim + 1) * CELL_W, y: (ay - 3) * CELL_H };

  // the path of trodden snow from the bottom to the door, wider near the viewer, with footprints
  const doorX = door + 0.5;
  const bottomX = cols * (portrait ? 0.4 : 0.5);
  for (let r = base + 1; r < rows; r++) {
    const s = (r - base) / Math.max(1, rows - 1 - base);
    const mid = doorX + (bottomX - doorX) * (s * s * (3 - 2 * s)) + Math.sin(s * 3.5) * cols * 0.03;
    const half = 0.8 + s * cols * (portrait ? 0.14 : 0.06);
    for (let c = Math.ceil(mid - half); c <= Math.floor(mid + half); c++) {
      if (full) put(c, r, hash(c, r + 3) < 0.5 ? '#' : '*', C.snowPink, 4.5 + s * 1.5);
      else put(c, r, hash(c, r + 3) < 0.6 ? '=' : '~', C.snowPink, 3 + s * 2);
    }
    put(mid + (r % 2 ? -0.6 : 0.6) * Math.max(1, half * 0.35), r, s > 0.45 ? 'o' : '.', C.print, 5);
  }

  // small bare trees far away, beside the cottage and on the left
  const farTrees = portrait ? [[right + 3, 0.8], [cols * 0.06, 0.6]] : [[right + 4, 1], [right + 10, 0.8], [cols * 0.05, 0.7], [cols * 0.4, 0.5]];
  for (const [c, k] of farTrees) {
    silhouette((stamp) => tree(stamp, (c + 0.5) * CELL_W, (horizon + 1) * CELL_H, rows * CELL_H * 0.14 * k, 5, C.farTree, full ? 4 : 3, false, seeded(Math.round(c * 7 + 3))));
  }

  // the big tree on the left, in front of the hills
  const treeX = cols * CELL_W * (portrait ? 0.14 : 0.16);
  const treeY = (horizon + (rows - horizon) * 0.22) * CELL_H;
  // in the bright look pale bark with a wider dark gap round it, or it is lost in the glowing sky
  silhouette((stamp) => tree(stamp, treeX, treeY, Math.min(treeY * 0.95, rows * CELL_H * (portrait ? 0.42 : 0.6)), cols > 150 ? 6 : 5, full ? C.barkLit : C.bark, full ? 6 : 5, full, seeded(5)), full ? 2 : 0);

  // the fence: from beside the tree down to the bottom left, posts growing as they come nearer
  const f0 = { x: treeX + cols * CELL_W * 0.12, y: treeY - CELL_H }, f1 = { x: -CELL_W * 2, y: rows * CELL_H * 0.93 };
  let prev = null;
  for (let s = 0; s <= 1.0001; s += 0.12) {
    const e = s * s * 0.5 + s * 0.5;                // nearer posts further apart
    const x = f0.x + (f1.x - f0.x) * e, y = f0.y + (f1.y - f0.y) * e;
    const tall = CELL_H * (1.2 + 3.2 * e);
    const post = { x, y, tall };
    line(put, x, y, x, y - tall, C.wood, 5);
    put(x / CELL_W - 0.5, (y - tall) / CELL_H - 1, '.', C.white, 5);
    if (prev) {
      for (const h of [0.85, 0.45]) line(put, prev.x, prev.y - prev.tall * h, x, y - tall * h, C.wood, 4, h > 0.5 ? C.white : null);
    }
    prev = post;
  }

  return { ch, colour, level, stars, lights, chimney, horizon };
}

// a bare tree: the trunk splits again and again, always reaching upwards; thick limbs carry a little snow.
// solid: a heavier trunk and limbs
function tree(put, x, y, height, depth, colour, lvl, solid, random) {
  const grow = (x0, y0, length, angle, d) => {
    angle = Math.min(-0.55, Math.max(-Math.PI + 0.55, angle));
    const x1 = x0 + Math.cos(angle) * length, y1 = y0 + Math.sin(angle) * length;
    const thick = (d === depth ? 3 : d === depth - 1 ? 2 : 1) + (solid && d >= depth - 2 ? 1 : 0);   // in cells
    for (let k = 0; k < thick; k++) {
      const off = (k - (thick - 1) / 2) * CELL_W;
      line(put, x0 + off, y0, x1 + off * 0.6, y1, colour, d >= depth - 1 ? lvl + 1 : d <= 2 ? lvl - 2 : lvl, d < depth && d >= depth - 2 ? C.white : null);
    }
    if (d <= 1) return;
    const children = d === depth ? 3 : 2;
    for (let k = 0; k < children; k++) {
      const spread = (k / (children - 1) - 0.5) * (d === depth ? 1.3 : 0.75 + random() * 0.3);
      grow(x1, y1, length * (0.72 + random() * 0.1), angle + spread + (random() - 0.5) * 0.25, d - 1);
    }
  };
  grow(x, y, height * 0.28, -Math.PI / 2 + (random() - 0.5) * 0.1, depth);
}

// a straight line of cells, each character following the slope (- / | \); snow (a colour) on top of flat parts
function line(put, x0, y0, x1, y1, colour, lvl, snow = null) {
  const dx = x1 - x0, dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx) / CELL_W, Math.abs(dy) / CELL_H) * 1.5));
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const a = ((deg % 180) + 180) % 180;      // 0 = flat, 90 = upright
  const char = a < 22 || a > 158 ? '-' : a < 68 ? '\\' : a < 112 ? '|' : '/';
  for (let k = 0; k <= steps; k++) {
    const c = Math.floor((x0 + (dx * k) / steps) / CELL_W), r = Math.floor((y0 + (dy * k) / steps) / CELL_H);
    put(c, r, char, colour, lvl);
    if (snow !== null && char !== '|' && hash(c, r) < 0.6) put(c, r - 1, '.', snow, lvl);
  }
}

// the falling snow, the same at every visit: far, middle and near flakes; the nearer ones land on the snow
function makeFlakes(scene) {
  const random = seeded(23);
  const w = window.innerWidth, h = window.innerHeight;
  const count = Math.round((w * h) / 5200);
  return Array.from({ length: count }, () => {
    const depth = random();
    const near = depth > 0.82, mid = depth > 0.45;
    const groundY = scene.horizon * CELL_H;
    return {
      x: random() * w,
      speed: near ? 70 + random() * 40 : mid ? 40 + random() * 22 : 22 + random() * 14,   // CSS px a second
      char: near ? '*' : mid ? (random() < 0.5 ? "'" : '+') : '.',
      level: near ? 5 : mid ? 4 : 2,
      land: mid ? groundY + random() * (h - groundY) : h + CELL_H,
      rest: mid ? 2 + random() * 3 : 0,     // seconds a landed flake lies before it melts
      sway: 6 + random() * 14,
      swing: 0.6 + random() * 1.2,
      offset: random() * 60,
    };
  });
}

// ---- noise ----

// a random number from 0 to 1 for two whole numbers, always the same one
function hash(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// smooth random hills of values from 0 to 1
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = smoothstep(0, 1, x - xi), fy = smoothstep(0, 1, y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm(x, y) {
  return 0.55 * noise(x, y) + 0.3 * noise(x * 2.1 + 5.2, y * 2.1 + 1.3) + 0.15 * noise(x * 4.3 + 9.7, y * 4.3 + 7.1);
}

function smoothstep(a, b, x) {
  const f = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return f * f * (3 - 2 * f);
}
