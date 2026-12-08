#!/usr/bin/env node
// A real game, end to end (tools/test/README.md): the C++ server in guest mode, one headless browser and two
// of the server's bots play a whole game through the real UI, from the home screen to the end screen; then
// the game's replay is opened and analysed, and the recording is checked against the rules engine.
//
//   node tools/test/e2e.mjs [--server build_test/Server/DurakServer] [--out <dir>] [--keep-replay <dir>]
//
// --keep-replay copies the game's recording there (how tools/test/fixtures/replay.json was made).
//
// The browser plays like a careful beginner: it defends with the cheapest card that beats the attack (or
// picks up), attacks with its cheapest card, and otherwise presses Done. It reads everything from the page
// (role tag, the labels of the table spots and hand cards, the buttons) and clicks like a person would.
//
// Fails if: the page has a JS error, CSP violation or a required file that doesn't load; a step doesn't
// happen in time (room, lobby, game start, end screen, replay, analysis); the game stops changing for
// STALL_MS (stuck); the server exits; the recording doesn't match the rules engine (tools/check-replays.mjs).
// On failure: a screenshot and the end of the server's log in --out.
//
// Needs the server built (tools/test/run.sh builds it in build_test/), Node 22 and Chrome.

import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../screenshots/cdp.mjs';
import { COLLECTOR, pageProblems, freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GAME_MS = 8 * 60 * 1000; // a whole game (the bots make one move per second)
const STALL_MS = 45 * 1000; // nothing changed on the table, in the hand or in the buttons: stuck
const ANALYSIS_MS = 4 * 60 * 1000;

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

const started = Date.now();
const stats = { moves: 0, defended: 0, pickedUp: 0, attacks: 0, done: 0, toasts: new Set() };
let browser;
let failure = null;
try {
  if (!(await waitForHttp(`${base}/`))) throw new Error('the server did not start');
  browser = await launch(1280, 900);
  await browser.send('Page.enable');
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: COLLECTOR });
  await browser.send('Page.navigate', { url: `${base}/` });

  // home screen -> a new room
  await waitFor(browser, `!!document.querySelector('#name')`, 15000, 'the home screen');
  await browser.evaluate(`(() => { const i = document.querySelector('#name'); i.value = 'Tester'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await waitFor(browser, `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Create new room' && !b.disabled)`, 15000, 'the Create new room button (connected)');
  await clickButton(browser, 'Create new room');
  await waitFor(browser, `!!document.querySelector('.screen.lobby')`, 15000, 'the lobby');

  // two bots, then ready
  for (let n = 2; n <= 3; n++) {
    await clickButton(browser, '+ Add bot');
    await waitFor(browser, `document.querySelectorAll('.lobby-players li').length >= ${n}`, 10000, `bot ${n - 1} in the lobby`);
  }
  await waitFor(browser, `[...document.querySelectorAll('.screen.lobby button')].some((b) => /ready/i.test(b.textContent))`, 10000, 'the ready button');
  await browser.evaluate(`[...document.querySelectorAll('.screen.lobby button')].find((b) => /ready/i.test(b.textContent)).click()`);
  await waitFor(browser, `!!document.querySelector('.screen.game')`, 15000, 'the game to start');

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
    const key = JSON.stringify([s.role, s.status, s.slots, s.hand, s.buttons]);
    if (key !== lastKey) { lastKey = key; lastChange = Date.now(); }
    if (Date.now() - lastChange > STALL_MS) throw new Error(`the game is stuck: nothing changed for ${STALL_MS / 1000} s (${s.status}; role ${s.role}; buttons ${s.buttons.join(', ') || 'none'})`);
    const move = s.screen === 'game' && actedOn !== key ? decide(s) : null;
    if (move) {
      actedOn = key; // act once per state: wait for the server's answer before the next move
      stats.moves++;
      if (move.type === 'play') {
        await playCard(browser, move.card, move.slot);
        if (move.why === 'attack') stats.attacks++; else stats.defended++;
      } else {
        await clickButton(browser, move.text);
        if (move.text === 'Pick up') stats.pickedUp++; else stats.done++;
      }
    }
    await sleep(150);
  }
  const gameSeconds = Math.round((Date.now() - started) / 1000);

  // the end screen
  await waitFor(browser, `!!document.querySelector('#app > .screen.gameover .gameover-panel h1')`, 15000, 'the end screen');
  const verdict = await browser.evaluate(`document.querySelector('.gameover-panel h1').textContent`);

  // the replay of this game, and its analysis (loads the analysis worker)
  await waitFor(browser, `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Watch replay')`, 15000, 'the Watch replay button');
  await clickButton(browser, 'Watch replay');
  await waitFor(browser, `!!document.querySelector('#app > .screen.replay')`, 15000, 'the replay');
  await clickButton(browser, 'Analysis');
  const analysisStart = Date.now();
  await waitFor(browser, `!!document.querySelector('.analysis .review-nav') || /The analysis failed/.test(document.querySelector('.analysis')?.textContent || '')`, ANALYSIS_MS, 'the analysis');
  const analysisError = await browser.evaluate(`(/The analysis failed[^.]*/.exec(document.querySelector('.analysis')?.textContent || '') || [''])[0]`);
  if (analysisError) throw new Error(analysisError);
  const analysisSeconds = Math.round((Date.now() - analysisStart) / 1000);

  const problems = await pageProblems(browser);
  if (problems.length) throw new Error(`after the game: ${problems.join('; ')}`);

  // the recording against the rules engine
  const recordings = readdirSync(replayDir).filter((f) => f.endsWith('.json'));
  if (recordings.length !== 1) throw new Error(`expected 1 recording in the replay folder, found ${recordings.length}`);
  const check = spawnSync(process.execPath, [join(ROOT, 'tools/check-replays.mjs'), replayDir], { encoding: 'utf8' });
  if (check.status !== 0) throw new Error(`the recording does not match the rules engine:\n${(check.stdout + check.stderr).trim()}`);
  if (option('--keep-replay')) {
    mkdirSync(option('--keep-replay'), { recursive: true });
    copyFileSync(join(replayDir, recordings[0]), join(option('--keep-replay'), recordings[0]));
  }
  if (serverExit !== null) throw new Error(`the server exited (${serverExit})`);

  console.log(`e2e: a whole game played (${gameSeconds} s): ${verdict}`);
  console.log(`  the browser made ${stats.moves} moves: ${stats.attacks} attacks, ${stats.defended} defences, ${stats.pickedUp} pick-ups, ${stats.done} × Done`);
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
  server.kill();
  rmSync(replayDir, { recursive: true, force: true }); // our own temporary folder
}
process.exit(failure ? 1 : 0);
