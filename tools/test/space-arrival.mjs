#!/usr/bin/env node
// The space design's arrival (web/js/space/landing.js, docs/space/ROADMAP.md step B4): entering the lobby from the home
// screen plays zoom, landing and flag planting over the page; every other way ends at the lobby over its still picture.
// Headless Chrome with a mock server. The change of screen is made by calling effects.js directly, as app.js does.
//
//   node tools/test/space-arrival.mjs [--shots <dir>]
//
// Cases: it plays and ends by itself, with no page problems and a page that is usable again afterwards (Lite) · a tap
// skips · Escape skips · the host starting the game ends it · no WebGL: nothing plays, no console error · Graphics Off:
// nothing plays · 20 arrivals leave no overlay, canvas or listener behind · the setting how often it plays (once per
// room, every visit, once a day, off), also after a reload, and the Settings sheet (space design only). The look is judged by eye (--shots saves
// frames); frame times here come from software rendering and say nothing about a phone.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../screenshots/cdp.mjs';
import { COLLECTOR, pageProblems, freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const shotDir = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
if (shotDir) mkdirSync(shotDir, { recursive: true });

const port = await freePort();
const proc = spawn('python3', ['-I', join(ROOT, 'tools/screenshots/mock_server.py'), ROOT, String(port), 'lobby'], { stdio: 'ignore' });
const base = `http://127.0.0.1:${port}`;
if (!(await waitForHttp(`${base}/config.json`))) { proc.kill(); console.error('mock server did not start'); process.exit(1); }

const errors = [];
const check = (ok, what) => { if (!ok) errors.push(what); };
const browser = await launch(1280, 720);

const PLAY = `(async () => {
  const fx = await import('/js/effects.js');
  fx.updateEffects('login');
  await new Promise((r) => setTimeout(r, 1500));   // the home pictures decode and show
  fx.updateEffects('lobby');
})()`;
const overlay = `!!document.querySelector('.space-arrival')`;
async function until(expression, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await browser.evaluate(expression)) return true; await sleep(100); }
  return false;
}
async function open(label, { gfx = 'lite', noWebgl = false, arrival = 'visit' } = {}) {
  await browser.send('Page.navigate', { url: `${base}/set-theme/space` });
  await sleep(300);
  await browser.evaluate(`localStorage.setItem('durak.gfx', ${JSON.stringify(gfx)})`);
  await browser.evaluate(`localStorage.setItem('durak.arrival', ${JSON.stringify(arrival)})`);
  await browser.send('Page.navigate', { url: `${base}/` });
  await sleep(200);
  if (noWebgl) {
    await browser.evaluate(`HTMLCanvasElement.prototype.getContext = function () { return null; }`);
  }
  await lobbyShown(label);
}
async function lobbyShown(label) {
  const ready = await until(`document.body.dataset.screen === 'lobby' && document.documentElement.dataset.scene === 'ready'`, 15000);
  check(ready, `${label}: the lobby did not show`);
}
const skip = async () => {
  await browser.evaluate(`document.querySelector('.space-arrival')?.dispatchEvent(new PointerEvent('pointerdown'))`);
  await until(`!${overlay}`, 2000);
};
// whether entering the lobby now plays the arrival (the cover goes up at once); it is skipped once it has started
const plays = async () => {
  const up = await browser.evaluate(PLAY.replace("fx.updateEffects('lobby');", "fx.updateEffects('lobby'); return !!document.querySelector('.space-arrival');"));
  if (up) { await until(`!!localStorage.getItem('durak.seenArrivals')`, 5000); await sleep(300); await skip(); }
  return up;
};
const reload = async (label) => {
  await browser.send('Page.navigate', { url: `${base}/` });
  await sleep(200);
  await lobbyShown(label);
  await sleep(1500);
  await skip();   // the page load's own arrival, if there was one
};
// a clean start: nothing seen yet
const forget = async () => {
  await sleep(1500);
  await skip();
  await browser.evaluate(`localStorage.removeItem('durak.seenArrivals')`);
};
const room = (code) => browser.evaluate(`history.replaceState(null, '', '?room=${code}')`);
const sheet = async () => {
  await browser.evaluate(`document.querySelector('.settings-button').click()`);
  return browser.evaluate(`[...document.querySelectorAll('.settings-sheet legend')].map((l) => l.textContent)`);
};
const shot = async (name) => {
  if (!shotDir) return;
  const r = await browser.send('Page.captureScreenshot', { format: 'png' });
  if (r.result?.data) writeFileSync(join(shotDir, `${name}.png`), Buffer.from(r.result.data, 'base64'));
};
const clean = async (label) => {
  check(!(await browser.evaluate(overlay)), `${label}: the overlay is still there`);
  check(!(await browser.evaluate(`document.getElementById('app').inert`)), `${label}: #app is still inert`);
  check(!(await browser.evaluate(`!!document.querySelector('.space-arrival, .arrival-gl')`)), `${label}: arrival elements left`);
  const problems = await pageProblems(browser);
  check(problems.length === 0, `${label}: page problems: ${problems.join(' | ')}`);
};

try {
  await browser.send('Page.enable');
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });

  // 1. it plays, ends by itself, leaves the lobby over its still
  await open('play');
  const webgl = await browser.evaluate(`!!document.createElement('canvas').getContext('webgl')`);
  if (!webgl) {
    console.log('space-arrival: this Chrome has no WebGL (software rendering off); only the paths without it are checked');
  } else {
    const started = Date.now();
    await browser.evaluate(PLAY);
    check(await until(overlay, 8000), 'play: the overlay never appeared');
    for (const [k, wait] of [[1, 1500], [2, 3000], [3, 2500], [4, 2500], [5, 2500]]) { await sleep(wait); await shot(`play-${k}`); }
    check(await until(`!${overlay}`, 30000), 'play: the overlay did not end by itself');
    console.log(`space-arrival: played and ended after ${((Date.now() - started) / 1000).toFixed(1)} s`);
    await shot('play-end');
    await clean('play');
    check(await browser.evaluate(`getComputedStyle(document.querySelector('.space-layer-still, .space-layer-still-tall')).opacity === '1'`), 'play: the lobby still is not shown');

    // 2. a tap skips
    await open('tap');
    await browser.evaluate(PLAY);
    check(await until(overlay, 8000), 'tap: the overlay never appeared');
    await sleep(1000);
    await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 400, y: 300, button: 'left', clickCount: 1 });
    await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 400, y: 300, button: 'left', clickCount: 1 });
    check(await until(`!${overlay}`, 1500), 'tap: the overlay stayed');
    await clean('tap');

    // 3. Escape skips
    await open('escape');
    await browser.evaluate(PLAY);
    check(await until(overlay, 8000), 'escape: the overlay never appeared');
    await sleep(800);
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    check(await until(`!${overlay}`, 1500), 'escape: the overlay stayed');
    await clean('escape');

    // 4. the host starts the game
    await open('game');
    await browser.evaluate(PLAY);
    check(await until(overlay, 8000), 'game: the overlay never appeared');
    await sleep(800);
    await browser.evaluate(`import('/js/effects.js').then((fx) => fx.updateEffects('game'))`);
    check(await until(`!${overlay}`, 1000), 'game: the overlay stayed after the screen changed');
    await clean('game');

    // 4b. slow pictures (a real network or disk): the home sky is covered at once, and the zoom still runs
    await open('slow');
    await browser.evaluate(`(() => {
      const decode = HTMLImageElement.prototype.decode;
      HTMLImageElement.prototype.decode = function () {
        return /approach-/.test(this.src) ? new Promise((r) => setTimeout(r, 1500)).then(() => decode.call(this)) : decode.call(this);
      };
    })()`);
    // the page's own arrival (it opened in the lobby from the home screen) is skipped first, so that nothing is up
    await until(overlay, 3000);
    await browser.evaluate(`document.querySelector('.space-arrival')?.dispatchEvent(new PointerEvent('pointerdown'))`);
    check(await until(`!${overlay}`, 2000), 'slow: the first arrival did not end');
    // the cover must be up in the very task that changes the screen: not a frame of the lobby before the arrival
    const covered = await browser.evaluate(PLAY.replace("fx.updateEffects('lobby');", "const before = document.querySelectorAll('.space-arrival').length; fx.updateEffects('lobby'); return before === 0 && document.querySelectorAll('.space-arrival').length === 1;"));
    check(covered === true, 'slow: the page was not covered at once (the lobby shows before the arrival)');
    // the Moon in the overlay must move and stay a number once the zoom runs
    const moonAt = `(() => { const m = document.querySelector('.space-arrival .space-layer-moon'); return m ? getComputedStyle(m).transform : 'none-element'; })()`;
    await sleep(600);
    const first = await browser.evaluate(moonAt);       // still the home sky: the pictures are not ready
    await sleep(2400);
    const second = await browser.evaluate(moonAt);
    check(first !== second && !/NaN|Infinity/.test(first + second) && first !== 'none-element', `slow: the zoom does not move the Moon (${first} -> ${second})`);
    await browser.evaluate(`document.querySelector('.space-arrival')?.dispatchEvent(new PointerEvent('pointerdown'))`);
    check(await until(`!${overlay}`, 1500), 'slow: the overlay stayed');
    await clean('slow');

    // 5. repeats leave nothing behind
    await open('repeat');
    for (let i = 0; i < 20; i++) {
      await browser.evaluate(PLAY);
      await until(overlay, 8000);
      await sleep(300);
      await browser.evaluate(`document.querySelector('.space-arrival')?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
      await sleep(150);
    }
    await until(`!${overlay}`, 2000);   // the last skip fades out
    await clean('repeat');
  }

  // the setting: how often it plays (the cases without WebGL never play, so these need it)
  if (webgl) {
    await open('per room', { arrival: 'room' });
    await forget();
    check(await plays(), 'per room: it did not play the first time');
    check(!(await plays()), 'per room: it played again in the same room');
    await reload('per room');
    check(!(await plays()), 'per room: it played again after a reload');
    await room('ZZZZZ2');
    check(await plays(), 'per room: it did not play in another room');
    await room('K7QF3M');
    check(!(await plays()), 'per room: it played again back in the first room');
    await clean('per room');

    await open('per day', { arrival: 'day' });
    await forget();
    check(await plays(), 'per day: it did not play the first time');
    await room('ZZZZZ3');
    check(!(await plays()), 'per day: it played twice on one day');
    await reload('per day');
    check(!(await plays()), 'per day: it played again after a reload');
    await browser.evaluate(`localStorage.setItem('durak.seenArrivals', JSON.stringify({ day: new Date(Date.now() - 864e5).toDateString(), rooms: [] }))`);
    check(await plays(), 'per day: it did not play on the next day');
    await clean('per day');

    await open('every visit');
    check(await plays() && await plays(), 'every visit: it did not play each time');
    await reload('every visit');
    check(await plays(), 'every visit: it did not play after a reload');
    await clean('every visit');

    await open('never', { arrival: 'off' });
    await forget();
    check(!(await plays()), 'never: it played');
    await reload('never');
    check(!(await plays()), 'never: it played after a reload');
    await clean('never');
  }

  // the Settings sheet: the choices are there for the space design only, and a click is kept over a reload
  await open('sheet', { arrival: 'room' });
  await sleep(1500);
  await skip();
  const legends = await sheet();
  check(legends.includes('Moon landing') && legends.includes('Soviet flag'), `sheet: sections missing (${legends.join(', ')})`);
  await browser.evaluate(`document.querySelectorAll('.arrival-option')[3].click(); document.querySelectorAll('.emblem-option')[1].click()`);
  await reload('sheet');
  await sheet();
  const checked = await browser.evaluate(`[...document.querySelectorAll('.arrival-option[aria-checked="true"], .emblem-option[aria-checked="true"]')].map((b) => b.querySelector('strong').textContent).join()`);
  check(checked === 'Off,Without', `sheet: the choices were not kept (${checked})`);
  await browser.evaluate(`localStorage.removeItem('durak.emblem')`);
  await browser.send('Page.navigate', { url: `${base}/set-theme/classic` });
  await sleep(300);
  await browser.send('Page.navigate', { url: `${base}/` });
  await until(`!!document.querySelector('.settings-button') && document.body.dataset.screen === 'lobby'`, 15000);
  const classic = await sheet();
  check(classic.includes('Design') && !classic.includes('Moon landing') && !classic.includes('Soviet flag'), `sheet: Classic shows ${classic.join(', ')}`);
  await clean('sheet');

  // 6. no WebGL: nothing plays, nothing is logged
  await open('no WebGL', { noWebgl: true });
  await browser.evaluate(PLAY);
  await sleep(2500);
  check(!(await browser.evaluate(overlay)), 'no WebGL: an overlay appeared');
  await clean('no WebGL');

  // 7. Graphics Off: nothing plays
  await open('off', { gfx: 'off' });
  await browser.evaluate(PLAY);
  await sleep(2500);
  check(!(await browser.evaluate(overlay)), 'Graphics Off: an overlay appeared');
  await clean('Graphics Off');
} finally {
  await browser.close().catch(() => {});
  proc.kill();
}

if (errors.length) {
  for (const e of errors) console.log(`  ✗ ${e}`);
  console.log(`space-arrival: ${errors.length} problem${errors.length === 1 ? '' : 's'}`);
  process.exit(1);
}
console.log('space-arrival: OK');
