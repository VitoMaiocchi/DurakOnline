// The analysis panel of the replay screen: a graph of every player's Durak chance over the game,
// and a rating of the move on screen (Best move ... Blunder) with the better move, if there was one.
//
// The numbers come from analysis-worker.js (see analysis.js for the method). A finished analysis
// is kept in this browser (localStorage), so a replay opens with it next time.

import { h, svg } from './dom.js';
import { SLOT_COUNT } from './protocol.js';
import { ANALYSIS_VERSION, GRADES } from './analysis.js';

const CACHE_PREFIX = 'durak.analysis.';
const CACHE_INDEX = 'durak.analysisIndex';
const CACHE_MAX = 15;
const GRAPH_ROLLOUTS = 200;
const RATE_ROLLOUTS = 200;
const MAX_WORKERS = 6;

// categorical colours in a fixed order, one per seat (validated palette, light surface)
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

const GRADE_MARK = { best: '★', good: '✓', inaccuracy: '?!', mistake: '?', blunder: '??' };
const pct = (x) => `${Math.round(x * 100)}%`;

/////////////////////////
// cache
/////////////////////////

function loadCached(id) {
  try {
    const data = JSON.parse(localStorage.getItem(CACHE_PREFIX + id) ?? 'null');
    if (!data || data.v !== ANALYSIS_VERSION || !Array.isArray(data.chances) || !Array.isArray(data.ratings)) return null;
    return data;
  } catch {
    return null;
  }
}

function storeCached(id, chances, ratings) {
  try {
    const index = JSON.parse(localStorage.getItem(CACHE_INDEX) ?? '[]').filter((x) => x !== id);
    index.unshift(id);
    for (const old of index.splice(CACHE_MAX)) localStorage.removeItem(CACHE_PREFIX + old);
    const round = (x) => Math.round(x * 1000) / 1000;
    const slim = chances.map((c) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, round(v)])));
    localStorage.setItem(CACHE_PREFIX + id, JSON.stringify({ v: ANALYSIS_VERSION, chances: slim, ratings }));
    localStorage.setItem(CACHE_INDEX, JSON.stringify(index));
  } catch { /* storage full or blocked: the analysis is just not kept */ }
}

/////////////////////////
// the panel
/////////////////////////

/**
 * ctx: { replay, ids (seating order), nameOf(id), short(card), onSeek(step) }
 * Returns { el, available, start(), update(step, viewing), destroy() }
 */
export function analysisPanel(ctx) {
  const { replay, ids, nameOf, short } = ctx;
  const last = replay.steps.length - 1;
  const colorOf = new Map(ids.map((id, i) => [id, SERIES[i % SERIES.length]]));

  let chances = []; // per step: { [id]: chance }
  let ratings = []; // per step: rating or null
  let status = 'idle'; // idle | running | done | error
  let errorText = '';
  let workers = [];
  let finished = 0; // results received
  let progressTotal = 1;
  let step = 0;
  let viewing = ids[0];
  let hoverStep = -1;

  const cached = replay.id ? loadCached(replay.id) : null;
  if (cached) {
    chances = cached.chances;
    ratings = cached.ratings;
    status = 'done';
  }

  const el = h('section', { class: 'analysis', 'aria-label': 'Analysis' });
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
    finished = 0;
    const queue = [
      ...Array.from({ length: last + 1 }, (_, n) => ({ type: 'chance', step: n })),
      ...Array.from({ length: last }, (_, n) => ({ type: 'rating', step: n + 1 })),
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
        if (finished === total) {
          status = 'done';
          storeCached(replay.id, chances, ratings);
          stopWorkers();
        } else {
          next(worker);
        }
        scheduleDraw();
      };
      worker.onerror = () => fail('the analysis could not run in this browser');
      worker.postMessage({ type: 'init', id: replay.id, graphRollouts: GRAPH_ROLLOUTS, rateRollouts: RATE_ROLLOUTS });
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

  // what a move does, in words (for the better move)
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

  const ratingOf = (s) => ratings[s] ?? null;

  // per player: how many moves of each grade
  function summary(id) {
    const counts = Object.fromEntries(GRADES.map((g) => [g.key, 0]));
    for (const r of ratings) if (r && r.player === id) counts[r.grade]++;
    return counts;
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
    const lines = ids.map((id) => {
      const points = [];
      for (let s = 0; s < known; s++) if (chances[s]) points.push(`${x(s).toFixed(1)},${y(chances[s][id] ?? 0).toFixed(1)}`);
      return svg('polyline', { class: 'analysis-line', points: points.join(' '), stroke: colorOf.get(id) });
    });
    // mistakes and blunders: a marker on the line of the player who made them
    const marks = [];
    ratings.forEach((r, s) => {
      if (!r || (r.grade !== 'mistake' && r.grade !== 'blunder') || !chances[s]) return;
      marks.push(svg('circle', {
        class: `analysis-mark analysis-mark-${r.grade}`, cx: x(s), cy: y(chances[s][r.player] ?? 0), r: r.grade === 'blunder' ? 5 : 4,
        fill: colorOf.get(r.player),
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
    chart.addEventListener('pointermove', (event) => { hoverStep = stepAt(event); drawGraph(); drawLegend(); });
    chart.addEventListener('pointerleave', () => { hoverStep = -1; drawGraph(); drawLegend(); });
    chart.addEventListener('click', (event) => { hoverStep = -1; ctx.onSeek(stepAt(event)); });
    plot.replaceChildren(chart);
  }

  const legend = h('div', { class: 'analysis-legend' });
  function drawLegend() {
    const shown = hoverStep >= 0 ? hoverStep : step;
    const c = chances[shown];
    legend.replaceChildren(...ids.map((id) => h('span', { class: `analysis-key${id === viewing ? ' analysis-key-viewing' : ''}` },
      h('span', { class: 'analysis-swatch' }),
      h('span', { class: 'analysis-name' }, nameOf(id)),
      h('b', {}, c ? pct(c[id] ?? 0) : '…'))));
    // CSP: no inline style attributes, the colour is set through the CSSOM
    [...legend.querySelectorAll('.analysis-swatch')].forEach((swatch, i) => { swatch.style.background = colorOf.get(ids[i]); });
    if (hoverStep >= 0) legend.append(h('span', { class: 'muted small' }, `after move ${hoverStep}`));
  }

  const verdict = h('p', { class: 'analysis-verdict small' });
  function drawVerdict() {
    const r = ratingOf(step);
    const prev = replay.steps[step - 1];
    if (status === 'running' && step > 0 && ratings[step] === undefined) {
      verdict.replaceChildren(h('span', { class: 'muted' }, 'Rating the moves…'));
      return;
    }
    if (!r || !prev) {
      verdict.replaceChildren(h('span', { class: 'muted' }, step === 0 ? 'Pick a move to see how good it was.' : 'Nothing to rate: there was no other choice.'));
      return;
    }
    const grade = GRADES.find((g) => g.key === r.grade);
    const parts = [
      h('span', { class: `grade grade-${r.grade}` }, h('span', { 'aria-hidden': 'true' }, GRADE_MARK[r.grade]), ` ${grade.label}`),
      ` ${nameOf(r.player)}: Durak chance ${pct(r.chance)} after this move.`,
    ];
    // within the noise of the estimate (Best move) another move is not called better
    if (r.best && r.grade !== 'best') parts.push(` Better: ${moveWords(r.best, prev, r.player)} (${pct(r.bestChance)}).`);
    verdict.replaceChildren(...parts);
  }

  const totals = h('p', { class: 'analysis-totals muted small' });
  function drawTotals() {
    if (status !== 'done') { totals.replaceChildren(); return; }
    const counts = summary(viewing);
    const words = { best: ['best', 'best'], good: ['good', 'good'], inaccuracy: ['inaccuracy', 'inaccuracies'],
      mistake: ['mistake', 'mistakes'], blunder: ['blunder', 'blunders'] };
    totals.replaceChildren(`${nameOf(viewing)}: `, ...GRADES.flatMap((g, i) => [
      i ? ' · ' : '',
      h('span', { class: `grade grade-${g.key}` }, h('span', { 'aria-hidden': 'true' }, GRADE_MARK[g.key])),
      ` ${counts[g.key]} ${words[g.key][counts[g.key] === 1 ? 0 : 1]}`,
    ]));
  }

  function draw() {
    if (status === 'idle') {
      el.replaceChildren(
        h('p', { class: 'small' }, 'Durak chance after every move, and a rating of every move. The analysis sees all hands but not the deck; it plays each position out a few hundred times with simple bots, so the numbers are estimates.'),
        h('button', { type: 'button', class: 'btn btn-primary btn-small', onclick: start }, 'Analyse this game'));
      return;
    }
    if (status === 'error') {
      el.replaceChildren(h('p', { class: 'small' }, `The analysis failed: ${errorText}.`));
      return;
    }
    const progress = status === 'running'
      ? h('p', { class: 'analysis-progress muted small', role: 'status' },
        `Analysing… ${Math.round((finished / progressTotal) * 100)}%`)
      : null;
    el.replaceChildren(...[progress, legend, plot, verdict, totals].filter(Boolean));
    drawLegend();
    drawGraph();
    drawVerdict();
    drawTotals();
  }

  return {
    el,
    get done() { return status === 'done'; },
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
