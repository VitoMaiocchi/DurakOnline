// The bot arena's tournament service. Runs in its own container without network (see
// deploy/docker-compose.tunnel.yml): it reads the uploaded bots, lets them play against each other
// and the example bots, and writes the results for the game server to show.
//
//   BOTS_DIR   the uploaded bots, read only: <id>/bot.cpp or <id>/bot.js + <id>/meta.json
//              (written by Server/src/bots.cpp); C++ bots are compiled to WebAssembly (compile-cpp.mjs)
//   ARENA_DIR  results: leaderboard.json (public), reports/<id>.json (only for the owner), state.json
//
// Tables have 3 to 7 seats, and every table size has its own ranking. The bot with the fewest games
// at a table size gets a seat there, the others are drawn from all bots. Every deal is played once
// per seat, each bot once in every seat, so the cards decide nothing. Ranked by how often a bot is
// the Durak (lower is better). A new upload starts from zero.
//
// The total ranking: with 3 players everybody loses 1 game in 3 on average, with 7 players 1 in 7.
// So every Durak rate is compared with that fair share (rate x players, 1 = average), and the score
// is the average over the table sizes, each counting the same.
//
// Every uploaded bot runs in its own process (bot-host.mjs) under Node's permission model, gets
// its code over IPC, and is killed if it thinks longer than MOVE_LIMIT_MS on one move (it then
// loses that game). Between its moves the process is frozen.
//
// LANES deals are played at the same time, each lane with its own bot processes: a process answers
// one move at a time and is frozen in between, so two games never share one. While a lane waits for
// a bot, another one plays. The container runs at a low CPU priority (docker-compose: cpu_shares),
// so it may use the whole machine, but the game server always comes first. Run locally: BOTS_DIR=... ARENA_DIR=... node arena/main.mjs

import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { playGame } from '../web/js/arena/bot-api.js';
import { compileCpp } from './compile-cpp.mjs';
import { seeded } from '../web/js/analysis.js';
import randomBot from '../web/js/arena/bots/random.js';
import simpleBot from '../web/js/arena/bots/simple.js';
import simpleFastBot from '../web/js/arena/bots/simple2.js';

const BOTS_DIR = process.env.BOTS_DIR ?? '/data/bots';
const ARENA_DIR = process.env.ARENA_DIR ?? '/data/arena';
const HOST = join(dirname(fileURLToPath(import.meta.url)), 'bot-host.mjs');

const TABLE_SIZES = [3, 4, 5, 6, 7];
const MOVE_LIMIT_MS = 300;      // one move; a slower bot is stopped and loses the game
const LOAD_LIMIT_MS = 3000;
const MIN_RANKED_GAMES = 200;   // per table size; fewer games: listed, but without a rank
const LANES = 2;                // deals played at the same time (the server has 2 CPU cores)
const MAX_HOSTS = 24;           // bot processes kept running per lane (the least recently used one is stopped): all bots,
                                // a new process costs more than a game (~10 MB each); at least a full table
const WRITE_EVERY_MS = 10_000;
const IDLE_SLEEP_MS = 5_000;    // no uploaded bot yet: look again later
const RESCAN_EVERY_MS = 15_000;
const MAX_LOGS = 40;
const MAX_ERRORS = 5;

const HOUSE = [
  { id: 'house-simple', name: 'Simple', owner: 'Example', decide: simpleBot },
  { id: 'house-simple-fast-2', name: 'Simple Fast 2.0', owner: 'Example', decide: simpleFastBot },
  { id: 'house-random', name: 'Random', owner: 'Example', decide: randomBot },
];

// an error for the report: only the text (a stack trace would show this file, not the bot)
const plainError = (text) => {
  const error = new Error(text);
  error.stack = text;
  return error;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.log(new Date().toISOString(), ...args);

/////////////////////////
// files
/////////////////////////

function writeJson(path, data) {
  const temp = `${path}.tmp`;
  writeFileSync(temp, JSON.stringify(data));
  renameSync(temp, path);
}

function readJson(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return fallback; }
}

// the uploaded bots: [{ id, name, owner, version, language: 'cpp' | 'js', code }]
function scanBots() {
  const bots = [];
  let entries = [];
  try { entries = readdirSync(BOTS_DIR, { withFileTypes: true }); } catch { return bots; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[0-9a-f]{16}$/.test(entry.name)) continue;
    const meta = readJson(join(BOTS_DIR, entry.name, 'meta.json'), null);
    if (!meta || meta.id !== entry.name) continue;
    let code;
    let language = 'cpp';
    try { code = readFileSync(join(BOTS_DIR, entry.name, 'bot.cpp'), 'utf8'); } catch {
      language = 'js';
      try { code = readFileSync(join(BOTS_DIR, entry.name, 'bot.js'), 'utf8'); } catch { continue; }
    }
    if (code.length > 64 * 1024) continue;
    const version = createHash('sha256').update(meta.uploaded_at).update(language).update(code).digest('hex').slice(0, 16);
    bots.push({ id: meta.id, name: String(meta.name).slice(0, 24), owner: String(meta.owner_name).slice(0, 40), version, language, code });
  }
  return bots;
}

/////////////////////////
// results
/////////////////////////

const state = readJson(join(ARENA_DIR, 'state.json'), { deal: 0, bots: {} });
state.deal ??= 0;
state.bots ??= {};

function statsOf(id, version) {
  let s = state.bots[id];
  if (!s || s.version !== version) {
    s = state.bots[id] = {
      version, sizes: {}, unfinished: 0, decisions: 0, thinkMs: 0, maxMs: 0, illegal: 0, timeouts: 0,
      errors: [], logs: [], loadError: '', updatedAt: new Date().toISOString(),
    };
  }
  // results from before there were table sizes: all games had 4 players
  if (!s.sizes) {
    s.sizes = { 4: { games: s.games, durak: s.durak } };
    delete s.games;
    delete s.durak;
  }
  for (const size of TABLE_SIZES) s.sizes[size] ??= { games: 0, durak: 0 };
  return s;
}

// one table size: { games, durak }
const rate = (r) => (r.games ? r.durak / r.games : 0);
const margin = (r) => (r.games ? 1.96 * Math.sqrt(Math.max(rate(r) * (1 - rate(r)), 0.0025) / r.games) : 1);

// all table sizes of a bot
const gamesOf = (s) => TABLE_SIZES.reduce((sum, size) => sum + s.sizes[size].games, 0);
const complete = (s) => TABLE_SIZES.every((size) => s.sizes[size].games >= MIN_RANKED_GAMES);
const played = (s) => TABLE_SIZES.filter((size) => s.sizes[size].games > 0);
/** The Durak rate compared with the fair share, averaged over the table sizes played (1 = average), or null. */
function score(s) {
  const sizes = played(s);
  return sizes.length ? sizes.reduce((sum, size) => sum + size * rate(s.sizes[size]), 0) / sizes.length : null;
}
function scoreMargin(s) {
  const sizes = played(s);
  return sizes.length ? Math.sqrt(sizes.reduce((sum, size) => sum + (size * margin(s.sizes[size])) ** 2, 0)) / sizes.length : null;
}
const rounded = (x) => (x === null ? null : Math.round(x * 10000) / 10000);

function writeResults(uploaded) {
  const entries = [
    ...uploaded.map((b) => ({ bot: b, s: statsOf(b.id, b.version), house: false })),
    ...HOUSE.map((b) => ({ bot: b, s: statsOf(b.id, 'house'), house: true })),
  ];
  const ranks = (list, value) => new Map(list.filter((e) => !e.s.loadError).sort((a, b) => value(a.s) - value(b.s)).map((e, i) => [e.bot.id, i + 1]));
  const rankOf = ranks(entries.filter((e) => complete(e.s)), score);
  const rankAt = new Map(TABLE_SIZES.map((size) => [size,
    ranks(entries.filter((e) => e.s.sizes[size].games >= MIN_RANKED_GAMES), (s) => rate(s.sizes[size]))]));
  const sizesOf = ({ bot, s }) => Object.fromEntries(TABLE_SIZES.map((size) => [size, {
    rank: rankAt.get(size).get(bot.id) ?? null,
    ranked_bots: rankAt.get(size).size,
    games: s.sizes[size].games,
    durak_rate: rounded(rate(s.sizes[size])),
    margin: rounded(margin(s.sizes[size])),
  }]));
  const now = new Date().toISOString();

  const board = entries
    .filter((e) => !e.s.loadError)
    .map((e) => ({
      rank: rankOf.get(e.bot.id) ?? null,
      name: e.bot.name,
      owner: e.bot.owner,
      example: e.house,
      games: gamesOf(e.s),
      score: rounded(score(e.s)),
      margin: rounded(scoreMargin(e.s)),
      sizes: sizesOf(e),
      avg_ms: e.s.decisions ? Math.round((e.s.thinkMs / e.s.decisions) * 100) / 100 : 0,
    }))
    .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || b.games - a.games);
  writeJson(join(ARENA_DIR, 'leaderboard.json'), { updated_at: now, min_games: MIN_RANKED_GAMES, sizes: TABLE_SIZES, bots: board });

  mkdirSync(join(ARENA_DIR, 'reports'), { recursive: true });
  const live = new Set(uploaded.map((b) => b.id));
  for (const { bot, s, house } of entries) {
    if (house) continue;
    writeJson(join(ARENA_DIR, 'reports', `${bot.id}.json`), {
      updated_at: now,
      status: s.loadError ? 'error' : complete(s) ? 'ranked' : 'playing',
      load_error: s.loadError,
      rank: rankOf.get(bot.id) ?? null,
      ranked_bots: rankOf.size,
      games: gamesOf(s),
      score: score(s),
      margin: scoreMargin(s),
      sizes: sizesOf({ bot, s }),
      unfinished: s.unfinished,
      decisions: s.decisions,
      avg_ms: s.decisions ? s.thinkMs / s.decisions : 0,
      max_ms: s.maxMs,
      illegal: s.illegal,
      timeouts: s.timeouts,
      errors: s.errors,
      logs: s.logs,
    });
  }
  // reports and results of deleted bots
  for (const name of readdirSync(join(ARENA_DIR, 'reports'))) {
    const id = name.replace(/\.json$/, '');
    if (!live.has(id)) rmSync(join(ARENA_DIR, 'reports', name), { force: true });
  }
  for (const id of Object.keys(state.bots)) if (!live.has(id) && !id.startsWith('house-')) delete state.bots[id];
  writeJson(join(ARENA_DIR, 'state.json'), state);
}

/////////////////////////
// bot processes
/////////////////////////

class Host {
  constructor(bot) {
    this.bot = bot;
    this.pending = new Map();
    this.nextId = 1;
    this.dead = false;
    this.child = fork(HOST, [], {
      // one V8 helper thread: the container's process limit (pids_limit) counts threads too
      execArgv: ['--permission', '--max-old-space-size=128', '--stack-size=2048', '--v8-pool-size=1'],
      env: {},
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      serialization: 'json',
    });
    // if the container runs out of memory, the kernel stops a bot process, never the arena itself
    try { writeFileSync(`/proc/${this.child.pid}/oom_score_adj`, '1000'); } catch { /* not on Linux */ }
    this.child.on('message', (message) => this.receive(message));
    this.child.on('exit', () => this.fail('The bot process ended.'));
    this.child.on('error', () => this.fail('The bot process could not run.'));
  }

  receive(message) {
    if (message?.logs) {
      const s = statsOf(this.bot.id, this.bot.version);
      for (const line of message.logs) if (s.logs.length < MAX_LOGS) s.logs.push(String(line).slice(0, 300));
    }
    const waiting = this.pending.get(message?.id ?? 0);
    if (!waiting) return;
    this.pending.delete(message.id ?? 0);
    waiting(message);
  }

  request(message, limitMs) {
    if (this.dead) return Promise.resolve({ type: 'error', message: 'The bot process ended.' });
    const id = message.type === 'load' ? 0 : this.nextId++;
    return new Promise((resolve) => {
      // after the time is up, an answer that already came in is still taken: if the arena itself was
      // busy for a moment (the other lane), the timer and the answer are due at once, and the timer
      // must not win (setImmediate runs after the waiting messages are read)
      const timer = setTimeout(() => setImmediate(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        this.stop();
        resolve({ type: 'timeout' });
      }), limitMs);
      this.pending.set(id, (answer) => { clearTimeout(timer); this.signal('SIGSTOP'); resolve(answer); });
      this.signal('SIGCONT');
      this.child.send({ ...message, id });
    });
  }

  load(wasm) {
    return this.request(wasm ? { type: 'load', wasm: wasm.toString('base64') } : { type: 'load', code: this.bot.code }, LOAD_LIMIT_MS);
  }

  fail(text) {
    this.dead = true;
    for (const resolve of this.pending.values()) resolve({ type: 'error', message: text });
    this.pending.clear();
  }

  // between its moves a bot is frozen (SIGSTOP), so that it can not use the CPU while the others
  // think, and woken up (SIGCONT) when it is its turn
  signal(name) {
    if (this.dead) return;
    try { this.child.kill(name); } catch { /* already gone */ }
  }

  stop() {
    this.dead = true;
    try { this.child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

// per lane: bot id -> Host (the most recently used last)
const lanes = Array.from({ length: LANES }, () => new Map());
const compiled = new Map(); // bot version -> Promise of the WebAssembly of a C++ bot (the most recently used last)
const MAX_COMPILED = 32;

// a C++ bot compiled once per version, in the background (the other lane keeps playing; both lanes
// wait for the same compile): Promise of { wasm } or { error }
function compiledBot(bot) {
  let result = compiled.get(bot.version);
  if (result) {
    compiled.delete(bot.version);
  } else {
    const started = Date.now();
    result = compileCpp(bot.code).then((r) => {
      log(`arena: compiled bot ${bot.id} in ${Date.now() - started} ms${r.error ? ' (errors)' : ''}`);
      return r;
    });
  }
  compiled.set(bot.version, result);
  while (compiled.size > MAX_COMPILED) compiled.delete(compiled.keys().next().value);
  return result;
}

async function hostFor(hosts, bot) {
  let host = hosts.get(bot.id);
  if (host && (host.dead || host.bot.version !== bot.version)) {
    host.stop();
    hosts.delete(bot.id);
    host = null;
  }
  if (host) {
    hosts.delete(bot.id);
    hosts.set(bot.id, host);
    return host;
  }
  while (hosts.size >= MAX_HOSTS) {
    const [oldId, old] = hosts.entries().next().value;
    old.stop();
    hosts.delete(oldId);
  }
  let wasm = null;
  if (bot.language === 'cpp') {
    const result = await compiledBot(bot);
    if (result.error) {
      statsOf(bot.id, bot.version).loadError = result.error;
      return null;
    }
    wasm = result.wasm;
  }
  host = new Host(bot);
  const answer = await host.load(wasm);
  if (answer.type !== 'loaded') {
    host.stop();
    const s = statsOf(bot.id, bot.version);
    s.loadError = answer.type === 'timeout' ? 'Loading the bot took too long.' : String(answer.message ?? 'The bot could not be loaded.');
    return null;
  }
  hosts.set(bot.id, host);
  return host;
}

/////////////////////////
// tables
/////////////////////////

/** The bots of the next table: 3 to 7 of them. */
function pickTable(uploaded) {
  const pool = [
    ...uploaded.filter((b) => !statsOf(b.id, b.version).loadError).map((b) => ({ ...b, stats: statsOf(b.id, b.version) })),
    ...HOUSE.map((b) => ({ ...b, version: 'house', stats: statsOf(b.id, 'house') })),
  ];
  // the bot and the table size with the fewest games, then others at random; only the example bots may sit twice
  const games = (c) => c.bot.stats.sizes[c.size].games;
  const focus = pool.flatMap((bot) => TABLE_SIZES.map((size) => ({ bot, size }))).reduce((a, b) => (games(b) < games(a) ? b : a));
  const table = [focus.bot];
  const others = pool.filter((b) => b.id !== focus.bot.id).sort(() => Math.random() - 0.5);
  for (const bot of others) if (table.length < focus.size) table.push(bot);
  while (table.length < focus.size) {
    const house = HOUSE[table.length % HOUSE.length];
    table.push({ ...house, version: 'house', stats: statsOf(house.id, 'house') });
  }
  return table;
}

async function playDeal(table, hosts) {
  // a decide function per bot: the example bots run here, uploaded bots in their own process
  const timedOut = new Set();
  const deciders = new Map();
  for (const bot of table) {
    if (deciders.has(bot.id)) continue;
    if (bot.decide) { deciders.set(bot.id, bot.decide); continue; }
    const host = await hostFor(hosts, bot);
    if (!host) return false; // could not be loaded: reported, left out from now on
    deciders.set(bot.id, async (view) => {
      if (timedOut.has(bot.id)) throw plainError('(no more moves in this game after the timeout)');
      const current = await hostFor(hosts, bot);
      if (!current) throw plainError('The bot could not be loaded.');
      const answer = await current.request({ type: 'decide', view }, MOVE_LIMIT_MS);
      if (answer.type === 'move') return answer.move;
      if (answer.type === 'timeout') {
        timedOut.add(bot.id);
        throw plainError(`Timeout: the bot thought longer than ${MOVE_LIMIT_MS} ms on one move and lost the game.`);
      }
      throw plainError(answer.message ?? 'error');
    });
  }

  const seed = ++state.deal;
  const size = table.length;
  for (let rotation = 0; rotation < size; rotation++) {
    timedOut.clear();
    const seats = table.map((_, i) => {
      const bot = table[(i + rotation) % size];
      return { id: i + 1, bot, decide: deciders.get(bot.id) };
    });
    const game = await playGame({ seats, random: seeded(seed * 7919) });
    for (const seat of seats) {
      const s = seat.bot.stats;
      const g = game.stats.get(seat.id);
      // a bot that timed out loses the game, whatever happened afterwards
      const lost = timedOut.has(seat.bot.id) ? true : game.durak === seat.id;
      s.sizes[size].games++;
      if (lost) s.sizes[size].durak++;
      if (game.durak < 0) s.unfinished++;
      if (timedOut.has(seat.bot.id)) s.timeouts++;
      s.decisions += g.decisions;
      s.thinkMs += g.thinkMs;
      s.maxMs = Math.max(s.maxMs, Math.round(g.maxMs));
      s.illegal += g.illegal;
      for (const e of g.errors) if (s.errors.length < MAX_ERRORS && !s.errors.includes(e)) s.errors.push(e);
    }
  }
  return true;
}

/////////////////////////
// main loop
/////////////////////////

mkdirSync(ARENA_DIR, { recursive: true });
log(`arena: bots from ${BOTS_DIR}, results to ${ARENA_DIR}`);
let uploaded = scanBots();
let lastScan = Date.now();
let lastWrite = 0;
writeResults(uploaded);

// docker stop: keep the results of the last few seconds
process.on('SIGTERM', () => {
  for (const hosts of lanes) for (const host of hosts.values()) host.stop();
  if (existsSync(ARENA_DIR)) writeResults(uploaded);
  process.exit(0);
});

async function playLane(hosts) {
  for (;;) {
    if (Date.now() - lastScan > RESCAN_EVERY_MS) {
      uploaded = scanBots();
      lastScan = Date.now();
    }
    if (!uploaded.some((b) => !statsOf(b.id, b.version).loadError)) {
      if (Date.now() - lastWrite > WRITE_EVERY_MS) { writeResults(uploaded); lastWrite = Date.now(); }
      await sleep(IDLE_SLEEP_MS);
      lastScan = 0;
      continue;
    }
    try {
      await playDeal(pickTable(uploaded), hosts);
    } catch (error) {
      log('arena: a deal failed:', error?.message ?? error);
      await sleep(1000);
    }
    if (Date.now() - lastWrite > WRITE_EVERY_MS) {
      writeResults(uploaded);
      lastWrite = Date.now();
    }
  }
}

log(`arena: ${LANES} deals at the same time`);
await Promise.all(lanes.map(playLane));
