#!/usr/bin/env node
// The moving picture of a card just played (web/js/card-play.js; a deck's "play" in theme.json), in headless Chrome
// with a mock server. The test hands the page further messages as if the server had sent them.
//
//   node tools/test/card-play.mjs [--shots <dir>]
//
// Cases: a court card really moves, then the still card is seen again · a screen drawn again meanwhile keeps the same
// element · a second time it moves again · of two cards at once one moves ·
// picked up: it ends · a number card, the hand, a deck without moving pictures, Animations
// off, and a system that asks for less motion (even with Animations on): nothing moves.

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
const proc = spawn('python3', ['-I', join(ROOT, 'tools/screenshots/mock_server.py'), ROOT, String(port), 'game'], { stdio: 'ignore' });
const base = `http://127.0.0.1:${port}`;
if (!(await waitForHttp(`${base}/config.json`))) { proc.kill(); console.error('mock server did not start'); process.exit(1); }

const errors = [];
const check = (ok, what) => { if (!ok) errors.push(what); return ok; };
const browser = await launch(1280, 900);
async function until(expression, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await browser.evaluate(expression)) return true; await sleep(30); }
  return false;
}

const card = (suit, rank) => ['clubs', 'spades', 'diamonds', 'hearts'].indexOf(suit) * 13
  + ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'jack', 'queen', 'king', 'ace'].indexOf(rank);
const KING = card('spades', 'king'), ACE = card('spades', 'ace'), QUEEN = card('hearts', 'queen'), SEVEN = card('spades', '7');
const HAND = [card('hearts', 'jack'), card('clubs', '6')];
const MOVING = '.slots img[src^="data:image/svg+xml"]'; // the moving picture on the table

/** The cards on the table now ({ spot: card }); the others hold `held` cards each: fewer than before = they played. */
const table = (middle, held) => browser.evaluate(`window.__socket.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(
  JSON.stringify({ message_type: 2, content: { hand: HAND, middle_cards: middle, draw_pile_cards: 18, trump_card: card('hearts', '5'), trump_suit: 3,
    opponent_cards: { 1: HAND.length, 2: held, 3: held, 4: held } } }))} }))`);
const redraw = () => browser.evaluate(`window.__socket.dispatchEvent(new MessageEvent('message', { data: '{"message_type":5,"content":{"ok":true,"pick_up":false,"pass_on":false}}' }))`);

/** A picture of the middle of the card (its edges and the card on top left out), as text. */
async function picture(id, name) {
  const clip = await browser.evaluate(`(() => { const r = document.querySelector('.slots [data-card="${id}"]').getBoundingClientRect();
    return { x: r.left + 6, y: r.top + 6, width: r.width - 12, height: r.height - 12, scale: 1 }; })()`);
  const data = (await browser.send('Page.captureScreenshot', { format: 'png', clip })).result.data;
  if (shotDir) writeFileSync(join(shotDir, `${name}.png`), Buffer.from(data, 'base64'));
  return data;
}

async function open(deck, motion = 'on') {
  await browser.send('Page.navigate', { url: `${base}/set-theme/space` });
  await until(`localStorage.getItem('durak.theme') === 'space'`, 5000);
  await browser.evaluate(`localStorage.setItem('durak.deck', '${deck}'); localStorage.setItem('durak.motion', '${motion}');
    localStorage.setItem('durak.gfx', 'off'); localStorage.setItem('durak.arrival', 'off')`);
  await browser.send('Page.navigate', { url: `${base}/` });
  // the deck is known and the game is drawn with it
  check(await until(`document.querySelector('.hand img')?.getAttribute('src').startsWith('/themes/space/cards-${deck.split(':')[1]}/')`, 10000), `${deck}: its cards are not in the hand`);
  await table({}, 6);
  await until(`!document.querySelector('.slots:not(.slots-leaving) [data-card]')`, 3000);
}
const landed = (id) => until(`!!document.querySelector('.slots [data-card="${id}"]:not(.motion-pending)')`, 3000);

/** The card is on the table and nothing moves, watched for longer than a file takes to arrive. */
async function nothingMoves(label, id) {
  check(await landed(id), `${label}: the card is not on the table`);
  check(!(await until(`!!document.querySelector('${MOVING}')`, 700)), `${label}: a moving picture shows`);
}

try {
  await browser.send('Page.enable');
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const Native = window.WebSocket;
    window.WebSocket = class extends Native { constructor(...args) { super(...args); window.__socket = this; } }; }` });

  await open('space:pioneers');
  let first;
  for (const time of ['first time', 'second time']) {
    await table({ 0: KING }, 5);
    if (!check(await until(`!!document.querySelector('${MOVING}')`, 3000), `${time}: no moving picture for a king just played`)) break;
    check(await browser.evaluate(`document.querySelector('${MOVING}').previousElementSibling?.dataset.card === '${KING}'`), `${time}: the moving picture is not on its card`);
    check(await browser.evaluate(`!document.querySelector('.hand img[src^="data:"]')`), `${time}: a card in the hand moves`);
    await sleep(500);
    const moving = await picture(KING, `${time}-moving`);
    await browser.evaluate(`window.__moving = document.querySelector('${MOVING}'); window.__screen = document.querySelector('#app > .screen')`);
    await redraw();
    check(await until(`document.querySelector('#app > .screen') !== window.__screen`, 2000), `${time}: the screen was not drawn again`);
    check(await browser.evaluate(`document.querySelector('${MOVING}') === window.__moving`), `${time}: after a redraw the moving picture is gone or another one (it would start again)`);
    check(await until(`!document.querySelector('${MOVING}')`, 5000), `${time}: the moving picture never ends`);
    const still = await picture(KING, `${time}-still`);
    check(moving !== still, `${time}: the picture does not move`);
    check(!first || first === still, `${time}: the still card looks different`);
    first = still;
    await table({}, 6);
    await until(`!document.querySelector('.slots:not(.slots-leaving) [data-card]')`, 3000);
  }

  await table({ 0: KING, 1: ACE }, 4);
  check(await until(`!!document.querySelector('${MOVING}')`, 3000), 'two at once: nothing moves');
  await landed(ACE);
  await sleep(300);
  check(await browser.evaluate(`document.querySelectorAll('${MOVING}').length === 1`), 'two at once: not exactly one card moves');
  await table({ 0: KING, 1: ACE, 6: QUEEN }, 3); // beaten by another court card: now that one moves, on top of the king
  check(await until(`document.querySelector('${MOVING}')?.previousElementSibling.dataset.card === '${QUEEN}'`, 3000), 'the newest card does not take over');
  check(await browser.evaluate(`document.querySelector('${MOVING}')?.classList.contains('card-top')`), 'a beating card: its moving picture does not lie like the card');
  await table({}, 6);
  check(await until(`!document.querySelector('${MOVING}')`, 500), 'the table was cleared: a moving picture is left');

  await table({ 0: SEVEN }, 5);
  await nothingMoves('a number card', SEVEN);

  await open('space:stars');
  await table({ 0: KING }, 5);
  await nothingMoves('a deck without moving pictures', KING);

  await open('space:pioneers', 'off');
  await table({ 0: KING }, 5);
  await nothingMoves('Animations off', KING);

  await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await open('space:pioneers', 'on');
  await table({ 0: KING }, 5);
  await nothingMoves('the system asks for less motion', KING);

  errors.push(...await pageProblems(browser));
} finally {
  await browser.close().catch(() => {});
  proc.kill();
}

if (errors.length) {
  for (const e of errors) console.log(`  ✗ ${e}`);
  console.log(`card-play: ${errors.length} problem${errors.length === 1 ? '' : 's'}`);
  process.exit(1);
}
console.log('card-play: OK');
