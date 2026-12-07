// Rating over time, like the chart on Durak Ranked (ported from its src/ratingChart.ts and
// src/RatingChart.tsx): an Elo axis, a local-time axis, a light grid, the highest rating marked,
// and a readout of whichever point is hovered, touched or chosen with the arrow keys.
//
// The data is my_rating_history / friend_rating_history from Durak Ranked: the server's running
// rating after every rated game, already in replay order. Nothing is recalculated here.

import { h, svg } from './dom.js';

const START_RATING = 1200;
const CHART_HEIGHT = 220;
const MAX_DOTS = 120; // above this many games the line alone carries the shape

const cents = (x) => Math.round(Number(x) * 100);
const formatElo = (r, decimals = 0) =>
  r.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
const signed = (d) => `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d).toFixed(2)}`;

// the 1200 start, then one point per rated game at its start time
function buildSeries(games) {
  if (!games.length) return [];
  return [
    { kind: 'start', t: Date.parse(games[0].played_at), rating: START_RATING, delta: 0 },
    ...games.map((g) => ({
      kind: 'game',
      t: Date.parse(g.played_at),
      rating: cents(g.rating_after) / 100,
      delta: cents(g.delta) / 100,
      game: g,
    })),
  ];
}

// the highest rating (the start included); on equal highs the first time it was reached
function peakIndex(points) {
  let best = -1;
  points.forEach((p, i) => {
    if (best < 0 || cents(p.rating) > cents(points[best].rating)) best = i;
  });
  return best;
}

// a step of 1, 2 or 5 x 10^k (2.5 x 10^k from 25 up), never below 1 Elo
function niceStep(raw) {
  if (!(raw > 0)) return 1;
  const exp = 10 ** Math.floor(Math.log10(raw));
  const f = raw / exp;
  const steps = exp >= 10 ? [1, 2, 2.5, 5, 10] : [1, 2, 5, 10];
  return Math.max(1, steps.find((s) => f <= s) * exp);
}

function ratingAxis(values, maxTicks) {
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const pad = Math.max((hi - lo) * 0.08, 5);
  lo -= pad;
  hi += pad;
  const step = niceStep((hi - lo) / Math.max(1, maxTicks - 1));
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks = [];
  for (let v = min; v <= max + step / 1000; v += step) ticks.push(Math.round(v * 100) / 100);
  return { min, max, ticks };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const APPROX = { minute: MINUTE, hour: HOUR, day: DAY, month: 30.44 * DAY, year: 365.25 * DAY };
const TIME_STEPS = [
  ['minute', 1], ['minute', 5], ['minute', 15], ['minute', 30],
  ['hour', 1], ['hour', 3], ['hour', 6], ['hour', 12],
  ['day', 1], ['day', 2], ['day', 3], ['day', 7], ['day', 14],
  ['month', 1], ['month', 3], ['month', 6],
  ['year', 1], ['year', 2], ['year', 5],
].map(([unit, n]) => ({ unit, n }));

// local-time floor to a whole step (local midnight for days, the 1st for months)
function floorTo(t, { unit, n }) {
  const d = new Date(t);
  if (unit === 'minute') {
    d.setSeconds(0, 0);
    d.setMinutes(Math.floor(d.getMinutes() / n) * n);
  } else if (unit === 'hour') {
    d.setMinutes(0, 0, 0);
    d.setHours(Math.floor(d.getHours() / n) * n);
  } else {
    d.setHours(0, 0, 0, 0);
    if (unit === 'month') d.setDate(1);
    else if (unit === 'year') d.setMonth(0, 1);
    if (unit === 'month') d.setMonth(Math.floor(d.getMonth() / n) * n);
    if (unit === 'year') d.setFullYear(Math.floor(d.getFullYear() / n) * n);
  }
  return d.getTime();
}

function addStep(t, { unit, n }) {
  const d = new Date(t);
  if (unit === 'minute') d.setMinutes(d.getMinutes() + n);
  else if (unit === 'hour') d.setHours(d.getHours() + n);
  else if (unit === 'day') d.setDate(d.getDate() + n);
  else if (unit === 'month') d.setMonth(d.getMonth() + n);
  else d.setFullYear(d.getFullYear() + n);
  return d.getTime();
}

function ticksOf(t0, t1, step) {
  // steps of several days count from the first local midnight in range
  let t = floorTo(t0, step.unit === 'day' ? { unit: 'day', n: 1 } : step);
  if (step.unit === 'day' && t < t0) t = addStep(t, { unit: 'day', n: 1 });
  const ticks = [];
  for (; t <= t1; t = addStep(t, step)) if (t >= t0) ticks.push(t);
  return ticks;
}

// the finest step with at most maxTicks ticks, preferring one with at least two
function timeAxis(t0, t1, maxTicks) {
  const span = Math.max(t1 - t0, MINUTE);
  const limit = Math.max(1, maxTicks);
  let fallback = null;
  for (const step of TIME_STEPS) {
    if (span / (APPROX[step.unit] * step.n) > limit + 2) continue;
    const ticks = ticksOf(t0, t1, step);
    if (ticks.length > limit) continue;
    if (ticks.length >= Math.min(2, limit)) return { step, ticks };
    if (ticks.length && !fallback) fallback = { step, ticks };
  }
  if (fallback) return fallback;
  const step = TIME_STEPS[TIME_STEPS.length - 1];
  return { step, ticks: ticksOf(t0, t1, step) };
}

function timeLabel(t, step, multiYear) {
  const d = new Date(t);
  const midnight = d.getHours() === 0 && d.getMinutes() === 0;
  if ((step.unit === 'minute' || step.unit === 'hour') && !midnight) {
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  if (step.unit === 'minute' || step.unit === 'hour' || step.unit === 'day') {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(multiYear ? { year: '2-digit' } : {}) });
  }
  if (step.unit === 'month') {
    return d.toLocaleDateString(undefined, { month: 'short', ...(multiYear ? { year: 'numeric' } : {}) });
  }
  return String(d.getFullYear());
}

function pointTime(t) {
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(undefined, {
    month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), hour: '2-digit', minute: '2-digit',
  });
}
const pointDate = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

const labelWidth = (s) => Math.ceil(s.length * 6.6) + 2;
const PAD = { top: 14, right: 12, bottom: 30, left: 48 };
const LABEL_GAP = 8;
const INSET = 8; // data stays this far inside the plot

// positions every point; games at the same time are spread a few pixels apart in replay order
function layout(points, width, height) {
  const plot = { x0: PAD.left, x1: width - PAD.right, y0: PAD.top, y1: height - PAD.bottom };
  const w = plot.x1 - plot.x0;
  const games = points.filter((p) => p.kind === 'game');
  const first = games[0]?.t ?? 0;
  const last = games[games.length - 1]?.t ?? 0;
  const pad = Math.max((last - first) * 0.06, 30 * MINUTE);
  const t0 = first - pad;
  const t1 = last + pad;
  const left = plot.x0 + INSET;
  const right = plot.x1 - INSET;
  const sx = (t) => left + ((t - t0) / (t1 - t0)) * (right - left);
  const xs = points.map((p) => (p.kind === 'start' ? left : sx(p.t)));
  const gap = Math.min(6, w / (2 * Math.max(1, points.length)));
  for (let i = 1; i < xs.length; i++) xs[i] = Math.max(xs[i], xs[i - 1] + gap);
  if (xs.length) xs[xs.length - 1] = Math.min(xs[xs.length - 1], right);
  for (let i = xs.length - 2; i >= 0; i--) xs[i] = Math.min(xs[i], xs[i + 1] - gap);

  const axis = ratingAxis(points.map((p) => p.rating), Math.max(3, Math.min(6, Math.floor((plot.y1 - plot.y0) / 36) + 1)));
  const sy = (r) => plot.y1 - ((r - axis.min) / (axis.max - axis.min)) * (plot.y1 - plot.y0);
  const ys = points.map((p) => sy(p.rating));
  const yTicks = axis.ticks.map((v) => ({ v, y: sy(v), label: formatElo(v) }));

  const { step, ticks } = timeAxis(t0, t1, Math.max(2, Math.floor(w / 56)));
  const multiYear = new Date(t0).getFullYear() !== new Date(t1).getFullYear();
  const xTicks = [];
  let end = -Infinity;
  for (const t of ticks) {
    const x = sx(t);
    const label = timeLabel(t, step, multiYear);
    const half = labelWidth(label) / 2;
    if (x - half < end + LABEL_GAP || x - half < 0 || x + half > width) continue;
    xTicks.push({ x, label });
    end = x + half;
  }
  return { width, height, plot, xs, ys, yTicks, xTicks, peak: peakIndex(points) };
}

function nearestIndex(xs, px) {
  if (!xs.length) return -1;
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < px) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && px - xs[lo - 1] <= xs[lo] - px ? lo - 1 : lo;
}

/**
 * The chart for one mode. games: rows of my_rating_history / friend_rating_history.
 * Returns an element that draws itself at the width it gets and redraws when that changes.
 */
export function ratingChart(games, modeName, emptyText) {
  const points = buildSeries(games);
  if (!points.length) return h('p', { class: 'empty-note muted' }, emptyText);
  const last = points.length - 1;
  const top = points[peakIndex(points)];
  const summary = `${modeName} rating over time: ${last} rated ${last === 1 ? 'game' : 'games'}, `
    + `from ${formatElo(points[0].rating, 2)} to ${formatElo(points[last].rating, 2)}. `
    + `Highest ${formatElo(top.rating, 2)}${top.kind === 'start' ? ' at the start' : ` on ${pointDate(top.t)}`}.`;

  const when = h('span', { class: 'readout-when' });
  const value = h('b', {});
  const delta = h('span', {});
  const plotBox = h('div', {
    class: 'chart-plot',
    tabindex: '0',
    role: 'group',
    'aria-label': `${summary} Use the arrow keys to read each game.`,
  });
  let view = null;
  let selected = null;

  function showReadout() {
    const p = points[selected ?? last];
    when.textContent = selected === null ? 'Latest' : (p.kind === 'start' ? 'Starting rating' : pointTime(p.t));
    value.textContent = formatElo(p.rating, 2);
    delta.textContent = p.kind === 'game' ? signed(p.delta) : '';
    delta.className = p.delta > 0 ? 'delta-up' : p.delta < 0 ? 'delta-down' : '';
  }

  function draw() {
    const width = Math.max(240, Math.round(plotBox.clientWidth));
    if (!plotBox.clientWidth) return; // not on screen yet
    view = layout(points, width, CHART_HEIGHT);
    const { plot, xs, ys, peak } = view;
    const chosen = selected;
    const picture = svg('svg', {
      width, height: CHART_HEIGHT, viewBox: `0 0 ${width} ${CHART_HEIGHT}`, role: 'img', 'aria-label': summary,
    },
    svg('g', { class: 'chart-grid' },
      view.yTicks.map((t) => svg('line', { x1: plot.x0, x2: plot.x1, y1: t.y, y2: t.y })),
      view.xTicks.map((t) => svg('line', { x1: t.x, x2: t.x, y1: plot.y0, y2: plot.y1 }))),
    svg('line', { class: 'chart-axis', x1: plot.x0, x2: plot.x1, y1: plot.y1, y2: plot.y1 }),
    svg('g', { class: 'chart-labels' },
      view.yTicks.map((t) => {
        const text = svg('text', { x: plot.x0 - 8, y: t.y, 'text-anchor': 'end', 'dominant-baseline': 'middle' });
        text.textContent = t.label;
        return text;
      }),
      view.xTicks.map((t) => {
        const text = svg('text', { x: t.x, y: plot.y1 + 18, 'text-anchor': 'middle' });
        text.textContent = t.label;
        return text;
      })),
    chosen !== null ? svg('line', { class: 'chart-guide', x1: xs[chosen], x2: xs[chosen], y1: plot.y0, y2: plot.y1 }) : null,
    svg('polygon', {
      class: 'chart-area',
      points: [`${xs[0].toFixed(1)},${plot.y1}`, ...xs.map((x, i) => `${x.toFixed(1)},${ys[i].toFixed(1)}`),
        `${xs[xs.length - 1].toFixed(1)},${plot.y1}`].join(' '),
    }),
    svg('polyline', { class: 'chart-line', points: xs.map((x, i) => `${x.toFixed(1)},${ys[i].toFixed(1)}`).join(' ') }),
    points.length <= MAX_DOTS
      ? svg('g', { class: 'chart-dots' },
        points.map((q, i) => svg('circle', { class: q.kind === 'start' ? 'start' : null, cx: xs[i], cy: ys[i], r: 2.6 })))
      : null,
    svg('g', { class: 'chart-peak' },
      svg('circle', { cx: xs[peak], cy: ys[peak], r: 6.5 }),
      svg('circle', { class: 'core', cx: xs[peak], cy: ys[peak], r: 2.8 })),
    chosen !== null ? svg('circle', { class: 'chart-selected', cx: xs[chosen], cy: ys[chosen], r: 5 }) : null);

    picture.addEventListener('pointerdown', (event) => {
      picture.setPointerCapture?.(event.pointerId);
      pick(event.clientX);
    });
    picture.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'mouse' || event.buttons) pick(event.clientX);
    });
    picture.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') select(null);
    });
    plotBox.replaceChildren(picture);
  }

  function select(index) {
    if (index === selected) return;
    selected = index;
    showReadout();
    draw();
  }

  function pick(clientX) {
    if (!view) return;
    const box = plotBox.getBoundingClientRect();
    select(nearestIndex(view.xs, clientX - box.left));
  }

  plotBox.addEventListener('keydown', (event) => {
    const at = selected ?? last;
    const next = event.key === 'ArrowLeft' ? Math.max(0, at - 1)
      : event.key === 'ArrowRight' ? Math.min(last, at + 1)
        : event.key === 'Home' ? 0
          : event.key === 'End' ? last : null;
    if (next !== null) {
      event.preventDefault();
      select(next);
    } else if (event.key === 'Escape') {
      select(null);
    }
  });

  // draws once the chart is on screen, and again when its width changes (rotation, window size)
  let drawnWidth = 0;
  new ResizeObserver(() => {
    const width = Math.round(plotBox.clientWidth);
    if (width && width !== drawnWidth) {
      drawnWidth = width;
      draw();
    }
  }).observe(plotBox);

  showReadout();
  return h('div', { class: 'rating-chart' },
    h('p', { class: 'chart-peak-line muted small' },
      h('span', { class: 'peak-key', 'aria-hidden': 'true' }),
      'Highest ', h('b', {}, formatElo(top.rating, 2)), ` · ${top.kind === 'start' ? 'starting rating' : pointDate(top.t)}`),
    h('div', { class: 'chart-readout', 'aria-live': 'polite' }, when, h('span', { class: 'readout-value' }, value, delta)),
    plotBox,
    h('p', { class: 'muted small' }, 'Tap or hover a point to see its rating, time and change.'));
}
