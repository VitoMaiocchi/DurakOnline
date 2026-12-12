// How good is the game analysis (web/js/analysis.js)? Measured by letting it play: a player that
// makes, on every move, the move the analysis rates best (rateMove), at a table with bots. The less
// often it becomes the Durak, the better the analysis tells good moves from bad ones.
//
//   node tools/analysis-strength.mjs [--sim current] [--opponents simple] [--games 1000]
//                                    [--rollouts 50] [--players 4] [--threads N] [--from 0]
//
//   --sim        the bots of the simulated games: current (policyMove in analysis.js), simple,
//                random, mix (current and simple, chosen at random on every move), or the path of a
//                bot file (export default function decide(view), see web/js/arena/bot-api.js)
//   --opponents  the other players at the table: simple, random or the path of a bot file
//   --games      games to play; game n has the same deal and seat in every run, so two runs with
//                different --sim settings are a fair comparison
//   --rollouts   simulated games per possible move (the analysis on the site uses 200; fewer is
//                faster and only adds noise, the same for every --sim)
//   --players    players at the table (3 or more: 2-player bot games don't finish)
//   --threads    worker threads (default: the number of cores minus 2); runs at the lowest priority
//
// Prints the analyst's Durak rate with its standard error, and the score as in the arena (Durak
// rate x players, 1 = the fair share, lower is better).
//
// Measured on 2026-12-12 (4 players, 3 Simple opponents, 1000 games, 50 rollouts):
//   current 4.5% ± 0.7 (2 min), simple 5.0% ± 0.7 (23 min), the rules of thumb of the arena bot
//   "le bot" 8.1% ± 0.9 (25 min), a mix of those three 4.3% ± 0.6 (18 min):
// a stronger or more varied simulation bot did not make the analysis better, so it stays as it is.
// Bots as simulation bots are slow (a full view for every move): about 10x slower than current.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism, setPriority } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const WEB = new URL('../web/js/', import.meta.url);

function options() {
  const args = process.argv.slice(2);
  const value = (name, fallback) => {
    const at = args.indexOf(`--${name}`);
    return at >= 0 && args[at + 1] !== undefined ? args[at + 1] : fallback;
  };
  const known = new Set(['sim', 'opponents', 'games', 'rollouts', 'players', 'threads', 'from']);
  for (const arg of args) if (arg.startsWith('--') && !known.has(arg.slice(2))) throw new Error(`unknown option ${arg}`);
  const o = {
    sim: value('sim', 'current'),
    opponents: value('opponents', 'simple'),
    games: Number(value('games', 1000)),
    rollouts: Number(value('rollouts', 50)),
    players: Number(value('players', 4)),
    threads: Number(value('threads', Math.max(1, availableParallelism() - 2))),
    from: Number(value('from', 0)),
  };
  if (o.players < 3 || o.players > 8) throw new Error('--players: 3 to 8');
  for (const key of ['games', 'rollouts', 'threads']) if (!(o[key] >= 1)) throw new Error(`--${key}: at least 1`);
  return o;
}

// a bot by name, or from a file
async function loadBot(name) {
  if (name === 'simple' || name === 'random') return (await import(new URL(`arena/bots/${name}.js`, WEB))).default;
  return (await import(pathToFileURL(resolve(name)).href)).default;
}

if (isMainThread) {
  const o = options();
  try { setPriority(19); } catch { /* not allowed here: normal priority */ }
  const started = Date.now();
  const total = { games: 0, durak: 0, unfinished: 0 };
  const games = Array.from({ length: o.games }, (_, i) => i + o.from);
  await Promise.all(Array.from({ length: Math.min(o.threads, o.games) }, (_, t) => new Promise((done, fail) => {
    const worker = new Worker(fileURLToPath(import.meta.url), {
      workerData: { ...o, games: games.filter((_, i) => i % o.threads === t) },
    });
    worker.on('message', (r) => { for (const k in total) total[k] += r[k]; });
    worker.on('error', fail);
    worker.on('exit', done);
  })));
  const finished = total.games - total.unfinished;
  const rate = finished ? total.durak / finished : 0;
  const se = finished ? Math.sqrt((rate * (1 - rate)) / finished) : 0;
  const pct = (x) => (x * 100).toFixed(1);
  console.log(`sim ${o.sim}, ${o.players} players, opponents ${o.opponents}, ${o.rollouts} rollouts: `
    + `analyst Durak ${pct(rate)}% ± ${pct(se)} (score ${(rate * o.players).toFixed(2)} ± ${(se * o.players).toFixed(2)}; fair ${pct(1 / o.players)}%), `
    + `${finished} games${total.unfinished ? `, ${total.unfinished} unfinished` : ''}, ${Math.round((Date.now() - started) / 1000)} s`);
} else {
  const { Game, EMPTY } = await import(new URL('engine.js', WEB));
  const { actingPlayer, makeView } = await import(new URL('arena/bot-api.js', WEB));
  const { seeded, rateMove, policyMove } = await import(new URL('analysis.js', WEB));
  const o = workerData;

  // a bot as the simulation bot: it sees the position, without memory of the game
  const asPolicy = (bot) => (game) => {
    const id = actingPlayer(game);
    if (id === undefined) return null;
    const legal = game.legalMoves(id);
    if (!legal.length) return null;
    const inPlay = new Set(game.cm.deck);
    for (const p of game.cm.players) for (const c of game.cm.hand(p)) inPlay.add(c);
    for (const pair of game.cm.middle) for (const c of pair) if (c !== EMPTY) inPlay.add(c);
    const discard = new Set();
    for (let c = 0; c < 52; c++) if (!inPlay.has(c)) discard.add(c);
    return [id, bot(makeView(game, id, { known: new Map(), discard, history: [] }, legal))];
  };
  let policy;
  if (o.sim === 'current') policy = policyMove;
  else if (o.sim === 'mix') {
    const simple = asPolicy(await loadBot('simple'));
    policy = (game, random) => (random() < 0.5 ? policyMove : simple)(game, random);
  } else policy = asPolicy(await loadBot(o.sim));
  const opponent = await loadBot(o.opponents);

  const clean = (move) => {
    if (!move || typeof move !== 'object') return null;
    if (move.type !== 'play') return { type: move.type };
    return { type: 'play', cards: [...new Set(move.cards)], slot: move.slot ?? 0 };
  };
  const result = { games: 0, durak: 0, unfinished: 0 };

  for (const g of o.games) {
    const ids = Array.from({ length: o.players }, (_, i) => i + 1);
    const hero = 1 + (g % o.players);
    const game = Game.deal(ids, seeded(1000003 + g));
    // what the bots know (as in playGame, bot-api.js) and what the analysis knows (as in replayStates, engine.js)
    const track = { known: new Map(ids.map((id) => [id, new Set()])), discard: new Set(), history: [] };
    const seen = new Set();
    const shown = new Map(ids.map((id) => [id, new Set()]));
    const remember = () => {
      for (const id of ids) for (const c of game.cm.hand(id)) seen.add(c);
      for (const pair of game.cm.middle) for (const c of pair) if (c !== EMPTY) seen.add(c);
    };
    remember();
    let durak = -1;
    for (let moves = 0; moves < 3000; moves++) {
      const r = game.result();
      if (r !== undefined) { durak = r; break; }
      const id = actingPlayer(game);
      if (id === undefined) break;
      const legal = game.legalMoves(id);
      if (!legal.length) break;
      let move;
      if (id === hero) {
        const rating = rateMove({ game, seen, shown }, { by: id, move: legal[0] }, o.rollouts, g * 7717 + moves, policy);
        move = !rating || rating.grade === 'forced' ? legal[0] : rating.best ?? legal[0];
      } else {
        move = clean(opponent(makeView(game, id, track, legal)));
      }
      const tableBefore = game.cm.middle.flat().filter((c) => c !== EMPTY);
      const tableSet = new Set(tableBefore);
      const reflected = move?.type === 'pass_on' ? game.battle?.reflectCard(id) : undefined;
      const before = game.fingerprint();
      if (move) game.apply(id, move);
      if (!move || game.fingerprint() === before) {
        move = legal.find((m) => m.type === 'pick_up') ?? legal.find((m) => m.type === 'ok') ?? legal[0];
        game.apply(id, move);
      }
      track.history.push([id, move.type, move.cards ? [...move.cards] : []]);
      if (move.type === 'play') for (const c of move.cards) track.known.get(id).delete(c);
      const tableNow = new Set(game.cm.middle.flat());
      for (const c of tableBefore) {
        if (tableNow.has(c)) continue;
        const holder = ids.find((other) => game.cm.hand(other).includes(c));
        if (holder !== undefined) track.known.get(holder).add(c);
        else track.discard.add(c);
      }
      remember();
      for (const p of ids) {
        const hand = game.cm.hand(p);
        const known = shown.get(p);
        for (const c of known) if (!hand.includes(c)) known.delete(c);
        for (const c of hand) if (tableSet.has(c) || c === game.cm.trumpCard) known.add(c);
      }
      if (reflected !== undefined) shown.get(id).add(reflected);
    }
    result.games++;
    if (durak < 0) result.unfinished++;
    else if (durak === hero) result.durak++;
  }
  parentPort.postMessage(result);
}
