// Tests a player's own bot in their browser, before it is uploaded to the arena: it plays 4-player
// games against the example bots and reports how often it was the Durak, illegal moves, errors,
// thinking time and the first lines it logged.
//
// The server sends this file with its own security policy (network_server.cpp, SANDBOX_WORKER_PATH):
// it may load the pasted code, but neither the code nor this worker can connect anywhere.
//
// in:  { code, deals }
// out: { type: 'progress', done, total } ... then { type: 'result', ... } or { type: 'error', message }

import { playGame } from './bot-api.js';
import { seeded } from '../analysis.js';
import randomBot from './bots/random.js';
import simpleBot from './bots/simple.js';

const MAX_LOG_LINES = 40;
const logs = [];
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  console[level] = (...args) => {
    if (logs.length >= MAX_LOG_LINES) return;
    logs.push(args.map((a) => {
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a); } catch { return String(a); }
    }).join(' ').slice(0, 300));
  };
}

const OPPONENTS = [
  { name: 'Simple', decide: simpleBot },
  { name: 'Random', decide: randomBot },
];

self.onmessage = async ({ data }) => {
  let bot;
  try {
    const url = URL.createObjectURL(new Blob([data.code], { type: 'text/javascript' }));
    const module = await import(url);
    URL.revokeObjectURL(url);
    bot = module.default;
    if (typeof bot !== 'function') throw new Error('The bot needs "export default function decide(view) { ... }".');
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message ?? error) });
    return;
  }

  const deals = Math.max(1, Math.min(500, data.deals ?? 50));
  const total = deals * 4 * OPPONENTS.length;
  const results = OPPONENTS.map((o) => ({ opponents: o.name, games: 0, durak: 0, unfinished: 0 }));
  const mine = { decisions: 0, illegal: 0, errors: [], thinkMs: 0, maxMs: 0 };
  let done = 0;
  let lastPost = 0;

  for (const [index, opponent] of OPPONENTS.entries()) {
    for (let deal = 0; deal < deals; deal++) {
      // the same deal 4 times, the bot in every seat once: the cards do not decide the result
      for (let seat = 0; seat < 4; seat++) {
        const seats = [1, 2, 3, 4].map((id) => ({ id, decide: id - 1 === seat ? bot : opponent.decide }));
        const game = await playGame({ seats, random: seeded(1000 * index + deal) });
        const r = results[index];
        r.games++;
        if (game.durak === seat + 1) r.durak++;
        if (game.durak < 0) r.unfinished++;
        const s = game.stats.get(seat + 1);
        mine.decisions += s.decisions;
        mine.illegal += s.illegal;
        mine.thinkMs += s.thinkMs;
        mine.maxMs = Math.max(mine.maxMs, s.maxMs);
        for (const e of s.errors) if (mine.errors.length < 5 && !mine.errors.includes(e)) mine.errors.push(e);
        done++;
        if (performance.now() - lastPost > 100) {
          lastPost = performance.now();
          self.postMessage({ type: 'progress', done, total });
        }
      }
    }
  }
  self.postMessage({
    type: 'result',
    results,
    decisions: mine.decisions,
    illegal: mine.illegal,
    errors: mine.errors,
    avgMs: mine.decisions ? mine.thinkMs / mine.decisions : 0,
    maxMs: mine.maxMs,
    logs,
  });
};
