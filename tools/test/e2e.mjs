#!/usr/bin/env node
// A real game, end to end (tools/test/README.md): the C++ server in guest mode, one headless browser and two
// of the server's bots play a whole game through the real UI, from the home screen to the end screen; then
// the game's replay is opened and analysed, and the recording is checked against the rules engine.
// Meanwhile a second browser joins the running game as a watcher and opens its live analysis.
//
//   node tools/test/e2e.mjs [--server build_test/Server/DurakServer] [--out <dir>] [--keep-replay <dir>]
//                           [--bots 2] [--deck 36] [--speedrun] [--size 1280x900] [--shots <dir>]
//
// --bots: the opponents (1 = a game of two); --deck: 36 cards instead of 52; --speedrun: with the clock; --size: the browser window; --shots: screenshots during the game.
// --keep-replay copies the game's recording there (how tools/test/fixtures/replay.json was made).
//
// The browser plays like a careful beginner: it defends with the cheapest card that beats the attack (or
// picks up), attacks with its cheapest card, and otherwise presses Done. It reads everything from the page
// (role tag, the labels of the table spots and hand cards, the buttons) and clicks like a person would.
//
// Fails if: the page has a JS error, CSP violation or a required file that doesn't load; a step doesn't
// happen in time (room, lobby, game start, end screen, replay, analysis; for the watcher: joining, the
// live analysis drawing its graph, rating moves and growing with the game, the player's notice); the game stops changing for
// STALL_MS (stuck); the server exits; the recording doesn't match the rules engine (tools/check-replays.mjs).
// On failure: a screenshot and the end of the server's log in --out.
//
// Needs the server built (tools/test/run.sh builds it in build_test/), Node 22 and Chrome.

import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../screenshots/cdp.mjs';
import { COLLECTOR, pageProblems, freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GAME_MS = 8 * 60 * 1000; // a whole game (the bots make one move per second)
const STALL_MS = 45 * 1000; // nothing changed on the table, in the hand or in the buttons: stuck
const ANALYSIS_MS = 4 * 60 * 1000;
// A move brings about three messages at once; the screen is drawn once per frame, not once per message (app.js,
// scheduleRender). Measured in a whole game: 0.2 screens per message (before the fix: 1.05).
const MAX_SCREENS_PER_MESSAGE = 0.6;
// counts the server's game messages and the times the screen (#app) is rebuilt
const RENDER_COUNTER = `(() => {
  const counts = window.__renders = { messages: 0, screens: 0 };
  const Native = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', (event) => {
        try { if (JSON.parse(event.data).message_type !== undefined) counts.messages++; } catch { /* not JSON */ }
      });
    }
  };
  new MutationObserver((records) => {
    for (const r of records) if (r.target.id === 'app' && r.addedNodes.length) counts.screens++;
  }).observe(document, { childList: true, subtree: true });
})();`;

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const outOption = option('--out'); // only created when something fails
const serverPath = option('--server') ?? ['build_test', 'build'].map((d) => join(ROOT, d, 'Server/DurakServer')).find(existsSync);
if (!serverPath || !existsSync(serverPath)) {
  console.log('e2e: no server binary: build it first (tools/test/run.sh builds it in build_test/) or pass --server');
  process.exit(1);
}

// ---------- cards, as the page names them ("Queen of hearts ♥") ----------
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'jack', 'queen', 'king', 'ace'];
function parseCard(label) {
  const m = /^(\w+) of (\w+)/.exec(label ?? '');
  return m ? { rank: RANKS.indexOf(m[1].toLowerCase()), suit: m[2].toLowerCase(), text: label } : null;
}
// does `card` beat `attack` (trump: the suit name)?
function beats(card, attack, trump) {
  if (card.suit === attack.suit) return card.rank > attack.rank;
  return card.suit === trump && attack.suit !== trump;
}
const cost = (card, trump) => card.rank + (card.suit === trump ? 13 : 0); // spend cheap cards, keep trumps

// ---------- the page ----------
// everything the player needs, read from the page; the lingering table of the last round counts as empty
const SNAPSHOT = `(() => {
  const leaving = !!document.querySelector('.slots-leaving');
  const trumpText = [...document.querySelectorAll('.deck p')].map((p) => p.textContent).find((t) => t.startsWith('Trump: ')) || '';
  return {
    screen: document.body.dataset.screen,
    // my role: the tag in my bar (In a row) or my spot at the round table
    role: ((document.querySelector('.me-info [class*="tag-role-"], .seat-mine') || {}).className || '').replace(/.*(?:tag-role|seat-mine)-(\\w+).*/, '$1'),
    status: (document.querySelector('.status-text') || {}).textContent || '',
    trump: trumpText.replace('Trump: ', '').split(' ')[0].toLowerCase(),
    slots: leaving ? [] : [...document.querySelectorAll('.slots .slot')].map((b) => b.getAttribute('aria-label')),
    hand: [...document.querySelectorAll('.hand .hand-card')].map((b) => b.getAttribute('aria-label')),
    buttons: [...document.querySelectorAll('.actions button')].map((b) => b.textContent.trim()),
    offer: !!document.querySelector('.reshuffle:not([hidden]) button'), // dealt 5 cards of one suit: new cards?
    toast: [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '),
  };
})()`;

const clickButton = (browser, text) => browser.evaluate(`(() => {
  const b = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)});
  if (b) b.click();
  return !!b;
})()`);

// select a hand card, then click a spot on the table (the screen is rebuilt after the first click)
const playCard = (browser, label, slot) => browser.evaluate(`(() => {
  const card = [...document.querySelectorAll('.hand .hand-card')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(label)});
  if (!card) return false;
  card.click();
  const spot = document.querySelectorAll('.slots .slot')[${slot}];
  if (!spot) return false;
  spot.click();
  return true;
})()`);

async function waitFor(browser, expression, ms, what) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await browser.evaluate(expression)) return;
    const problems = await pageProblems(browser);
    if (problems.length) throw new Error(`while waiting for ${what}: ${problems[0]}`);
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${what}`);
}

// the next move of the browser player, or null (nothing to do now)
function decide(s) {
  if (s.offer) return { type: 'button', text: 'Keep my cards' };
  const hand = s.hand.map(parseCard).filter(Boolean);
  const table = s.slots.map((label) => ({
    label,
    empty: !label || label.startsWith('Empty spot'),
    attack: parseCard(label),
    beaten: (label ?? '').includes(', beaten by '),
  }));
  if (s.role === 'defend') {
    const open = table.findIndex((spot) => !spot.empty && !spot.beaten);
    if (open < 0) return null; // all beaten: the attackers decide
    const options = hand.filter((card) => beats(card, table[open].attack, s.trump)).sort((a, b) => cost(a, s.trump) - cost(b, s.trump));
    if (options.length) return { type: 'play', card: options[0].text, slot: open, why: `beat ${table[open].attack.text}` };
    if (s.buttons.includes('Pick up')) return { type: 'button', text: 'Pick up' };
    return null;
  }
  if (s.role === 'attack') {
    if (s.status.startsWith('Your turn: attack') && hand.length) {
      const card = [...hand].sort((a, b) => cost(a, s.trump) - cost(b, s.trump))[0];
      const slot = Math.max(0, table.findIndex((spot) => spot.empty));
      return { type: 'play', card: card.text, slot, why: 'attack' };
    }
    if (s.buttons.includes('Done')) return { type: 'button', text: 'Done' };
  }
  return null;
}

// ---------- the watcher: joins the running game late and follows its live analysis ----------
const LIVE_MS = 60 * 1000;
const LIVE_POINTS = `Math.max(0, ...[...document.querySelectorAll('.analysis .analysis-line')].map((l) => (l.getAttribute('points') || '').trim().split(/\\s+/).filter(Boolean).length))`;
async function watchLive(watcher, code) {
  await watcher.send('Page.navigate', { url: `${base}/?room=${code}` });
  await waitFor(watcher, `!!document.querySelector('#name')`, 15000, 'the watcher\'s home screen');
  await watcher.evaluate(`(() => { const i = document.querySelector('#name'); i.value = 'Watcher'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor(watcher, `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Join room' && !b.disabled)`, 15000, 'the watcher\'s Join room button');
  await clickButton(watcher, 'Join room');
  await waitFor(watcher, `!!document.querySelector('.screen.game .watching-note')`, 15000, 'the watcher to see the running game');
  await waitFor(watcher, `[...document.querySelectorAll('.topbar button')].some((b) => b.textContent.trim() === 'Analysis')`, 15000, 'the Analysis button for the watcher (the live recording)');
  await clickButton(watcher, 'Analysis');
  await waitFor(watcher, `${LIVE_POINTS} >= 2`, LIVE_MS, 'the live analysis graph (two points on a Durak chance line)');
  const first = await watcher.evaluate(LIVE_POINTS);
  await waitFor(watcher, `!!document.querySelector('.analysis .review-moves .grade-icon')`, LIVE_MS, 'a rated move in the live analysis');
  await waitFor(watcher, `${LIVE_POINTS} > ${first}`, LIVE_MS, `the live analysis to grow with the game (stuck at ${first} points)`);
  const better = await watcher.evaluate(`!!document.querySelector('.analysis .review-coach-better')`);
  if (better) throw new Error('the live analysis tells the watcher a better move (it must not: they could tell the player)');
  const problems = await pageProblems(watcher);
  if (problems.length) throw new Error(`the watcher's page: ${problems[0]}`);
  return await watcher.evaluate(LIVE_POINTS);
}

// ---------- the run ----------
const port = await freePort();
const replayDir = mkdtempSync(join(tmpdir(), 'durak-e2e-replays-'));
const env = { ...process.env, DURAK_PORT: String(port), DURAK_BIND: '127.0.0.1', DURAK_WEB_ROOT: join(ROOT, 'web'), DURAK_REPLAY_DIR: replayDir };
for (const key of ['DURAK_SUPABASE_URL', 'DURAK_SUPABASE_KEY', 'DURAK_RANKED_RESULT_SECRET', 'DURAK_BOTS_DIR', 'DURAK_ARENA_DIR']) delete env[key];
let serverLog = '';
let serverExit = null;
const server = spawn(serverPath, [], { env, cwd: ROOT });
server.stdout.on('data', (d) => { serverLog = (serverLog + d).slice(-20000); });
server.stderr.on('data', (d) => { serverLog = (serverLog + d).slice(-20000); });
server.on('exit', (code, signal) => { serverExit = signal ?? code; });
const base = `http://127.0.0.1:${port}`;

const bots = Number(option('--bots') ?? 2);
const deck = Number(option('--deck') ?? 52);
const speedrun = process.argv.includes('--speedrun');
const size = (option('--size') ?? '1280x900').split('x').map(Number);
const shots = option('--shots');
async function shot(name) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  const image = await browser.send('Page.captureScreenshot', { format: 'png' });
  if (image?.result?.data) writeFileSync(join(shots, `${name}.png`), Buffer.from(image.result.data, 'base64'));
}

const started = Date.now();
const stats = { moves: 0, defended: 0, pickedUp: 0, attacks: 0, done: 0, toasts: new Set() };
let browser;
let watcher;
let failure = null;
try {
  if (!(await waitForHttp(`${base}/`))) throw new Error('the server did not start');
  browser = await launch(...size);
  await browser.send('Page.enable');
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: RENDER_COUNTER });
  await browser.send('Page.navigate', { url: `${base}/` });

  // home screen -> a new room
  await waitFor(browser, `!!document.querySelector('#name')`, 15000, 'the home screen');
  await browser.evaluate(`(() => { const i = document.querySelector('#name'); i.value = 'Tester'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor(browser, `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Create new room' && !b.disabled)`, 15000, 'the Create new room button (connected)');
  await clickButton(browser, 'Create new room');
  await waitFor(browser, `!!document.querySelector('.screen.lobby')`, 15000, 'the lobby');

  if (deck === 36) {
    await clickButton(browser, '36 cards');
    await waitFor(browser, `document.querySelector('.deck-switch [aria-pressed="true"]')?.textContent === '36 cards'`, 10000, 'the room to switch to 36 cards');
  }
  if (speedrun) {
    await browser.evaluate(`document.querySelector('.speedrun-button').click()`);
    await waitFor(browser, `document.querySelector('.speedrun-button')?.getAttribute('aria-pressed') === 'true'`, 10000, 'the room to switch to speedrun');
  }
  await shot('lobby');
  // the bots (default two), then ready
  for (let n = 2; n <= bots + 1; n++) {
    await clickButton(browser, '+ Add bot');
    await waitFor(browser, `document.querySelectorAll('.lobby-players li').length >= ${n}`, 10000, `bot ${n - 1} in the lobby`);
  }
  // the watcher's browser starts now: a cold Chrome can take long, it has to join early in the game
  watcher = await launch(1280, 900);
  await watcher.send('Page.enable');
  await watcher.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });
  await waitFor(browser, `[...document.querySelectorAll('.screen.lobby button')].some((b) => /ready/i.test(b.textContent))`, 10000, 'the ready button');
  await browser.evaluate(`[...document.querySelectorAll('.screen.lobby button')].find((b) => /ready/i.test(b.textContent)).click()`);
  await waitFor(browser, `!!document.querySelector('.screen.game')`, 15000, 'the game to start');
  // the clock runs in a speedrun (first the deal may wait up to 15 s for a player who can ask for new cards), and in no other game
  if (speedrun) await waitFor(browser, `/\\d/.test(document.querySelector('.move-clock:not([hidden])')?.textContent ?? '') || !!document.querySelector('.reshuffle:not([hidden])')`, 10000, 'the clock');
  else if (await browser.evaluate(`!!document.querySelector('.move-clock:not([hidden])')`)) throw new Error('a clock runs although the room is no speedrun');
  const code = await browser.evaluate(`new URLSearchParams(location.search).get('room') || ''`);
  if (!code) throw new Error('the room code is not in the address (?room=)');
  let liveError = null;
  const live = watchLive(watcher, code).catch((error) => { liveError = error; return 0; });

  // play until the end screen
  const deadline = Date.now() + GAME_MS;
  let lastChange = Date.now();
  let lastKey = '';
  let actedOn = '';
  for (;;) {
    if (serverExit !== null) throw new Error(`the server exited (${serverExit}) during the game`);
    if (Date.now() > deadline) throw new Error('the game did not end in time');
    const problems = await pageProblems(browser);
    if (problems.length) throw new Error(`during the game: ${problems[0]}`);
    const s = await browser.evaluate(SNAPSHOT);
    if (s.screen === 'gameover' || s.screen === 'durak') break;
    if (s.toast) stats.toasts.add(s.toast);
    const key = JSON.stringify([s.role, s.status, s.slots, s.hand, s.buttons, s.offer]);
    if (key !== lastKey) { lastKey = key; lastChange = Date.now(); }
    if (Date.now() - lastChange > STALL_MS) throw new Error(`the game is stuck: nothing changed for ${STALL_MS / 1000} s (${s.status}; role ${s.role}; buttons ${s.buttons.join(', ') || 'none'})`);
    if (shots && s.screen === 'game' && stats.moves % 8 === 3) await shot(`game-${stats.moves}`);
    const move = s.screen === 'game' && actedOn !== key ? decide(s) : null;
    if (move) {
      actedOn = key; // act once per state: wait for the server's answer before the next move
      stats.moves++;
      if (move.type === 'play') {
        await playCard(browser, move.card, move.slot);
        if (move.why === 'attack') stats.attacks++; else stats.defended++;
      } else {
        await clickButton(browser, move.text);
        if (move.text === 'Pick up') stats.pickedUp++; else if (move.text === 'Done') stats.done++;
      }
    }
    await sleep(150);
  }
  const gameSeconds = Math.round((Date.now() - started) / 1000);
  const livePoints = await live;
  if (liveError) throw new Error(`watcher: ${liveError.message}`);
  if (![...stats.toasts].some((t) => /live analysis/.test(t))) throw new Error('the player was not told that a watcher sees the live analysis (no notice)');
  const renders = await browser.evaluate('window.__renders');
  stats.screensPerMessage = renders.screens / Math.max(1, renders.messages);
  if (stats.screensPerMessage > MAX_SCREENS_PER_MESSAGE) {
    throw new Error(`the screen was rebuilt ${renders.screens} times for ${renders.messages} messages from the server `
      + `(${stats.screensPerMessage.toFixed(2)} per message, at most ${MAX_SCREENS_PER_MESSAGE}): it should be drawn once per frame`);
  }

  // the end screen
  await waitFor(browser, `!!document.querySelector('#app > .screen.gameover .gameover-panel h1')`, 15000, 'the end screen');
  await shot('end');
  const verdict = await browser.evaluate(`document.querySelector('.gameover-panel h1').textContent`);
  // the watcher goes to the lobby (with the fun facts of the game, if any were notable)
  await waitFor(watcher, `!!document.querySelector('.screen.lobby')`, 15000, 'the watcher back in the lobby after the game');
  const FACTS = `[...document.querySelectorAll('.fun-fact')].map((f) => f.textContent).join(' / ')`;
  const facts = await browser.evaluate(FACTS);
  // the same game: when the player sees a fact, the watcher's "Last game" card shows facts too
  if (facts) await waitFor(watcher, `!!document.querySelector('.last-game .fun-fact')`, 15000, `the watcher's "Last game" card (the player sees: ${facts})`);
  const watcherFacts = await watcher.evaluate(FACTS);
  const watcherProblems = await pageProblems(watcher);
  if (watcherProblems.length) throw new Error(`the watcher's page after the game: ${watcherProblems[0]}`);

  // the replay of this game, and its analysis (loads the analysis worker)
  await waitFor(browser, `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Watch replay')`, 15000, 'the Watch replay button');
  await clickButton(browser, 'Watch replay');
  await waitFor(browser, `!!document.querySelector('#app > .screen.replay')`, 15000, 'the replay');
  const replayHead = await browser.evaluate(`document.querySelector('.screen.replay .topbar').textContent`);
  if (!replayHead.includes(`${deck} cards`)) throw new Error(`the replay does not name the deck of ${deck} cards: ${replayHead}`);
  await clickButton(browser, 'Analysis');
  const analysisStart = Date.now();
  await waitFor(browser, `!!document.querySelector('.analysis .review-nav') || /The analysis failed/.test(document.querySelector('.analysis')?.textContent || '')`, ANALYSIS_MS, 'the analysis');
  const analysisError = await browser.evaluate(`(/The analysis failed[^.]*/.exec(document.querySelector('.analysis')?.textContent || '') || [''])[0]`);
  if (analysisError) throw new Error(analysisError);
  const analysisSeconds = Math.round((Date.now() - analysisStart) / 1000);

  await shot('analysis');
  const problems = await pageProblems(browser);
  if (problems.length) throw new Error(`after the game: ${problems.join('; ')}`);

  // the recording against the rules engine
  const recordings = readdirSync(replayDir).filter((f) => f.endsWith('.json'));
  if (recordings.length !== 1) throw new Error(`expected 1 recording in the replay folder, found ${recordings.length}`);
  const check = spawnSync(process.execPath, [join(ROOT, 'tools/check-replays.mjs'), replayDir], { encoding: 'utf8' });
  if (deck === 36 && JSON.parse(readFileSync(join(replayDir, recordings[0]), 'utf8')).deck !== 36) throw new Error('the game was not played with 36 cards');
  if (check.status !== 0) throw new Error(`the recording does not match the rules engine:\n${(check.stdout + check.stderr).trim()}`);
  if (option('--keep-replay')) {
    mkdirSync(option('--keep-replay'), { recursive: true });
    copyFileSync(join(replayDir, recordings[0]), join(option('--keep-replay'), recordings[0]));
  }
  if (serverExit !== null) throw new Error(`the server exited (${serverExit})`);

  console.log(`e2e: a whole game played (${gameSeconds} s): ${verdict}`);
  console.log(`  the browser made ${stats.moves} moves: ${stats.attacks} attacks, ${stats.defended} defences, ${stats.pickedUp} pick-ups, ${stats.done} × Done`);
  console.log(`  a watcher joined and followed the live analysis (${livePoints} points on the graph)`);
  console.log(`  fun facts: ${facts || 'none notable'}${watcherFacts ? ` (the watcher's lobby: ${watcherFacts})` : ''}`);
  console.log(`  the screen was drawn ${stats.screensPerMessage.toFixed(2)} times per server message (at most ${MAX_SCREENS_PER_MESSAGE})`);
  console.log(`  replay opened, analysis done in ${analysisSeconds} s, recording matches the rules engine`);
  if (stats.toasts.size) console.log(`  notices shown: ${[...stats.toasts].join(' / ')}`);
} catch (error) {
  failure = error;
} finally {
  if (failure) {
    const out = outOption ?? mkdtempSync(join(tmpdir(), 'durak-e2e-'));
    mkdirSync(out, { recursive: true });
    console.log(`e2e: FAILED: ${failure.message}`);
    if (stats.toasts.size) console.log(`  notices shown: ${[...stats.toasts].join(' / ')}`);
    if (browser) {
      const shot = await browser.send('Page.captureScreenshot', { format: 'png' }).catch(() => null);
      if (shot?.result?.data) writeFileSync(join(out, 'e2e-failure.png'), Buffer.from(shot.result.data, 'base64'));
    }
    writeFileSync(join(out, 'server.log'), serverLog);
    console.log(`  screenshot and server log in ${out}`);
    console.log(serverLog.split('\n').slice(-15).map((l) => `  | ${l}`).join('\n'));
  }
  await browser?.close().catch(() => {});
  await watcher?.close().catch(() => {});
  server.kill();
  rmSync(replayDir, { recursive: true, force: true }); // our own temporary folder
}
process.exit(failure ? 1 : 0);
