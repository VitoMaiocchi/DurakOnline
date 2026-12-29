#!/usr/bin/env node
// What helps somebody new (tools/test/README.md), in headless Chrome against the mock server with Durak Ranked
// accounts, as a guest and signed in. The test plays the game server: it says who is in the room and how a game ended.
//
//   node tools/test/new-players.mjs [--shots <dir>]
//
// - next to the big button for a new visitor: which Durak this is (52 cards, 2 to 8 players), in every language
// - the empty list of open rooms has a button that starts a game against bots, and loses it when there is a room
// - new rooms are casual until "Ranked room" is ticked; that is remembered, but never makes a guest's room ranked
// - "Switch to ranked" says in words why it is not possible (36 cards, a bot, a guest)
// - after a game: today's puzzle, in the background when friends are in the room; solving it counts for guests after a
//   reload too, the next day has a new one, and the days in a row are counted

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../screenshots/cdp.mjs';
import { COLLECTOR, pageProblems, freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : '';
if (shots) mkdirSync(shots, { recursive: true });

// before the page's own scripts: the messages it sends (window.__sent), its connection (to answer as the server), and
// a clock that can be some days ahead
const HOOKS = `(() => {
  window.__sent = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    if (window.__socket !== this) {
      window.__socket = this;
      this.addEventListener('message', (e) => { const hello = JSON.parse(e.data); if (hello.session) window.__me = hello.client_id; });
    }
    try { const m = JSON.parse(data); if (m.message_type) window.__sent.push(m); } catch { /* not a message */ }
    return send.call(this, data);
  };
  window.__server = (type, content) => window.__socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ message_type: type, content }) }));
  let days = 0;
  try { days = Number(localStorage.getItem('test.days')) || 0; } catch { /* no storage */ }
  if (days) {
    const RealDate = Date, ahead = days * 86400000;
    window.Date = class extends RealDate {
      constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + ahead); }
      static now() { return RealDate.now() + ahead; }
    };
  }
})();`;
const CONNECT = 10, ROOM = 12, PLAYERS = 3, GAME_STATE = 6, READY = 7, ROOM_LIST = 23;
const LOBBY = 0, GAME_OVER = 3, DURAK = 4;

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const mock = spawn('python3', ['-I', join(ROOT, 'tools/screenshots/mock_server.py'), ROOT, String(port), 'ranked'], { stdio: 'ignore' });
let browser;
let checks = 0;
let size = '';
const problems = [];
const check = (ok, text) => { checks++; if (!ok) problems.push(text); };

const page = (code) => browser.evaluate(code);
async function until(code, what, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await page(code);
    if (value) return value;
    await sleep(50);
  }
  if (shots) await shot('stuck');
  throw new Error(`waited ${ms / 1000} s for ${what}`);
}
const VISIBLE = `((sel) => [...document.querySelectorAll(sel)].find((e) => e.checkVisibility()))`;
const text = (sel) => page(`${VISIBLE}(${JSON.stringify(sel)})?.textContent ?? ''`);
const click = (sel) => until(`(() => { const e = ${VISIBLE}(${JSON.stringify(sel)}); if (!e || e.disabled) return false; e.click(); return true; })()`, `${sel} to click`);
const button = (label) => page(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.checkVisibility() && e.textContent.trim() === ${JSON.stringify(label)});
  return b ? { disabled: b.disabled, classes: b.className } : null; })()`);
const clickText = (label) => until(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.checkVisibility() && !e.disabled && e.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return !!b; })()`, `the button "${label}"`);
const server = (type, content) => page(`window.__server(${type}, ${JSON.stringify(content)})`);
const lastSent = (type) => page(`window.__sent.filter((m) => m.message_type === ${type}).at(-1)?.content ?? null`);
// the page draws at the next frame, not right after a message
const drawn = () => page('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
async function shot(name) {
  const r = await browser.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(shots, `${size}-${name}.png`), Buffer.from(r.result.data, 'base64'));
}

/** Opens the home screen; `signedIn` with the mock server's fake account. */
async function open(signedIn) {
  await browser.send('Page.navigate', { url: `${base}/` });
  await until(`!!document.querySelector('.tabs:not([hidden])') && !!window.__socket && ${VISIBLE}('.login-buttons .btn')?.disabled === false`, 'the home screen');
  if (signedIn) await until(`!!${VISIBLE}('.account-badge')`, 'the sign-in');
}
async function fresh(signedIn) {
  await browser.send('Page.navigate', { url: `${base}/clear-storage` });
  await until(`location.pathname === '/clear-storage' && localStorage.length === 0`, 'an empty storage');
  if (signedIn) {
    await browser.send('Page.navigate', { url: `${base}/set-session` });
    await until(`!!localStorage.getItem('durak.account')`, 'the stored sign-in');
  }
  await open(signedIn);
}
const ME = 4; // in the rooms below; the session has another id
/** The lobby or end screen of a room: `names` by client id, which of them are bots or signed in. */
async function room({ names, bots = [], accounts = [], deck = 52, state = LOBBY, durak = 0 }) {
  const me = await until('window.__me', 'the session');
  const real = (id) => (id === ME ? me : id);
  names = Object.fromEntries(Object.entries(names).map(([id, name]) => [real(Number(id)), name]));
  accounts = accounts.map(real);
  durak = real(durak);
  await server(ROOM, { code: 'K7QF3M', ranked: false, open: false, deck });
  await server(PLAYERS, { player_names: names, durak, durak_name: names[durak] ?? '', accounts, bots });
  await server(READY, { players: [] });
  await server(GAME_STATE, { state });
  await drawn();
}
const BOT_GAME = { names: { 4: 'Danil', 7: 'Bot Anna', 8: 'Bot Boris' }, bots: [7, 8] };
const FRIENDS = { names: { 4: 'Danil', 2: 'Zoro', 3: 'Nami' } };

/** Solves the open puzzle with its own hints. */
async function solve() {
  for (let move = 0; move < 60; move++) {
    const what = await until(`(() => {
      if (document.querySelector('dialog.puzzle-complete[open]')) return 'solved';
      const hint = [...document.querySelectorAll('.puzzle-actions button')].find((b) => b.textContent === 'Hint');
      if (!hint) return '';
      hint.click();
      const card = document.querySelector('.hand-card.coach-glow');
      if (card) { card.click(); document.querySelector('.slot.coach-glow').click(); } else document.querySelector('.puzzle-actions .coach-glow').click();
      return 'moved';
    })()`, 'my turn in the puzzle');
    if (what === 'solved') return;
  }
  throw new Error('the puzzle was not solved after 60 moves');
}

async function whichDurak() {
  for (const [lang, line] of [['en', '52 cards, 2 to 8 players'], ['de', '52 Karten, 2 bis 8 Spieler'],
    ['ru', '52 карты, 2–8 игроков'], ['uk', '52 карти, 2–8 гравців']]) {
    await fresh(false);
    await browser.send('Page.navigate', { url: `${base}/?lang=${lang}` });
    await until(`document.documentElement.lang === '${lang}' && !!${VISIBLE}('.try-button')`, `the big button (${lang})`);
    check(await text('.try-deck') === line, `${lang}: the line at the big button is "${await text('.try-deck')}" instead of "${line}"`);
    check(await page(`(() => { const b = document.querySelector('.try-button').getBoundingClientRect(), p = document.querySelector('.try-deck').getBoundingClientRect();
      return p.top >= b.bottom && p.bottom <= innerHeight && p.height < 30 && document.documentElement.scrollWidth <= innerWidth; })()`), `${lang}: the line is not on one row under the button, on the screen`);
    if (shots) await shot(`which-durak-${lang}`);
  }
}

async function openRooms(who, signedIn) {
  await fresh(signedIn);
  await server(ROOM_LIST, { rooms: [], max_players: 8 });
  await until(`!!${VISIBLE}('.open-rooms-bots')`, `${who}: the button in the empty list`);
  if (shots) await shot(`empty-rooms-${signedIn ? 'signed-in' : 'guest'}`);
  await server(ROOM_LIST, { rooms: [{ code: 'ABCDEF', players: ['Zoro'], ranked: false, max_players: 8, deck: 52 }], max_players: 8 });
  await drawn();
  check(await page(`!document.querySelector('.open-rooms-bots')`), `${who}: the button stays although there is an open room`);
  await server(ROOM_LIST, { rooms: [], max_players: 8 });
  await click('.open-rooms-bots');
  const sent = await lastSent(CONNECT);
  check(sent?.tutorial === true && sent.ranked === false && !!sent.username, `${who}: the button did not start a bot game: ${JSON.stringify(sent)}`);
}

async function casualFirst() {
  await fresh(true);
  check(!!await button('Create casual room'), 'signed in, nothing stored: the button should say "Create casual room"');
  await clickText('Create casual room');
  check((await lastSent(CONNECT))?.ranked === false, 'signed in, nothing stored: the new room was ranked');
  await open(true);
  await click('#ranked');
  await clickText('Create ranked room');
  check((await lastSent(CONNECT))?.ranked === true, 'ticked: the new room was not ranked');
  await open(true);
  check(await page(`document.querySelector('#ranked').checked`) && !!await button('Create ranked room'), 'ranked was not remembered after a reload');
  // the same device, signed out
  await page(`localStorage.removeItem('durak.account')`);
  await open(false);
  await page(`document.querySelector('#name').value = 'Guest'`);
  await clickText('Create new room');
  check((await lastSent(CONNECT))?.ranked === false, 'a guest created a ranked room because ranked was remembered');
}

async function whyNotRanked() {
  await fresh(true);
  const names = { 4: 'Danil', 2: 'Zoro' };
  for (const [what, setup, reason] of [
    ['36 cards', { names, accounts: [2, 4], deck: 36 }, 'Ranked: switch to 52 cards first.'],
    ['a bot', { names: { 4: 'Danil', 7: 'Bot Anna' }, accounts: [4], bots: [7] }, 'Ranked: remove the bots first.'],
    ['a guest', { names, accounts: [4] }, 'Ranked: everyone has to be signed in.'],
  ]) {
    await room(setup);
    check((await button('Switch to ranked'))?.disabled === true, `${what}: "Switch to ranked" should be there, greyed out`);
    const shown = await text('#not-ranked');
    check(shown === reason, `${what}: the reason is "${shown}" instead of "${reason}"`);
    check(await page(`(() => { const r = document.querySelector('#not-ranked').getBoundingClientRect(); return r.bottom <= document.querySelector('.ready-button').getBoundingClientRect().top; })()`), `${what}: the reason is hidden behind the ready button`);
    check(await page(`(() => { const r = document.querySelector('.ready-button').getBoundingClientRect(); return r.bottom <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth; })()`), `${what}: the ready button is not on the screen`);
    if (shots) await shot(`not-ranked-${what.replace(/\W+/g, '-')}`);
  }
  await room({ names, accounts: [2, 4] });
  check((await button('Switch to ranked'))?.disabled === false && !await text('#not-ranked'), 'everybody signed in, 52 cards: ranked should be possible');
}

async function dailyAfterAGame(who, signedIn) {
  await fresh(signedIn);
  await room({ ...FRIENDS, state: GAME_OVER, durak: 2 });
  const quiet = await button("Leave and play today's puzzle");
  check(quiet && /btn-ghost/.test(quiet.classes), `${who}, with friends: the puzzle button should say that it leaves, in the background`);
  if (shots) await shot(`end-friends-${signedIn ? 'signed-in' : 'guest'}`);
  await room({ ...BOT_GAME, state: DURAK, durak: 4 });
  if (shots) await shot(`end-bots-${signedIn ? 'signed-in' : 'guest'}`);
  await clickText("Today's puzzle");
  await until(`/^Daily puzzle/.test(document.querySelector('.puzzle-top strong')?.textContent ?? '')`, `${who}: today's puzzle on the screen`);
  await solve();
  if (shots) await shot(`solved-${signedIn ? 'signed-in' : 'guest'}`);
  await clickText('Back to Puzzles');
  await until(`!!localStorage.getItem('durak.dailyPuzzles.' + ${signedIn ? "JSON.parse(atob(JSON.parse(localStorage.getItem('durak.account')).access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub" : "''"})`, `${who}: the solved day on this device`);
  await click('#tab-play');
  await room({ ...BOT_GAME, state: GAME_OVER, durak: 7 });
  check(await text('.daily-next') === 'New puzzle tomorrow' && !await button("Today's puzzle"), `${who}: the end screen still offers the solved puzzle`);
}

const dailyCard = () => text('.puzzle-card');
async function guestKeepsDays() { // goes on where dailyAfterAGame('guest') stopped
  const openPuzzles = async () => {
    await open(false);
    await click('#tab-puzzles');
    await until(`!!document.querySelector('.puzzle-card')`, 'the puzzles page');
  };
  const solveToday = async () => { await click('.puzzle-card .btn'); await solve(); await clickText('Back to Puzzles'); };
  await openPuzzles();
  check(/solved, \+/.test(await dailyCard()), 'guest: the daily puzzle is not solved any more after a reload');
  check(!/in a row/.test(await dailyCard()), 'guest: one day is not "in a row" yet');
  await page(`localStorage.setItem('test.days', '1')`);
  await openPuzzles();
  check(!/solved, /.test(await dailyCard()), 'guest: the next day has no new puzzle');
  await solveToday();
  await until(`/2 days in a row/.test(document.querySelector('.puzzle-card')?.textContent ?? '')`, 'guest: "2 days in a row" after the second day');
  checks++;
  if (shots) await shot('puzzles-two-days');
  await page(`localStorage.setItem('test.days', '2')`);
  await openPuzzles();
  check(/2 days in a row: solve today/.test(await dailyCard()), 'guest: the third day, not solved yet, should keep the two days');
  await page(`localStorage.setItem('test.days', '4')`);
  await openPuzzles();
  check(!/in a row/.test(await dailyCard()), 'guest: a missed day should end the row');
}

try {
  if (!await waitForHttp(`${base}/config.json`)) throw new Error('the mock server did not start');
  browser = await launch(360, 640);
  await browser.send('Page.enable');
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR + HOOKS });
  for (const [name, width, height] of [['phone', 360, 640], ['laptop', 1280, 900]]) {
    await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    size = name;
    const before = problems.length;
    for (const part of [whichDurak, () => openRooms('guest', false), () => openRooms('signed in', true), casualFirst, whyNotRanked,
      () => dailyAfterAGame('signed in', true), () => dailyAfterAGame('guest', false), guestKeepsDays]) {
      await part();
      problems.push(...await pageProblems(browser));
    }
    for (let i = before; i < problems.length; i++) problems[i] = `${name}: ${problems[i]}`;
  }
} catch (error) {
  problems.push(error.message);
} finally {
  await browser?.close().catch(() => {});
  mock.kill();
}
if (problems.length) {
  for (const p of problems) console.log(`  ✗ ${p}`);
  console.log(`new players: ${problems.length} problems`);
  process.exit(1);
}
console.log(`new players: ${checks} checks OK`);
