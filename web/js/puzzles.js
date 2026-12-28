// The Puzzles tab: endgames to win, like the puzzles of a chess site.
//
// Two players are left and the deck is empty, so every card can be counted: both hands are open.
// You have to get rid of your cards before your opponent does, whatever they do. The puzzles come
// from web/puzzles/bank.json (tools/make-puzzles.mjs); a worker solves the puzzle you open
// (puzzle-worker.js), then every move you make is checked. After a move that lets the opponent get
// away, the game is played to the end (the opponent shows how it gets away), then it goes back to
// the position before that move and you try again. The opponent always defends as long as it can.
//
// From Medium on, some puzzles hide some of the opponent's cards: you only know they are some of
// a few candidates, and your plan has to work whatever they are (HiddenSolver).
//
// Harder puzzles and daily puzzles give more XP. Mistakes and hints reduce the reward, and a
// streak of first-try solves increases it. The XP moves you along a road of
// stages where you also see your friends.
// XP is kept in Durak Ranked (puzzle_solves, see its migration 202612100001_puzzle_xp.sql), read
// and written with the player's own sign-in. Guest XP lasts for the current page session, except for the
// daily puzzles: which days were solved is kept on this device.
//
// Names from Durak Ranked are inserted as text only (h()).

import { h } from './dom.js';
import { setBugContext } from './bug-report.js';
import { rankedRequest, currentUserId } from './accounts.js';
import { loadFriends } from './tabs.js';
import { cardImage, cardLabel, cardSuit, cardRank, suitLabel, trumpImage, SLOT_COUNT } from './protocol.js';
import { DEFENDER, EMPTY } from './engine.js';
import { Solver, Play, startPosition, toMove, ME, OPPONENT, DAILY_LEVELS } from './puzzles-engine.js';

// the road: the XP you need for each stage
export const STAGES = [
  { xp: 0, name: 'Fresh deck' },
  { xp: 40, name: 'Card counter' },
  { xp: 100, name: 'Trump spotter' },
  { xp: 180, name: 'Throw-in tactician' },
  { xp: 280, name: 'Reflector' },
  { xp: 400, name: 'Clean defender' },
  { xp: 550, name: 'Endgame planner' },
  { xp: 730, name: 'Trump keeper' },
  { xp: 950, name: 'Table reader' },
  { xp: 1200, name: 'Last-card artist' },
  { xp: 1500, name: 'Never the Durak' },
  { xp: 1900, name: 'Durak grandmaster' },
];
const LEVEL_XP = [0, 10, 15, 20, 30, 40];
const OPPONENT_DELAY_MS = 650;
const REWIND_DELAY_MS = 2200; // how long the end of a game after a mistake stays before going back

export const stageOf = (xp) => {
  let i = 0;
  while (i + 1 < STAGES.length && xp >= STAGES[i + 1].xp) i++;
  return i;
};
// the level that fits a stage: two stages per level, Master from stage 10 on
const levelFor = (stage) => Math.min(5, 1 + Math.floor(stage / 2));

const errorText = (error) => (error instanceof Error ? error.message : 'Something went wrong.');

let bankPromise = null;
function loadBank() {
  bankPromise ??= fetch('/puzzles/bank.json', { cache: 'no-cache' })
    .then((response) => {
      if (!response.ok) throw new Error('The puzzles could not be loaded.');
      return response.json();
    })
    .catch((error) => { bankPromise = null; throw error; });
  return bankPromise;
}

// today's date where the player is, YYYY-MM-DD
function localDay(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// the daily puzzle: the same for everyone on the same day. A new one from the calendar
// (bank.daily, made by tools/make-puzzles.mjs); a bank puzzle only when the calendar has run out.
function dailyPuzzle(bank, day) {
  const fresh = (bank.daily ?? []).find((p) => p.date === day);
  if (fresh) return { ...fresh, trainingId: fresh.id, id: `daily-${day}`, daily: true };
  const level = DAILY_LEVELS[new Date(`${day}T12:00:00`).getDay()];
  const pool = bank.puzzles.filter((p) => p.level === level);
  let hash = 2166136261;
  for (const ch of day) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  return { ...pool[hash % pool.length], id: `daily-${day}`, daily: true };
}

// the daily puzzles solved, day -> XP, on this device: all there is for guests. For signed-in players Durak Ranked
// knows, this copy only tells the end screen of a game whether today's is solved.
const DAILY_KEY = 'durak.dailyPuzzles';
const DAYS_KEPT = 400;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const deviceDailies = new Map(); // user id -> the same, when the storage is blocked
function dailySolves(userId) {
  try {
    const stored = JSON.parse(localStorage.getItem(`${DAILY_KEY}.${userId}`) ?? 'null');
    if (stored && typeof stored === 'object') {
      return new Map(Object.entries(stored).filter(([day, xp]) => DAY.test(day) && Number.isFinite(xp) && xp >= 0 && xp <= MAX_XP));
    }
  } catch { /* storage blocked or not ours */ }
  return new Map(deviceDailies.get(userId));
}
function saveDailies(userId, days) {
  const kept = new Map([...days].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-DAYS_KEPT));
  deviceDailies.set(userId, kept);
  try { localStorage.setItem(`${DAILY_KEY}.${userId}`, JSON.stringify(Object.fromEntries(kept))); } catch { /* storage blocked: only for this page */ }
}
export const dailyPuzzleSolved = (signedIn) => dailySolves(signedIn ? currentUserId() : '').has(localDay());

/** How many days in a row, up to today (or yesterday: today's can still be solved), are in `days`. */
export function daysInARow(days, today) {
  const date = new Date(`${today}T12:00:00`);
  if (!days.has(today)) date.setDate(date.getDate() - 1);
  let count = 0;
  for (; days.has(localDay(date)); date.setDate(date.getDate() - 1)) count++;
  return count;
}

const xpFor = (puzzle) => LEVEL_XP[puzzle.level] * (puzzle.daily ? 2 : 1);

// the streak: new puzzles solved in a row at the first try (no mistake, no hint). Each one before
// gives 10% more XP, up to +50%. Account streaks are kept on this device.
const STREAK_KEY = 'durak.puzzleStreak';
const sessionProgress = new Map(); // user id (empty for guests) -> local solves and streak
const MAX_STREAK_BONUS = 5;
const MAX_XP = 80; // the most one puzzle gives (Durak Ranked refuses more)
const MISTAKES_FOR_ZERO_XP = 3;

function reducedXp(base, mistakes, hinted) {
  const remaining = Math.max(0, MISTAKES_FOR_ZERO_XP - mistakes);
  const afterMistakes = Math.round(base * remaining / MISTAKES_FOR_ZERO_XP);
  return hinted ? Math.min(afterMistakes, Math.round(base / 2)) : afterMistakes;
}

// the cap: at most DAILY_CAP new puzzles in 24 hours (the daily puzzle does not count), then the
// training locks. Durak Ranked keeps to the same rule (record_puzzle_solve). When you solved them
// comes from Durak Ranked, and is also kept on this device for signed-in players when saving failed.
const DAILY_CAP = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
function deviceTimes(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(list) ? list.filter((t) => typeof t?.id === 'string' && Number.isFinite(t.at)) : [];
  } catch { return []; }
}
function rememberTime(key, id, at) {
  const list = deviceTimes(key).filter((t) => at - t.at < DAY_MS && t.id !== id);
  list.push({ id, at });
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* storage blocked: only for this page */ }
}
// "3 h 12 min", "12 min", "1 min"
function waitText(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

/////////////////////////
// the tab
/////////////////////////

export function puzzlesTab(ctx) {
  const userId = ctx.signedIn ? currentUserId() : '';
  const signedIn = !!userId;
  // The old unscoped streak could have belonged to any player on this device.
  const streakKey = `${STREAK_KEY}.${userId}`;
  const timesKey = `durak.puzzleTimes.${userId}`;
  let local = sessionProgress.get(userId);
  if (!local) {
    let streak = 0;
    try {
      if (signedIn) streak = Math.max(0, Number.parseInt(localStorage.getItem(streakKey) ?? '0', 10) || 0);
    } catch { /* storage blocked: only for this page */ }
    local = { solves: new Map(), times: new Map(), streak };
    sessionProgress.set(userId, local);
  }

  function saveStreak(value) {
    local.streak = value;
    if (!signedIn) return;
    try { localStorage.setItem(streakKey, String(value)); } catch { /* storage blocked: only for this page */ }
  }

  async function rpc(name, args) {
    if (currentUserId() !== userId) throw new Error('Please sign in again.');
    return rankedRequest(`rpc/${name}`, args);
  }
  const root = h('section', { class: 'tab-page puzzles' });
  const me = { xp: 0, solved: new Map(), times: new Map() }; // puzzle id -> xp; new puzzle id -> when solved (ms)
  let friends = []; // [{ id, name, xp }]
  let saving = signedIn; // false once Durak Ranked failed: XP only for this session
  let bank = null;
  let level = null; // the level picked for training (null: the one of your stage)
  let loadError = '';
  let unlockTimer = 0; // shows the home page again when the training unlocks

  // the new puzzles of the last 24 hours: { left, free: when the next place comes back (ms) or 0 }
  function cap() {
    const now = Date.now();
    const recent = [...me.times.values()].filter((at) => now - at < DAY_MS).sort((a, b) => a - b);
    const left = Math.max(0, DAILY_CAP - recent.length);
    return { left, free: left ? 0 : recent[recent.length - DAILY_CAP] + DAY_MS };
  }

  const dailiesOf = (solved) => new Map([...solved].filter(([id]) => id.startsWith('daily-')).map(([id, xp]) => [id.slice(6), xp]));

  const head = () => h('header', { class: 'tab-head' },
    h('h2', {}, 'Puzzles'),
    h('p', { class: 'muted small' }, 'The last cards of a game. Get rid of your cards before your opponent does, whatever they play. From Medium on, some of their cards can be hidden.'));

  async function load() {
    root.replaceChildren(head(), h('p', { class: 'empty-note muted' }, 'Loading…'));
    try {
      bank = await loadBank();
      // the daily puzzles of the days that are over join the training (today's and later ones stay hidden)
      const today = localDay();
      bank = { ...bank, puzzles: [...bank.puzzles, ...(bank.daily ?? []).filter((p) => p.date < today)] };
    } catch (error) {
      root.replaceChildren(head(), h('p', { class: 'empty-note muted', role: 'alert' }, errorText(error)));
      return;
    }
    if (signedIn) {
      try {
        const [solves, list] = await Promise.all([rpc('my_puzzle_solves', {}), loadFriends()]);
        for (const s of solves ?? []) {
          me.solved.set(s.puzzle_id, Number(s.xp));
          const at = Date.parse(s.solved_at);
          if (!s.puzzle_id.startsWith('daily-') && Number.isFinite(at)) me.times.set(s.puzzle_id, at);
        }
        saveDailies(userId, dailiesOf(me.solved));
        const ids = [userId, ...list.map((f) => f.id)];
        const rows = await rpc('puzzle_progress', { p_users: ids }) ?? [];
        const xpOf = new Map(rows.map((r) => [r.user_id, Number(r.xp)]));
        friends = list.map((f) => ({ ...f, xp: xpOf.get(f.id) ?? 0 }));
      } catch (error) {
        saving = false;
        loadError = errorText(error);
      }
    }
    for (const [id, xp] of local.solves) if (!me.solved.has(id)) me.solved.set(id, xp);
    if (!signedIn) for (const [day, xp] of dailySolves('')) if (!me.solved.has(`daily-${day}`)) me.solved.set(`daily-${day}`, xp);
    // a daily puzzle you solved on its day is solved in training too (its XP counts once)
    for (const p of bank.daily ?? []) if (me.solved.has(`daily-${p.date}`) && !me.solved.has(p.id)) me.solved.set(p.id, 0);
    for (const [id, at] of local.times) if (!me.times.has(id)) me.times.set(id, at);
    if (signedIn) {
      for (const t of deviceTimes(timesKey)) if (!me.times.has(t.id)) me.times.set(t.id, t.at);
    }
    me.xp = [...me.solved.values()].reduce((a, b) => a + b, 0);
    const daily = dailyPuzzle(bank, localDay());
    if (ctx.openDaily && !me.solved.has(daily.id)) play(daily);
    else showHome(!!ctx.openDaily);
  }

  /////////////////////////
  // home: the road, the daily puzzle, training
  /////////////////////////

  function showHome(focusDaily = false) {
    clearTimeout(unlockTimer);
    const stage = stageOf(me.xp);
    const next = STAGES[stage + 1];
    const daily = dailyPuzzle(bank, localDay());
    const picked = level ?? levelFor(stage);
    const levelPuzzles = bank.puzzles.filter((p) => p.level === picked);
    const solvedHere = levelPuzzles.filter((p) => me.solved.has(p.id)).length;

    const notes = [];
    if (!signedIn) notes.push('Your daily puzzles are remembered on this device. Other guest progress lasts until you reload: sign in before playing to save XP and see friends on the road.');
    else if (!saving) notes.push(`Your XP can not be saved right now (${loadError}). You can still play.`);

    // the width is set in the style object: the page's Content-Security-Policy refuses style="" attributes
    const filled = h('span', {});
    if (next) filled.style.width = `${Math.round((100 * (me.xp - STAGES[stage].xp)) / (next.xp - STAGES[stage].xp))}%`;
    const progress = h('div', { class: 'puzzle-progress' },
      h('div', { class: 'puzzle-stage' },
        h('span', { class: 'puzzle-stage-number', 'aria-hidden': 'true' }, String(stage + 1)),
        h('div', {},
          h('strong', {}, STAGES[stage].name),
          h('div', { class: 'muted small' }, `${me.xp.toLocaleString()} XP`,
            next ? ` · ${(next.xp - me.xp).toLocaleString()} XP to ${next.name}` : ' · the end of the road!'),
          local.streak ? h('div', { class: 'small puzzle-streak' },
            `Streak ${local.streak}: +${Math.min(local.streak, MAX_STREAK_BONUS) * 10}% XP on the next puzzle you solve at the first try`) : null)),
      next ? h('div', {
        class: 'puzzle-bar', role: 'progressbar', 'aria-label': `XP to ${next.name}`,
        'aria-valuemin': STAGES[stage].xp, 'aria-valuemax': next.xp, 'aria-valuenow': me.xp,
      }, filled) : null);

    const dailyDone = me.solved.has(daily.id);
    const inARow = daysInARow(dailiesOf(me.solved), localDay());
    const dailyButton = h('button', {
      type: 'button', class: `btn ${dailyDone ? 'btn-ghost' : 'btn-primary'}`, onclick: () => play(daily),
    }, dailyDone ? 'Play again' : 'Play');
    const dailyCard = h('div', { class: 'puzzle-card' },
      h('div', {},
        h('strong', {}, 'Daily puzzle'),
        h('div', { class: 'muted small' },
          `${bank.levels[daily.level - 1]} · ${dailyDone ? `solved, +${me.solved.get(daily.id)} XP` : `+${xpFor(daily)} XP`} · the same for everyone today`),
        inARow > 1 ? h('div', { class: 'small puzzle-streak puzzle-days' }, `${inARow} days in a row${dailyDone ? '' : ": solve today's to keep it going"}`) : null),
      dailyButton);

    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Level' },
      bank.levels.map((name, i) => h('button', {
        type: 'button',
        class: 'chip',
        'aria-pressed': picked === i + 1 ? 'true' : 'false',
        onclick: () => { level = i + 1; showHome(); },
      }, name)));
    const nextPuzzle = levelPuzzles.find((p) => !me.solved.has(p.id));
    const solvedOnes = levelPuzzles.filter((p) => me.solved.has(p.id));
    const randomOf = (list) => list[Math.floor(Math.random() * list.length)];
    const { left, free } = cap();
    // locked: new puzzles again when the oldest of the last 5 is 24 hours old (the page updates itself)
    if (!left) unlockTimer = setTimeout(() => { if (root.isConnected && root.contains(training)) showHome(); }, free - Date.now() + 1000);
    const training = h('div', { class: 'puzzle-card puzzle-training' },
      h('div', {},
        h('strong', {}, 'Training'),
        h('div', { class: 'muted small' },
          `${bank.levels[picked - 1]}: ${solvedHere} of ${levelPuzzles.length} solved · +${LEVEL_XP[picked]} XP each`,
          level === null ? ' · fits your stage' : ''),
        h('div', { class: `small puzzle-cap${left ? '' : ' puzzle-cap-done'}` },
          left
            ? `${left} of ${DAILY_CAP} new puzzles left today`
            : `You solved ${DAILY_CAP} new puzzles today. More in ${waitText(free - Date.now())}; the daily puzzle is still open.`)),
      chips,
      h('div', { class: 'actions' },
        left && nextPuzzle ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => play(nextPuzzle) }, 'Next puzzle') : null,
        !left && nextPuzzle ? h('button', { type: 'button', class: 'btn btn-primary', disabled: true }, `New puzzles in ${waitText(free - Date.now())}`) : null,
        solvedOnes.length ? h('button', {
          type: 'button',
          class: `btn ${nextPuzzle ? 'btn-ghost' : 'btn-primary'}`,
          onclick: () => play(randomOf(solvedOnes)),
        }, nextPuzzle ? 'Play a solved one again (no XP)' : 'All solved: play one again (no XP)') : null));

    root.replaceChildren(head(),
      ...notes.map((text) => h('p', { class: 'muted small puzzle-note' }, text)),
      progress, dailyCard, training, road(stage));
    if (focusDaily) dailyButton.focus();
  }

  // Each chapter has two spaces on the way to the next one.
  function road(myStage) {
    const progress = (xp, chapter) => {
      const next = STAGES[chapter + 1];
      return next ? (xp - STAGES[chapter].xp) / (next.xp - STAGES[chapter].xp) : 0;
    };
    const groups = new Map();
    const people = [{ name: 'You', xp: me.xp, mine: true }, ...friends];
    const roster = h('ul', {
      id: 'road-roster', class: 'road-roster', 'aria-label': 'Players on the selected space', 'aria-live': 'polite',
    });
    let selectedMarker;
    let mySpace;

    people.forEach((person, i) => {
      const chapter = stageOf(person.xp);
      const space = chapter * 3 + Math.ceil(progress(person.xp, chapter) * 2);
      const group = groups.get(space) ?? [];
      group.push({ ...person, chapter, color: (i * 137.5 + 200) % 360 });
      groups.set(space, group);
      if (person.mine) mySpace = space;
    });

    function pawn(person) {
      const initial = person.mine ? 'Y' : (Array.from(person.name.trim())[0] ?? '?').toLocaleUpperCase();
      const token = h('span', { class: `road-person${person.mine ? ' road-me' : ''}`, 'aria-hidden': 'true' }, initial);
      token.style.setProperty('--pawn-hue', person.color);
      return token;
    }

    function select(space, marker) {
      selectedMarker?.setAttribute('aria-pressed', 'false');
      selectedMarker = marker;
      marker.setAttribute('aria-pressed', 'true');
      roster.replaceChildren(...groups.get(space).map((person) => {
        const next = STAGES[person.chapter + 1];
        return h('li', {}, pawn(person), h('div', {},
          h('strong', {}, person.name),
          h('span', { class: 'muted small' }, `${person.xp.toLocaleString()} XP · ${next
            ? `${(next.xp - person.xp).toLocaleString()} XP to ${next.name}` : 'Reached Durak grandmaster'}`)));
      }));
    }

    function marker(space) {
      const group = groups.get(space);
      if (!group) return null;
      const names = group.map((person) => person.name).join(', ');
      const button = h('button', {
        type: 'button', class: 'road-markers', 'aria-label': names, 'aria-controls': 'road-roster', 'aria-pressed': 'false', title: names,
        onclick: () => { select(space, button); roster.scrollIntoView({ block: 'nearest' }); },
      }, pawn(group[0]), group.length > 1 ? h('span', { class: 'road-more', 'aria-hidden': 'true' }, `+${group.length - 1}`) : null);
      if (space === mySpace) select(space, button);
      return button;
    }

    const chapters = STAGES.map((stage, i) => {
      const row = Math.floor(i / 3);
      const inRow = i % 3;
      const column = row % 2 ? 3 - inRow : inRow + 1;
      const finish = i === STAGES.length - 1;
      const direction = finish ? 'finish' : inRow === 2 ? 'turn' : row % 2 ? 'left' : 'right';
      const track = finish ? null : h('div', { class: 'road-track' },
        h('span', { class: 'road-track-fill', 'aria-hidden': 'true' }),
        h('div', { class: 'road-space road-first' }, marker(i * 3 + 1)),
        h('div', { class: 'road-space road-second' }, marker(i * 3 + 2)));
      const tile = h('li', {
        class: `road-stage road-${direction}${i === myStage ? ' road-mine' : ''}${i < myStage ? ' road-reached' : ''}`,
        'aria-current': i === myStage ? 'step' : null,
      },
        h('div', { class: 'road-chapter' },
          h('span', { class: 'road-dot' }, String(i + 1)),
          marker(i * 3)),
        h('div', { class: 'road-text' }, h('strong', {}, stage.name), h('span', {}, `${stage.xp.toLocaleString()} XP`)),
        track);
      tile.style.gridArea = `${row + 1} / ${column}`;
      tile.style.setProperty('--road-progress', `${100 * (i < myStage ? 1 : i === myStage ? progress(me.xp, i) : 0)}%`);
      return tile;
    });

    return h('section', { class: 'puzzle-road', 'aria-labelledby': 'puzzle-road-title' },
      h('h3', { id: 'puzzle-road-title' }, 'Puzzle roadmap'),
      h('ol', { class: 'road', role: 'list' }, chapters),
      roster,
      signedIn && !friends.length ? h('p', { class: 'muted small' }, 'Add friends in the Friends tab to see them on the board.') : null);
  }

  /////////////////////////
  // playing a puzzle
  /////////////////////////

  function play(puzzle) {
    // a new puzzle needs a free place (the button is locked, this is for "Next puzzle" and old pages)
    if (!puzzle.daily && !me.solved.has(puzzle.id) && !cap().left) { showHome(); return; }
    clearTimeout(unlockTimer);
    let game = null; // the position as drawn (one of the worlds)
    let session = null; // Play, once the puzzle is solved and can be played
    let selected = null; // a card picked to play onto a spot of the table
    let message = '';
    let warning = '';
    let hintMove = null;
    let mistakes = 0;
    let hinted = false;
    let busy = true;
    let finished = false;
    let moved = false;
    // after a mistake the game is played to the end: the position to go back to, and the positions
    // seen since (a game that goes round in circles ends there)
    let rewindTo = null;
    let seen = null;
    let epoch = 0; // a new one on Start over: timers of the game before do nothing
    const box = h('div', { class: 'puzzle-board-box' });
    const already = me.solved.has(puzzle.id);
    // for a bug report (bug-report.js): the puzzle and every move since it was opened
    const moves = [];
    setBugContext('puzzle', () => (box.isConnected ? {
      puzzle, moves, mistakes, hinted, finished, busy, message, warning,
      playingOutMistake: !!rewindTo, solverReady: !!session,
      position: game && { me: game.cm.hand(ME), opponent: game.cm.hand(OPPONENT), middle: game.cm.middle, worlds: session?.worlds.length },
    } : null));
    const base = xpFor(puzzle);

    function ready(solver) {
      session = new Play(puzzle, solver);
      game = session.game;
      busy = false;
      message = goal();
      draw();
    }
    if (puzzle.hidden) {
      // hidden cards: solved while you play, a few milliseconds a move
      queueMicrotask(() => ready(null));
    } else {
      const worker = new Worker(new URL('./puzzle-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        worker.terminate();
        if (data.error) { message = `This puzzle could not be solved: ${data.error}`; draw(); return; }
        ready(Solver.fromTable(data.table));
      };
      worker.onerror = () => { worker.terminate(); message = 'This puzzle could not be solved.'; draw(); };
      worker.postMessage({ puzzle: { trump: puzzle.trump, me: puzzle.me, opponent: puzzle.opponent, attacker: puzzle.attacker, lead: puzzle.lead } });
    }

    function goal() {
      const role = (game ?? startPosition(puzzle)).currentRoles().get(ME);
      const what = role === DEFENDER ? 'They attack. Defend, and get rid of all your cards first.' : 'You attack. Get rid of all your cards first.';
      return puzzle.hidden ? `${what} Some of their cards are hidden: your plan has to work whatever they are.` : what;
    }

    const name = (id) => (id === ME ? 'You' : 'They');
    // a move in words, from the position before it
    function describe(before, id, move) {
      if (move.type === 'ok') return `${name(id)} said Done: the beaten cards are out.`;
      if (move.type === 'pick_up') return `${name(id)} ${id === ME ? 'pick' : 'picks'} up the cards.`;
      if (move.type === 'pass_on') return `${name(id)} reflected by showing a trump.`;
      const card = move.cards[0];
      const role = before.currentRoles().get(id);
      const [attack] = before.cm.middle[move.slot % SLOT_COUNT];
      if (role === DEFENDER && attack !== EMPTY) return `${name(id)} beat ${cardLabel(attack)} with ${cardLabel(card)}.`;
      if (role === DEFENDER) return `${name(id)} reflected with ${cardLabel(card)}.`;
      return `${name(id)} ${before.cm.middle.some(([a]) => a !== EMPTY) ? 'added' : 'attacked with'} ${cardLabel(card)}.`;
    }

    // a mistake or a hint on a new puzzle ends the streak
    function breakStreak() {
      if (!already) saveStreak(0);
    }

    function warn(text) {
      warning = text;
      draw();
      box.querySelector('.puzzle-warning').scrollIntoView({ block: 'nearest' });
    }

    function makeMove(option) {
      if (busy || finished) return;
      selected = null;
      hintMove = null;
      if (!rewindTo && !session.wins(option.worlds)) {
        // a mistake: play on to see how they get away, then back to this position
        mistakes++;
        breakStreak();
        rewindTo = session.worlds;
        seen = new Set();
        const why = puzzle.hidden ? 'Your opponent can get away with some of their possible hands.' : 'Your opponent can get away.';
        warning = `Mistake ${mistakes}. ${why} Play on to see how; then you go back to try a different move.`;
      } else if (!rewindTo) {
        warning = '';
      }
      message = describe(game, ME, option.move);
      moves.push({ by: 'me', move: option.move, text: message });
      session.worlds = option.worlds;
      game = session.game;
      moved = true;
      afterMove();
    }

    // the end of a game after a mistake: show it, then go back to the position before the mistake
    function rewind(text) {
      busy = true;
      message = `${text} Going back to your mistake…`;
      draw();
      const at = epoch;
      setTimeout(() => {
        if (!box.isConnected || at !== epoch) return;
        session.worlds = rewindTo;
        moves.push({ by: 'app', move: 'back to the position before the mistake' });
        game = session.game;
        rewindTo = null;
        seen = null;
        busy = false;
        const reward = already ? '' : ` Solve reward now: ${reducedXp(base, mistakes, hinted)} XP.`;
        message = 'Try a different move.';
        warn(`Mistake ${mistakes}: back to the position before it.${reward}`);
      }, REWIND_DELAY_MS);
    }

    function afterMove() {
      const result = session.result();
      if (rewindTo) {
        if (result === ME) { rewind('You are the Durak.'); return; }
        if (result !== undefined) { rewind(result === OPPONENT ? 'You got out.' : 'Nobody is the Durak.'); return; }
        const key = session.key();
        if (seen.has(key)) { rewind('The game goes round in circles: nobody gets out.'); return; }
        seen.add(key);
      } else if (result !== undefined) { solved(); return; }
      if (toMove(game) !== OPPONENT) { draw(); return; }
      busy = true;
      draw();
      const at = epoch;
      setTimeout(() => {
        if (!box.isConnected || at !== epoch) return;
        const answer = session.reply();
        message = describe(answer.before, OPPONENT, answer.move);
        moves.push({ by: 'opponent', move: answer.move, text: message });
        session.worlds = answer.worlds;
        game = session.game;
        busy = false;
        afterMove();
      }, OPPONENT_DELAY_MS);
    }

    function showDailyComplete() {
      const inARow = daysInARow(dailiesOf(me.solved).set(puzzle.id.slice(6), 0), localDay());
      const dialog = h('dialog', {
        class: 'sheet puzzle-complete',
        'aria-labelledby': 'puzzle-complete-title',
        'aria-describedby': 'puzzle-complete-message',
        onclose: () => { if (box.isConnected) showHome(true); },
      },
        h('div', { class: 'sheet-head' }, h('h2', { id: 'puzzle-complete-title' }, 'Daily puzzle solved!')),
        h('div', { class: 'sheet-body' },
          h('p', { id: 'puzzle-complete-message' }, 'Congrats on solving the daily puzzle! Come back tomorrow for a new one.'),
          inARow > 1 ? h('p', { class: 'puzzle-days' }, `${inARow} days in a row`) : null,
          h('p', { class: 'muted small' }, message),
          h('button', { type: 'button', class: 'btn btn-primary', autofocus: true, onclick: () => dialog.close() }, 'Back to Puzzles')));
      root.append(dialog);
      dialog.showModal();
    }

    async function solved() {
      finished = true;
      const clean = !mistakes && !hinted;
      const bonus = clean ? Math.round(base * Math.min(local.streak, MAX_STREAK_BONUS) / 10) : 0;
      const xp = already ? 0 : Math.min(MAX_XP, reducedXp(base, mistakes, hinted) + bonus);
      if (!already && clean) saveStreak(local.streak + 1);
      const how = mistakes ? ` after ${mistakes} ${mistakes === 1 ? 'mistake' : 'mistakes'}` : hinted ? ' with a hint' : ' at the first try';
      message = already
        ? `Solved${how}! (solved before: no XP)`
        : `Solved${how}! ${xp ? '+' : ''}${xp} XP${bonus ? ` (streak bonus +${bonus})` : ''}${clean && local.streak > 1 ? ` · streak ${local.streak}` : ''}`;
      draw();
      if (puzzle.daily) showDailyComplete();
      if (already) return;
      local.solves.set(puzzle.id, xp);
      me.solved.set(puzzle.id, xp);
      if (!puzzle.daily) {
        const at = Date.now();
        me.times.set(puzzle.id, at);
        if (signedIn) rememberTime(timesKey, puzzle.id, at);
        else local.times.set(puzzle.id, at);
        if (!cap().left) message += ` That was your ${DAILY_CAP}th new puzzle today: more in ${waitText(cap().free - Date.now())}.`;
      }
      const keepDaily = () => { if (puzzle.daily) saveDailies(userId, dailySolves(userId).set(puzzle.id.slice(6), xp)); };
      if (!signedIn) keepDaily();
      me.xp += xp;
      const expectedTotal = me.xp;
      const stageBefore = stageOf(me.xp - xp);
      if (saving) {
        try {
          const total = await rpc('record_puzzle_solve', { p_puzzle: puzzle.id, p_xp: xp });
          if (Number.isFinite(Number(total))) me.xp = Number(total);
          keepDaily();
        } catch (error) {
          if (currentUserId() === userId) ctx.toast?.(`Your XP could not be saved: ${errorText(error)}`);
        }
      }
      if (root.isConnected && stageOf(me.xp) > stageBefore) ctx.toast?.(`New stage: ${STAGES[stageOf(me.xp)].name}!`);
      if (!puzzle.daily) draw();
      else if (me.xp !== expectedTotal && root.isConnected && root.querySelector('.puzzle-progress')) showHome();
    }

    function nextAfter() {
      if (!cap().left) return null;
      const pool = bank.puzzles.filter((p) => p.level === puzzle.level && !me.solved.has(p.id));
      return pool[0] ?? null;
    }

    function draw() {
      const shown = game ?? startPosition(puzzle);
      const mine = !busy && !finished && session && toMove(game) === ME;
      const options = mine ? session.myOptions() : [];
      const iDefend = shown.currentRoles().get(ME) === DEFENDER;
      const trump = shown.cm.trump;
      const sorted = (cards) => [...cards].sort((a, b) =>
        (cardSuit(a) === trump) - (cardSuit(b) === trump) || cardSuit(a) - cardSuit(b) || cardRank(a) - cardRank(b));
      const glowCard = hintMove?.type === 'play' ? hintMove.cards[0] : null;
      const glowSlot = selected !== null && selected === glowCard
        ? (iDefend ? hintMove.slot : shown.cm.middle.findIndex(([bottom]) => bottom === EMPTY)) : null;

      function pickCard(card) {
        selected = selected === card ? null : card;
        if (selected === null) message = goal();
        else message = iDefend ? 'Pick a card on the table to beat, or an empty spot to reflect.' : 'Tap the table to play the selected card.';
        draw();
      }
      function pickSlot(slot) {
        if (selected === null) return;
        const plays = options.filter(({ move }) => move.type === 'play' && move.cards[0] === selected);
        const empty = shown.cm.middle[slot][0] === EMPTY;
        const option = iDefend
          ? plays.find(({ move }) => empty ? shown.cm.middle[move.slot][0] === EMPTY : move.slot === slot)
          : plays[0];
        if (!option) {
          const reason = !iDefend ? 'That card cannot be played now.'
            : empty ? 'You cannot reflect with that card.' : 'You cannot beat this spot with that card.';
          message = 'Choose a different card or spot.';
          warn(reason);
          return;
        }
        makeMove(option);
      }

      // the opponent's cards: the ones you know open, the others face down with what they can be
      const view = session ? session.view() : { known: shown.cm.hand(OPPONENT), hidden: 0, candidates: [] };
      if (!session && puzzle.hidden) Object.assign(view, { known: puzzle.opponent, hidden: puzzle.hidden.count, candidates: puzzle.hidden.candidates });
      const total = view.known.length + view.hidden;
      const opponentRow = h('div', {
        class: 'puzzle-hand puzzle-opponent',
        'aria-label': `Opponent's cards: ${view.known.map(cardLabel).join(', ') || 'none open'}${view.hidden ? `, and ${view.hidden} hidden` : ''}`,
      },
      sorted(view.known).map((card) => h('img', { class: 'card-img', src: cardImage(card), alt: '', title: cardLabel(card) })),
      Array.from({ length: view.hidden }, () => h('span', { class: 'puzzle-back', title: 'A hidden card' })));
      const candidates = view.hidden ? h('div', { class: 'puzzle-candidates' },
        h('span', { class: 'muted small' }, `The hidden ${view.hidden === 1 ? 'card is one' : `cards are ${view.hidden}`} of these ${view.candidates.length}:`),
        h('div', { class: 'puzzle-candidate-cards', 'aria-label': view.candidates.map(cardLabel).join(', ') },
          sorted(view.candidates).map((card) => h('img', { class: 'card-img', src: cardImage(card), alt: '', title: cardLabel(card) })))) : null;

      // the spots with cards and the first free one (where the next card goes): a small table on phones
      const firstFree = shown.cm.middle.findIndex(([bottom]) => bottom === EMPTY);
      const used = Array.from({ length: SLOT_COUNT }, (_, slot) => slot)
        .filter((slot) => shown.cm.middle[slot][0] !== EMPTY || slot === firstFree);
      const slots = h('div', { class: `slots puzzle-slots${selected !== null ? ' slots-active' : ''}` },
        used.map((slot) => {
          const [bottom, top] = shown.cm.middle[slot];
          return h('button', {
            type: 'button',
            class: `slot${bottom === EMPTY ? ' slot-empty' : ''}${glowSlot === slot ? ' coach-glow' : ''}`,
            'aria-label': bottom === EMPTY ? 'Empty spot' : `${cardLabel(bottom)}${top === EMPTY ? ', not beaten yet' : `, beaten by ${cardLabel(top)}`}`,
            onclick: () => pickSlot(slot),
          },
          bottom !== EMPTY ? h('img', { class: 'card-img', src: cardImage(bottom), alt: '' }) : null,
          top !== EMPTY ? h('img', { class: 'card-img card-top', src: cardImage(top), alt: '' }) : null);
        }));
      const table = h('section', { class: 'table puzzle-table', 'aria-label': 'Table' },
        h('div', { class: 'deck' },
          h('img', { class: 'card-img', src: trumpImage(trump), alt: `Trump: ${suitLabel(trump)}` }),
          h('p', { class: 'small' }, 'Trump'),
          h('p', { class: 'small' }, suitLabel(trump))),
        slots);

      const myCards = sorted(shown.cm.hand(ME));
      const hand = h('div', { class: 'hand puzzle-hand-mine', role: 'group', 'aria-label': 'Your hand' },
        myCards.map((card) => h('button', {
          type: 'button',
          class: `hand-card${selected === card ? ' selected' : ''}${cardSuit(card) === trump ? ' is-trump' : ''}${glowCard === card && selected !== card ? ' coach-glow' : ''}`,
          'aria-pressed': selected === card ? 'true' : 'false',
          'aria-label': cardLabel(card),
          disabled: !mine,
          onclick: () => pickCard(card),
        }, h('img', { class: 'card-img', src: cardImage(card), alt: '', draggable: 'false' }))));
      hand.style.setProperty('--count', String(Math.max(myCards.length, 1)));

      const action = (type, label, kind) => {
        const option = options.find((o) => o.move.type === type);
        return option ? h('button', {
          type: 'button',
          class: `btn ${kind}${hintMove?.type === type ? ' coach-glow' : ''}`,
          onclick: () => makeMove(option),
        }, label) : null;
      };
      const next = finished && !puzzle.daily ? nextAfter() : null;
      const buttons = h('div', { class: 'actions puzzle-actions' },
        action('ok', 'Done', 'btn-primary'),
        action('pick_up', 'Pick up', 'btn-danger'),
        action('pass_on', 'Reflect (show trump)', 'btn-secondary'),
        mine && !rewindTo ? h('button', {
          type: 'button',
          class: 'btn btn-ghost',
          onclick: () => {
            const best = session.hint();
            if (!best) return;
            hintMove = best.move;
            hinted = true;
            breakStreak();
            message = best.move.type === 'play' ? 'Hint: select the glowing card, then tap the glowing spot.' : 'Hint: use the glowing button.';
            draw();
          },
        }, 'Hint') : null,
        !finished && session && (mistakes || moved) ? h('button', {
          type: 'button',
          class: 'btn btn-ghost',
          onclick: () => {
            epoch++;
            moves.push({ by: 'me', move: 'start over' });
            session.restart();
            game = session.game;
            moved = false;
            rewindTo = null;
            seen = null;
            busy = false;
            selected = null;
            hintMove = null;
            warning = '';
            message = goal();
            draw();
          },
        }, 'Start over') : null,
        finished && next ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => play(next) }, 'Next puzzle') : null,
        finished && !puzzle.daily ? h('button', { type: 'button', class: `btn ${next ? 'btn-ghost' : 'btn-primary'}`, onclick: () => showHome() }, 'Back to the road') : null);

      const title = puzzle.daily ? `Daily puzzle · ${new Date(`${puzzle.id.slice(6)}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : `Puzzle ${puzzle.id}`;
      const availableXp = reducedXp(base, mistakes, hinted);
      const reward = already ? 'solved' : `${availableXp ? '+' : ''}${availableXp} XP`;
      box.replaceChildren(...[
        h('header', { class: 'puzzle-top' },
          h('button', { type: 'button', class: 'btn btn-ghost btn-small', onclick: () => showHome() }, '← Back'),
          h('strong', {}, title),
          h('span', { class: 'tag tag-ok' }, bank.levels[puzzle.level - 1]),
          puzzle.hidden ? h('span', { class: 'tag tag-warn' }, 'hidden cards') : null,
          h('span', { class: 'muted small' }, reward)),
        h('div', { class: 'puzzle-side muted small' },
          `Opponent · ${total} ${total === 1 ? 'card' : 'cards'}${view.hidden ? ` · ${view.hidden} hidden` : ''} · the deck is empty`),
        opponentRow,
        candidates,
        table,
        warning ? h('p', { class: 'puzzle-warning', role: 'alert' }, warning) : null,
        h('p', { class: `puzzle-message${finished ? ' puzzle-solved' : ''}`, 'aria-live': 'polite' },
          session ? message || goal() : message || 'Shuffling the cards…'),
        buttons,
        hand,
      ].filter(Boolean)); // replaceChildren would show a null as the text "null"
    }

    // while playing, the board fills the screen: no tab heading (the tab bar says Puzzles), scrolled to the top
    root.replaceChildren(box);
    draw();
    box.scrollIntoView({ block: 'start' });
  }

  load();
  return root;
}
