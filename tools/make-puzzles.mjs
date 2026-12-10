#!/usr/bin/env node
// Makes the puzzles of the Puzzles tab: web/puzzles/bank.json.
//
//   node tools/make-puzzles.mjs [--counts 30,30,30,20,15] [--ahead 30]
//
// Two kinds, in one file:
// - the bank: the training puzzles of each level (--counts: how many per level);
// - the calendar: one new daily puzzle for each day from CALENDAR_START up to --ahead days after
//   today, its level by the day of the week (DAILY_LEVELS). The page shows a daily puzzle on its
//   day only; once its day is over it joins the training puzzles of its level (puzzles.js), so the
//   training grows by one puzzle a day. Run it again every few weeks and push bank.json: the days
//   that are there keep their puzzles, new days are added. If the calendar runs out, the page
//   takes a bank puzzle as the daily one.
//
// Every puzzle is a random endgame of two players that you can win whatever the opponent does,
// graded by web/js/puzzles-engine.js (how many of your moves have a losing alternative, whether
// the obvious play would lose, ...). No puzzle comes twice: not even with the suits swapped
// around (same trump, the other three suits in another order). Puzzle n of a level, and the
// puzzle of a day, always come from the same seeds, so running again with more puzzles or more
// days keeps the ones there are (same ids) and adds the new ones. All CPU cores are used.
//
// Every finished puzzle is also written to tools/.make-puzzles-cache.jsonl, so a run that is
// stopped goes on where it was. Delete that file after changing the engine or the grading: then
// the puzzles behind the ids change (XP already given for them stays given).

import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { writeFileSync, mkdirSync, readFileSync, appendFileSync, existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomPuzzle, LEVELS, DAILY_LEVELS } from '../web/js/puzzles-engine.js';
import { seeded } from '../web/js/analysis.js';

const DEFAULT_COUNTS = [30, 30, 30, 20, 15];
const DEFAULT_AHEAD = 30; // days after today
const CALENDAR_START = '2026-12-10'; // the first day of the calendar: never change it (it is in the seeds)
const MAX_TRIES = 20_000;
const MAX_THREADS = 6;
const WORKER_MB = 1536;
const DAY_MS = 24 * 60 * 60 * 1000;

// the seed of try `t` of puzzle `n` of a level (the calendar uses levels 11-15): the same everywhere
const seedOf = (level, n, t) => (Math.imul(level, 0x9e3779b1) ^ Math.imul(n + 1, 0x85ebca6b) ^ Math.imul(t + 1, 0xc2b2ae35)) >>> 0;

// whether puzzle n of a level hides cards: the level's share (LEVELS[level].hidden), spread evenly
const hiddenOf = (level, n) => (n * 0.6180339887) % 1 < LEVELS[level].hidden;

// the puzzle of a job, trying seeds from `from` on: { puzzle, t } or { puzzle: null }
function makeOne({ level, n, seedLevel, from }) {
  for (let t = from; t < from + MAX_TRIES; t++) {
    const puzzle = randomPuzzle(level, seeded(seedOf(seedLevel, n, t)), hiddenOf(level, n));
    if (puzzle) return { puzzle, t };
  }
  return { puzzle: null, t: from + MAX_TRIES };
}

// the same puzzle whatever the order of the three suits that are not trump
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
function sameness(p) {
  const others = [0, 1, 2, 3].filter((s) => s !== p.trump);
  let best = null;
  for (const order of ORDERS) {
    const suit = new Map([[p.trump, 3], ...others.map((s, i) => [s, order[i]])]);
    const cards = (list) => (list ?? []).map((c) => suit.get(Math.floor(c / 13)) * 13 + (c % 13)).sort((a, b) => a - b).join(',');
    const key = [cards(p.me), cards(p.opponent), p.attacker, cards(p.lead), p.hidden ? `${p.hidden.count}:${cards(p.hidden.candidates)}` : ''].join('|');
    if (best === null || key < best) best = key;
  }
  return best;
}

const dayOf = (i) => new Date(Date.parse(`${CALENDAR_START}T12:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10);

if (!isMainThread) {
  parentPort.on('message', (job) => parentPort.postMessage({ key: job.key, ...makeOne(job) }));
} else {
  const args = process.argv.slice(2);
  const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const counts = option('--counts')?.split(',').map(Number) ?? DEFAULT_COUNTS;
  const ahead = Number(option('--ahead') ?? DEFAULT_AHEAD);
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(`${CALENDAR_START}T00:00:00Z`)) / DAY_MS) + ahead + 1);

  // the jobs in the order of the file: their key is also their place in the cache
  const jobs = [];
  counts.forEach((count, i) => { for (let n = 0; n < count; n++) jobs.push({ key: `${i + 1}-${n}`, level: i + 1, n, seedLevel: i + 1, from: 0 }); });
  for (let d = 0; d < days; d++) {
    const level = DAILY_LEVELS[new Date(`${dayOf(d)}T12:00:00Z`).getUTCDay()];
    jobs.push({ key: `day-${d}`, level, n: d, seedLevel: 10 + level, from: 0, date: dayOf(d) });
  }
  const byKey = new Map(jobs.map((job) => [job.key, job]));

  const results = new Map(); // key -> { puzzle, t }
  const cacheFile = join(dirname(fileURLToPath(import.meta.url)), '.make-puzzles-cache.jsonl');
  if (existsSync(cacheFile)) {
    for (const line of readFileSync(cacheFile, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const entry = JSON.parse(line);
        const key = entry.key ?? `${entry.level}-${entry.n}`; // the first runs wrote level and n
        results.set(key, { puzzle: entry.puzzle, t: entry.t ?? 0 });
      } catch { /* a cut-off last line */ }
    }
  }

  // no puzzle twice: the first job (in file order) keeps it, a later one tries its next seeds
  const owner = new Map(); // sameness -> key
  const claim = (key) => {
    const found = results.get(key);
    if (!found?.puzzle) return true;
    const same = sameness(found.puzzle);
    const other = owner.get(same);
    if (other !== undefined && other !== key) return false;
    owner.set(same, key);
    return true;
  };
  const todo = [];
  for (const job of jobs) {
    if (!results.has(job.key)) { todo.push(job); continue; }
    if (!claim(job.key)) { todo.push({ ...job, from: results.get(job.key).t + 1 }); results.delete(job.key); }
  }
  console.log(`${jobs.length - todo.length} puzzles from the cache, ${todo.length} to make`);
  // the slow levels first, so that no core waits for the last Master puzzle alone
  todo.sort((a, b) => b.level - a.level);

  const started = Date.now();
  // a big position needs a lot of memory (up to about 1 GB for 120,000 positions): few threads, each
  // with a limit, so that a worker that runs out stops alone instead of the whole machine
  const threads = Math.min(availableParallelism(), MAX_THREADS, todo.length);
  let made = 0;
  if (threads) await new Promise((resolve) => {
    let running = 0;
    const startWorker = () => {
      const worker = new Worker(fileURLToPath(import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: WORKER_MB } });
      let job = null;
      const give = () => {
        job = todo.shift();
        if (!job) {
          worker.terminate();
          if (--running === 0) resolve();
          return;
        }
        worker.postMessage(job);
      };
      worker.on('message', ({ key, puzzle, t }) => {
        results.set(key, { puzzle, t });
        if (!claim(key)) {
          // the same as another puzzle: this one goes on with its next seeds
          results.delete(key);
          todo.unshift({ ...byKey.get(key), from: t + 1 });
        } else {
          appendFileSync(cacheFile, `${JSON.stringify({ key, puzzle, t })}\n`);
          if (++made % 25 === 0) process.stdout.write(`\r${made} made (${Math.round((Date.now() - started) / 1000)} s)`);
        }
        give();
      });
      // out of memory: this puzzle is left out (the next run tries it again), a new worker goes on
      worker.on('error', (error) => {
        console.error(`\npuzzle ${job?.key} skipped: ${error.message}`);
        running--;
        startWorker();
      });
      running++;
      give();
    };
    for (let i = 0; i < threads; i++) startWorker();
  });

  const entry = (p, fields) => ({
    ...fields,
    trump: p.trump,
    me: p.me,
    opponent: p.opponent,
    attacker: p.attacker,
    ...(p.lead ? { lead: p.lead } : {}),
    ...(p.hidden ? { hidden: p.hidden } : {}), // { count, candidates }: opponent holds the known cards and `count` of these
    moves: p.grade.line, // your moves in the shortest win
  });
  const puzzles = [];
  const calendar = [];
  const calendarCount = [0, 0, 0, 0, 0, 0];
  let missing = 0;
  for (const job of jobs) {
    const p = results.get(job.key)?.puzzle;
    if (!p) { missing++; continue; }
    // four digits: the first bank (ids 1-001 ...) was different, and XP once given stays given.
    // Daily puzzles count from 2001 per level, in the order of their days.
    if (job.date) calendar.push(entry(p, { date: job.date, id: `${job.level}-${2001 + calendarCount[job.level]++}`, level: job.level }));
    else puzzles.push(entry(p, { id: `${job.level}-${1001 + job.n}`, level: job.level }));
  }

  const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'puzzles', 'bank.json');
  mkdirSync(dirname(out), { recursive: true });
  const levels = LEVELS.slice(1).map((l) => l.name);
  const lines = (list) => list.map((p) => JSON.stringify(p)).join(',\n');
  writeFileSync(out, `{"version":2,"levels":${JSON.stringify(levels)},\n"puzzles":[\n${lines(puzzles)}\n],\n"daily":[\n${lines(calendar)}\n]}\n`);
  const perLevel = levels.map((name, i) => `${name} ${puzzles.filter((p) => p.level === i + 1).length}`).join(', ');
  console.log(`\nwrote ${puzzles.length} puzzles (${perLevel}) and ${calendar.length} daily puzzles`
    + ` (${calendar[0]?.date ?? '-'} to ${calendar.at(-1)?.date ?? '-'}) to ${out}${missing ? `; ${missing} not found` : ''}`);
  console.log(`took ${Math.round((Date.now() - started) / 1000)} s`);
}
