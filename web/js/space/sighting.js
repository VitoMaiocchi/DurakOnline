// The space design's walk to the camp (docs/space/ROADMAP.md step B7, docs/space/plans/B7.md): at the first game start
// in a room, the binoculars come up, find the Soviet flag and the camp, the eye hops there and looks down at the table.
// Then the overlay fades and the game screen underneath shows. ./backdrop.js decides whether it plays.
//
// prepareSighting() loads the pictures while the lobby shows; playSighting() puts the overlay up in the same task, so
// the table is not seen for an instant before it. Only transform, opacity and visibility change while it plays.
// The ground is two pictures seen from above, laid flat before CSS's own 3D camera, which stands where the camera of
// the arrival picture stood (tools/space/camp.py); camp and flag are flat pictures at their distances, 1:1 with that
// picture when the walk ends. tools/space/build.py makes all of them (parts arrival, camp, walk).

import { svg as shape } from '../dom.js';

const ASSETS = '/themes/space/assets/';
const V = '?v=1';

// the arrival picture's camera (camp.py prints it): width of view, looking down by, height above the camp's ground
const FOV = 68, PITCH = 8.6492 * Math.PI / 180, EYE = 1.4741;
const CAMP = 4.6, FLAG = [1.85, 7.6];                                  // metres ahead (and right) of where the walk ends
const PLATES = { near: [0, 6, 14], far: [0, -3.5, 33] };               // camp.py PLATES: centre x, y and side
const HILLS_FOV = 40;
const AWAY = 14;                                                       // metres the walk covers
const HOPS = 3, HOP = 0.16;                                            // how many, and how high (m)
const T = { binos: 1.2, sight: 2, walk: 3.1, down: 0.8 };              // seconds
const END = T.binos + T.sight + T.walk + T.down;
const FADE_MS = 500;                                                   // the game screen comes through at the end
// which of the seven seats are taken, by the number of players (camp.py USED)
const USED = { 2: [3], 3: [2, 4], 4: [1, 3, 5], 5: [1, 2, 4, 5], 6: [1, 2, 3, 4, 5], 7: [0, 1, 2, 4, 5, 6], 8: [0, 1, 2, 3, 4, 5, 6] };

const clamp = (u) => Math.min(Math.max(u, 0), 1);
const smooth = (u) => { u = clamp(u); return u * u * (3 - 2 * u); };
const part = (t, from, to) => clamp((t - from) / (to - from));
const lerp = (a, b, u) => a + (b - a) * u;

async function load(path) {
  const img = new Image();
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.src = ASSETS + path + V;
  await img.decode();
  return img;
}

/** Every picture of the walk, decoded. Rejects if one cannot be had. `emblem`: the flag with hammer and sickle. */
export async function prepareSighting({ tier, emblem }) {
  const response = await fetch(`${ASSETS}arrival/layout.json${V}`);
  if (!response.ok) throw new Error('no layout.json');
  const { size, layers } = (await response.json())[tier];
  const paths = {
    bg: `arrival/${tier}/bg.jpg`,
    flag: `arrival/${tier}/flag-${emblem ? 'emblem' : 'star'}.png`,
    ground: `camp/${tier}/ground.jpg`,
    hills: `walk/${tier}/hills.jpg`,
    near: `walk/${tier}/near.jpg`,
    far: `walk/${tier}/far.jpg`,
    binos: `walk/${tier}/binos.png`,
  };
  for (const name of Object.keys(layers)) {
    if (/^table-|^seat\d-(0|shadow)$/.test(name)) paths[name] = `arrival/${tier}/${name}.png`;
  }
  const entries = await Promise.all(Object.entries(paths).map(async ([name, path]) => [name, await load(path)]));
  return { tier, size, layers, emblem, pictures: Object.fromEntries(entries) };
}

/**
 * Plays the walk over the game screen. `still` are copies of the lobby's still pictures, `players` how many take part.
 * A tap or Escape skips. `cancel()` ends it at once, `cancel(true)` with a short fade; `done` resolves when it is gone.
 */
export function playSighting({ data, players, still }) {
  const { size, layers, pictures } = data;
  const overlay = document.createElement('div');
  overlay.className = 'space-sighting';
  overlay.setAttribute('aria-hidden', 'true');
  const app = document.getElementById('app');

  let finished = false, raf = 0, failsafe = 0, resolve;
  const done = new Promise((r) => { resolve = r; });
  const stop = (fade) => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    clearTimeout(failsafe);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', onHidden);
    removeEventListener('resize', onResize);
    if (app) app.inert = false;
    const release = () => { overlay.remove(); resolve(); };
    // the overlay stays for the fade and takes the rest of the tap, so that it does not press a card underneath
    if (fade && !document.hidden) {
      overlay.style.transition = `opacity ${FADE_MS}ms`;
      overlay.style.opacity = 0;
      setTimeout(release, FADE_MS);
    } else release();
  };
  const skip = () => stop(true);
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); skip(); } };
  const onHidden = () => { if (document.hidden) stop(); };
  let W = 0, H = 0;
  // a phone's address bar fires resize too: only a turn or a change of width matters
  const onResize = () => { if (overlay.clientWidth !== W) skip(); };

  const el = (className, parent) => {
    const e = parent.appendChild(document.createElement('div'));
    e.className = className;
    return e;
  };
  const put = (img, className, parent) => {
    img.className = className;
    parent.append(img);
    return img;
  };

  document.body.append(overlay);
  W = overlay.clientWidth;
  H = overlay.clientHeight;
  const tall = H > W;

  // the arrival picture covers the screen; everything else is measured on it
  const cw = Math.max(W, H * size[0] / size[1]), ch = cw * size[1] / size[0];
  const f = cw / 2 / Math.tan(FOV / 2 * Math.PI / 180);
  const horizon = ch / 2 - f * Math.tan(PITCH);
  const sin = Math.sin(PITCH), cos = Math.cos(PITCH);
  // where a point x right, d ahead and `up` above the ground shows, in pixels of the picture
  const project = (x, d, up, eye) => {
    const down = eye - up, ahead = d * cos + down * sin;
    return [cw / 2 + f * x / ahead, ch / 2 + f * (down * cos - d * sin) / ahead, ahead];
  };

  const world = el('sighting-fill sighting-world', overlay);
  const comp = el('sighting-comp', world);
  Object.assign(comp.style, { left: (W - cw) / 2 + 'px', top: (H - ch) / 2 + 'px', width: cw + 'px', height: ch + 'px' });
  put(pictures.bg, 'sighting-fill', comp);
  // the hills through a narrower lens, for the binoculars: the same hills, sharper
  const hillsWide = pictures.hills.naturalWidth, hillsHigh = pictures.hills.naturalHeight;
  const hw = f * 2 * Math.tan(HILLS_FOV / 2 * Math.PI / 180), hh = hw * hillsHigh / hillsWide;
  const hills = el('sighting-hills', comp);
  Object.assign(hills.style, { left: (cw - hw) / 2 + 'px', top: horizon - hh / 2 + 'px', width: hw + 'px', height: hh + 'px' });
  put(pictures.hills, 'sighting-fill', hills);

  const scene = el('sighting-fill', comp);
  scene.style.perspective = f + 'px';
  const plates = ['far', 'near'].map((name) => {
    const img = put(pictures[name], `sighting-plate sighting-${name}`, scene);
    const [x0, y0, side] = PLATES[name];
    const per = img.naturalWidth / side;                               // picture pixels per metre
    Object.assign(img.style, { left: cw / 2 + 'px', top: ch / 2 + 'px', width: img.naturalWidth + 'px', height: img.naturalHeight + 'px' });
    return (m, eye) => {
      const X = (x0 - side / 2) * per, c = (y0 + side / 2 + m) * per, h = eye * per;
      img.style.transform = `matrix3d(1,0,0,0, 0,${sin},${cos},0, 0,0,1,0, ${X},${h * cos - c * sin},${f - c * cos - h * sin},1)`;
    };
  });

  const one = cw / size[0];
  const flagName = data.emblem ? 'flag-emblem' : 'flag-star';
  const [fx, fy, fw, fhigh] = layers[flagName];
  const flag = put(pictures.flag, 'sighting-sprite sighting-flag', comp);
  Object.assign(flag.style, { width: fw * one + 'px', height: fhigh * one + 'px' });
  // the camp as two pictures, so that little has to move: the table with my stool and everyone's shadows, and the figures
  const used = USED[Math.min(Math.max(players, 2), 8)];
  const table = 'table-' + (used.includes(0) ? 'l' : used.includes(1) ? 'm' : 's');
  const seats = [1, 2, 3, 4, 5, 0, 6].filter((s) => used.includes(s));
  const camp = [[table, ...used.map((s) => `seat${s}-shadow`)], seats.map((s) => `seat${s}-0`)].map((names, i) => {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = size;
    const g = canvas.getContext('2d');
    for (const name of names) g.drawImage(pictures[name], layers[name][0], layers[name][1]);
    canvas.className = i ? 'sighting-sprite' : 'sighting-sprite sighting-ground-things';
    Object.assign(canvas.style, { width: cw + 'px', height: ch + 'px' });
    comp.append(canvas);
    return canvas;
  });
  const stand = (element, x, d, left, top) => {
    const [u0, v0, z0] = project(x, d, 0, EYE);
    return (m, eye) => {
      const [u, v, z] = project(x, d + m, 0, eye);
      const k = z0 / z;
      element.style.transform = `translate(${u + (left - u0) * k}px, ${v + (top - v0) * k}px) scale(${k})`;
    };
  };
  const movers = [...plates, stand(flag, FLAG[0], FLAG[1], fx * one, fy * one), ...camp.map((c) => stand(c, 0, CAMP, 0, 0))];

  const stills = el('sighting-fill', overlay);
  stills.append(...still);
  const down = put(pictures.ground, 'sighting-fill sighting-cover', overlay);
  // the moment the glasses reach the eyes: all black, behind which the view changes
  const dark = el('sighting-fill sighting-dark', overlay);
  const binos = put(pictures.binos, 'sighting-fill sighting-cover', overlay);
  overlay.insertBefore(binos, dark);
  if (tall) {   // the whole picture at twice the screen's width, standing on its lower edge, so that both hands show
    binos.className = 'sighting-hands';
    Object.assign(binos.style, { left: -W / 2 + 'px', width: 2 * W + 'px', height: W * 9 / 8 + 'px' });
  }

  // the eyepieces: black all round two circles
  const R = Math.min(H * 0.46, W * (tall ? 0.46 : 0.27)), gap = R * (tall ? 0.25 : 0.72);
  const svg = (name, attributes, parent) => {
    const node = shape(name, attributes);
    parent?.append(node);
    return node;
  };
  const mask = svg('svg', { class: 'sighting-fill', viewBox: `0 0 ${W} ${H}` }, overlay);
  const defs = svg('defs', {}, mask);
  const rim = svg('radialGradient', { id: 'space-rim' }, defs);
  // black with a soft edge; where the two circles overlap they simply add up, without a blend mode
  svg('stop', { offset: 0.93, 'stop-color': '#000' }, rim);
  svg('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': 0 }, rim);
  const all = { x: -W, y: -H, width: 3 * W, height: 3 * H };
  const holes = svg('mask', { id: 'space-holes', maskUnits: 'userSpaceOnUse', ...all }, defs);
  svg('rect', { ...all, fill: '#fff' }, holes);
  for (const side of [-1, 1]) {
    svg('circle', { cx: W / 2 + side * gap, cy: H / 2, r: R, fill: 'url(#space-rim)' }, holes);
  }
  svg('rect', { ...all, fill: '#000', mask: 'url(#space-holes)' }, mask);

  // where the binoculars look: (seconds into the sighting, point of the picture). Things stand AWAY metres further off
  const at = (x, d, up) => project(x, d + AWAY, up, EYE).slice(0, 2);
  const shrunk = (CAMP + AWAY) / CAMP;
  const flagAt = at(FLAG[0] + 0.3, FLAG[1], 1.9), mid = at(0, CAMP, 0.9), from = [cw / 2 - cw * 0.22, horizon];
  const looks = tall
    ? [[0, from], [0.55, flagAt], [0.75, flagAt], [1.55, [cw / 2 - cw * 0.33 / shrunk, mid[1]]], [2, mid]]   // across the camp
    : [[0, from], [0.7, flagAt], [1.05, flagAt], [1.55, mid], [2, mid]];
  const zoom = tall ? 2.2 : 2.9;
  const lookAt = (s) => {
    let k = 0;
    while (k < looks.length - 2 && looks[k + 1][0] <= s) k++;
    const [[a, p], [b, r]] = [looks[k], looks[k + 1]];
    const u = smooth(part(s, a, b));
    return [lerp(p[0], r[0], u), lerp(p[1], r[1], u)];
  };

  const show = (node, yes) => { node.style.visibility = yes ? 'visible' : 'hidden'; };
  function draw(t) {
    const looking = t - T.binos, w = looking - T.sight, d = w - T.walk;
    // walking: metres still to go, and the height of the eye
    const u = part(w, 0, T.walk);
    const m = AWAY * (1 - (0.35 * u + 0.65 * smooth(u)));
    const eye = EYE + HOP * Math.abs(Math.sin(Math.PI * HOPS * u)) * (1 - 0.6 * u);
    for (const move of movers) move(m, eye);
    const cover = smooth(part(u, 0.8, 1));                             // the arrival picture takes over from the plates
    pictures.near.style.opacity = pictures.far.style.opacity = 1 - cover;
    // each hop lifts the whole view and dips it a little on landing
    const hopping = w > 0 && u < 1 ? (1 - 0.5 * u) * smooth(part(u, 0, 0.08)) * (1 - smooth(part(u, 0.9, 1))) : 0;
    const bob = (Math.abs(Math.sin(Math.PI * HOPS * u)) - 0.4) * 0.028 * ch * hopping;

    // through the glasses: magnified, the point looked at in the middle; taken away as the walk begins
    const through = t >= T.binos * 0.82 ? 1 - smooth(part(w, 0, 0.45)) : 0;
    const z = lerp(1, zoom, through);
    let [lx, ly] = lookAt(Math.min(Math.max(looking, 0), T.sight));
    lx += 2.2 * Math.sin(5.1 * t) + 1.3 * Math.sin(11.3 * t);          // hands are never quite still
    ly += 1.6 * Math.sin(6.7 * t + 1);
    const px = lx + (W - cw) / 2, py = ly + (H - ch) / 2;
    world.style.transform = `translate(${lerp(px, W / 2, through) - px * z}px, ${lerp(py, H / 2, through) - py * z}px) scale(${z})`;
    hills.style.opacity = smooth(part(through, 0.05, 0.6));

    // the lobby's still, then the glasses come up from below and pass the eyes
    show(stills, t < T.binos * 0.82);
    const up = smooth(part(t, 0, T.binos * 0.62)), past = smooth(part(t, T.binos * 0.55, T.binos * 0.85));
    show(binos, t < T.binos * 0.82);
    binos.style.transform = `translateY(${(1 - up) * (tall ? 100 : 70) - past * (tall ? 30 : 8)}%) scale(${1 + past * 2.6})`;
    const off = smooth(part(w, 0, 0.45));
    dark.style.opacity = t < T.binos * 0.82 ? smooth(part(t, T.binos * 0.66, T.binos * 0.82)) : 1 - smooth(part(t, T.binos * 0.82, T.binos));
    show(dark, t > T.binos * 0.66 && t < T.binos);
    show(mask, t >= T.binos * 0.82 && off < 1);
    mask.style.transform = `scale(${1 + off * 2.2})`;

    // the look down: the arrival view tips up out of sight, cosmonauts and all, and the game's ground takes its place
    const tip = smooth(part(d, 0.05, T.down));
    comp.style.transform = `translateY(${bob - tip * 0.45 * ch}px) scale(${1 + 0.035 * hopping + tip * 0.9})`;
    down.style.opacity = smooth(part(tip, 0.45, 0.95));
    down.style.transform = tip < 1 ? `scale(${1 + (1 - tip) * 0.2})` : '';   // never smaller than the screen: no edge
    show(down, tip > 0);
  }

  if (app) app.inert = true;
  overlay.addEventListener('pointerdown', skip);
  // a slow tap ends after the fade has removed the overlay, and would then press whatever lies underneath
  overlay.addEventListener('touchend', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('visibilitychange', onHidden);
  addEventListener('resize', onResize);
  failsafe = setTimeout(skip, (END + 4) * 1000);
  let first = null;
  const step = (now) => {
    if (finished) return;
    first ??= now;
    const t = (now - first) / 1000;
    draw(Math.min(t, END));
    if (t >= END) { skip(); return; }
    raf = requestAnimationFrame(step);
  };
  try {
    draw(0);
    raf = requestAnimationFrame(step);
  } catch (error) {
    console.warn('The walk could not be played:', error);
    stop();
  }
  return { cancel: stop, done };
}
