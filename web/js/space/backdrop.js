// The space design's backdrop effect (web/js/effects.js, docs/space/ROADMAP.md step A3n, D19): real pictures behind
// the page, one set per screen group (./pictures.js: home, lobby, game).
//
// One fixed container behind everything (z-index -1, no clicks). On a change of screen group the new pictures are
// decoded first (off the page), then faded in with opacity while the old ones fade out; afterwards the old <img>
// elements are removed (their src left alone, see release()), so the browser can drop the decoded pictures. A screen
// change inside the same group changes nothing. Only layers marked "moving" animate (CSS, transform only, in theme.css); they stand
// still while the tab is hidden and with Settings → Animations off (or the system asking for less motion), and fades
// are then instant.
// <html data-scene="loading|ready"> says whether the current group's pictures are shown. stop() leaves the page as
// it found it.
// The pictures' tier (Full or Lite) and Graphics Off (no movement, no fades) come from ../gfx.js, Settings → Graphics;
// a change of the choice reloads the current group's pictures.

import { readMotion, onMotionChange } from '../motion.js';
import { readGfx, onGfxChange } from '../gfx.js';
import { GROUPS, groupOf } from './pictures.js';
import { arrivalDue, arrivalPlayed } from './prefs.js';

const FADE_MS = 400; // keep equal to the transition in web/themes/space/theme.css

export function start() {
  const html = document.documentElement;
  const box = document.createElement('div');
  box.className = 'space-layers';
  box.setAttribute('aria-hidden', 'true');
  document.body.prepend(box);

  let group = null;
  let shown = [];           // <img> of the current group
  const leaving = new Set(); // <img> fading out
  const timers = new Set();
  let generation = 0;        // a newer group or stop() makes older loads stale
  let stopped = false;

  const still = () => readMotion() === 'off' || readGfx() === 'off';
  function updateMotion() {
    box.classList.toggle('still', still());
    box.classList.toggle('paused', still() || document.hidden);
  }
  updateMotion();
  document.addEventListener('visibilitychange', updateMotion);
  const offMotion = onMotionChange(updateMotion);
  const offGfx = onGfxChange(() => {
    updateMotion();
    if (still()) endArrival();
    if (group) show(group);
  });

  // The <img> is only removed; its src is left alone. Measured in Chrome (2026-12-19, step A3n): emptying the src
  // keeps memory, it doesn't free it. Off the page, Chrome then keeps the whole element for the rest of the visit (a
  // viewport listener of the document holds it); on the page, it keeps a decoded copy of the picture (~1.3 MB per
  // design switch with a 1.4 MB test picture). Just removed, the element is collected and the picture with it.
  function release(img) {
    img.remove();
    leaving.delete(img);
  }

  // The arrival (./landing.js, ROADMAP step B4): entering the lobby from the home screen plays the zoom, the landing
  // and the flag planting over the page. Not with Graphics Off, Animations off or reduced motion (then the lobby shows
  // its still picture at once), not in a hidden tab, and not without WebGL. Any change of group ends it: the host may
  // start the game while it plays. How often it plays is a setting (./prefs.js).
  let arrival = null;
  function endArrival(fade) {
    arrival?.cancel(fade);
    arrival = null;
  }
  async function maybeArrive() {
    if (still() || document.hidden) return;
    // the room of this lobby: app.js puts it in the address before it shows the lobby
    const room = new URLSearchParams(location.search).get('room');
    if (!arrivalDue(room)) return;
    const find = (id) => shown.find((img) => img.classList.contains(`space-layer-${id}`) && img.classList.contains('shown'));
    const found = { stars: find('stars'), moon: find('moon'), hills: find('horizon') };
    if (!found.stars || !found.moon) return;   // the home pictures were not there yet: nothing to zoom from
    // measured and copied now: show() replaces the home pictures while the arrival's pictures load. The cover goes up
    // in the same moment, showing the home sky, so that the lobby is not seen for an instant before the arrival
    const rect = found.moon.getBoundingClientRect();
    const overlay = document.createElement('div');
    overlay.className = 'space-arrival';
    overlay.setAttribute('aria-hidden', 'true');
    const home = {
      stars: found.stars.cloneNode(false), moon: found.moon.cloneNode(false), hills: found.hills?.cloneNode(false),
      overlay, rect, southern: getComputedStyle(found.moon).rotate === '180deg',
    };
    overlay.append(home.stars, ...(home.hills ? [home.hills] : []), home.moon);
    document.body.append(overlay);
    let mineArrival = null;
    try {
      const { playArrival, canArrive } = await import('./landing.js');
      if (stopped || group !== 'lobby' || !canArrive()) { overlay.remove(); return; }
      mineArrival = playArrival({ home, tier: html.dataset.gfx === 'lite' ? 'lite' : 'full' });
      arrivalPlayed(room);
    } catch (error) {
      console.warn('The arrival could not be started:', error);
      overlay.remove();
      return;
    }
    arrival = mineArrival;
    await mineArrival.done;
    if (arrival === mineArrival) arrival = null;
  }

  function later(fn, ms) {
    const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
  }

  function picture(layer) {
    const tier = html.dataset.gfx === 'lite' ? 'lite' : 'full';
    const img = document.createElement('img');
    img.className = `space-layer space-layer-${layer.id} tier-${tier}${layer.moving ? ' moving' : ''}`;
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.style.objectFit = layer.fit || 'cover';
    img.style.objectPosition = layer.position || 'center';
    if (layer.disc) {
      const { x, y, r } = layer.disc;
      // closest-side of a centred square picture is half its width, so the stops are in units of that
      const mask = `radial-gradient(circle closest-side at ${x * 100}% ${y * 100}%, #000 ${r * 200 - 0.6}%, transparent ${r * 200}%)`;
      img.style.webkitMaskImage = mask;
      img.style.maskImage = mask;
      img.dataset.discR = r;
    }
    if (layer.flip) img.style.rotate = '180deg';
    img.src = layer.src[tier];
    return img;
  }

  async function show(name) {
    const mine = ++generation;
    html.dataset.scene = 'loading';
    // layers that depend on the moment (the Moon) are built now; one that fails is left out
    const layers = await Promise.all((GROUPS[name] || []).map((l) => (l.build ? l.build().catch(() => null) : l)));
    if (stopped || mine !== generation) return;
    const next = layers.filter(Boolean).map(picture);
    // a picture that fails to load is left out; the others still show
    const ok = await Promise.all(next.map((img) => img.decode().then(() => true, () => false)));
    if (stopped || mine !== generation) { next.forEach(release); return; }

    for (const img of shown) {
      img.classList.remove('shown');
      leaving.add(img);
      if (still()) release(img);
      else later(() => release(img), FADE_MS);
    }
    shown = next.filter((img, i) => ok[i] || (release(img), false));
    for (const img of shown) box.append(img);
    // next frame: the browser has the pictures at opacity 0, so the change to 1 fades
    requestAnimationFrame(() => {
      if (stopped || mine !== generation) return;
      for (const img of shown) img.classList.add('shown');
      html.dataset.scene = 'ready';
    });
  }

  return {
    setScreen(screen) {
      const name = groupOf(screen);
      if (name === group) return;
      const from = group;
      group = name;
      endArrival(true);   // the host started the game, or back home: fade the film out
      if (from === 'home' && name === 'lobby') maybeArrive();   // reads the home pictures before show() replaces them
      show(name);
    },
    stop() {
      stopped = true;
      generation++;
      endArrival();
      for (const id of timers) clearTimeout(id);
      timers.clear();
      document.removeEventListener('visibilitychange', updateMotion);
      offMotion();
      offGfx();
      [...shown, ...leaving].forEach(release);
      shown = [];
      box.remove();
      delete html.dataset.scene;
    },
  };
}
