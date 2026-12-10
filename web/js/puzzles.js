// The Puzzles tab: endgames to win, like the puzzles of a chess site.
//
// Two players are left and the deck is empty, so every card can be counted: both hands are open.
// You have to get rid of your cards before your opponent does, whatever they do. The puzzles come
// from web/puzzles/bank.json (tools/make-puzzles.mjs); a worker solves the puzzle you open
// (puzzle-worker.js), then every move you make is checked: a move that lets the opponent get away
// is taken back and you try again. The opponent always defends as long as it can.
//
// Every solved puzzle gives XP (more for harder ones, twice for the daily puzzle, half after a
// mistake or a hint). The XP moves you along a road of stages where you also see your friends.
// XP is kept in Durak Ranked (puzzle_solves, see its migration 202612100001_puzzle_xp.sql), read
// and written with the player's own sign-in. Guests can play, but get no XP.
//
// Names from Durak Ranked are inserted as text only (h()).

import { h } from './dom.js';
import { rankedRequest, currentUserId } from './accounts.js';
import { loadFriends } from './tabs.js';
import { cardImage, cardLabel, cardSuit, cardRank, suitLabel, trumpImage, SLOT_COUNT } from './protocol.js';
import { DEFENDER, EMPTY, PHASE_OPEN } from './engine.js';
import { Solver, startPosition, toMove, moveOptions, ME, OPPONENT } from './puzzles-engine.js';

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
const DAILY_LEVEL = [5, 1, 2, 2, 3, 3, 4]; // Sunday .. Saturday: harder towards the weekend
const OPPONENT_DELAY_MS = 650;

export const stageOf = (xp) => {
  let i = 0;
  while (i + 1 < STAGES.length && xp >= STAGES[i + 1].xp) i++;
  return i;
};
// the level that fits a stage: two stages per level, Master from stage 10 on
const levelFor = (stage) => Math.min(5, 1 + Math.floor(stage / 2));

const errorText = (error) => (error instanceof Error ? error.message : 'Something went wrong.');
const rpc = (name, args) => rankedRequest(`rpc/${name}`, args);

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

// the daily puzzle: the same for everyone on the same day
function dailyPuzzle(bank, day) {
  const level = DAILY_LEVEL[new Date(`${day}T12:00:00`).getDay()];
  const pool = bank.puzzles.filter((p) => p.level === level);
  let hash = 2166136261;
  for (const ch of day) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  return { ...pool[hash % pool.length], id: `daily-${day}`, daily: true };
}

const xpFor = (puzzle) => LEVEL_XP[puzzle.level] * (puzzle.daily ? 2 : 1);

// the solves of this page session, for guests and when Durak Ranked can not be reached
const sessionSolves = new Map(); // id -> xp

/////////////////////////
// the tab
/////////////////////////

export function puzzlesTab(ctx) {
  const signedIn = !!ctx.signedIn && !!currentUserId();
  const root = h('section', { class: 'tab-page puzzles' });
  const me = { xp: 0, solved: new Map() }; // puzzle id -> xp
  let friends = []; // [{ id, name, xp }]
  let saving = signedIn; // false once Durak Ranked failed: XP only for this session
  let bank = null;
  let level = null; // the level picked for training (null: the one of your stage)
  let loadError = '';

  const head = () => h('header', { class: 'tab-head' },
    h('h2', {}, 'Puzzles'),
    h('p', { class: 'muted small' }, 'The last cards of a game, both hands open. Get rid of your cards before your opponent does, whatever they play.'));

  async function load() {
    root.replaceChildren(head(), h('p', { class: 'empty-note muted' }, 'Loading…'));
    try {
      bank = await loadBank();
    } catch (error) {
      root.replaceChildren(head(), h('p', { class: 'empty-note muted', role: 'alert' }, errorText(error)));
      return;
    }
    if (signedIn) {
      try {
        const [solves, list] = await Promise.all([rpc('my_puzzle_solves', {}), loadFriends()]);
        for (const s of solves ?? []) me.solved.set(s.puzzle_id, Number(s.xp));
        const ids = [currentUserId(), ...list.map((f) => f.id)];
        const rows = await rpc('puzzle_progress', { p_users: ids }) ?? [];
        const xpOf = new Map(rows.map((r) => [r.user_id, Number(r.xp)]));
        friends = list.map((f) => ({ ...f, xp: xpOf.get(f.id) ?? 0 }));
      } catch (error) {
        saving = false;
        loadError = errorText(error);
      }
    }
    for (const [id, xp] of sessionSolves) if (!me.solved.has(id)) me.solved.set(id, xp);
    me.xp = [...me.solved.values()].reduce((a, b) => a + b, 0);
    showHome();
  }

  /////////////////////////
  // home: the road, the daily puzzle, training
  /////////////////////////

  function showHome() {
    const stage = stageOf(me.xp);
    const next = STAGES[stage + 1];
    const daily = dailyPuzzle(bank, localDay());
    const picked = level ?? levelFor(stage);
    const levelPuzzles = bank.puzzles.filter((p) => p.level === picked);
    const solvedHere = levelPuzzles.filter((p) => me.solved.has(p.id)).length;

    const notes = [];
    if (!signedIn) notes.push('Sign in with Durak Ranked to earn XP and see your friends on the road.');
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
            next ? ` · ${(next.xp - me.xp).toLocaleString()} XP to ${next.name}` : ' · the end of the road!'))),
      next ? h('div', {
        class: 'puzzle-bar', role: 'progressbar', 'aria-label': `XP to ${next.name}`,
        'aria-valuemin': STAGES[stage].xp, 'aria-valuemax': next.xp, 'aria-valuenow': me.xp,
      }, filled) : null);

    const dailyDone = me.solved.has(daily.id);
    const dailyCard = h('div', { class: 'puzzle-card' },
      h('div', {},
        h('strong', {}, 'Daily puzzle'),
        h('div', { class: 'muted small' },
          `${bank.levels[daily.level - 1]} · ${dailyDone ? `solved, +${me.solved.get(daily.id)} XP` : `+${xpFor(daily)} XP`} · the same for everyone today`)),
      h('button', { type: 'button', class: `btn ${dailyDone ? 'btn-ghost' : 'btn-primary'}`, onclick: () => play(daily) },
        dailyDone ? 'Play again' : 'Play'));

    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Level' },
      bank.levels.map((name, i) => h('button', {
        type: 'button',
        class: 'chip',
        'aria-pressed': picked === i + 1 ? 'true' : 'false',
        onclick: () => { level = i + 1; showHome(); },
      }, name)));
    const nextPuzzle = levelPuzzles.find((p) => !me.solved.has(p.id));
    const training = h('div', { class: 'puzzle-card puzzle-training' },
      h('div', {},
        h('strong', {}, 'Training'),
        h('div', { class: 'muted small' },
          `${bank.levels[picked - 1]}: ${solvedHere} of ${levelPuzzles.length} solved · +${LEVEL_XP[picked]} XP each`,
          level === null ? ' · fits your stage' : '')),
      chips,
      h('button', {
        type: 'button',
        class: 'btn btn-primary',
        onclick: () => play(nextPuzzle ?? levelPuzzles[Math.floor(Math.random() * levelPuzzles.length)]),
      }, nextPuzzle ? 'Next puzzle' : 'All solved: play one again (no XP)'));

    root.replaceChildren(head(),
      ...notes.map((text) => h('p', { class: 'muted small puzzle-note' }, text)),
      progress, dailyCard, training, road(stage));
  }

  // the stages from the top down, with you and your friends where you are
  function road(myStage) {
    const people = [{ name: 'You', xp: me.xp, mine: true }, ...friends];
    const at = new Map();
    for (const p of people) {
      const s = stageOf(p.xp);
      if (!at.has(s)) at.set(s, []);
      at.get(s).push(p);
    }
    const shown = Math.min(STAGES.length - 1, Math.max(myStage + 2, ...[...at.keys()]));
    const rows = [];
    for (let s = shown; s >= 0; s--) {
      const here = (at.get(s) ?? []).sort((a, b) => b.xp - a.xp);
      rows.push(h('li', { class: `road-stage${s === myStage ? ' road-mine' : ''}${s > myStage ? ' road-ahead' : ''}` },
        h('span', { class: 'road-dot', 'aria-hidden': 'true' }, String(s + 1)),
        h('div', { class: 'road-text' },
          h('strong', {}, STAGES[s].name),
          h('span', { class: 'muted small' }, ` ${STAGES[s].xp.toLocaleString()} XP`)),
        h('div', { class: 'road-people' }, here.map((p) => h('span', {
          class: `road-person${p.mine ? ' road-me' : ''}`,
          title: `${p.name}: ${p.xp.toLocaleString()} XP`,
        }, p.name)))));
    }
    const ranking = friends.length
      ? h('ol', { class: 'puzzle-friends' }, [...people].sort((a, b) => b.xp - a.xp).map((p) => h('li', { class: p.mine ? 'mine' : '' },
        h('span', {}, p.name),
        h('span', { class: 'muted small' }, `${STAGES[stageOf(p.xp)].name} · ${p.xp.toLocaleString()} XP`))))
      : h('p', { class: 'muted small' }, signedIn ? 'Add friends in the Friends tab to see them on the road.' : '');
    return h('section', { class: 'puzzle-road', 'aria-label': 'The road' },
      h('h3', {}, 'The road'),
      h('ol', { class: 'road' }, rows),
      ranking);
  }

  /////////////////////////
  // playing a puzzle
  /////////////////////////

  function play(puzzle) {
    const start = startPosition(puzzle);
    let game = start;
    let solver = null;
    let selected = null; // a card picked to play onto a spot of the table
    let message = '';
    let hintMove = null;
    let mistakes = 0;
    let hinted = false;
    let busy = true;
    let finished = false;
    const box = h('div', { class: 'puzzle-board-box' });
    const already = me.solved.has(puzzle.id);

    const worker = new Worker(new URL('./puzzle-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) { message = `This puzzle could not be solved: ${data.error}`; draw(); return; }
      solver = Solver.fromTable(data.table);
      busy = false;
      message = goal();
      draw();
    };
    worker.onerror = () => { worker.terminate(); message = 'This puzzle could not be solved.'; draw(); };
    worker.postMessage({ puzzle: { trump: puzzle.trump, me: puzzle.me, opponent: puzzle.opponent, attacker: puzzle.attacker, lead: puzzle.lead } });

    function goal() {
      const role = game.currentRoles().get(ME);
      return role === DEFENDER ? 'They attack. Defend, and get rid of all your cards first.' : 'You attack. Get rid of all your cards first.';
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

    function makeMove(option) {
      if (busy || finished) return;
      selected = null;
      hintMove = null;
      if (solver.value(option.game) <= 0) {
        mistakes++;
        message = `${describe(game, ME, option.move).replace(/\.$/, '')}? Then your opponent gets away. Try something else.`;
        draw();
        return;
      }
      const said = describe(game, ME, option.move);
      game = option.game;
      message = said;
      afterMove();
    }

    function afterMove() {
      if (game.result() !== undefined) { solved(); return; }
      if (toMove(game) !== OPPONENT) { draw(); return; }
      busy = true;
      draw();
      setTimeout(() => {
        if (!box.isConnected) return;
        const best = solver.rated(game)[0];
        message = describe(game, OPPONENT, best.move);
        game = best.game;
        busy = false;
        afterMove();
      }, OPPONENT_DELAY_MS);
    }

    async function solved() {
      finished = true;
      const xp = already ? 0 : Math.max(1, Math.round(xpFor(puzzle) / (mistakes || hinted ? 2 : 1)));
      const how = mistakes ? ` after ${mistakes} ${mistakes === 1 ? 'mistake' : 'mistakes'}` : hinted ? ' with a hint' : ' at the first try';
      message = xp ? `Solved${how}! +${xp} XP` : `Solved${how}! (solved before: no XP)`;
      draw();
      if (!xp) return;
      sessionSolves.set(puzzle.id, xp);
      me.solved.set(puzzle.id, xp);
      me.xp += xp;
      const stageBefore = stageOf(me.xp - xp);
      if (saving) {
        try {
          const total = await rpc('record_puzzle_solve', { p_puzzle: puzzle.id, p_xp: xp });
          if (Number.isFinite(Number(total))) me.xp = Number(total);
        } catch (error) {
          ctx.toast?.(`Your XP could not be saved: ${errorText(error)}`);
        }
      }
      if (stageOf(me.xp) > stageBefore) ctx.toast?.(`New stage: ${STAGES[stageOf(me.xp)].name}!`);
      draw();
    }

    function nextAfter() {
      const pool = bank.puzzles.filter((p) => p.level === puzzle.level && !me.solved.has(p.id));
      return pool[0] ?? null;
    }

    function draw() {
      const mine = !busy && !finished && solver && toMove(game) === ME;
      const options = mine ? moveOptions(game, ME) : [];
      const phase = game.battle?.phase;
      const iDefend = game.currentRoles().get(ME) === DEFENDER && phase === PHASE_OPEN;
      const trump = game.cm.trump;
      const sorted = (cards) => [...cards].sort((a, b) =>
        (cardSuit(a) === trump) - (cardSuit(b) === trump) || cardSuit(a) - cardSuit(b) || cardRank(a) - cardRank(b));
      const glowCard = hintMove?.type === 'play' ? hintMove.cards[0] : null;

      const playsOf = (card) => options.filter((o) => o.move.type === 'play' && o.move.cards[0] === card);
      function pickCard(card) {
        const plays = playsOf(card);
        if (!plays.length) { message = 'That card can not be played now.'; selected = null; draw(); return; }
        if (plays.length === 1 && !iDefend) { makeMove(plays[0]); return; }
        if (plays.length === 1 && game.cm.middle.filter(([a, d]) => a !== EMPTY && d === EMPTY).length === 1) { makeMove(plays[0]); return; }
        selected = selected === card ? null : card;
        message = selected === null ? goal() : 'Now pick a card on the table to beat, or an empty spot to reflect.';
        draw();
      }
      function pickSlot(slot) {
        if (selected === null) return;
        const plays = playsOf(selected);
        const empty = game.cm.middle[slot][0] === EMPTY;
        const option = plays.find((o) => (empty ? game.cm.middle[o.move.slot][0] === EMPTY : o.move.slot === slot))
          ?? (iDefend ? null : plays[0]);
        if (!option) { message = empty ? 'You can not reflect with that card.' : 'That card does not beat this one.'; draw(); return; }
        makeMove(option);
      }

      const opponentCards = sorted(game.cm.hand(OPPONENT));
      const opponentRow = h('div', { class: 'puzzle-hand puzzle-opponent', 'aria-label': `Opponent's cards, open: ${opponentCards.map(cardLabel).join(', ') || 'none'}` },
        opponentCards.map((card) => h('img', { class: 'card-img', src: cardImage(card), alt: '', title: cardLabel(card) })));

      const slots = h('div', { class: `slots puzzle-slots${selected !== null ? ' slots-active' : ''}` },
        Array.from({ length: SLOT_COUNT }, (_, slot) => {
          const [bottom, top] = game.cm.middle[slot];
          return h('button', {
            type: 'button',
            class: `slot${bottom === EMPTY ? ' slot-empty' : ''}`,
            'aria-label': bottom === EMPTY ? `Empty spot ${slot + 1}` : `${cardLabel(bottom)}${top === EMPTY ? ', not beaten yet' : `, beaten by ${cardLabel(top)}`}`,
            onclick: () => pickSlot(slot),
          },
          bottom !== EMPTY ? h('img', { class: 'card-img', src: cardImage(bottom), alt: '' }) : null,
          top !== EMPTY ? h('img', { class: 'card-img card-top', src: cardImage(top), alt: '' }) : null);
        }));
      const table = h('section', { class: 'table puzzle-table', 'aria-label': 'Table' },
        h('div', { class: 'deck' },
          h('img', { class: 'card-img', src: trumpImage(trump), alt: `Trump: ${suitLabel(trump)}` }),
          h('p', { class: 'small' }, `Trump: ${suitLabel(trump)}`),
          h('p', { class: 'muted small' }, 'No cards left')),
        slots);

      const myCards = sorted(game.cm.hand(ME));
      const hand = h('div', { class: 'hand puzzle-hand-mine', role: 'group', 'aria-label': 'Your hand' },
        myCards.map((card) => h('button', {
          type: 'button',
          class: `hand-card${selected === card ? ' selected' : ''}${cardSuit(card) === trump ? ' is-trump' : ''}${glowCard === card ? ' coach-glow' : ''}`,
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
      const next = finished ? nextAfter() : null;
      const buttons = h('div', { class: 'actions puzzle-actions' },
        action('ok', 'Done', 'btn-primary'),
        action('pick_up', 'Pick up', 'btn-danger'),
        action('pass_on', 'Reflect (show trump)', 'btn-secondary'),
        mine ? h('button', {
          type: 'button',
          class: 'btn btn-ghost',
          onclick: () => {
            const best = solver.rated(game)[0];
            hintMove = best.move;
            hinted = true;
            message = best.move.type === 'play' ? 'Hint: play the glowing card.' : 'Hint: use the glowing button.';
            draw();
          },
        }, 'Hint') : null,
        !finished && (mistakes || game !== start) ? h('button', {
          type: 'button',
          class: 'btn btn-ghost',
          onclick: () => { game = start; selected = null; hintMove = null; message = goal(); draw(); },
        }, 'Start over') : null,
        finished && next ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => play(next) }, 'Next puzzle') : null,
        finished ? h('button', { type: 'button', class: `btn ${next ? 'btn-ghost' : 'btn-primary'}`, onclick: () => showHome() }, 'Back to the road') : null);

      const title = puzzle.daily ? `Daily puzzle · ${new Date(`${puzzle.id.slice(6)}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : `Puzzle ${puzzle.id}`;
      const reward = already ? 'solved' : `+${xpFor(puzzle)} XP`;
      box.replaceChildren(
        h('header', { class: 'puzzle-top' },
          h('button', { type: 'button', class: 'btn btn-ghost btn-small', onclick: () => showHome() }, '← Back'),
          h('strong', {}, title),
          h('span', { class: 'tag tag-ok' }, bank.levels[puzzle.level - 1]),
          h('span', { class: 'muted small' }, reward)),
        h('div', { class: 'puzzle-side muted small' }, `Opponent · ${opponentCards.length} ${opponentCards.length === 1 ? 'card' : 'cards'}`),
        opponentRow,
        table,
        h('p', { class: `puzzle-message${finished ? ' puzzle-solved' : ''}`, 'aria-live': 'polite' },
          solver ? message || goal() : message || 'Shuffling the cards…'),
        buttons,
        hand);
    }

    root.replaceChildren(head(), box);
    draw();
  }

  load();
  return root;
}
