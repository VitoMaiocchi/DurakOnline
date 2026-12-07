#!/usr/bin/env node
// Browser smoke tests (tools/test/README.md): every screen of the web client, in every design, at laptop
// and phone size, in headless Chrome against the mock server (tools/screenshots/mock_server.py).
//
//   node tools/test/smoke.mjs [--out <dir>] [--scenes game,lobby] [--designs classic,onepiece]
//
// A page fails if:
// - JavaScript throws (also inside an event handler) or a promise is rejected without a handler
// - the Content Security Policy blocks something
// - a required file fails to load (scripts, styles, JSON, fonts, default pictures; optional design
//   pictures may be missing, they fall back to the default ones)
// - the screen the app is on was not drawn: render() throwing halfway leaves the old screen visible,
//   which is how the game screen went blank on 2026-12-07
// - a must-have element of the scene is missing (see SCENES)
// For every failure a screenshot is written to --out (default: a temporary folder). Exit code 1 on any failure.
//
// Needs Node 22 and Chrome (CHROME=/path, else Playwright's Chromium, else chromium / google-chrome) and Python 3.

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../screenshots/cdp.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// scene of the mock server -> the screen the app must show, and what must be on it (CSS selector: minimum count)
const SCENES = {
  login: { screen: 'login', must: { '#name': 1 } },
  lobby: { screen: 'lobby', must: { '.lobby-players li': 2, '.screen.lobby button': 1 } },
  game: { screen: 'game', must: { '.hand-card': 1, '.slot': 6, '.opponents': 1 } },
  game_defend: { screen: 'game', must: { '.hand-card': 1, '.slot': 6, '.opponents': 1 } },
  durak: { screen: 'gameover', must: { '.gameover-panel h1': 1, '.gameover-img, .end-poster': 1 } },
  gameover: { screen: 'gameover', must: { '.gameover-panel h1': 1, '.gameover-img, .end-poster': 1 } },
};
const SIZES = [{ name: 'laptop', width: 1280, height: 900 }, { name: 'phone', width: 390, height: 844 }];
const WAIT_MS = 10000; // for the must-haves to appear
const SETTLE_MS = 600; // after that, for late errors

// every design: the built-in ones (web/js/theme.js) and the folder designs (web/themes/index.json)
function designs() {
  const builtIn = [...readFileSync(join(ROOT, 'web/js/theme.js'), 'utf8').matchAll(/\{ id: '([a-z0-9-]+)', name:/g)].map((m) => m[1]);
  const folders = JSON.parse(readFileSync(join(ROOT, 'web/themes/index.json'), 'utf8')).map((d) => d.id);
  return [...builtIn, ...folders];
}

// collects problems inside the page from the very first script on (window.__smoke)
const COLLECTOR = `(() => {
  const problems = window.__smoke = [];
  const add = (text) => { if (problems.length < 20) problems.push(text); };
  addEventListener('error', (e) => {
    if (e.target === window || e.target === document) add('JS error: ' + (e.error && e.error.stack ? e.error.stack.split('\\n').slice(0, 2).join(' ') : e.message));
  }, true);
  addEventListener('unhandledrejection', (e) => add('unhandled rejection: ' + (e.reason && e.reason.stack ? e.reason.stack.split('\\n').slice(0, 2).join(' ') : String(e.reason))));
  addEventListener('securitypolicyviolation', (e) => add('CSP blocked ' + e.violatedDirective + ': ' + (e.blockedURI || 'inline') + (e.sourceFile ? ' (' + e.sourceFile + ':' + e.lineNumber + ')' : '')));
})();`;

// files that must load; optional design pictures (web/themes/<id>/… images) may be missing and fall back
const REQUIRED = `performance.getEntriesByType('resource')
  .filter((r) => r.responseStatus >= 400)
  .map((r) => new URL(r.name).pathname)
  .filter((path) => !(/^\\/themes\\/[^/]+\\/.*\\.(png|jpe?g|svg)$/.test(path)))
  .map((path) => 'failed to load ' + path)`;

function freePort() {
  return new Promise((resolvePort) => {
    const server = createServer();
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolvePort(port)); });
  });
}

async function startMock(scene) {
  const port = await freePort();
  const proc = spawn('python3', ['-I', join(ROOT, 'tools/screenshots/mock_server.py'), ROOT, String(port), scene], { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/config.json`)).ok) return { base, stop: () => proc.kill() }; } catch { /* not yet */ }
    await sleep(100);
  }
  proc.kill();
  throw new Error(`mock server for ${scene} did not start`);
}

async function checkPage(browser, url, spec) {
  await browser.send('Page.navigate', { url });
  const deadline = Date.now() + WAIT_MS;
  const ready = `(() => {
    const screen = document.body.dataset.screen;
    const drawn = document.querySelector('#app > .screen.${spec.screen}');
    const missing = Object.entries(${JSON.stringify(spec.must)}).filter(([sel, n]) => document.querySelectorAll(sel).length < n).map(([sel]) => sel);
    return { screen, drawn: !!drawn, missing, problems: (window.__smoke || []).length };
  })()`;
  let state;
  while (Date.now() < deadline) {
    state = await browser.evaluate(ready);
    if (state && state.drawn && !state.missing.length) break;
    if (state && state.problems) break; // an error already: no need to wait
    await sleep(150);
  }
  await sleep(SETTLE_MS);
  state = await browser.evaluate(ready);
  const problems = [...(await browser.evaluate('window.__smoke || []') ?? []), ...(await browser.evaluate(REQUIRED) ?? [])];
  if (!state?.drawn) problems.push(`the ${spec.screen} screen was not drawn (app is on "${state?.screen}", the page shows ${await browser.evaluate("document.querySelector('#app > .screen')?.className ?? 'nothing'")})`);
  if (state?.missing?.length) problems.push(`missing: ${state.missing.join(', ')}`);
  return problems;
}

// ---------- command line ----------
const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const out = option('--out') ?? mkdtempSync(join(tmpdir(), 'durak-smoke-'));
const scenes = option('--scenes')?.split(',') ?? Object.keys(SCENES);
const designList = option('--designs')?.split(',') ?? designs();
mkdirSync(out, { recursive: true });

const browser = await launch(SIZES[0].width, SIZES[0].height);
await browser.send('Page.enable');
await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });

const failures = [];
const byProblem = new Map(); // problem text -> pages
let pages = 0;
const started = Date.now();
try {
  for (const scene of scenes) {
    const spec = SCENES[scene];
    if (!spec) throw new Error(`unknown scene ${scene} (known: ${Object.keys(SCENES).join(', ')})`);
    const mock = await startMock(scene);
    try {
      for (const design of designList) {
        await browser.send('Page.navigate', { url: `${mock.base}/set-theme/${design}` });
        await sleep(300);
        for (const size of SIZES) {
          await browser.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false });
          const problems = await checkPage(browser, `${mock.base}/`, spec);
          pages++;
          const name = `${scene}-${design}-${size.name}`;
          if (problems.length) {
            const shot = await browser.send('Page.captureScreenshot', { format: 'png' });
            if (shot.result?.data) writeFileSync(join(out, `${name}.png`), Buffer.from(shot.result.data, 'base64'));
            failures.push(name);
            // the same message for many pages is printed once, with the pages it happened on
            for (const p of new Set(problems.map((text) => text.replace(/https?:\/\/127\.0\.0\.1:\d+/g, '').replace(/\s+/g, ' ')))) {
              if (!byProblem.has(p)) byProblem.set(p, []);
              byProblem.get(p).push(name);
            }
          }
        }
      }
    } finally {
      mock.stop();
    }
  }
} finally {
  // deleting Chrome's temporary profile can race with Chrome shutting down: not a test failure
  await browser.close().catch(() => {});
}

const seconds = Math.round((Date.now() - started) / 1000);
if (failures.length) {
  for (const [problem, names] of byProblem) {
    console.log(`  ✗ ${problem}`);
    console.log(`      on ${names.length} page${names.length === 1 ? '' : 's'}: ${names.length > 6 ? `${names.slice(0, 6).join(', ')}, …` : names.join(', ')}`);
  }
  console.log(`smoke: ${failures.length} of ${pages} pages failed (${seconds} s); screenshots in ${out}`);
  process.exit(1);
}
console.log(`smoke: ${pages} pages OK (${scenes.length} scenes × ${designList.length} designs × ${SIZES.length} sizes, ${seconds} s)`);
