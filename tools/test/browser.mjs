// Shared by the browser tests (smoke.mjs, e2e.mjs): what counts as a broken page, and small helpers.
import { createServer } from 'node:net';
import { sleep } from '../screenshots/cdp.mjs';

// Collects problems inside the page from the very first script on (window.__smoke). Install with
// Page.addScriptToEvaluateOnNewDocument before navigating.
export const COLLECTOR = `(() => {
  const problems = window.__smoke = [];
  const add = (text) => { if (problems.length < 20) problems.push(text); };
  addEventListener('error', (e) => {
    // Chrome's notice that a ResizeObserver changed sizes again within one frame (the rating chart does): it
    // is delivered the next frame, nothing broke, and it has no exception behind it
    if (!e.error && /^ResizeObserver loop/.test(e.message)) return;
    if (e.target === window || e.target === document) add('JS error: ' + (e.error && e.error.stack ? e.error.stack.split('\\n').slice(0, 2).join(' ') : e.message));
  }, true);
  addEventListener('unhandledrejection', (e) => add('unhandled rejection: ' + (e.reason && e.reason.stack ? e.reason.stack.split('\\n').slice(0, 2).join(' ') : String(e.reason))));
  addEventListener('securitypolicyviolation', (e) => add('CSP blocked ' + e.violatedDirective + ': ' + (e.blockedURI || 'inline') + (e.sourceFile ? ' (' + e.sourceFile + ':' + e.lineNumber + ')' : '')));
})();`;

// Files that must load: everything except optional design pictures (web/themes/<id>/… images fall back).
export const FAILED_REQUIRED_FILES = `performance.getEntriesByType('resource')
  .filter((r) => r.responseStatus >= 400)
  .map((r) => new URL(r.name).pathname)
  .filter((path) => !(/^\\/themes\\/[^/]+\\/.*\\.(png|jpe?g|svg)$/.test(path)))
  .map((path) => 'failed to load ' + path)`;

/** The page's problems so far: JS errors, CSP violations, required files that failed. */
export async function pageProblems(browser) {
  return [...(await browser.evaluate('window.__smoke || []') ?? []), ...(await browser.evaluate(FAILED_REQUIRED_FILES) ?? [])];
}

// Reactions that are cut off at some moment of their animation (GitHub issue #56): a list of texts, in the page.
// One look is not enough (the art moves), so every animation is stepped through. Over a seat the screen cuts off
// what leaves it, in the menu the tile does (on phones, where the tiles are open: the window). Nearly invisible parts
// (the art fades in and out) and 2 px do not count.
export const CUT_REACTIONS = `(() => {
  const cut = [];
  for (const el of document.querySelectorAll('.bubble-reaction, .reaction-menu:not([hidden]) .reaction-option')) {
    const tile = el.matches('.reaction-option');
    const box = tile && getComputedStyle(el).overflow === 'visible' ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight }
      : (tile ? el : el.closest('.screen')).getBoundingClientRect();
    const parts = [...el.querySelectorAll('*')].filter((e) => !e.children.length && !e.closest('.sr-only, defs'));
    const animations = el.getAnimations({ subtree: true });
    animations.filter((a) => a.effect.target === el).forEach((a) => a.finish()); // popping in
    const moving = animations.filter((a) => a.effect.target !== el);
    moving.forEach((a) => a.pause());
    const over = { left: 0, top: 0, right: 0, bottom: 0 };
    // the longest animation takes 1.8 s; in small steps, so the furthest moment is never stepped over (at 60 ms it
    // was found only for some start times, and the test failed now and then)
    for (let ms = 0; ms < 1800; ms += 6) {
      moving.forEach((a) => { a.currentTime = 20000 + ms; });
      for (const part of parts) {
        let opacity = 1;
        for (let e = part; e !== el; e = e.parentElement) opacity *= getComputedStyle(e).opacity;
        const r = part.getBoundingClientRect();
        if (opacity < 0.2 || !(r.width || r.height)) continue;
        for (const side of ['left', 'top']) over[side] = Math.max(over[side], box[side] - r[side]);
        for (const side of ['right', 'bottom']) over[side] = Math.max(over[side], r[side] - box[side]);
      }
    }
    moving.forEach((a) => a.play());
    const sides = Object.entries(over).filter(([, px]) => px > 2).map(([side, px]) => side + ' ' + Math.round(px) + ' px');
    if (sides.length) cut.push('.' + [...el.classList].find((c) => /^reaction-(?!option|ring2)/.test(c)) + (tile ? ' in the menu' : ' over a seat') + ' is cut off: ' + sides.join(', '));
  }
  return cut;
})()`;

/** A free TCP port on 127.0.0.1. */
export function freePort() {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
  });
}

/** Waits until `url` answers (a server that is starting). */
export async function waitForHttp(url, ms = 10000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try { if ((await fetch(url)).ok) return true; } catch { /* not yet */ }
    await sleep(100);
  }
  return false;
}
