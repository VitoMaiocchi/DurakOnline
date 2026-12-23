#!/usr/bin/env node
// The space design's walk to the camp (web/js/space/sighting.js, docs/space/ROADMAP.md step B7): the first game start
// in a room, coming from its lobby, plays it over the game screen; in every other case the table shows at once.
// Headless Chrome with a mock server. The change of screen is made by calling effects.js directly, as screen-marks.js
// does, with the facts about the room that it would pass.
//
//   node tools/test/space-sighting.mjs [--shots <dir>] [--size 1280x720] [--players 5] [--gfx lite|full]
//
// Cases: it plays and ends by itself · a tap and Escape skip · only once per room (a rematch starts at the table) ·
// not after a reload (no lobby before the game) · not in a ranked room, the tutorial, for a watcher, or with a new deal
// offered to me · such an offer arriving while it plays ends it · the game ending ends it · not with Graphics Off,
// Animations off or "Moon landing: Off" · not if the pictures are not there yet. The look is judged by eye (--shots).

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../screenshots/cdp.mjs';
import { COLLECTOR, pageProblems, freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const shotDir = arg('--shots');
const [width, height] = (arg('--size') || '1280x720').split('x').map(Number);
const GFX = arg('--gfx') || 'lite';
if (shotDir) mkdirSync(shotDir, { recursive: true });

const port = await freePort();
const proc = spawn('python3', ['-I', join(ROOT, 'tools/screenshots/mock_server.py'), ROOT, String(port), 'lobby'], { stdio: 'ignore' });
const base = `http://127.0.0.1:${port}`;
if (!(await waitForHttp(`${base}/config.json`))) { proc.kill(); console.error('mock server did not start'); process.exit(1); }

const errors = [];
const check = (ok, what) => { if (!ok) errors.push(what); };
const browser = await launch(width, height);
const overlay = `!!document.querySelector('.space-sighting')`;
async function until(expression, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await browser.evaluate(expression)) return true; await sleep(100); }
  return false;
}

const FACTS = { room: 'K7QF3M', ranked: false, tutorial: false, watching: false, offer: false, players: Number(arg('--players') || 5) };
const screen = (name, facts) => browser.evaluate(
  `import('/js/effects.js').then((fx) => fx.updateEffects('${name}', ${JSON.stringify({ ...FACTS, ...facts })}))`);
// the game starts; whether the walk came up with it (it does so in the same task)
const starts = (facts) => browser.evaluate(`import('/js/effects.js').then((fx) => {
  fx.updateEffects('game', ${JSON.stringify({ ...FACTS, ...facts })});
  return !!document.querySelector('.space-sighting');
})`);

async function open(label, { gfx = GFX, arrival = 'room', motion = 'on', slow = false } = {}) {
  await browser.send('Page.navigate', { url: `${base}/set-theme/space` });
  await sleep(300);
  await browser.evaluate(`localStorage.clear(); localStorage.setItem('durak.theme', 'space');
    localStorage.setItem('durak.gfx', '${gfx}'); localStorage.setItem('durak.arrival', '${arrival}');
    localStorage.setItem('durak.motion', '${motion}');
    localStorage.setItem('durak.seenArrivals', JSON.stringify({ day: new Date().toDateString(), rooms: ['K7QF3M'] }))`);
  // the walk's own pictures never arrive (the page asks for them as soon as it is in the lobby)
  await browser.evaluate(`sessionStorage.setItem('slow', '${slow ? 1 : ''}')`);
  await browser.send('Page.navigate', { url: `${base}/` });
  await sleep(200);
  check(await until(`document.body.dataset.screen === 'lobby' && document.documentElement.dataset.scene === 'ready'`, 15000),
    `${label}: the lobby did not show`);
}
// the lobby tells the backdrop about the room, which loads the walk's pictures
async function inLobby(facts) {
  await screen('lobby', facts);
  await sleep(1800);
}
const clean = async (label) => {
  check(await until(`!${overlay}`, 2000), `${label}: the overlay is still there`);
  check(!(await browser.evaluate(`document.getElementById('app').inert`)), `${label}: #app is still inert`);
  const problems = await pageProblems(browser);
  check(problems.length === 0, `${label}: page problems: ${problems.join(' | ')}`);
};

try {
  await browser.send('Page.enable');
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `if (sessionStorage.getItem('slow')) {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () { return this.src.includes('/walk/') ? new Promise(() => {}) : decode.call(this); };
  }` });

  await open('play');
  await inLobby();
  const began = Date.now();
  check(await starts(), 'play: it did not come with the game start');
  if (shotDir) {
    for (let k = 1; k <= 14; k++) {
      await sleep(Math.max(0, began + k * 500 - Date.now()));
      const r = await browser.send('Page.captureScreenshot', { format: 'png' });
      if (r.result?.data) writeFileSync(join(shotDir, `play-${String(k).padStart(2, '0')}.png`), Buffer.from(r.result.data, 'base64'));
    }
  }
  check(await until(`!${overlay}`, 20000), 'play: it did not end by itself');
  console.log(`space-sighting: played and ended after ${((Date.now() - began) / 1000).toFixed(1)} s`);
  await clean('play');

  // the rematch
  await screen('gameover');
  await inLobby();
  check(!(await starts()), 'rematch: it played a second time in the room');
  await screen('lobby', { room: 'ZZZZZ2' });
  await sleep(1800);
  check(await starts({ room: 'ZZZZZ2' }), 'another room: it did not play');
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 200, y: 300, button: 'left', clickCount: 1 });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 200, y: 300, button: 'left', clickCount: 1 });
  await clean('tap');

  await open('escape');
  await inLobby();
  check(await starts(), 'escape: it did not play');
  await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await clean('escape');

  await open('offer later');
  await inLobby();
  check(await starts(), 'offer later: it did not play');
  await screen('game', { offer: true });
  await clean('offer later');

  await open('game ends');
  await inLobby();
  check(await starts(), 'game ends: it did not play');
  await screen('gameover');
  await clean('game ends');

  // after a reload the first screen after the home screen is the game
  await open('reload');
  await screen('login');
  check(!(await starts()), 'reload: it played without a lobby before the game');
  await clean('reload');

  for (const [label, facts] of [['ranked', { ranked: true }], ['tutorial', { tutorial: true }], ['watcher', { watching: true }], ['offer', { offer: true }]]) {
    await open(label);
    await inLobby();               // the pictures are there: only the start decides
    check(!(await starts(facts)), `${label}: it played`);
    await clean(label);
  }
  for (const [label, options] of [['Graphics Off', { gfx: 'off' }], ['Animations off', { motion: 'off' }], ['Moon landing off', { arrival: 'off' }], ['slow pictures', { slow: true }]]) {
    await open(label, options);
    await inLobby();
    check(!(await starts()), `${label}: it played`);
    await clean(label);
  }
} finally {
  await browser.close().catch(() => {});
  proc.kill();
}

if (errors.length) {
  for (const e of errors) console.log(`  ✗ ${e}`);
  console.log(`space-sighting: ${errors.length} problem${errors.length === 1 ? '' : 's'}`);
  process.exit(1);
}
console.log('space-sighting: OK');
