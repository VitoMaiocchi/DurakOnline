// The game review of the replay screen: how accurate every player was, a meter and a graph of
// every player's Durak chance, a coach card that explains the move on screen (Great move ... Blunder,
// with the better move), and the list of all moves with their ratings.
//
// Wide screens show it as a column next to the table. Phones show the meter, the graph and the coach
// card under the move text; the accuracy, the counts and the move list open as a sheet ("Review").
//
// The numbers come from analysis-worker.js (see analysis.js for the method). A finished analysis
// is kept in this browser (localStorage), so a replay opens with it next time.

import { h, svg } from './dom.js';
import { SLOT_COUNT } from './protocol.js';
import { ANALYSIS_VERSION, accuracyOf, drawLuck, luckScores } from './analysis.js';

const CACHE_PREFIX = 'durak.analysis.';
const CACHE_INDEX = 'durak.analysisIndex';
const CACHE_MAX = 15;
const GRAPH_ROLLOUTS = 200;
const RATE_ROLLOUTS = 200;
const LUCK_ROLLOUTS = 2000; // a draw moves the chances by a few points: more games, so the noise does not add up
const MAX_WORKERS = 6;

// categorical colours in a fixed order, one per seat (validated palette, light surface)
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

// the grades, best first: icon and name
const GRADE_INFO = {
  brilliant: { mark: '!!', label: 'Brilliant move' },
  great: { mark: '!', label: 'Great move' },
  best: { mark: '★', label: 'Best move' },
  good: { mark: '✓', label: 'Good move' },
  inaccuracy: { mark: '?!', label: 'Inaccuracy' },
  mistake: { mark: '?', label: 'Mistake' },
  blunder: { mark: '??', label: 'Blunder' },
  forced: { mark: '□', label: 'Forced' },
};
const GRADE_ORDER = ['brilliant', 'great', 'best', 'good', 'inaccuracy', 'mistake', 'blunder', 'forced'];
const KEY_MOMENT = new Set(['inaccuracy', 'mistake', 'blunder']);
const pct = (x) => `${Math.round(x * 100)}%`;
const signed = (points) => { const n = Math.round(points); return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0'; };

const icon = (grade, extra = '') => h('span', { class: `grade-icon grade-${grade}${extra}`, 'aria-hidden': 'true' }, GRADE_INFO[grade].mark);

/** The grade of a move as a badge for the table (on the card that was played, or on the seat), with its name for screen readers. */
export function gradeBadge(grade, extra = '') {
  const info = GRADE_INFO[grade];
  if (!info) return null;
  return h('span', { class: `grade-icon grade-badge grade-${grade}${extra}`, role: 'img', 'aria-label': info.label, title: info.label }, info.mark);
}

/////////////////////////
// cache
/////////////////////////

function loadCached(id) {
  try {
    const data = JSON.parse(localStorage.getItem(CACHE_PREFIX + id) ?? 'null');
    if (!data || data.v !== ANALYSIS_VERSION || !Array.isArray(data.chances) || !Array.isArray(data.ratings) || !Array.isArray(data.draws)) return null;
    return data;
  } catch {
    return null;
  }
}

// luck: the luck scores of the game (luckScores), kept with it for statistics
function storeCached(id, chances, ratings, draws, luck) {
  try {
    const index = JSON.parse(localStorage.getItem(CACHE_INDEX) ?? '[]').filter((x) => x !== id);
    index.unshift(id);
    for (const old of index.splice(CACHE_MAX)) localStorage.removeItem(CACHE_PREFIX + old);
    const round = (x) => Math.round(x * 1000) / 1000;
    const slim = chances.map((c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, round(v)])));
    const slimChances = (c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, round(v)]));
    const slimDraws = draws.map((d) => (d ? { expected: slimChances(d.expected), actual: slimChances(d.actual) } : null));
    localStorage.setItem(CACHE_PREFIX + id, JSON.stringify({ v: ANALYSIS_VERSION, chances: slim, ratings, draws: slimDraws, luck }));
    localStorage.setItem(CACHE_INDEX, JSON.stringify(index));
  } catch { /* storage full or blocked: the analysis is just not kept */ }
}

/////////////////////////
// the panel
/////////////////////////

/**
 * ctx: { replay, ids (seating order), nameOf(id), short(card), onSeek(step), onView(id) }
 * Returns { el, done, start(), update(step, viewing), destroy() }
 */
export function analysisPanel(ctx) {
  const { replay, ids, nameOf, short } = ctx;
  const last = replay.steps.length - 1;
  const colorOf = new Map(ids.map((id, i) => [id, SERIES[i % SERIES.length]]));
  // CSP: no inline style attributes, colours go through the CSSOM
  const tint = (el, id) => { el.style.setProperty('--player', colorOf.get(id)); return el; };

  let chances = []; // per step: { [id]: chance }
  let ratings = []; // per step: rating or null
  let draws = [];   // per step: the luck of the deal (0) or of the cards drawn, { expected, actual } or null
  let status = 'idle'; // idle | running | done | error
  let errorText = '';
  let workers = [];
  let finished = 0; // results received
  let progressTotal = 1;
  let step = 0;
  let viewing = ids[0];
  let hoverStep = -1;
  let sheetOpen = false;

  const cached = replay.id ? loadCached(replay.id) : null;
  if (cached) {
    chances = cached.chances;
    ratings = cached.ratings;
    draws = cached.draws;
    status = 'done';
  }

  const el = h('section', { class: 'analysis', 'aria-label': 'Game review' });
  const plot = h('div', { class: 'analysis-plot' });
  const resize = new ResizeObserver(() => drawGraph());
  resize.observe(plot);

  // the work is split over several workers (one per core, a few at most): the page hands out one
  // step at a time to whichever worker is free. The graph comes first, then the move ratings.
  function start() {
    if (status === 'running' || status === 'done' || !replay.id) return;
    status = 'running';
    chances = [];
    ratings = [];
    draws = [];
    finished = 0;
    // the luck: the deal, and every step in which cards were drawn from the deck (not the last one,
    // that is the result)
    const drawSteps = [0];
    for (let n = 1; n < last; n++) if (replay.steps[n].deck < replay.steps[n - 1].deck) drawSteps.push(n);
    const queue = [
      ...Array.from({ length: last + 1 }, (_, n) => ({ type: 'chance', step: n })),
      ...Array.from({ length: last }, (_, n) => ({ type: 'rating', step: n + 1 })),
      ...drawSteps.map((n) => ({ type: 'draw', step: n })),
    ];
    const total = queue.length;
    const count = Math.max(1, Math.min((navigator.hardwareConcurrency || 2) - 1, MAX_WORKERS));
    const fail = (message) => {
      if (status !== 'running') return;
      status = 'error';
      errorText = message;
      stopWorkers();
      draw();
    };
    const next = (worker) => {
      const task = queue.shift();
      if (task) worker.postMessage(task);
    };
    for (let i = 0; i < count; i++) {
      const worker = new Worker(new URL('./analysis-worker.js', import.meta.url), { type: 'module' });
      workers.push(worker);
      worker.onmessage = ({ data }) => {
        if (status !== 'running') return;
        if (data.type === 'error') { fail(data.message); return; }
        if (data.type === 'chance') { chances[data.step] = data.chances; finished++; }
        else if (data.type === 'rating') { ratings[data.step] = data.rating; finished++; }
        else if (data.type === 'draw') { draws[data.step] = data.draw; finished++; }
        if (finished === total) {
          status = 'done';
          storeCached(replay.id, chances, ratings, draws, luckScores(draws, ids));
          stopWorkers();
        } else {
          next(worker);
        }
        scheduleDraw();
      };
      worker.onerror = () => fail('the analysis could not run in this browser');
      worker.postMessage({ type: 'init', id: replay.id, graphRollouts: GRAPH_ROLLOUTS, rateRollouts: RATE_ROLLOUTS, luckRollouts: LUCK_ROLLOUTS });
    }
    progressTotal = total;
    draw();
  }

  let drawPending = false;
  function scheduleDraw() {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(() => { drawPending = false; draw(); });
  }

  function stopWorkers() {
    for (const worker of workers) worker.terminate();
    workers = [];
  }

  /////////////////////////
  // moves in words
  /////////////////////////

  // what a move does, as advice ("beat 7♠ with 9♠")
  function moveWords(move, prev, player) {
    if (move.type === 'ok') return 'press Done';
    if (move.type === 'pick_up') return 'pick up';
    if (move.type === 'pass_on') return 'reflect (show the trump)';
    if (move.type !== 'play') return move.type;
    const cards = move.cards.map(short).join(' ');
    const defender = prev.roles.get(player) === 1;
    const attacked = prev.middle[move.slot % SLOT_COUNT];
    if (defender && attacked >= 0) return `beat ${short(attacked)} with ${cards}`;
    if (defender) return `pass the attack on with ${cards}`;
    return prev.middle.some((c) => c >= 0) ? `throw in ${cards}` : `attack with ${cards}`;
  }

  // A bait, told from what happened next in the round:
  // - a trump bait: an attack that a defender could only beat with a high trump (J or higher), so
  //   that trump is gone from the game
  // - collecting: the defender beat with a much stronger card than needed, others threw in cards of
  //   that rank, and the defender picked them all up (a gamble that can pay off early in the game)
  const rankOf = (card) => card % 13;
  const isTrump = (card) => Math.floor(card / 13) === replay.trumpSuit;
  function baitNote(i) {
    const s = replay.steps[i];
    const prev = replay.steps[i - 1];
    if (s.move.type !== 'play' || !prev || s.move.cards.length !== 1) return null;
    const card = s.move.cards[0];
    const slot = s.move.slot % SLOT_COUNT;
    const defending = prev.roles.get(s.by) === 1 && prev.middle[slot] >= 0;
    // the steps of the same round (until the table is cleared)
    const round = [];
    for (let t = i + 1; t < replay.steps.length && replay.steps[t].middle.some((c) => c >= 0); t++) round.push(t);
    if (!defending) {
      const beaten = round.map((t) => replay.steps[t]).find((x) => x.middle[slot] === card && x.middle[slot + SLOT_COUNT] >= 0);
      const by = beaten?.middle[slot + SLOT_COUNT];
      if (by === undefined || isTrump(card) || !isTrump(by) || rankOf(by) < 9) return null;
      return `Bait: ${nameOf(beaten.by)} had to burn ${short(by)} on it.`;
    }
    const attack = prev.middle[slot];
    const muchStronger = (isTrump(card) && !isTrump(attack)) || rankOf(card) - rankOf(attack) >= 5;
    const pickUp = round.find((t) => replay.steps[t].by === s.by && replay.steps[t].move.type === 'pick_up');
    if (!muchStronger || pickUp === undefined) return null;
    const last = replay.steps[round[round.length - 1]];
    const collected = last.middle.filter((c) => c >= 0 && c !== card && rankOf(c) === rankOf(card));
    if (!collected.length) return null;
    return `Bait: beat with ${short(card)}, then picked up ${collected.map(short).join(' ')} thrown in on it.`;
  }

  // what a recorded move did, short, for the move list ("beats 7♠ with 9♠")
  function moveShort(i) {
    const s = replay.steps[i];
    const prev = replay.steps[i - 1];
    switch (s.move.type) {
      case 'deal': return 'cards dealt';
      case 'ok': return 'Done';
      case 'pick_up': return 'picks up';
      case 'pass_on': return 'reflects';
      case 'leave': return 'left the game';
      case 'forfeit': return 'forfeits';
      case 'play': {
        return moveWords(s.move, prev, s.by).replace(/^(beat|attack|throw) /, '$1s ').replace(/^pass /, 'passes ');
      }
      default: return s.move.type;
    }
  }

  // the round every step belongs to: a new round starts with an attack on an empty table
  const roundOf = [0];
  for (let i = 1; i <= last; i++) {
    const prev = replay.steps[i - 1];
    const s = replay.steps[i];
    const opens = s.move.type === 'play' && !prev.middle.some((c) => c >= 0);
    roundOf.push(roundOf[i - 1] + (opens ? 1 : 0));
  }

  /////////////////////////
  // numbers
  /////////////////////////

  const ratingOf = (s) => ratings[s] ?? null;

  function counts(id) {
    const c = Object.fromEntries(GRADE_ORDER.map((g) => [g, 0]));
    for (const r of ratings) if (r && r.player === id && c[r.grade] !== undefined) c[r.grade]++;
    return c;
  }

  // the average accuracy of the moves that had a choice
  function accuracy(id) {
    let sum = 0;
    let n = 0;
    for (const r of ratings) {
      if (!r || r.player !== id || r.grade === 'forced') continue;
      sum += accuracyOf(r.loss);
      n++;
    }
    return n ? sum / n : null;
  }

  // the moves worth a look: inaccuracies, mistakes and blunders
  const keyMoments = () => ratings.flatMap((r, s) => (r && KEY_MOMENT.has(r.grade) ? [s] : []));

  /////////////////////////
  // parts
  /////////////////////////

  // the accuracy of every player; pick one to follow their moves
  const players = h('div', { class: 'review-players' });
  function drawPlayers() {
    const luck = status === 'done' ? luckScores(draws, ids) : null;
    players.replaceChildren(...ids.map((id) => {
      const a = status === 'done' ? accuracy(id) : null;
      const l = luck?.[id];
      return tint(h('button', {
        type: 'button', class: `review-player${id === viewing ? ' review-player-viewing' : ''}`,
        'aria-pressed': id === viewing ? 'true' : 'false', title: `Show the hand of ${nameOf(id)}`,
        onclick: () => ctx.onView?.(id),
      },
      h('span', { class: 'review-player-name' }, nameOf(id)),
      h('span', { class: 'review-accuracy' }, a === null ? '…' : a.toFixed(1)),
      h('span', { class: 'review-player-sub' }, id === replay.durak ? 'Durak' : 'accuracy'),
      l ? h('span', {
        class: 'review-luck', title: `Luck: the cards lowered ${nameOf(id)}'s Durak chance by ${signed(l.total)} points `
          + `(the deal ${signed(l.deal)}, the draws ${signed(l.draws)}). Negative: unlucky.`,
      }, `luck ${signed(l.total)}`) : null), id);
    }));
  }

  // the Durak chance of every player right now, as one bar (the parts add up to 100%)
  const meter = h('div', { class: 'review-meter', role: 'img' });
  const legend = h('div', { class: 'analysis-legend' });
  function drawMeter() {
    const shown = hoverStep >= 0 ? hoverStep : step;
    const c = chances[shown];
    const total = c ? ids.reduce((sum, id) => sum + (c[id] ?? 0), 0) : 0;
    meter.setAttribute('aria-label', c ? `Durak chance: ${ids.map((id) => `${nameOf(id)} ${pct(c[id] ?? 0)}`).join(', ')}` : 'Durak chance: not known yet');
    meter.replaceChildren(...(c && total > 0 ? ids.filter((id) => (c[id] ?? 0) > 0).map((id) => {
      const part = tint(h('span', { class: 'review-meter-part' }), id);
      part.style.flexGrow = String(c[id]);
      return part;
    }) : [h('span', { class: 'review-meter-empty' })]));
    legend.replaceChildren(
      h('span', { class: 'analysis-legend-title' }, hoverStep >= 0 ? `Durak chance after move ${hoverStep}` : 'Durak chance'),
      ...ids.map((id) => tint(h('span', { class: `analysis-key${id === viewing ? ' analysis-key-viewing' : ''}` },
        h('span', { class: 'analysis-swatch' }),
        h('span', { class: 'analysis-name' }, nameOf(id)),
        h('b', {}, c ? pct(c[id] ?? 0) : '…')), id)));
  }

  function drawGraph() {
    const width = plot.clientWidth;
    if (!width) return;
    const height = plot.clientHeight || 96;
    const padL = 34;
    const padR = 8;
    const padT = 6;
    const padB = 6;
    const x = (s) => padL + (last ? (s / last) * (width - padL - padR) : 0);
    const y = (v) => padT + (1 - v) * (height - padT - padB);
    const known = chances.length;

    const grid = [0, 0.5, 1].map((v) => [
      svg('line', { class: 'analysis-grid', x1: padL, x2: width - padR, y1: y(v), y2: y(v) }),
      svg('text', { class: 'analysis-tick', x: padL - 6, y: y(v), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, pct(v)),
    ]);
    // the player looked at is drawn last (on top) and a little stronger
    const order = [...ids.filter((id) => id !== viewing), viewing];
    const lines = order.map((id) => {
      const points = [];
      for (let s = 0; s < known; s++) if (chances[s]) points.push(`${x(s).toFixed(1)},${y(chances[s][id] ?? 0).toFixed(1)}`);
      return svg('polyline', { class: `analysis-line${id === viewing ? ' analysis-line-viewing' : ''}`, points: points.join(' '), stroke: colorOf.get(id) });
    });
    // inaccuracies, mistakes and blunders: a marker on the line of the player who made them
    const marks = [];
    ratings.forEach((r, s) => {
      if (!r || !KEY_MOMENT.has(r.grade) || !chances[s]) return;
      marks.push(svg('circle', {
        class: `analysis-mark analysis-mark-${r.grade}`, cx: x(s), cy: y(chances[s][r.player] ?? 0),
        r: r.grade === 'blunder' ? 5 : r.grade === 'mistake' ? 4 : 3,
      }));
    });
    const shown = hoverStep >= 0 ? hoverStep : step;
    const cursor = svg('line', { class: 'analysis-cursor', x1: x(step), x2: x(step), y1: padT, y2: height - padB });
    const hover = hoverStep >= 0 && hoverStep !== step
      ? svg('line', { class: 'analysis-hover', x1: x(hoverStep), x2: x(hoverStep), y1: padT, y2: height - padB }) : null;
    const dots = chances[shown] ? ids.map((id) => svg('circle', {
      class: 'analysis-dot', cx: x(shown), cy: y(chances[shown][id] ?? 0), r: 4, fill: colorOf.get(id),
    })) : [];

    const stepAt = (event) => {
      const box = plot.getBoundingClientRect();
      const s = Math.round(((event.clientX - box.left - padL) / (width - padL - padR)) * last);
      return Math.max(0, Math.min(last, s));
    };
    const chart = svg('svg', { width, height, role: 'img', 'aria-label': 'Durak chance of every player after every move' },
      grid.flat(), lines, marks, hover, cursor, dots);
    chart.addEventListener('pointermove', (event) => { hoverStep = stepAt(event); drawGraph(); drawMeter(); });
    chart.addEventListener('pointerleave', () => { hoverStep = -1; drawGraph(); drawMeter(); });
    chart.addEventListener('click', (event) => { hoverStep = -1; ctx.onSeek(stepAt(event)); });
    plot.replaceChildren(chart);
  }

  // the coach: what the move on screen was worth, and what would have been better
  const coach = h('div', { class: 'review-coach', 'aria-live': 'polite' });
  function drawCoach() {
    const r = ratingOf(step);
    const prev = replay.steps[step - 1];
    const moments = keyMoments();
    const before = moments.filter((s) => s < step).pop();
    const after = moments.find((s) => s > step);
    const nav = status === 'done' ? h('div', { class: 'review-nav' },
      moments.length ? h('button', {
        type: 'button', class: 'btn btn-ghost btn-small', disabled: before === undefined,
        title: 'The previous inaccuracy, mistake or blunder', onclick: () => ctx.onSeek(before),
      }, '◀ Key moment') : null,
      sheetButton,
      moments.length ? h('button', {
        type: 'button', class: 'btn btn-ghost btn-small', disabled: after === undefined,
        title: 'The next inaccuracy, mistake or blunder', onclick: () => ctx.onSeek(after),
      }, 'Key moment ▶') : null) : null;

    let body;
    if (status === 'running' && step > 0 && ratings[step] === undefined) {
      body = [h('p', { class: 'review-coach-text muted' }, 'Rating the moves…')];
    } else if (!r || !prev) {
      body = [h('p', { class: 'review-coach-text muted' }, step === 0
        ? 'The cards are dealt. Step through the game, or jump to a key moment.'
        : 'Nothing to rate here.')];
    } else {
      const info = GRADE_INFO[r.grade];
      // the rating only knows what the player could see, the graph knows every hand: their numbers
      // are not compared with each other
      const change = r.chance !== null && r.chance !== undefined
        ? h('p', { class: 'review-coach-chance' }, `Durak chance after this move, from what ${nameOf(r.player)} could see: `, h('b', {}, pct(r.chance))) : null;
      // within the noise of the estimate (Best move) another move is not called better
      const better = r.best && !['best', 'great', 'brilliant'].includes(r.grade)
        ? h('p', { class: 'review-coach-better' }, icon('best', ' grade-icon-small'), ` Best was to ${moveWords(r.best, prev, r.player)} (${pct(r.bestChance)}).`)
        : null;
      // the card weights (card-weights.js): the hand with the weight of every card, and the move
      // that would have kept the strongest hand when that was another one
      const weights = r.hand?.length
        ? h('p', { class: 'review-coach-weights' }, 'Card weights: ',
          ...r.hand.flatMap(([card, weight], i) => [i ? ' · ' : '', h('b', {}, short(card)), ` ${pct(weight)}`]))
        : null;
      const kept = r.valueBest
        ? h('p', { class: 'review-coach-weights' }, `The card weights favoured: ${moveWords(r.valueBest, prev, r.player)} (keeps a stronger hand).`)
        : null;
      body = [
        h('div', { class: 'review-coach-head' },
          icon(r.grade, ' grade-icon-large'),
          h('p', { class: 'review-coach-title' }, h('b', {}, info.label), ' ', h('span', {}, `${nameOf(r.player)} ${moveShort(step)}`))),
        change, better, weights, kept,
      ];
      const bait = baitNote(step);
      if (bait) body.push(h('p', { class: 'review-coach-weights review-coach-bait' }, bait));
    }
    // the luck of the deal or of the cards drawn in this step, for every player
    const draw = status === 'done' ? draws[step] : null;
    if (draw) {
      const points = drawLuck(draw, ids);
      body.push(h('p', { class: 'review-coach-weights review-coach-luck' }, step === 0 ? 'Luck of the deal: ' : 'Luck of the draw: ',
        ...ids.flatMap((id, i) => [i ? ' · ' : '', `${nameOf(id)} `, h('b', {}, signed(points[id]))])));
    }
    coach.replaceChildren(...[...body, nav].filter(Boolean));
  }

  // all moves, by round, with their ratings; the one on screen is marked
  const moveList = h('ol', { class: 'review-moves', 'aria-label': 'Moves' });
  let listBuiltFor = -1;
  let rows = [];
  function drawMoves() {
    const version = status === 'done' ? Infinity : finished;
    if (listBuiltFor !== version) {
      listBuiltFor = version;
      rows = [];
      const items = [];
      for (let i = 1; i <= last; i++) {
        if (roundOf[i] !== roundOf[i - 1]) items.push(h('li', { class: 'review-round', 'aria-hidden': 'true' }, `Round ${roundOf[i]}`));
        const s = replay.steps[i];
        const r = ratingOf(i);
        const row = h('li', {},
          h('button', { type: 'button', class: 'review-move', onclick: () => ctx.onSeek(i) },
            h('span', { class: 'review-move-n' }, String(i)),
            tint(h('span', { class: 'review-move-dot', 'aria-hidden': 'true' }), s.by),
            h('span', { class: 'review-move-who' }, nameOf(s.by)),
            h('span', { class: 'review-move-what' }, moveShort(i)),
            r ? icon(r.grade, ' grade-icon-small') : h('span', { class: 'grade-icon-space' }),
            r ? h('span', { class: 'sr-only' }, GRADE_INFO[r.grade].label) : null));
        rows[i] = row;
        items.push(row);
      }
      moveList.replaceChildren(...items);
    }
    rows.forEach((row, i) => row?.classList.toggle('review-move-current', i === step));
    // the move on screen in the middle of the list (only the list scrolls, never the page)
    const row = rows[step];
    if (row && moveList.clientHeight) {
      const top = row.offsetTop; // the list is positioned, so this is the row's place in it
      moveList.scrollTop = top - (moveList.clientHeight - row.offsetHeight) / 2; // in the middle: the next moves show too
    }
  }

  // how many moves of each grade every player made
  const table = h('div', { class: 'review-counts' });
  function drawCounts() {
    if (status !== 'done') { table.replaceChildren(); return; }
    const all = new Map(ids.map((id) => [id, counts(id)]));
    table.replaceChildren(h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, h('span', { class: 'sr-only' }, 'Grade')),
        ...ids.map((id) => tint(h('th', { class: id === viewing ? 'review-counts-viewing' : '' }, nameOf(id)), id)))),
      h('tbody', {}, GRADE_ORDER.map((g) => h('tr', {},
        h('th', { scope: 'row' }, icon(g, ' grade-icon-small'), ` ${GRADE_INFO[g].label}`),
        ...ids.map((id) => h('td', { class: `${id === viewing ? 'review-counts-viewing' : ''}${all.get(id)[g] ? '' : ' review-zero'}` },
          String(all.get(id)[g]))))))));
  }

  /////////////////////////
  // the whole panel
  /////////////////////////

  const sheetButton = h('button', { type: 'button', class: 'btn btn-secondary btn-small review-open', onclick: () => { sheetOpen = true; draw(); } }, 'Review');
  const more = h('div', { class: 'review-more' });

  function draw() {
    if (status === 'idle') {
      el.replaceChildren(
        h('h2', { class: 'review-title' }, 'Game review'),
        h('p', { class: 'small' }, 'How accurate every player was, the Durak chance after every move, and a rating of every move. '
          + 'The graph sees all hands but not the deck. A move is rated only by what its player could see: their own hand and the cards everybody saw. '
          + 'Each position is played out a few hundred times with simple bots, and every card is weighed by how strong it is right now '
          + '(which cards are still in play, which of its rank are gone), so the numbers are estimates. '
          + 'Luck is counted apart: how much the deal and the cards drawn from the deck raised or lowered each Durak chance.'),
        h('button', { type: 'button', class: 'btn btn-primary btn-small', onclick: start }, 'Analyse this game'));
      return;
    }
    if (status === 'error') {
      el.replaceChildren(h('p', { class: 'small' }, `The analysis failed: ${errorText}.`));
      return;
    }
    const progress = status === 'running'
      ? h('p', { class: 'analysis-progress muted small', role: 'status' }, `Analysing… ${Math.round((finished / progressTotal) * 100)}%`)
      : null;
    more.classList.toggle('review-sheet-open', sheetOpen);
    more.replaceChildren(...[
      h('div', { class: 'review-sheet-head' },
        h('h2', { class: 'review-title' }, 'Game review'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-small review-close', onclick: () => { sheetOpen = false; draw(); } }, 'Close')),
      players,
      moveList,
      table,
    ]);
    el.replaceChildren(...[
      h('div', { class: `review-top${progress ? ' review-top-busy' : ''}` }, h('h2', { class: 'review-title review-title-wide' }, 'Game review'), progress),
      meter, legend, plot, coach, more,
    ].filter(Boolean));
    drawPlayers();
    drawMeter();
    drawGraph();
    drawCoach();
    drawMoves();
    drawCounts();
  }

  return {
    el,
    get done() { return status === 'done'; },
    /** The rating of the move of a step (undefined while it is not known yet, null if there is none). */
    ratingAt: (s) => ratings[s],
    start,
    update(newStep, newViewing) {
      step = newStep;
      viewing = newViewing;
      draw();
    },
    destroy() {
      stopWorkers();
      resize.disconnect();
    },
  };
}
