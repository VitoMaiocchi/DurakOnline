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
