#!/usr/bin/env node
// Taking back a selected card (tools/test/README.md; GitHub issue #76): with a mouse a second click on the card only
// takes it back; with a finger the second tap plays it, as the line above the hand says. Real mouse and touch events
// against the mock server.
//
//   node tools/test/select-card.mjs

import { spawn } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../screenshots/cdp.mjs';
import { COLLECTOR, pageProblems, freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PLAY_CARDS = 8; // CLIENT_CARD_EVENT
// before the page's own scripts: the cards it sends
const HOOKS = `(() => {
  window.__played = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    try { const m = JSON.parse(data); if (m.message_type === ${PLAY_CARDS}) window.__played.push(m.content); } catch { /* not a message */ }
    return send.call(this, data);
  };
})();`;

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const mock = spawn('python3', ['-I', join(ROOT, 'tools/screenshots/mock_server.py'), ROOT, String(port), 'game_defend'], { stdio: 'ignore' });
let browser;
let checks = 0;
const problems = [];
const check = (ok, text) => { checks++; if (!ok) problems.push(text); };
const page = (code) => browser.evaluate(code);

async function until(code, what, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
    const value = await page(code);
    if (value) return value;
  }
  throw new Error(`waited ${ms / 1000} s for ${what}`);
}

const input = {
  mouse: async (x, y) => {
    for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  },
  finger: async (x, y) => {
    await browser.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await browser.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  },
};
/** Clicks or taps the middle of the first element that matches. */
async function press(how, selector) {
  const at = await page(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 15), y: r.y + r.height / 2 }; })()`);
  await input[how](at.x, at.y);
  await sleep(500); // drawn, and the card has stopped moving
}
const selected = () => page("[...document.querySelectorAll('.hand-card.selected')].map((e) => Number(e.dataset.card))");
const played = () => page('window.__played');
const hint = () => page("document.querySelector('.hint').textContent");

try {
  if (!(await waitForHttp(`${base}/config.json`))) throw new Error('the mock server did not start');
  browser = await launch(1280, 900);
  await browser.send('Page.enable');
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOKS });

  for (const how of ['mouse', 'finger']) {
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: how === 'finger' });
    await browser.send('Page.navigate', { url: `${base}/` });
    await until("document.querySelectorAll('.hand-card').length > 1", 'the hand');
    await sleep(1000); // the scripted game has arrived

    // a card with only one spot to go to: the text names the second tap, for those it works for
    const cards = await page("[...document.querySelectorAll('.hand-card')].map((e) => Number(e.dataset.card))");
    let single = null;
    for (const card of cards) {
      await page(`document.querySelector('.hand-card[data-card="${card}"]').click()`);
      await sleep(100);
      if (/or the card again/.test(await hint())) { single = card; break; }
    }
    if (single === null) throw new Error('no card of the mock game has only one spot');
    await browser.send('Page.reload');
    await sleep(300);
    await until("document.querySelectorAll('.hand-card').length > 1", 'the hand');
    await sleep(1000);

    const card = `.hand-card[data-card="${single}"]`;
    await press(how, card);
    check((await selected()).join() === String(single), `${how}: the first press does not select the card`);
    check(/or the card again/.test(await hint()) === (how === 'finger'), `${how}: the text above the hand is "${await hint()}"`);
    await press(how, card);
    check((await selected()).length === 0, `${how}: the card is still selected after the second press`);
    const sent = await played();
    if (how === 'finger') check(sent.length === 1 && sent[0].cards.join() === String(single), `finger: the second tap sent ${JSON.stringify(sent)}`);
    else {
      check(sent.length === 0, `mouse: the second click played the card: ${JSON.stringify(sent)}`);
      await press(how, card);
      await press(how, '.slot:not(:has(.card-top)):not(.slot-empty)');
      check((await played()).length === 1, 'mouse: a click on the table does not play the selected card');
    }
    for (const problem of await pageProblems(browser)) check(false, `${how}: ${problem}`);
  }
} catch (error) {
  problems.push(error.message);
} finally {
  await browser?.close().catch(() => {});
  mock.kill();
}

if (problems.length) {
  for (const problem of problems) console.log(`  ✗ ${problem}`);
  console.log('select card: FAILED');
  process.exit(1);
}
console.log(`select card: OK (${checks} checks, mouse and finger)`);
