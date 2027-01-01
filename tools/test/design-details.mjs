#!/usr/bin/env node
// Small things of the shared styles that a design can break without anybody noticing (tools/test/README.md), in
// every design, in headless Chrome against the mock server.
//
//   node tools/test/design-details.mjs [--shots <dir>]
//
// - laptop: a chat message of the seat at the top does not cover whose turn it is and who is next
// - a reaction is only its picture, without the box of a chat bubble
// - laptop: the buttons of the end screen are in one line and equally high
// - phone: a short name and "ready" share one line in the lobby, and no button reaches over the names
// - phone: a tap just above "Leave" still hits it

import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../screenshots/cdp.mjs';
import { COLLECTOR, pageProblems, freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
if (shots) mkdirSync(shots, { recursive: true });
const DESIGNS = ['classic', 'cards', 'blue', ...JSON.parse(readFileSync(join(ROOT, 'web/themes/index.json'), 'utf8')).map((d) => d.id)];
const LAPTOP = [1280, 800, false];
const PHONE = [390, 844, true];

// what has to be there before looking, and the problems found (a list of texts), both in the page
const CHAT = `[...document.querySelectorAll('.bubble:not(.bubble-reaction)')]`;
const CHECKS = [
  ['game', LAPTOP, `${CHAT}.length && document.querySelector('.bubble-reaction')`, `(() => {
    const out = [];
    const lines = [...document.querySelectorAll('.status-text, .turn-hint')].map((e) => e.getBoundingClientRect());
    for (const b of ${CHAT}.map((e) => e.getBoundingClientRect())) {
      if (lines.some((q) => b.left < q.right && q.left < b.right && b.top < q.bottom && q.top < b.bottom)) out.push('a chat message covers whose turn it is');
    }
    for (const e of document.querySelectorAll('.bubble-reaction')) {
      const s = getComputedStyle(e);
      if (s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.borderTopWidth) > 0) out.push(e.className + ' has a box around it');
    }
    return out;
  })()`],
  ['durak', LAPTOP, `document.querySelectorAll('.gameover-panel .btn').length > 2`, `(() => {
    const boxes = [...document.querySelectorAll('.gameover-panel .btn')].map((e) => [e.offsetTop, e.offsetHeight]);
    const row = boxes.filter(([top]) => Math.abs(top - boxes[0][0]) < 20);
    return row.some(([top, height]) => top !== row[0][0] || height !== row[0][1]) ? ['end screen: buttons not in one line ' + JSON.stringify(boxes)] : [];
  })()`],
  ['lobby', PHONE, `document.querySelector('.lobby-players .tag')`, `(() => {
    const row = document.querySelector('.lobby-players .player-row');
    const name = row.querySelector('.player-name').getBoundingClientRect(), tag = row.querySelector('.tag').getBoundingClientRect();
    const out = tag.top < name.bottom && tag.left >= name.left ? [] : ['phone lobby: "ready" is not next to the name'];
    const hit = document.elementFromPoint(name.left + 5, name.top + name.height / 2);
    if (hit?.closest('button')) out.push('phone lobby: a tap on a name hits the button "' + hit.closest('button').textContent + '"');
    return out;
  })()`],
  ['game', PHONE, `document.querySelector('.topbar .tap-area')`, `(() => {
    const button = [...document.querySelectorAll('.game .topbar .btn')].at(-1), r = button.getBoundingClientRect();
    return [r.top - 4, r.bottom + 4].every((y) => button.contains(document.elementFromPoint(r.left + r.width / 2, y))) ? [] : ['phone: "Leave" is only ' + r.height + ' px high for a finger'];
  })()`],
];

const problems = [];
let checks = 0;
// one server and one browser per scene, at the same time
await Promise.all([...new Set(CHECKS.map(([scene]) => scene))].map(async (scene) => {
  const base = `http://127.0.0.1:${await freePort()}`;
  const mock = spawn('python3', ['-I', join(ROOT, 'tools/screenshots/mock_server.py'), ROOT, new URL(base).port, scene], { stdio: 'ignore' });
  let browser;
  try {
    if (!await waitForHttp(base)) throw new Error('the mock server did not start');
    browser = await launch();
    await browser.send('Page.enable');
    await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });
    for (const design of DESIGNS) {
      for (const [, [width, height, mobile], there, look] of CHECKS.filter((c) => c[0] === scene)) {
        const where = `${design}, ${scene}, ${width} px`;
        await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
        await browser.send('Page.navigate', { url: `${base}/set-theme/${design}` });
        await sleep(200);
        await browser.send('Page.navigate', { url: `${base}/` });
        let ready = false;
        for (const end = Date.now() + 10000; !ready && Date.now() < end;) { ready = await browser.evaluate(`!!(${there})`); if (!ready) await sleep(50); }
        await sleep(600); // the design's styles and fonts
        checks++;
        if (!ready) { problems.push(`${where}: the screen did not appear`); continue; }
        problems.push(...[...await browser.evaluate(look) ?? ['the check failed'], ...await pageProblems(browser)].map((p) => `${where}: ${p}`));
        if (shots) {
          await sleep(900);
          const r = await browser.send('Page.captureScreenshot', { format: 'png' });
          writeFileSync(join(shots, `${scene}-${design}-${width}.png`), Buffer.from(r.result.data, 'base64'));
        }
      }
    }
  } catch (error) {
    problems.push(`${scene}: ${error.message}`);
  } finally {
    await browser?.close();
    mock.kill();
  }
}));

for (const problem of problems) console.log(`✗ ${problem}`);
console.log(problems.length ? `${problems.length} problems` : `✓ ${checks} checks in ${DESIGNS.length} designs`);
process.exit(problems.length ? 1 : 0);
