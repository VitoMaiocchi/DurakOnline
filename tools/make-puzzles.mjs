#!/usr/bin/env node
// Makes the puzzles of the Puzzles tab: web/puzzles/bank.json.
//
//   node tools/make-puzzles.mjs [count per level, e.g. 150,150,120,60,40]
//
// Every puzzle is a random endgame of two players that you can win whatever the opponent does,
// graded by web/js/puzzles-engine.js (how many of your moves have a losing alternative, whether
// the obvious play would lose, ...). Puzzle n of level L always comes from the same seeds, so the
// bank is the same on every machine. Run it again after changing the rules engine or the grading:
// the puzzle ids stay, the puzzles behind them may change. All CPU cores are used.
//
// Every finished puzzle is also written to tools/.make-puzzles-cache.jsonl, so a run that is
// stopped goes on where it was. Delete that file after changing the engine or the grading.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { writeFileSync, mkdirSync, readFileSync, appendFileSync, existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomPuzzle, LEVELS } from '../web/js/puzzles-engine.js';
import { seeded } from '../web/js/analysis.js';

const DEFAULT_COUNTS = [30, 30, 30, 20, 15];
const MAX_TRIES = 20_000;
const MAX_THREADS = 6;
const WORKER_MB = 1536;

// the seed of try `t` of puzzle `n` of `level`: the same on every machine
const seedOf = (level, n, t) => (Math.imul(level, 0x9e3779b1) ^ Math.imul(n + 1, 0x85ebca6b) ^ Math.imul(t + 1, 0xc2b2ae35)) >>> 0;

// whether puzzle n of a level hides cards: the level's share (LEVELS[level].hidden), spread evenly
const hiddenOf = (level, n) => (n * 0.6180339887) % 1 < LEVELS[level].hidden;

function makeOne(level, n) {
  for (let t = 0; t < MAX_TRIES; t++) {
    const puzzle = randomPuzzle(level, seeded(seedOf(level, n, t)), hiddenOf(level, n));
    if (puzzle) return puzzle;
  }
  return null;
}

if (!isMainThread) {
  parentPort.on('message', ({ level, n }) => parentPort.postMessage({ level, n, puzzle: makeOne(level, n) }));
} else {
  const counts = process.argv[2] ? process.argv[2].split(',').map(Number) : DEFAULT_COUNTS;
  const jobs = [];
  counts.forEach((count, i) => { for (let n = 0; n < count; n++) jobs.push({ level: i + 1, n }); });
  // the slow levels first, so that no core waits for the last Master puzzle alone
  jobs.sort((a, b) => b.level - a.level || a.n - b.n);

  const results = new Map();
  const cacheFile = join(dirname(fileURLToPath(import.meta.url)), '.make-puzzles-cache.jsonl');
  if (existsSync(cacheFile)) {
    for (const line of readFileSync(cacheFile, 'utf8').split('\n')) {
      if (!line) continue;
      try { const { level, n, puzzle } = JSON.parse(line); results.set(`${level}-${n}`, puzzle); } catch { /* a cut-off last line */ }
    }
  }
  const todo = jobs.filter(({ level, n }) => !results.has(`${level}-${n}`));
  console.log(`${jobs.length - todo.length} puzzles from the cache, ${todo.length} to make`);
  const started = Date.now();
  // a big position needs a lot of memory (up to about 1 GB for 120,000 positions): few threads, each
  // with a limit, so that a worker that runs out stops alone instead of the whole machine
  const threads = Math.min(availableParallelism(), MAX_THREADS, todo.length);
  if (threads) await new Promise((resolve) => {
    let next = 0;
    let running = 0;
    const startWorker = () => {
      const worker = new Worker(fileURLToPath(import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: WORKER_MB } });
      let job = null;
      const give = () => {
        if (next >= todo.length) {
          worker.terminate();
          if (--running === 0) resolve();
          return;
        }
        job = todo[next++];
        worker.postMessage(job);
      };
      worker.on('message', ({ level, n, puzzle }) => {
        results.set(`${level}-${n}`, puzzle);
        appendFileSync(cacheFile, `${JSON.stringify({ level, n, puzzle })}\n`);
        if (results.size % 25 === 0) {
          process.stdout.write(`\r${results.size} / ${jobs.length} puzzles (${Math.round((Date.now() - started) / 1000)} s)`);
        }
        give();
      });
      // out of memory: this puzzle is left out (the next run tries it again), a new worker goes on
      worker.on('error', (error) => {
        console.error(`\npuzzle ${job?.level}-${(job?.n ?? 0) + 1} skipped: ${error.message}`);
        running--;
        startWorker();
      });
      running++;
      give();
    };
    for (let i = 0; i < threads; i++) startWorker();
  });

  const puzzles = [];
  const seen = new Set();
  let missing = 0;
  for (const { level, n } of [...jobs].sort((a, b) => a.level - b.level || a.n - b.n)) {
    const p = results.get(`${level}-${n}`);
    const same = p && JSON.stringify([p.trump, [...p.me].sort(), [...p.opponent].sort(), p.attacker, p.lead, p.hidden]);
    if (!p || seen.has(same)) { missing++; continue; }
    seen.add(same);
    puzzles.push({
      // four digits: the first bank (ids 1-001 ...) was different, and XP once given stays given
      id: `${level}-${1001 + n}`,
      level,
      trump: p.trump,
      me: p.me,
      opponent: p.opponent,
      attacker: p.attacker,
      ...(p.lead ? { lead: p.lead } : {}),
      ...(p.hidden ? { hidden: p.hidden } : {}), // { count, candidates }: opponent holds the known cards and `count` of these
      moves: p.grade.line, // your moves in the shortest win
    });
  }

  const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'puzzles', 'bank.json');
  mkdirSync(dirname(out), { recursive: true });
  const levels = LEVELS.slice(1).map((l) => l.name);
  writeFileSync(out, `{"version":1,"levels":${JSON.stringify(levels)},"puzzles":[\n${puzzles.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`);
  const perLevel = levels.map((name, i) => `${name} ${puzzles.filter((p) => p.level === i + 1).length}`).join(', ');
  console.log(`\nwrote ${puzzles.length} puzzles (${perLevel}) to ${out}${missing ? `; ${missing} not found or duplicates` : ''}`);
  console.log(`took ${Math.round((Date.now() - started) / 1000)} s`);
}
