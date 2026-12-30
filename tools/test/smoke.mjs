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
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from '../screenshots/cdp.mjs';
import { COLLECTOR, CUT_REACTIONS, pageProblems, freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// The pages: the mock server's scene (default: the page's own name), the screen the app must show, and what must
// be on it (CSS selector: minimum count). Optional: url (default /), session (a fake Durak Ranked sign-in first),
// click (selectors clicked in order once they exist, like a player would), none (selectors that must not appear,
// e.g. an error note), visible (selectors that must be on the page AND visible: a design must not hide them),
// reactions (every reaction on the page stays whole during its animation, see CUT_REACTIONS),
// byDesign (more must / none for one design: { <design id>: { must, none } }).
// Every page must show the bug button (web/js/bug-report.js): ALWAYS_VISIBLE. On every page each card of a
// hand must be inside its hand and the window (with many cards they overlap more, none may go off the screen),
// and each tab of the home screen whole inside the tab bar (none cut off).
const ALWAYS_VISIBLE = ['.bug-button'];
const REPLAY_ID = JSON.parse(readFileSync(join(ROOT, 'tools/test/fixtures/replay.json'), 'utf8')).id;
const TAB_ERROR = { '.tab-content [role="alert"]': 1 }; // a tab page could not load its data
// the space design's entry in Settings → Design (its title is the description in web/themes/index.json)
const SPACE_OPTION = '.theme-option[title^="The real night sky"]';
const SCENES = {
  // somebody new: one big button into a game against bots
  login: { screen: 'login', must: { '#name': 1 }, visible: ['.try-button'] },
  // Russian, chosen by the link: a home screen in it, and Settings with the languages (Russian marked) at the top
  login_russian: { mock: 'login', url: '/?lang=ru', screen: 'login', small: true, click: ['.settings-button'], must: { 'html[lang="ru"] #name[placeholder="Твоё имя"]': 1, '.settings-body > :first-child .language-option': 4, '.language-option[aria-checked="true"] [lang="ru"]': 1 } },
  game_german: { mock: 'game', url: '/?lang=de', screen: 'game', small: true, must: { 'html[lang="de"] .hand[aria-label="Deine Hand"] .hand-card': 1, '.slot': 6 } },
  lobby: { screen: 'lobby', small: true, must: { '.lobby-players li': 2, '.screen.lobby button': 1 } },
  // a watcher back in the lobby after the game: the "Last game" card with its fun facts
  // five players and 36 cards: full, no more bots
  lobby_36: { screen: 'lobby', small: true, must: { '.lobby-players li': 5, '.deck-switch .btn': 2, '.deck-switch .btn[aria-pressed="true"]': 1, '.room-edit .btn:disabled': 1 } },
  // speedrun: switched on in the lobby, the clock in the game (and no clock in every other room)
  lobby_speedrun: { screen: 'lobby', small: true, must: { '.lobby-players li': 2, '.speedrun-button[aria-pressed="true"]': 1, '.tag-speedrun': 1 } },
  game_speedrun: { screen: 'game', small: true, must: { '.hand-card': 1, '.slot': 6 }, visible: ['.move-clock:not([hidden])', '.move-ring'], none: { '.move-nudge:not([hidden])': 1 } },
  // nobody has moved for 5 s: "speedrun speedrun speedrun" over the table
  game_speedrun_slow: { screen: 'game', small: true, must: { '.hand-card': 1, '.slot': 6 }, visible: ['.move-clock:not([hidden])', '.move-ring', '.move-nudge .rspeed'] },
  lobby_facts: { screen: 'lobby', must: { '.lobby-players li': 2, '.last-game .fun-fact': 1, '.last-game-replay': 1 } },
  game: { screen: 'game', must: { '.hand-card': 1, '.slot': 6, '.round-table .round-spot': 4, '.reaction-menu .reaction-option': 14, '.bubble-reaction .r67-hand': 2, '.bubble-reaction .rladder-sign': 1, '.bubble-reaction .rtb-card': 1 } },
  // every reaction whole: all of them in the menu, and wide ones over the seats at both edges of the table
  game_reactions: { screen: 'game', click: ['.reaction-toggle'], must: { '.reaction-menu:not([hidden]) .reaction-option': 14, '.bubble-reaction': 4 }, reactions: true },
  // defending against the 7 of diamonds (trump hearts): two cards can't beat it and are darker, the trumps and the jack are not
  game_defend: { screen: 'game', small: true, must: { '.hand-card': 1, '.slot': 6, '.round-table .round-spot': 4, '.hand-card.is-useless': 1, '.hand-card:not(.is-useless)': 1 } },
  // two players: me and one opponent
  game_two: { screen: 'game', small: true, must: { '.hand-card': 6, '.slot': 6, '.round-table .round-spot': 2 }, none: { '.move-clock:not([hidden])': 1 } },
  game_big_hand: { screen: 'game', must: { '.hand-card': 18, '.slot': 6 } },
  // a ranked room: the buttons only ranked rooms have, like "My cards: hidden" (whether watchers see your cards)
  lobby_ranked: { screen: 'lobby', must: { '.lobby-players li': 2 }, visible: ['.show-cards'] },
  game_ranked: { screen: 'game', must: { '.hand-card': 1, '.slot': 6 }, visible: ['.show-cards'], none: { '.move-clock:not([hidden])': 1, '.slow-player:not([hidden])': 1 } },
  // nobody moved for a while: the clock and a notice, for me (I lose soon) or about another player (the first of two)
  game_idle_ranked: { screen: 'game', small: true, must: { '.hand-card': 1, '.slot': 6 }, visible: ['.move-clock:not([hidden])', '.move-ring', '.slow-player-me .stop-vote-title'], none: { '.move-nudge:not([hidden])': 1 } },
  game_idle_other_ranked: { screen: 'game', small: true, must: { '.hand-card': 1, '.slot': 6 }, visible: ['.move-clock:not([hidden])', '.move-ring', '.slow-player:not(.slow-player-me) .stop-vote-title'] },
  game_defend_ranked: { screen: 'game', small: true, must: { '.hand-card': 1, '.slot': 6 }, visible: ['.show-cards'] },
  // the first move waits because somebody was dealt 5 cards of one suit: me (two buttons), or somebody else (none)
  game_offer: { screen: 'game', must: { '.hand-card': 6, '.reshuffle:not([hidden]) button': 2 } },
  game_wait: { screen: 'game', must: { '.hand-card': 6, '.reshuffle:not([hidden]) .stop-vote-count': 1 }, none: { '.reshuffle button': 1 } },
  // watching a running game, with its live analysis open (only a few moves: the smoke tests stay fast)
  // and once the moves are rated, their grades on the cards on the table (the defence in spot 1, the new attack in spot 2)
  // watching with every hand shown, big hands at the side seats: they wrap instead of running off the window (#42, #44)
  game_watch_hands: { screen: 'game', must: { '.seat-hand .card-img': 44, '.slot': 6 } },
  game_watch: { screen: 'game', click: ['.live-analysis-button'], must: { '.slot': 6, '.round-table .round-spot': 4, '.analysis .analysis-plot': 1, '.analysis .review-meter': 1, '.slot .card-grade': 2 } },
  durak: { screen: 'gameover', must: { '.gameover-panel h1': 1, '.gameover-img, .end-poster': 1, '.fun-fact': 1 } },
  gameover: { screen: 'gameover', must: { '.gameover-panel h1': 1, '.gameover-img, .end-poster': 1, '.fun-fact': 1 } },
  // a ranked game that set records (the mock server's sample records belong to the test recording): three notes and "more"
  gameover_ranked: { screen: 'gameover', must: { '.gameover-panel h1': 1, '.record-note': 4 } },
  // Settings, opened during a game (changing the design there redraws the table)
  // the bug button opens its form; the screenshot is taken behind it (html2canvas, loaded on the first tap)
  bug_report: { mock: 'game', screen: 'game', click: ['.bug-button'], must: { 'dialog.bug-sheet[open] .bug-note': 1, '.bug-preview .bug-thumb': 1 } },
  // a bug report admin (signed in: the tabs only appear then) sees the inbox below the form
  bug_inbox: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-history', '.bug-button'], must: { 'dialog.bug-sheet[open] .bug-note': 1, '.visit-table tbody tr': 2, '.bug-inbox .bug-item': 2, '.bug-item .bug-delete': 2 } },
  // the three built-in decks with every design, a design's own decks (and its backgrounds) only with that design
  settings: { mock: 'game', screen: 'game', click: ['.settings-button'], must: { 'dialog.settings-sheet[open] .settings-body': 1, '.hand-card': 1, '.deck-option': 3, [SPACE_OPTION]: 1 },
    byDesign: {
      classic: { none: { '.backdrop-option': 1, '.graphics-option': 1, '.design-credits': 1, '.deck-option .card-back[data-back="ascii"]': 1, '.deck-option .card-back[data-back="onepiece"]': 1, '.deck-option .card-back[data-back^="space"]': 1 } },
      ascii: { must: { '.deck-option .card-back[data-back="ascii"]': 6, '.backdrop-option': 3 }, none: { '.deck-option .card-back[data-back="onepiece"]': 1 } },
      onepiece: { none: { '.backdrop-option': 1, '.deck-option .card-back[data-back="ascii"]': 1 } },
      space: { must: { '.graphics-option': 4, '.design-credits': 1, '.deck-option .card-back[data-back="space"]': 1, '.deck-option .card-back[data-back="space:pioneers"]': 1, '.deck-option .card-back[data-back="space:retro"]': 1 } },
    } },
  // a recorded game (tools/test/fixtures/replay.json), as opened from a link or the History tab
  replay: { mock: 'login', url: `/?replay=${REPLAY_ID}`, screen: 'replay', must: { '.replay-slider': 1, '.replay-controls button': 2, '.slot': 6 } },
  // the Durak Ranked tabs, signed in (the mock server answers with sample data)
  history: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-history'], must: { '.history-row': 2, '.history-watch': 1 }, none: TAB_ERROR },
  rankings: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-rankings'], must: { '.rank-row': 2 }, none: TAB_ERROR },
  friends: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-friends'], must: { '.friend-add': 1, '.friend-text': 1, '.friend-join button': 1, '.luck-list .rank-row': 2 }, none: TAB_ERROR },
  // a friend's sheet: their ratings, chart and your duel
  friend_sheet: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-friends', '.friend-text .name-link'], must: { 'dialog.sheet[open] .rating-card': 4, 'dialog.sheet[open] .stat-grid-two dd': 2, 'dialog.sheet[open] .chart-plot': 1 }, none: { 'dialog.sheet [role="alert"]': 1 } },
  profile: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-profile'], must: { '.profile-summary': 1, '.chart-plot': 1, '.streak-note': 1, '.stat-row': 4, '.stat-grid-two': 2 }, none: TAB_ERROR },
  // the bot arena: the second part of Rankings
  bots: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-rankings', '.rankings-parts .chip:nth-child(2)', '.arena-sizes .chip:nth-child(3)'], must: { '.arena-table': 1, '.arena-sizes .chip': 6 }, none: TAB_ERROR },
  // the Records tab (sample /records.json of the mock server): every record listed, holders with a Watch button,
  // and its Watch button opens the replay
  records: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-records'], must: { '.record-row': 13, '.record-holder .btn': 7 }, none: TAB_ERROR },
  record_replay: { mock: 'ranked', session: true, screen: 'replay', click: ['#tab-records', '.record-holder .btn'], must: { '.replay-slider': 1, '.slot': 6 } },
  // Puzzles: the road with you and your friend, then a puzzle (solved by its worker before you can play; the
  // table shows the spots in use and the next free one, so at least one)
  puzzles: { mock: 'ranked', session: true, screen: 'login', small: true, click: ['#tab-puzzles'], must: { '.puzzle-progress': 1, '.road-stage': 12, '.road-track': 11, '.road-markers': 2 }, none: { ...TAB_ERROR, '.puzzle-note': 1 } },
  puzzle_board: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-puzzles', '.puzzle-card .btn'], must: { '.puzzle-slots .slot': 1, '.puzzle-hand-mine .hand-card:not([disabled])': 1, '.puzzle-actions .btn': 1 }, none: TAB_ERROR },
  // a puzzle with hidden cards (the first Hard one always has some): face down, with the cards they can be
  puzzle_hidden: { mock: 'ranked', session: true, screen: 'login', click: ['#tab-puzzles', '.puzzle-training .chip:nth-child(3)', '.puzzle-training .btn-primary'], must: { '.puzzle-back': 1, '.puzzle-candidate-cards .card-img': 2, '.puzzle-hand-mine .hand-card:not([disabled])': 1 }, none: TAB_ERROR },
};
const SIZES = [{ name: 'laptop', width: 1280, height: 900 }, { name: 'phone', width: 390, height: 844 }];
const SMALL_PHONE = { name: 'small-phone', width: 360, height: 640 }; // also for the scenes with `small: true`
const WAIT_MS = 10000; // for the must-haves to appear
const SETTLE_MS = 600; // after that, for late errors

// every design: the built-in ones (web/js/theme.js) and the folder designs (web/themes/index.json)
function designs() {
  const builtIn = [...readFileSync(join(ROOT, 'web/js/theme.js'), 'utf8').matchAll(/\{ id: '([a-z0-9-]+)', name:/g)].map((m) => m[1]);
  const folders = JSON.parse(readFileSync(join(ROOT, 'web/themes/index.json'), 'utf8')).map((d) => d.id);
  return [...builtIn, ...folders];
}

async function startMock(scene) {
  const port = await freePort();
  const proc = spawn('python3', ['-I', join(ROOT, 'tools/screenshots/mock_server.py'), ROOT, String(port), scene], { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  if (await waitForHttp(`${base}/config.json`)) return { base, stop: () => proc.kill() };
  proc.kill();
  throw new Error(`mock server for ${scene} did not start`);
}

async function checkPage(browser, url, spec) {
  await browser.send('Page.navigate', { url });
  const deadline = Date.now() + WAIT_MS;
  const ready = `(() => {
    const screen = document.body.dataset.screen;
    const drawn = document.querySelector('#app > .screen.${spec.screen}');
    const shown = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 1;
    const missing = [
      ...Object.entries(${JSON.stringify(spec.must)}).filter(([sel, n]) => document.querySelectorAll(sel).length < n).map(([sel]) => sel),
      ...${JSON.stringify([...ALWAYS_VISIBLE, ...(spec.visible ?? [])])}.filter((sel) => ![...document.querySelectorAll(sel)].some(shown)).map((sel) => sel + ' (visible)'),
      ...[...document.querySelectorAll('.hand-card')].filter(shown).filter((e) => {
        const r = e.getBoundingClientRect(), box = e.closest('.hand').getBoundingClientRect();
        return r.left < Math.max(box.left, 0) - 1 || r.right > Math.min(box.right, document.documentElement.clientWidth) + 1;
      }).slice(0, 1).map(() => '.hand-card (inside its hand and the window)'),
      // the open hands around the table (watching, or out of cards) whole inside the window: a big hand at
      // a side seat used to run off it (GitHub issue #44)
      ...[...document.querySelectorAll('.seat-hand .card-img')].filter(shown).filter((e) => {
        const r = e.getBoundingClientRect();
        return r.left < -1 || r.right > document.documentElement.clientWidth + 1 || r.bottom > innerHeight + 1;
      }).slice(0, 1).map(() => '.seat-hand .card-img (inside the window)'),
      // the ready button without scrolling, however many players there are (it was below a phone's screen)
      ...[...document.querySelectorAll('.ready-button:not(:disabled)')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.top < 0 || r.bottom > innerHeight + 1;
      }).map(() => '.ready-button (on the screen without scrolling)'),
      // nothing wider than the screen: phones then zoom out, and what sticks to the bottom is off the screen
      ...(document.querySelector('.ready-button') && document.documentElement.scrollWidth > document.documentElement.clientWidth ? ['the lobby (not wider than the screen)'] : []),
      // Done, Pick up and Reflect are large enough for a thumb on phones
      ...[...document.querySelectorAll('.game .actions .btn')].filter((e) => innerWidth <= 720 && e.getBoundingClientRect().height < 44)
        .slice(0, 1).map(() => '.actions .btn (at least 44 px high)'),
      // every tab whole inside the tab bar (it used to scroll sideways with a hidden scrollbar, so a tab
      // that did not fit was cut off and nobody could see it was there)
      ...[...document.querySelectorAll('.tabs .tab')].filter(shown).filter((e) => {
        const r = e.getBoundingClientRect(), box = e.closest('.tabs').getBoundingClientRect();
        return r.left < box.left - 1 || r.right > box.right + 1 || r.right > document.documentElement.clientWidth + 1;
      }).slice(0, 1).map(() => '.tab (whole inside the tab bar)'),
      // the names on the puzzle roadmap: not over each other, inside the board, no word broken in two (GitHub issue #75)
      ...((texts) => texts.filter((e, i) => {
        const r = e.getBoundingClientRect(), box = e.closest('.road').getBoundingClientRect();
        const over = texts.slice(i + 1).some((other) => {
          const o = other.getBoundingClientRect();
          return r.left < o.right - 1 && o.left < r.right - 1 && r.top < o.bottom - 1 && o.top < r.bottom - 1;
        });
        const name = e.querySelector('strong').firstChild;
        const broken = [...name.data.matchAll(/[^\\s-]+/g)].some((word) => {
          const range = document.createRange();
          range.setStart(name, word.index);
          range.setEnd(name, word.index + word[0].length);
          return range.getClientRects().length > 1;
        });
        return over || broken || r.top < box.top || r.bottom > box.bottom;
      }))([...document.querySelectorAll('.road-text')].filter(shown)).map((e) => '.road-text "' + e.textContent + '" (whole, and not over another one)'),
    ];
    const unwanted = Object.keys(${JSON.stringify(spec.none ?? {})}).filter((sel) => document.querySelector(sel))
      .map((sel) => sel + ' (' + document.querySelector(sel).textContent.trim().slice(0, 80) + ')');
    return { screen, drawn: !!drawn, missing, unwanted, problems: (window.__smoke || []).length };
  })()`;
  // signed in: wait until the page says so before clicking. A tab that guests may open too (Puzzles, Records)
  // is built again when the sign-in arrives, and loses what was clicked in it (the level picked in Puzzles).
  if (spec.session) {
    const signedIn = `[...document.querySelectorAll('.account-badge')].some((e) => e.checkVisibility())`;
    while (Date.now() < deadline && !(await browser.evaluate(signedIn))) {
      if ((await browser.evaluate('(window.__smoke || []).length'))) break;
      await sleep(150);
    }
  }
  // the clicks, each as soon as its element is there
  for (const selector of spec.click ?? []) {
    // the first visible match: what a player can tap (on phones some buttons move, e.g. the Settings gear;
    // not offsetParent: it is null for fixed buttons like the bug button on the home screen)
    const click = `(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'); if (!el) return false; el.click(); return true; })()`;
    while (Date.now() < deadline && !(await browser.evaluate(click))) {
      if ((await browser.evaluate('(window.__smoke || []).length'))) break;
      await sleep(150);
    }
  }
  let state;
  while (Date.now() < deadline) {
    state = await browser.evaluate(ready);
    if (state && state.drawn && !state.missing.length) break;
    if (state && state.unwanted.length) break;
    if (state && state.problems) break; // an error already: no need to wait
    await sleep(150);
  }
  const cut = spec.reactions ? await browser.evaluate(CUT_REACTIONS) ?? ['the reactions could not be measured'] : [];
  await sleep(SETTLE_MS);
  state = await browser.evaluate(ready);
  const problems = [...await pageProblems(browser), ...cut];
  if (!state?.drawn) problems.push(`the ${spec.screen} screen was not drawn (app is on "${state?.screen}", the page shows ${await browser.evaluate("document.querySelector('#app > .screen')?.className ?? 'nothing'")})`);
  if (state?.missing?.length) problems.push(`missing: ${state.missing.join(', ')}`);
  if (state?.unwanted?.length) problems.push(`must not appear: ${state.unwanted.join(', ')}`);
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
    const mock = await startMock(spec.mock ?? scene);
    try {
      for (const design of designList) {
        await browser.send('Page.navigate', { url: `${mock.base}/clear-storage` }); // nothing left from the page before
        await sleep(100);
        await browser.send('Page.navigate', { url: `${mock.base}/set-theme/${design}` });
        await sleep(300);
        // the space design in Lite (web/js/gfx.js): small pictures keep the run time down
        if (design === 'space') await browser.evaluate("localStorage.setItem('durak.gfx', 'lite')");
        // a fake sign-in for the Durak Ranked tabs, or none (each mock server has its own address, so its own storage)
        if (spec.session) {
          await browser.send('Page.navigate', { url: `${mock.base}/set-session` });
          await sleep(300);
        }
        for (const size of spec.small ? [...SIZES, SMALL_PHONE] : SIZES) {
          await browser.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false });
          const extra = spec.byDesign?.[design] ?? {};
          const designSpec = { ...spec, must: { ...spec.must, ...extra.must }, none: { ...spec.none, ...extra.none } };
          const problems = await checkPage(browser, `${mock.base}${spec.url ?? '/'}`, designSpec);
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
console.log(`smoke: ${pages} pages OK (${scenes.length} scenes × ${designList.length} designs × ${SIZES.length} sizes, some also on a small phone, ${seconds} s)`);
