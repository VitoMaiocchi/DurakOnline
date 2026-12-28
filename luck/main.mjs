#!/usr/bin/env node
// The luck service: books the luck of every ranked game into Durak Ranked, for its luck ranking
// among friends (Durak Ranked migration 202612160001_online_luck.sql).
//
// It reads the game server's replays (read-only), computes the luck of every finished ranked game
// with the game review's own code (compute.mjs) and sends it to Durak Ranked's RPC
// record_online_luck with the same secret as the results (DURAK_RANKED_RESULT_SECRET). What it
// has booked is kept in LUCK_DIR/state.json, so every game is computed once; when the analysis
// changes (ANALYSIS_VERSION) all games are computed again.
//
//   node luck/main.mjs                 runs for ever: looks for new games every LUCK_POLL_SECONDS
//   node luck/main.mjs --once          books what is new, then ends (also the first backfill)
//   node luck/main.mjs --dry-run DIR   prints the luck of the ranked replays in DIR, books nothing
//
// A replay names its players by their Durak Ranked username, in seat order, never by account id.
// The log only shows game references.

import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANALYSIS_VERSION, gameLuck } from './compute.mjs';

const REPLAY_NAME = /^[0-9a-f]{32}\.json$/;
const MAX_TRIES = 30;           // a game Durak Ranked does not know yet is asked again this often (one poll apart)
const POLL_SECONDS = Math.max(10, Number(process.env.LUCK_POLL_SECONDS) || 60);

const replayDir = process.env.DURAK_REPLAY_DIR || '/data/replays';
const stateDir = process.env.LUCK_DIR || '/data/luck';
const supabaseUrl = (process.env.DURAK_SUPABASE_URL || '').replace(/\/+$/, '');
const apiKey = process.env.DURAK_SUPABASE_KEY || '';
const secret = process.env.DURAK_RANKED_RESULT_SECRET || '';

/** The finished ranked games in a folder, oldest first: [{ ref, path }]. */
function rankedReplays(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    if (!REPLAY_NAME.test(name)) continue;
    const path = join(dir, name);
    try { found.push({ ref: name.slice(0, 32), path, time: statSync(path).mtimeMs }); } catch { /* removed meanwhile */ }
  }
  return found.sort((a, b) => a.time - b.time);
}

/** The recording, if it is a finished ranked game with a durak (only those are booked), else null. */
function readRanked(path) {
  let replay;
  try { replay = JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
  if (!replay?.ranked || !replay.ended_at || !replay.durak || !Array.isArray(replay.steps)) return null;
  const n = replay.players?.length ?? 0;
  return n >= 3 && n <= 8 ? replay : null; // like record_online_luck
}

function loadState() {
  try {
    const s = JSON.parse(readFileSync(join(stateDir, 'state.json'), 'utf8'));
    return { done: s.done ?? {}, tries: s.tries ?? {} };
  } catch {
    return { done: {}, tries: {} };
  }
}

function saveState(state) {
  const file = join(stateDir, 'state.json');
  writeFileSync(`${file}.tmp`, JSON.stringify(state));
  renameSync(`${file}.tmp`, file);
}

/** Sends one game: 'booked', 'unknown' (Durak Ranked does not know the game or its players), 'retry' or 'refused'. */
async function book(ref, luck) {
  // a legacy anon key is a JWT and also goes into Authorization; a publishable key only into apikey
  const headers = { 'Content-Type': 'application/json', apikey: apiKey };
  if (!apiKey.startsWith('sb_publishable_')) headers.Authorization = `Bearer ${apiKey}`;
  const body = {
    p_secret: secret,
    p_game_ref: ref,
    p_usernames: luck.players.map((p) => p.name),
    p_luck: luck.players.map((p) => round(p.total)),
    p_deal: luck.players.map((p) => round(p.deal)),
    p_draws: luck.players.map((p) => round(p.draws)),
    p_version: luck.version,
  };
  let response;
  try {
    response = await fetch(`${supabaseUrl}/rest/v1/rpc/record_online_luck`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    });
  } catch {
    console.error(`luck of ${ref}: Durak Ranked not reachable`);
    return 'retry';
  }
  const text = await response.text();
  if (response.ok) return text.trim() === 'true' ? 'booked' : 'unknown';
  console.error(`luck of ${ref}: refused (HTTP ${response.status}): ${text.slice(0, 200).replace(/\s+/g, ' ')}`);
  return response.status === 429 || response.status >= 500 ? 'retry' : 'refused';
}

const round = (x) => Math.round(x * 100) / 100;

// the luck of games Durak Ranked did not know yet, so asking again does not compute it again
const computed = new Map();

/** One pass over the replays: books every game that is not booked with this analysis version yet. */
async function pass(state) {
  let booked = 0;
  for (const { ref, path } of rankedReplays(replayDir)) {
    if (state.done[ref] === ANALYSIS_VERSION) continue;
    if ((state.tries[ref] ?? 0) >= MAX_TRIES) continue;
    const replay = readRanked(path);
    if (!replay) { state.done[ref] = ANALYSIS_VERSION; continue; } // not a ranked result: nothing to book
    let luck = computed.get(ref);
    try {
      luck ??= gameLuck(replay);
    } catch (error) {
      console.error(`luck of ${ref}: could not be computed: ${error?.message ?? error}`);
      state.done[ref] = ANALYSIS_VERSION;
      saveState(state);
      continue;
    }
    const result = await book(ref, luck);
    if (result === 'retry') break; // Durak Ranked is away: try the rest at the next poll
    if (result === 'unknown') {
      // not booked as a result yet (the result is sent right after the game), or a player renamed
      state.tries[ref] = (state.tries[ref] ?? 0) + 1;
      if (state.tries[ref] < MAX_TRIES) computed.set(ref, luck); else computed.delete(ref);
    } else {
      state.done[ref] = ANALYSIS_VERSION;
      delete state.tries[ref];
      computed.delete(ref);
      if (result === 'booked') { booked++; console.log(`luck of ${ref}: booked`); }
    }
    saveState(state);
  }
  return booked;
}

function dryRun(dir) {
  for (const { ref, path } of rankedReplays(dir)) {
    const replay = readRanked(path);
    if (!replay) continue;
    const started = Date.now();
    const luck = gameLuck(replay);
    const text = luck.players.map((p) => `${p.name} ${p.total >= 0 ? '+' : ''}${p.total.toFixed(1)}`).join(', ');
    console.log(`${ref}: ${text} (${Date.now() - started} ms)`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--dry-run') {
    if (!args[1]) { console.error('usage: node luck/main.mjs --dry-run /path/to/replays'); process.exit(2); }
    dryRun(args[1]);
    return;
  }
  if (!supabaseUrl || !apiKey || !secret) {
    console.log('Durak Ranked luck: off (DURAK_SUPABASE_URL, DURAK_SUPABASE_KEY and DURAK_RANKED_RESULT_SECRET are needed)');
    if (args[0] === '--once') return;
    // nothing to do, but stay up so that the container does not restart in a loop
    setInterval(() => {}, 1 << 30);
    return;
  }
  mkdirSync(stateDir, { recursive: true });
  const state = loadState();
  console.log(`Durak Ranked luck: on (analysis version ${ANALYSIS_VERSION})`);
  if (args[0] === '--once') {
    console.log(`luck: ${await pass(state)} games booked`);
    return;
  }
  for (;;) {
    try { await pass(state); } catch (error) { console.error(`luck: ${error?.message ?? error}`); }
    await new Promise((resolve) => setTimeout(resolve, POLL_SECONDS * 1000));
  }
}

await main();
