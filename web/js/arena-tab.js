// The Bots tab: the bot arena. Players write a Durak bot (one C++ file, or JavaScript), upload it,
// and the arena service compiles it and lets it play against all other bots day and night
// (arena/main.mjs, arena/compile-cpp.mjs). JavaScript bots can also be tested in the player's own
// browser first (arena/test-worker.js). The leaderboard is public; the code of a bot is
// secret, and only its owner sees its report (errors, timeouts, what it logged).
//
// The game server stores the uploads (Server/include/bots.hpp); this page talks to it with the
// bot messages of protocol.js and reads /arena/leaderboard.json.

import { h } from './dom.js';
import { outgoing } from './protocol.js';

const DRAFT_KEY = 'durak.botDraft';
const MAX_CODE_BYTES = 64 * 1024;
const REFRESH_MS = 20_000;
const TEST_DEALS = 10;            // x 25 seats (tables of 3 to 7) x 2 opponent bots = 500 games
const TEST_STUCK_MS = 8_000;      // no progress for this long: the bot hangs
const NAME = /^[A-Za-z0-9_.-](?:[A-Za-z0-9 _.-]{0,22}[A-Za-z0-9_.-])?$/;
const HEADER_URL = '/js/arena/cpp/durak_bot.hpp';
const CPP_START = '#include "durak_bot.hpp"\nusing namespace durak;\n\nMove decide(const View& view) {\n    return view.legalMoves[0];\n}';

// a JavaScript bot exports its function; everything else is C++ (like Server/src/bots.cpp decides)
const isJavaScript = (code) => code.includes('export default');

let current = null; // the open tab, for receiveBotList

/** BotListUpdate from the server (app.js passes it on). */
export function receiveBotList(content) {
  current?.showMine(content);
}

const percent = (x, digits = 1) => `${(x * 100).toFixed(digits)}%`;

function loadDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');
    if (draft && typeof draft.code === 'string') return { name: String(draft.name ?? ''), code: draft.code };
  } catch { /* nothing saved */ }
  return { name: '', code: '' };
}

function saveDraft(name, code) {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ name, code })); } catch { /* storage full or blocked */ }
}

function parseReport(text) {
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export function arenaTab({ toast, send }) {
  /////////////////////////
  // leaderboard
  /////////////////////////

  const board = h('div', { class: 'arena-board' }, h('p', { class: 'muted small' }, 'Loading…'));
  let boardData = null;
  let boardSize = 0; // the ranking shown: a number of players, or 0 for the total
  async function loadBoard() {
    try {
      const response = await fetch('/arena/leaderboard.json', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      showBoard(await response.json());
    } catch {
      board.replaceChildren(h('p', { class: 'muted small' }, 'The leaderboard could not be loaded.'));
    }
  }
  function showBoard(data) {
    boardData = data;
    const bots = Array.isArray(data?.bots) ? data.bots : [];
    if (!bots.some((b) => !b.example)) {
      board.replaceChildren(h('p', { class: 'empty-note' }, 'No bots yet. Be the first!'));
      return;
    }
    const minGames = Number(data.min_games) || 200;
    const sizes = Array.isArray(data.sizes) ? data.sizes.map(Number) : [];
    if (!sizes.includes(boardSize)) boardSize = 0;
    // one ranking: { rank, games, result } of every bot, the best first
    const rows = bots.map((bot) => {
      const r = boardSize ? bot.sizes?.[boardSize] : bot;
      const value = boardSize ? r?.durak_rate : r?.score;
      const result = !r?.games || typeof value !== 'number' ? '–'
        : boardSize ? `${percent(value)} ± ${percent(Number(r.margin))}` : `${value.toFixed(2)} ± ${Number(r.margin).toFixed(2)}`;
      return { bot, rank: r?.rank ?? null, games: Number(r?.games) || 0, result };
    }).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || b.games - a.games);
    const chip = (size, text) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(size === boardSize),
      onclick: () => { boardSize = size; showBoard(boardData); },
    }, text);
    const row = ({ bot: b, rank, games, result }) => h('tr', { class: b.example ? 'arena-example' : '' },
      h('td', { class: 'num' }, rank ? String(rank) : '–'),
      h('td', {}, h('b', {}, String(b.name ?? '')), b.example ? h('span', { class: 'muted small' }, ' example') : null),
      h('td', {}, b.example ? '' : String(b.owner ?? '')),
      h('td', { class: 'num' }, games.toLocaleString()),
      h('td', { class: 'num' }, result));
    board.replaceChildren(
      h('div', { class: 'chips arena-sizes', role: 'group', 'aria-label': 'Ranking' }, chip(0, 'Total'), sizes.map((size) => chip(size, `${size} players`))),
      h('table', { class: 'arena-table' },
        h('thead', {}, h('tr', {},
          h('th', { class: 'num' }, '#'), h('th', {}, 'Bot'), h('th', {}, 'Owner'),
          h('th', { class: 'num' }, 'Games'), boardSize
            ? h('th', { class: 'num', title: 'How often the bot was the Durak. Lower is better.' }, 'Durak')
            : h('th', { class: 'num', title: 'How often the bot was the Durak, compared with an average bot. Lower is better.' }, 'Score'))),
        h('tbody', {}, rows.map(row))),
      h('p', { class: 'muted small' }, boardSize
        ? `Games with ${boardSize} players. Durak: how often the bot lost (lower is better, an average bot: ${percent(1 / boardSize)}), `
          + `± the uncertainty that remains. Ranked after ${minGames} games.`
        : 'All table sizes together, each counting the same. Score: how often the bot lost compared with an average bot '
          + `(1.00 is average, lower is better), ± the uncertainty that remains. Ranked after ${minGames} games at every table size.`));
  }

  /////////////////////////
  // my bots
  /////////////////////////

  const mine = h('div', { class: 'arena-mine' });
  let maxBots = 8;
  function showMine(content) {
    const bots = Array.isArray(content?.bots) ? content.bots : [];
    maxBots = Number(content?.max_bots) || maxBots;
    if (!bots.length) {
      mine.replaceChildren(h('p', { class: 'muted small' }, `You have no bots yet (up to ${maxBots}).`));
      return;
    }
    mine.replaceChildren(...bots.map((bot) => {
      const r = parseReport(bot.report);
      const status = !r ? 'Waiting for its first games…'
        : r.status === 'error' ? 'Could not be loaded'
          : r.rank ? `Rank ${r.rank} of ${r.ranked_bots}` : `Playing (${r.games} games)`;
      const facts = r && r.status !== 'error' ? [
        `${Number(r.games).toLocaleString()} games`,
        typeof r.score === 'number' ? `score ${r.score.toFixed(2)} ± ${Number(r.margin).toFixed(2)}` : null,
        `${Number(r.avg_ms).toFixed(1)} ms per move (slowest ${Math.round(r.max_ms)} ms)`,
        r.timeouts ? `${r.timeouts} timeouts` : null,
        r.illegal ? `${r.illegal} illegal moves` : null,
      ].filter(Boolean).join(' · ') : '';
      const bySize = r && r.status !== 'error' ? Object.entries(r.sizes ?? {}).filter(([, s]) => s.games)
        .map(([size, s]) => `${size} players: ${percent(s.durak_rate)}${s.rank ? ` (rank ${s.rank})` : ''}`).join(' · ') : '';
      const problems = r ? [
        r.load_error ? h('pre', { class: 'arena-pre' }, r.load_error) : null,
        r.errors?.length ? h('details', {}, h('summary', {}, `Errors (${r.errors.length})`), r.errors.map((e) => h('pre', { class: 'arena-pre' }, e))) : null,
        r.logs?.length ? h('details', {}, h('summary', {}, 'What it logged (first lines)'), h('pre', { class: 'arena-pre' }, r.logs.join('\n'))) : null,
      ] : [];
      return h('div', { class: 'arena-bot' },
        h('div', { class: 'arena-bot-head' },
          h('b', {}, bot.name),
          h('span', { class: `tag ${r?.status === 'error' ? 'tag-warn' : ''}` }, status),
          h('button', {
            type: 'button', class: 'btn btn-ghost btn-small',
            onclick: () => { if (confirm(`Delete the bot "${bot.name}"? Its results are lost.`)) send(outgoing.botDelete(bot.name)); },
          }, 'Delete')),
        facts ? h('p', { class: 'small' }, facts) : null,
        bySize ? h('p', { class: 'small' }, `Durak with ${bySize}`) : null,
        h('p', { class: 'muted small' }, `Uploaded ${new Date(bot.uploaded_at).toLocaleString()}`),
        problems);
    }));
  }

  /////////////////////////
  // editor, test and upload
  /////////////////////////

  const draft = loadDraft();
  const nameInput = h('input', { type: 'text', class: 'input', maxlength: '24', placeholder: 'Bot name', value: draft.name, 'aria-label': 'Bot name' });
  const codeInput = h('textarea', {
    class: 'arena-code', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Bot code', rows: '16',
    placeholder: `${CPP_START}\n\n// Paste your C++ bot here, or start with an example above.`,
  });
  codeInput.value = draft.code;
  const save = () => saveDraft(nameInput.value, codeInput.value);
  nameInput.addEventListener('input', save);
  codeInput.addEventListener('input', save);
  // Tab inserts two spaces instead of leaving the editor (Escape, then Tab, leaves it)
  let escaped = false;
  codeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { escaped = true; return; }
    if (event.key === 'Tab' && !escaped && !event.shiftKey) {
      event.preventDefault();
      codeInput.setRangeText('  ', codeInput.selectionStart, codeInput.selectionEnd, 'end');
      save();
    }
    escaped = false;
  });

  async function loadExample(file, name) {
    if (codeInput.value.trim() && !confirm('Replace the code in the editor with the example?')) return;
    try {
      codeInput.value = await (await fetch(`/js/arena/bots/${file}`)).text();
      if (!nameInput.value) nameInput.value = `My ${name}`;
      save();
    } catch {
      toast('The example could not be loaded.');
    }
  }

  const testOut = h('div', { class: 'arena-test', 'aria-live': 'polite' });
  let testWorker = null;
  let stuckTimer = null;
  function stopTest() {
    testWorker?.terminate();
    testWorker = null;
    clearTimeout(stuckTimer);
  }
  function test() {
    stopTest();
    const code = codeInput.value;
    if (!code.trim()) { toast('Write a bot first, or load an example.'); return; }
    if (!isJavaScript(code)) {
      testOut.replaceChildren(h('p', { class: 'small' },
        'C++ bots are compiled and tested on the server: press Upload. Within about a minute your bot shows up under '
        + '"My bots", with its first results or the compiler\'s error messages.'));
      return;
    }
    testOut.replaceChildren(h('p', { class: 'small' }, 'Testing…'));
    testWorker = new Worker('/js/arena/test-worker.js', { type: 'module' });
    const watchdog = () => {
      clearTimeout(stuckTimer);
      stuckTimer = setTimeout(() => {
        stopTest();
        testOut.replaceChildren(h('p', { class: 'small' }, 'Your bot seems to be stuck (an endless loop?). The test was stopped.'));
      }, TEST_STUCK_MS);
    };
    watchdog();
    testWorker.onmessage = ({ data }) => {
      watchdog();
      if (data.type === 'progress') {
        testOut.replaceChildren(h('p', { class: 'small' }, `Testing… ${Math.round((data.done / data.total) * 100)}%`));
      } else if (data.type === 'error') {
        stopTest();
        testOut.replaceChildren(h('p', { class: 'small' }, 'The bot could not be loaded:'), h('pre', { class: 'arena-pre' }, data.message));
      } else if (data.type === 'result') {
        stopTest();
        showTest(data);
      }
    };
    testWorker.onerror = (event) => {
      stopTest();
      testOut.replaceChildren(h('p', { class: 'small' }, 'The bot could not be loaded:'), h('pre', { class: 'arena-pre' }, String(event.message ?? 'error')));
    };
    testWorker.postMessage({ code, deals: TEST_DEALS });
  }
  function showTest(data) {
    const lines = data.results.map((r) => `Against ${r.opponents}: Durak in ${percent(r.durak / Math.max(1, r.games))} of ${r.games} games`
      + ` (fair share: ${percent(r.sizes.reduce((sum, s) => sum + s.games / s.players, 0) / Math.max(1, r.games), 0)})${r.unfinished ? `, ${r.unfinished} unfinished` : ''}. `
      + `By players: ${r.sizes.map((s) => `${s.players}: ${percent(s.durak / Math.max(1, s.games), 0)}`).join(', ')}.`);
    const slow = data.maxMs > 300 ? ' Too slow: in the arena a move may take at most 300 ms.' : '';
    // (native replaceChildren would turn null into the text "null": leave the missing parts out)
    testOut.replaceChildren(...[
      ...lines.map((line) => h('p', { class: 'small' }, line)),
      h('p', { class: 'small' }, `${data.decisions.toLocaleString()} moves, ${data.avgMs.toFixed(2)} ms per move, slowest ${Math.round(data.maxMs)} ms.${slow}`),
      data.illegal ? h('p', { class: 'small' }, `${data.illegal} illegal moves (the bot then picked up or pressed Done instead).`) : null,
      data.errors.length ? h('details', { open: true }, h('summary', {}, 'Errors'), data.errors.map((e) => h('pre', { class: 'arena-pre' }, e))) : null,
      data.logs.length ? h('details', {}, h('summary', {}, 'What it logged (first lines)'), h('pre', { class: 'arena-pre' }, data.logs.join('\n'))) : null,
    ].filter(Boolean));
  }

  function upload() {
    const name = nameInput.value.trim();
    const code = codeInput.value;
    if (!NAME.test(name)) { toast('Bot names have 1 to 24 letters, digits, spaces, "_", "-" or "."'); return; }
    if (!code.includes('decide')) { toast('The bot needs the function "Move decide(const View& view)". Load an example to see how.'); return; }
    if (new TextEncoder().encode(code).length > MAX_CODE_BYTES) { toast('The bot is too big: at most 64 KB.'); return; }
    send(outgoing.botUpload(name, code));
  }

  /////////////////////////
  // the page
  /////////////////////////

  // "How it works": a sheet with the whole explanation, step by step (C++ first, JavaScript in a note)
  function openHelp() {
    const close = h('button', { type: 'button', class: 'btn btn-ghost btn-small' }, 'Close');
    const pre = (text) => h('pre', { class: 'arena-pre' }, text);
    const p = (...text) => h('p', { class: 'small' }, ...text);
    const dialog = h('dialog', { class: 'sheet arena-help', 'aria-labelledby': 'arena-help-title' },
      h('div', { class: 'sheet-head' }, h('h2', { id: 'arena-help-title' }, 'How the bot arena works'), close),
      h('div', { class: 'sheet-body' },
        p('A bot is a small program that plays Durak on its own. You write it, upload it, and it plays against '
          + 'everybody else\'s bots on our server, day and night. The leaderboard shows how often each bot ends up '
          + 'as the Durak: the lower, the better.'),
        h('h3', {}, 'Your first bot in 4 steps'),
        h('ol', { class: 'arena-steps small' },
          h('li', {}, 'Press ', h('b', {}, 'Example: Simple'), '. A complete, working bot appears in the editor.'),
          h('li', {}, 'Give it a name and press ', h('b', {}, 'Upload'), '. That is already a real bot in the arena.'),
          h('li', {}, 'Wait about a minute: it shows up under ', h('b', {}, 'My bots'), ' with its results. '
            + 'If the code has a mistake, you see the compiler\'s message there instead.'),
          h('li', {}, 'Make it smarter: change the rules in the code (when to pick up, which card to attack with, …) '
            + 'and upload it again with the same name. It replaces the old one.')),
        h('h3', {}, 'What you write'),
        p('One C++ function. The arena calls it every time it is your bot\'s turn. It gets everything your player '
          + 'can see (the view) and returns one of the moves that are allowed right now:'),
        pre(CPP_START),
        h('h3', {}, 'What the view tells you'),
        pre([
          'view.hand          your cards',
          'view.role          Role::Attacker, Defender, CoAttacker or Idle',
          'view.table[0..5]   .attack and .defense (NO_CARD if empty), .open() = not beaten yet',
          'view.trumpSuit     the trump; view.isTrump(card)',
          'view.deck          cards left in the deck',
          'view.players       everybody: .id, .cards (how many), .role, .done',
          '                   .known = cards you saw them pick up',
          'view.discard       cards out of the game',
          'view.attacksLeft   how many more cards the defender can take',
          'view.legalMoves    every move allowed now: return one of these',
        ].join('\n')),
        p('A card is a number from 0 to 51: suit(card) is 0 clubs, 1 spades, 2 diamonds, 3 hearts; rank(card) is '
          + '0 for a 2 up to 12 for an ace (JACK, QUEEN, KING, ACE are named). view.beats(attack, card) says whether '
          + 'a card beats another.'),
        p('Moves: Move::play(card, slot) attacks, throws in or defends (defend on the slot of the attack), '
          + 'Move::ok() is Done, Move::pickUp() takes the cards, Move::passOn() reflects with a trump. '
          + 'Moves that are not allowed count as illegal: your bot then picks up or presses Done.'),
        p('You can use the C++ standard library (vector, algorithm, random, …), but no other files. '
          + 'std::cout lines appear in your bot\'s report, handy for finding mistakes. All details: ',
          h('a', { href: HEADER_URL, target: '_blank', rel: 'noopener' }, 'durak_bot.hpp'), '.'),
        h('h3', {}, 'Rules of the arena'),
        h('ul', { class: 'small' },
          h('li', {}, '3 to 7 bots per table, with a ranking for each table size and one for all together. '
            + 'Every deal is played once per seat, so that each bot gets every seat: luck evens out.'),
          h('li', {}, 'A move may take at most 300 ms; a slower bot loses that game. 64 MB of memory.'),
          h('li', {}, `Up to ${maxBots} bots per account, at most 64 KB of code each.`),
          h('li', {}, 'Your code is secret: nobody can see it, not even you after uploading. Keep your own copy.'),
          h('li', {}, 'Bots run locked in: no files, no network, no inline assembly, no imports. '
            + 'Between its moves a bot is paused, so work in the background does not help.')),
        h('p', { class: 'muted small' }, 'JavaScript works too: ', h('code', {}, 'export default function decide(view) { … }'),
          '. JavaScript bots can also be tested in your browser before uploading.')));
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    close.focus();
  }

  const root = h('section', { class: 'tab-page arena' },
    h('header', { class: 'tab-head' },
      h('h2', {}, 'Bot arena'),
      h('p', { class: 'muted small' }, 'Write a Durak bot in C++, upload it, and it plays against the other bots day and night. The lower its Durak rate, the better.'),
      h('button', { type: 'button', class: 'btn btn-secondary', 'aria-haspopup': 'dialog', onclick: openHelp }, 'How it works')),
    h('h3', { class: 'tab-subtitle' }, 'Leaderboard'),
    board,
    h('h3', { class: 'tab-subtitle' }, 'My bots'),
    mine,
    h('h3', { class: 'tab-subtitle' }, 'Write a bot'),
    h('div', { class: 'arena-editor' },
      h('div', { class: 'arena-row' },
        nameInput,
        h('button', { type: 'button', class: 'btn btn-ghost btn-small', onclick: () => loadExample('simple.cpp', 'Simple') }, 'Example: Simple'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-small', onclick: () => loadExample('random.cpp', 'Random') }, 'Example: Random')),
      codeInput,
      h('div', { class: 'arena-row' },
        h('button', { type: 'button', class: 'btn btn-secondary', onclick: test }, 'Test'),
        h('button', { type: 'button', class: 'btn btn-primary', onclick: upload }, 'Upload')),
      h('p', { class: 'muted small arena-js-note' }, 'Bots are written in C++. JavaScript works too (',
        h('code', {}, 'export default function decide(view)'), '). ',
        h('button', { type: 'button', class: 'link-button', onclick: openHelp }, 'How it works')),
      testOut));

  mine.replaceChildren(h('p', { class: 'muted small' }, 'Loading…'));
  const refresh = () => {
    if (!root.isConnected) { clearInterval(timer); stopTest(); if (current?.root === root) current = null; return; }
    loadBoard();
    send(outgoing.botList());
  };
  const timer = setInterval(refresh, REFRESH_MS);
  current = { root, showMine };
  loadBoard();
  // the socket may still be connecting when the tab opens
  setTimeout(() => send(outgoing.botList()), 0);
  return root;
}
