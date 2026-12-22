// The arrival of the space design (docs/space/ROADMAP.md step B4): entering the lobby from the home screen plays
//   clip 1  the zoom from the home sky's Moon down to the landing site (the pictures approach-0..6), a cut,
//   clip 2  the landing, seen forward and down from the lander's window (a small WebGL shader on a rendered ground
//           and a panorama), and the gloved hand planting the flag (a short picture sequence).
// Afterwards the lobby shows over the still flag scene (the lobby group of ./pictures.js, drawn by ./backdrop.js).
//
// The look was accepted in tools/space/landing-test.html; this is the same code with the game's inputs: the real home
// layers (stars, Moon, hills), the tier's pictures (build.py landing, approach) and clean-up on every way out.
//
// Everything that can go wrong ends in the same place, the lobby over its still: no WebGL or no high precision,
// a picture that is not ready in time, a lost context, a hidden tab, a tap or Escape, the failsafe timer, or the
// host starting the game (backdrop.js calls cancel()). A skip, a late picture and a change of screen fade out. Nothing
// here waits for the player, and a stuck overlay cannot outlive FAILSAFE_MS. D1 stays closed: no library, no CSP change.

const ASSETS = '/themes/space/assets/';
const V = '?v=1';
const V2 = '?v=6';                    // the planting frames were made again (new camera, weight, shadows)

// clip 1: widths on the ground in metres (build.py APPROACH_*)
const N = 7;
const MOON_R = 1737400;
const MOON = 2 * MOON_R;
const FIRST = MOON / 0.9;
const LAST = 3000;
const WIDTHS = Array.from({ length: N }, (_, k) => FIRST * (LAST / FIRST) ** (k / (N - 1)));
const DISC = 0.43;                    // the Moon frames' disc radius, in widths of the picture (0.4295..0.4902 in manifest.json; only a fallback here)

// timing, seconds (accepted lengths of the test page: 5.5 + 5.5, then 5.2 for the planting)
const ZOOM = 5.5;
const DOWN = ZOOM + 5.5;                                   // touchdown
const TURN = DOWN + 1.1;
const START = TURN + 0.5;
const PLANTED = START + 2.4;
const END = PLANTED + 1.2;
const READY_MS = 4000;                // pictures and shader must be ready by then, else no arrival
const WAIT_HINT_MS = 500;             // waiting longer than this shows that something is coming
const FADE_MS = 220;                  // how an arrival that is cut short leaves
const PLANT_BY = TURN;                // the planting frames must be decoded by the end of the landing
const FAILSAFE_MS = (END + 8) * 1000;

// when each planting picture appears, seconds after START (close together where the hand moves fast), and which of them
// Lite has (build.py LANDING_LITE, the same list)
const PLANT_T = [0, .09, .16, .22, .34, .55, .74, .83, .91, .99, 1.07, 1.16, 1.26, 1.34, 1.41, 1.47, 1.53, 1.59, 1.66,
  1.73, 1.82, 1.93, 2.10, 2.40];
const PLANT_LITE = [0, 3, 5, 8, 10, 13, 15, 17, 18, 20, 22, 23];

const HEADING = 50 * Math.PI / 180;   // blender.py HEADING: where the camera looks, east of north
const NEAR = 90;
const NEAR_AHEAD = 28;
const SUN_FROM = 250 * Math.PI / 180;
const EYE = 5;

const clamp = (u) => Math.min(Math.max(u, 0), 1);
const smooth = (u) => { u = clamp(u); return u * u * (3 - 2 * u); };
const part = (s, from, to) => clamp((s - from) / (to - from));

const VERTEX = 'attribute vec2 p; varying vec2 v; void main() { v = p; gl_Position = vec4(p, 0.0, 1.0); }';
const FRAGMENT = `
  precision highp float;
  varying vec2 v;
  uniform sampler2D near, sky, shade;
  uniform vec3 eye, forward, right, up;
  uniform vec2 lens, centre, nadir, sun, look;
  uniform float base, dust, gone, time, offset, pixel;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }

  void main() {
    vec3 ray = normalize(forward + v.x * lens.x * right + v.y * lens.y * up);
    float azimuth = atan(ray.x, ray.y), height = asin(ray.z);
    vec3 skyline = texture2D(sky, vec2(azimuth / 6.2831853 + 0.5, (0.6108652 - height) / 0.7853982)).rgb;
    if (ray.z > -0.004) {
      // a few faint stars, fixed in the sky; only where the panorama is black, so that the hills hide them
      vec2 cell = vec2(azimuth, height) * 90.0, i = floor(cell);
      float off = length(fract(cell) - 0.2 - 0.6 * vec2(hash(i + 1.7), hash(i + 5.3))) / 90.0;
      float star = step(0.975, hash(i)) * (1.0 - smoothstep(0.5 * pixel, 1.4 * pixel, off)) * (0.2 + 0.5 * hash(i + 9.1));
      gl_FragColor = vec4(skyline + star * (1.0 - step(0.02, max(skyline.r, skyline.g))), 1.0);
      return;
    }
    vec2 g = eye.xy - ray.xy * (eye.z / ray.z);
    float away = length(g - eye.xy);

    vec2 rel = g - nadir;
    vec2 n = (g - centre) / ${NEAR}.0;

    // dust: thin sheets on straight rays from under the engine, grains running outward; with no air nothing billows
    float cover = 0.0, thick = 0.0;
    if (dust > 0.0) {
      vec2 from = rel - look * 3.0;
      float r = length(from);
      // the angle from the heading, so that the seam of atan lies behind the window
      float a = atan(from.x * look.y - from.y * look.x, dot(from, look));
      thick = noise(vec2(a * 14.0, r * 0.5 - time * 11.0)) * 0.6 + noise(vec2(a * 32.0, r * 1.1 - time * 14.0)) * 0.4;
      float reach = exp(-r / (14.0 + 30.0 * noise(vec2(a * 5.0, 3.0)))) * smoothstep(1.0, 8.0, r);
      // once the engine stops, the grains in flight leave and the view clears from under the craft outwards
      cover = clamp(dust * reach * (0.2 + 1.4 * thick), 0.0, 0.7) * smoothstep(gone * 45.0 - 14.0, gone * 45.0, r);
    }
    // further out, the same picture again, larger and mirrored so that it has no seams
    vec3 wide = texture2D(near, abs(fract(g / 440.0 + 0.73) * 2.0 - 1.0), cover * 2.5).rgb;
    wide = mix(wide, vec3(0.4), 0.2);
    vec3 close = texture2D(near, vec2(n.x, -n.y) + 0.5, cover * 2.5).rgb;
    float edge = smoothstep(0.34, 0.5, max(abs(n.x), abs(n.y)));
    vec3 ground = mix(close, wide, edge);
    ground = max((ground - 0.36) * 1.3 + 0.39, 0.14);
    // grain finer than the picture holds, only where the ground is near
    float grain = noise(g * 9.0) * 0.6 + noise(g * 31.0) * 0.4;
    ground *= 1.0 + (grain - 0.5) * 0.3 * (1.0 - smoothstep(6.0, 35.0, away));

    ground = mix(ground, vec3(0.52, 0.515, 0.5) * (0.82 + 0.36 * thick), cover);

    // the lander's shadow: a point this far along the sun's direction is shaded by the craft at that height.
    // It is drawn further out than the window would have it (offset), so that legs and pads stay in the picture.
    float along = dot(rel, sun) - offset, across = dot(rel, vec2(sun.y, -sun.x));
    float level = along / 2.747 - base;
    vec2 at = vec2((across + 8.0) / 16.0, (8.0 - level) / 10.0);
    if (at.x > 0.0 && at.x < 1.0 && at.y > 0.0 && at.y < 1.0) {
      // a soft edge of the same width in metres both ways: twelve taps on a spiral over a disc
      float soft = 0.05 + base * 0.004 + cover * 0.03, shadow = 0.0;
      for (int k = 0; k < 12; k++) {
        float turn = float(k) * 2.399963, out_ = sqrt((float(k) + 0.5) / 12.0) * soft;
        shadow += texture2D(shade, at + vec2(cos(turn) / 16.0, sin(turn) / 10.0) * out_).a / 12.0;
      }
      ground *= 1.0 - 0.88 * shadow * (1.0 - 0.25 * cover);
    }
    gl_FragColor = vec4(mix(ground, skyline, smoothstep(120.0, 300.0, length(g))), 1.0);
  }`;

// the craft seen from the sun's side, in metres: u across, v above the footpads
function silhouette() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 320;                          // u -8..8, v -2..8
  const g = c.getContext('2d');
  g.scale(32, -32);
  g.translate(8, -8);
  g.fillStyle = g.strokeStyle = '#000';
  const shape = (points) => { g.beginPath(); points.forEach(([u, v]) => g.lineTo(u, v)); g.fill(); };
  const line = (width, ...points) => { g.lineWidth = width; g.beginPath(); points.forEach(([u, v]) => g.lineTo(u, v)); g.stroke(); };
  const oval = (u, v, a, b) => { g.beginPath(); g.ellipse(u, v, a, b, 0, 0, 7); g.fill(); };
  shape([[-2.1, 1.5], [2.1, 1.5], [2.3, 1.9], [2.3, 3.0], [1.9, 3.3], [-1.9, 3.3], [-2.3, 3.0], [-2.3, 1.9]]);
  shape([[-1.5, 3.2], [1.5, 3.2], [2.0, 4.0], [1.8, 5.2], [0.9, 5.9], [-0.9, 5.9], [-1.8, 5.2], [-2.0, 4.0]]);
  shape([[-0.5, 0.7], [0.5, 0.7], [0.3, 1.5], [-0.3, 1.5]]);      // engine bell
  oval(-1.9, 4.2, 0.65, 0.75); oval(1.9, 4.4, 0.55, 0.9);          // tanks
  for (const side of [-1, 1]) {
    line(0.22, [side * 2.0, 3.0], [side * 4.2, 0.2]);              // main strut
    line(0.11, [side * 2.1, 1.7], [side * 3.6, 0.95]);
    oval(side * 4.25, 0.15, 0.55, 0.2);                            // footpad
    line(0.05, [side * 4.25, 0.1], [side * 4.25, -1.6]);           // contact probe
    line(0.13, [side * 1.8, 4.8], [side * 2.8, 4.8]);              // thrusters
    oval(side * 2.85, 4.8, 0.2, 0.4);
  }
  line(0.2, [0, 1.7], [0, 0.2]); oval(0, 0.15, 0.55, 0.2);
  line(0.09, [0.8, 5.8], [2.4, 6.7]); oval(2.55, 6.75, 0.55, 0.55);  // dish antenna
  line(0.07, [-0.6, 5.8], [-0.9, 7.3]); line(0.2, [0, 5.8], [0, 6.3]);
  return c;
}

function picture(src, className) {
  const img = new Image();
  img.className = className;
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.src = src;
  return img;
}

/** Whether the arrival can be drawn here at all (WebGL with high precision in the fragment shader). Cheap to ask. */
export function canArrive() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return false;
    const ok = (gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision ?? 0) > 0;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return ok;
  } catch { return false; }
}

/**
 * Plays the arrival over the page. `home` is { stars, moon, hills, overlay, rect, southern }: copies of the home group's <img> elements, already inside
 * `overlay` (built by backdrop.js). Resolves with true if it played to the end or was skipped, false if
 * it could not start; either way everything is cleaned up. `cancel()` ends it at once, `cancel(true)` with a short fade.
 */
export function playArrival({ home, tier }) {
  let cancelled = false;
  let stop = () => {};
  let hint;                     // the timer of the waiting hint
  const handle = {
    cancel(fade) { cancelled = true; stop(fade); },
    done: null,
  };
  handle.done = run().catch((error) => { console.warn('The arrival could not be played:', error); stop(); home.overlay?.remove(); return false; });
  return handle;

  async function run() {
    const times = tier === 'lite' ? PLANT_LITE.map((i) => PLANT_T[i]) : PLANT_T;
    const frames = times.length;
    const dir = `${ASSETS}`;

    // --- the elements ------------------------------------------------------------------------------------------
    // backdrop.js has already put the overlay up with the home sky (copies of the home pictures), the moment the
    // screen changed, so that the lobby is never seen before the arrival; the rest is added here
    const overlay = home.overlay;
    const turn = document.createElement('div');
    turn.className = 'arrival-turn';
    const approach = WIDTHS.map((_, k) => picture(`${dir}approach/${tier}/approach-${k}.jpg?v=2`, k ? 'arrival-pic soft' : 'arrival-pic'));
    turn.append(...approach);
    const { stars, moon, hills } = home;
    if (!stars || !moon) { overlay.remove(); return false; }
    for (const el of [stars, moon, hills]) if (el) { el.classList.remove('moving'); el.style.transition = 'none'; }
    const canvas = document.createElement('canvas');
    canvas.className = 'arrival-gl';
    const plant = [];
    const plantBox = document.createElement('div');
    plantBox.className = 'arrival-plant';
    const veil = document.createElement('div');
    veil.className = 'arrival-veil';
    moon.before(turn);
    overlay.append(canvas, plantBox, veil);

    // --- the shader and its pictures ---------------------------------------------------------------------------
    const gl = canvas.getContext('webgl', { antialias: true });
    if (!gl) { overlay.remove(); return false; }
    const highp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
    if (!highp || highp.precision <= 0) { gl.getExtension('WEBGL_lose_context')?.loseContext(); overlay.remove(); return false; }
    const textures = [];
    let program = null;
    const app = document.getElementById('app');
    let finished = false;
    let raf = 0;
    let failsafe = 0;

    const skip = () => handle.cancel(true);
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); skip(); } };
    const onResize = () => {
      // turned over: the planting pictures and the still are made for one orientation, so straight to the lobby
      if ((innerHeight > innerWidth) !== tall) { skip(); return; }
      W = innerWidth; H = innerHeight; L = Math.max(W, H);
      // the home Moon is placed by the screen's size, and the zoom starts from it (-50% translate: offset = centre)
      if (moon.isConnected) homeOff.splice(0, 2, moon.offsetLeft - W / 2, moon.offsetTop - H / 2);
    };
    const onLost = (e) => { e.preventDefault(); handle.cancel(); };
    const onHidden = () => { if (document.hidden) handle.cancel(); };

    stop = (fade) => {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(raf);
      clearTimeout(failsafe);
      clearTimeout(hint);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onHidden);
      canvas.removeEventListener('webglcontextlost', onLost);
      overlay.removeEventListener('pointerdown', skip);
      removeEventListener('resize', onResize);
      if (app) app.inert = false;
      // the overlay stays for the fade and takes the rest of the tap, so that it does not press a lobby button
      if (fade && !document.hidden && !gl.isContextLost()) {
        overlay.style.transition = `opacity ${FADE_MS}ms`;
        overlay.style.opacity = 0;
        setTimeout(release, FADE_MS);
      } else release();
    };
    const release = () => {
      if (!gl.isContextLost()) {
        for (const t of textures) gl.deleteTexture(t);
        if (program) gl.deleteProgram(program);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
      canvas.width = canvas.height = 0;
      // the elements are only removed; their src is left alone (see backdrop.js release())
      overlay.remove();
    };
    const aborted = () => cancelled || finished;

    canvas.addEventListener('webglcontextlost', onLost);
    const uniform = {};
    try {
      program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    } catch (error) {
      console.warn('The landing shader did not compile:', error);
      stop();
      return false;
    }

    // the Moon's place and size on the home screen (measured by backdrop.js before the home pictures were replaced):
    // the zoom starts exactly there. The overlay goes up now, showing the home sky, while the pictures decode
    const rect = home.rect;
    let W = innerWidth, H = innerHeight, L = Math.max(W, H);
    const homeOff = [rect.left + rect.width / 2 - W / 2, rect.top + rect.height / 2 - H / 2];
    const disc0 = 2 * (Number(home.moon.dataset.discR) || DISC) * rect.width / L;              // the Moon's diameter on screen, in longer sides
    const southern = home.southern;
    const tall = H > W;

    if (app) app.inert = true;
    overlay.style.setProperty('--arrival-tall', tall ? '1' : '0');
    overlay.addEventListener('pointerdown', skip);
    // a slow tap ends after the fade has removed the overlay, and would then press whatever lies underneath
    overlay.addEventListener('touchend', (e) => e.preventDefault(), { passive: false });
    addEventListener('resize', onResize);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onHidden);
    failsafe = setTimeout(skip, FAILSAFE_MS);
    const waiting = document.createElement('div');
    hint = setTimeout(() => { waiting.className = 'arrival-wait'; overlay.append(waiting); }, WAIT_HINT_MS);

    // --- decode everything of clip 1 and the landing's textures; late or failed means no arrival ----------------
    const ground = picture(`${dir}landing/${tier}/near.jpg${V}`, '');
    const panorama = picture(`${dir}landing/${tier}/sky.jpg${V}`, '');
    const ready = Promise.all([...approach, ground, panorama, stars, moon].map((img) => img.decode()));
    const late = new Promise((_, reject) => setTimeout(() => reject(new Error('pictures not ready in time')), READY_MS));
    try { await Promise.race([ready, late]); } catch { stop(true); return false; }
    finally { clearTimeout(hint); }
    waiting.remove();
    if (aborted() || document.hidden) { stop(); return false; }

    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic');   // the ground is seen at a flat angle
    [ground, panorama, silhouette()].forEach((source, unit) => {
      const texture = gl.createTexture();
      textures.push(texture);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, unit === 1 ? gl.REPEAT : gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      // the silhouette is 512 x 320: not a power of two, so no mipmaps; the sky is read without them as well
      const mips = unit === 0;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      if (mips) {
        gl.generateMipmap(gl.TEXTURE_2D);
        if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      }
    });
    for (const name of ['near', 'sky', 'shade', 'eye', 'forward', 'right', 'up', 'lens', 'centre', 'nadir',
      'sun', 'look', 'base', 'dust', 'gone', 'time', 'offset', 'pixel']) uniform[name] = gl.getUniformLocation(program, name);
    ['near', 'sky', 'shade'].forEach((name, unit) => gl.uniform1i(uniform[name], unit));
    gl.uniform2f(uniform.centre, NEAR_AHEAD * Math.sin(HEADING), NEAR_AHEAD * Math.cos(HEADING));
    if (gl.isContextLost() || aborted()) { stop(); return false; }

    // --- go ---------------------------------------------------------------------------------------------------
    // the planting frames load while the zoom and the landing play, and are checked at the end of the landing
    let plantReady = false;
    const plantFrames = Array.from({ length: frames }, (_, k) => picture(`${dir}landing/${tier}/plant${tall ? '-tall' : ''}-${k}.jpg${V2}`, 'arrival-frame'));
    Promise.all(plantFrames.map((img) => img.decode())).then(() => {
      if (aborted()) return;
      plantFrames.forEach((img) => { plantBox.append(img); plant.push(img); });
      plantReady = true;
    }, () => {});

    // metres of ground across the screen's longer side: the speed of ln(view) ramps up, then stays level, so the
    // cut comes while still moving
    const homeView = MOON / disc0;
    function viewAt(s) {
      const d = Math.log(homeView / LAST), R = 0.8;
      const speed = d / (ZOOM - R / 2);
      s = Math.min(Math.max(s, 0), ZOOM);
      const gone = s < R ? speed * (s ** 3 / R ** 2 - s ** 4 / (2 * R ** 3)) : speed * (s - R / 2);
      return homeView * Math.exp(-gone);
    }
    const hide = (el, yes) => { el.style.visibility = yes ? 'hidden' : 'visible'; };

    function zoomClip(s) {
      const view = viewAt(s);
      approach.forEach((img, k) => {
        const px = L * WIDTHS[k] / view, next = WIDTHS[k + 1];
        // too small to matter, or completely hidden under the solid middle of the next picture
        const shown = px > 0.02 * L && !(next && px * next / WIDTHS[k] * 0.84 > L * 1.02);
        hide(img, !shown);
        if (!shown) return;
        img.style.width = img.style.height = `${L}px`;
        img.style.transform = `scale(${px / L})`;
      });
      // the Moon starts where the home screen has it and drifts to the middle while it grows
      const away = 1 - smooth(s / (0.4 * ZOOM));
      const disc = MOON / view;                              // of the longer side
      const at = `translate(${homeOff[0] * away}px, ${homeOff[1] * away}px)`;
      // once faded out, the Moon and the stars must go: the browser still draws an invisible picture, however large
      const faded = smooth(part(disc, 0.14, 0.4)), starsOut = smooth(part(disc, 0.04, 0.3));
      hide(moon, faded >= 1);
      moon.style.transform = `translate(${homeOff[0] * (away - 1)}px, ${homeOff[1] * (away - 1)}px) scale(${Math.min(disc, 0.4) / disc0})`;
      moon.style.opacity = 1 - faded;
      // seen from the south the Moon is the other way up, and so is the ground
      turn.style.transform = `${at}${southern ? ' rotate(180deg)' : ''}`;
      turn.style.opacity = smooth(part(disc, 0.07, 0.25));
      stars.style.opacity = 1 - starsOut;
      hide(stars, starsOut >= 1);
      if (hills) { hills.style.opacity = 1 - smooth(part(s, 0, 0.6)); hide(hills, s > 0.7); }
      return view;
    }

    let canvasW = 0, canvasH = 0;
    function landingClip(s) {
      const scale = Math.min(devicePixelRatio || 1, 1.5);
      const w = Math.round(W * scale), h = Math.round(H * scale);
      if (canvasW !== w || canvasH !== h) { canvas.width = canvasW = w; canvas.height = canvasH = h; gl.viewport(0, 0, w, h); }
      // flying down: fast at first, slower near the ground, still moving when the pads touch
      const u = part(s, ZOOM, DOWN), left = 1 - u;
      const base = 42 * (0.9 * left ** 1.8 + 0.1 * left);
      const back = 85 * (0.93 * left ** 1.9 + 0.07 * left);
      // touchdown: the craft keeps its speed for an instant, sinks on its legs and nods, and settles; then the eye
      // drops a little towards the way out. Nothing stands still before the cut.
      const down = Math.max(s - DOWN, 0);
      const spring = Math.exp(-2.6 * down) * Math.sin(8 * down);
      const sink = -0.22 * spring, creep = 0.27 * (1 - Math.exp(-4 * down));
      // upright phones see only half as wide: a little wider lens, looking further down, and the shadow further out
      const lens = tall ? 0.875 : 0.7;
      // landscape: looking less far down, so that the horizon stands clear of the top of the screen
      const pitch = -(tall ? 30 - 6 * smooth(u) : 13) * Math.PI / 180 - 0.022 * spring - 0.02 * smooth(part(s, DOWN + 0.4, TURN + 0.25));
      const sh = Math.sin(HEADING), ch = Math.cos(HEADING), sp = Math.sin(pitch), cp = Math.cos(pitch);
      const ex = (creep - back) * sh, ey = (creep - back) * ch;
      gl.uniform3f(uniform.eye, ex, ey, base + EYE + sink);
      gl.uniform3f(uniform.forward, sh * cp, ch * cp, sp);
      gl.uniform3f(uniform.right, ch, -sh, 0);
      gl.uniform3f(uniform.up, -sh * sp, -ch * sp, cp);
      gl.uniform2f(uniform.lens, lens * W / L, lens * H / L);
      gl.uniform1f(uniform.offset, tall ? 15 : 7);
      gl.uniform1f(uniform.pixel, 2 * lens * H / L / h);
      gl.uniform2f(uniform.nadir, ex, ey);
      gl.uniform2f(uniform.look, sh, ch);
      const sunFrom = tall ? 233 * Math.PI / 180 : SUN_FROM;
      gl.uniform2f(uniform.sun, -Math.sin(sunFrom), -Math.cos(sunFrom));
      gl.uniform1f(uniform.base, base);
      // the engine reaches the ground from about 30 m and stops at touchdown; the dust then flies off (see the shader)
      gl.uniform1f(uniform.dust, smooth(part(34 - base, 0, 30)) * (1 - smooth(part(s, DOWN + 0.6, DOWN + 1.1))));
      gl.uniform1f(uniform.gone, down);
      gl.uniform1f(uniform.time, s);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    let shownFrame = null;
    function showFrame(img) {
      if (shownFrame === img) return;
      if (shownFrame) shownFrame.style.opacity = 0;
      shownFrame = img;
      if (img) img.style.opacity = 1;
    }

    let arrived = false;
    function draw(s) {
      let veilOpacity = 0;
      const zooming = s < ZOOM;
      if (zooming) {
        zoomClip(s);
        veilOpacity = smooth(part(s, ZOOM - 0.07, ZOOM));          // the cut
      } else if (approach[0].isConnected) {
        // clip 1 is over: free its pictures at once (the decoded copies are the biggest part of the memory)
        [...approach, stars, moon, ...(hills ? [hills] : [])].forEach((el) => el.remove());
        turn.remove();
      }
      hide(canvas, zooming || s >= TURN + 0.25 || arrived);
      if (!zooming && s < TURN + 0.25) {
        landingClip(s);
        veilOpacity = Math.max(1 - smooth(part(s, ZOOM, ZOOM + 0.07)), smooth(part(s, TURN, TURN + 0.22)));
      }
      if (s >= TURN + 0.25 && !arrived) {
        if (!plantReady) { skip(); return; }              // too slow: straight to the still
        veilOpacity = 1 - smooth(part(s, TURN + 0.25, START));
        let k = 0;
        while (k < frames - 1 && times[k + 1] <= s - START + 1e-6) k++;
        showFrame(plant[k]);
      }
      // the last picture is the lobby's still seen from the same camera: hold it, then fade from one to the other
      const back = part(s, PLANTED + 0.6, END);
      if (back > 0) {
        if (!arrived) { arrived = true; overlay.classList.add('arrived'); hide(canvas, true); }
        plantBox.style.opacity = 1 - smooth(back);
      }
      veil.style.opacity = veilOpacity;
    }

    return new Promise((resolve) => {
      const origStop = stop;
      stop = (fade) => { origStop(fade); resolve(true); };
      // one throwaway draw, waited for: what the driver puts off until the first draw would stall the cut to the landing
      landingClip(ZOOM);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      const first = performance.now();
      const step = (now) => {
        if (aborted()) return;
        if (gl.isContextLost()) { handle.cancel(); return; }
        const s = (now - first) / 1000;
        draw(Math.min(s, END));
        if (aborted()) return;
        if (s >= END) { handle.cancel(); return; }
        raf = requestAnimationFrame(step);
      };
      draw(0);
      raf = requestAnimationFrame(step);
    });
  }
}
