// Settings → Graphics: how much a design that asks for it (theme.json "graphics": true) may show
// (docs/space/ROADMAP.md step A9, decision D4). Stored per device.
//   auto  Lite on devices whose main pointer is a finger (phones, tablets), else Full
//   full  the large pictures and blurred glass
//   lite  smaller pictures and solid panels
//   off   the Lite pictures, standing still
// <html data-gfx="full|lite"> holds the resolved tier: set when this module loads and on every change.
// Testing switch: ?gfx=full or ?gfx=lite in the address overrides the tier and is not stored.
// Without a browser (tools/test/space-gfx.mjs) only resolveTier is of use.

const GFX_KEY = 'durak.gfx';
export const GFX_CHOICES = ['auto', 'full', 'lite', 'off'];
const listeners = new Set();

/** The tier, 'full' or 'lite', for a stored choice, the kind of pointer and the ?gfx= value of the address. */
export function resolveTier(choice, coarsePointer, override) {
  if (override === 'full' || override === 'lite') return override;
  if (choice === 'full') return 'full';
  if (choice === 'lite' || choice === 'off') return 'lite';
  return coarsePointer ? 'lite' : 'full';
}

/** The stored choice; without one: 'auto'. */
export function readGfx() {
  let stored = null;
  try { stored = localStorage.getItem(GFX_KEY); } catch { /* storage unavailable */ }
  return GFX_CHOICES.includes(stored) ? stored : 'auto';
}
export function saveGfx(value) {
  try { localStorage.setItem(GFX_KEY, value); } catch { /* the choice just is not remembered */ }
  applyGfx(value);
  for (const listener of listeners) listener();
}
export function onGfxChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// the choice is passed in by saveGfx, so that it applies even where storage is blocked
function applyGfx(choice) {
  document.documentElement.dataset.gfx = resolveTier(choice,
    window.matchMedia('(pointer: coarse)').matches, new URLSearchParams(location.search).get('gfx'));
}

if (typeof document !== 'undefined') applyGfx(readGfx());
