#!/usr/bin/env node
// A ranked result that could not be booked yet survives a restart of the server (tools/test/README.md). Starts the
// C++ server with a fake Durak Ranked (in this file) and plays ranked games without a browser (Node 22). About 5 seconds.
//
//   node tools/test/saved-results.mjs [--server build_test/Server/DurakServer]
//
// Checks (Server/include/accounts.hpp, DURAK_RESULT_DIR):
// - Durak Ranked is down when a ranked game ends and the server is killed: the next start books exactly that result,
//   and the one after that nothing. It is a speedrun, which it must still be after the restart (its own rating);
// - what is saved holds neither the secret nor a name;
// - a result that is refused for good is not tried again, but kept as <game reference>.refused.

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// as in web/js/protocol.js (which needs a browser)
const MessageType = { GAME_STATE_UPDATE: 6, CLIENT_ACTION_EVENT: 9, CLIENT_CONNECT_EVENT: 10, ROOM_UPDATE: 12, CLIENT_AUTH_EVENT: 16, AUTH_UPDATE: 17, CLIENT_ROOM_EDIT_EVENT: 32 };
const SPEEDRUN_ON = 11;
const READY = 3;
const CLOSE_LEAVE = 4000; // network_server.cpp: the player leaves on purpose
const SECRET = 'test_secret_test_secret_test_secret_1234';
const PLAYERS = { anna: '11111111-1111-4111-8111-111111111111', boris: '22222222-2222-4222-8222-222222222222', carla: '33333333-3333-4333-8333-333333333333' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const serverPath = option('--server') ?? ['build_test', 'build'].map((d) => join(ROOT, d, 'Server/DurakServer')).find(existsSync);
if (!serverPath || !existsSync(serverPath)) {
  console.log('saved results: no server binary: build it first (tools/test/run.sh builds it in build_test/) or pass --server');
  process.exit(1);
}

// the fake Durak Ranked: "token.<name>.x" signs in that player; bookings are answered with `bookingStatus`
let bookingStatus = 503;
const bookings = [];
const ranked = createServer(async (request, response) => {
  let body = '';
  for await (const part of request) body += part;
  if (request.url === '/rest/v1/rpc/record_online_game') {
    bookings.push(JSON.parse(body));
    response.writeHead(bookingStatus, { 'Content-Type': 'application/json' });
    response.end(bookingStatus === 200 ? '"00000000-0000-4000-8000-000000000000"' : '{"message":"no"}');
    return;
  }
  const name = /^Bearer token\.(\w+)\.x$/.exec(request.headers.authorization ?? '')?.[1];
  const id = PLAYERS[name];
  response.writeHead(id ? 200 : 401, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(!id ? {} : request.url.startsWith('/auth/v1/user') ? { id, created_at: '2026-12-01T00:00:00Z' } : [{ username: name }]));
});
await new Promise((r) => ranked.listen(0, '127.0.0.1', r));

const dir = mkdtempSync(join(tmpdir(), 'durak-results-'));
let serverLog = '';
let server = null;
let port = 0;

async function start() {
  port = await freePort();
  const env = { ...process.env, DURAK_PORT: String(port), DURAK_BIND: '127.0.0.1', DURAK_WEB_ROOT: join(ROOT, 'web'), DURAK_RESULT_DIR: dir,
    DURAK_SUPABASE_URL: `http://127.0.0.1:${ranked.address().port}`, DURAK_SUPABASE_KEY: 'sb_publishable_test', DURAK_RANKED_RESULT_SECRET: SECRET };
  for (const key of ['DURAK_BOTS_DIR', 'DURAK_ARENA_DIR', 'DURAK_REPLAY_DIR', 'DURAK_TRUST_PROXY']) delete env[key];
  server = spawn(serverPath, [], { env, cwd: ROOT });
  const onLog = (d) => { serverLog = (serverLog + d).slice(-20000); };
  server.stdout.on('data', onLog);
  server.stderr.on('data', onLog);
  if (!(await waitForHttp(`http://127.0.0.1:${port}/healthz`))) throw new Error('the server did not start');
}

/** Stops the server like a crash or a power cut: nothing can be saved on the way out. */
async function kill() {
  const gone = new Promise((r) => { server.once('exit', r); });
  server.kill('SIGKILL');
  await gone;
}

async function until(what, condition, ms = 10000) {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`${what}: did not happen within ${ms / 1000} s`);
    await sleep(20);
  }
}

/** A signed-in player: messages holds everything the server sent. */
async function player(name) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const messages = [];
  ws.onmessage = ({ data }) => messages.push(JSON.parse(data));
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('no connection')); });
  const send = (type, content) => ws.send(JSON.stringify({ message_type: type, content }));
  const last = (type) => messages.filter((m) => m.message_type === type).at(-1)?.content;
  ws.send(JSON.stringify({ session: '' }));
  await until('the session', () => messages.some((m) => m.session));
  send(MessageType.CLIENT_AUTH_EVENT, { access_token: `token.${name}.x` });
  await until(`${name} signing in`, () => last(MessageType.AUTH_UPDATE)?.signed_in);
  return { ws, send, last };
}

/** A ranked game (or speedrun) that anna loses by leaving it. */
async function playRanked(speedrun = false) {
  const [anna, boris, carla] = [await player('anna'), await player('boris'), await player('carla')];
  anna.send(MessageType.CLIENT_CONNECT_EVENT, { username: '', room: '', ranked: true });
  await until('the room', () => anna.last(MessageType.ROOM_UPDATE));
  const { code } = anna.last(MessageType.ROOM_UPDATE);
  for (const other of [boris, carla]) {
    other.send(MessageType.CLIENT_CONNECT_EVENT, { username: '', room: code });
    await until('joining', () => other.last(MessageType.ROOM_UPDATE));
  }
  if (speedrun) {
    anna.send(MessageType.CLIENT_ROOM_EDIT_EVENT, { edit: SPEEDRUN_ON });
    await until('the speedrun', () => carla.last(MessageType.ROOM_UPDATE).speedrun);
  }
  for (const each of [anna, boris, carla]) each.send(MessageType.CLIENT_ACTION_EVENT, { action: READY });
  await until('the start of the game', () => serverLog.includes(`room ${code}: starting a new game`));
  anna.ws.close(CLOSE_LEAVE);
  await until('the end of the game', () => serverLog.includes(`room ${code}: game ended`));
}

let failure = null;
const results = [];
try {
  await start();
  await playRanked(true);
  await until('the first try to book the result', () => bookings.length === 1);
  const [lost] = bookings;
  if (lost.p_durak !== PLAYERS.anna || lost.p_players.length !== 3) throw new Error(`the wrong result: ${JSON.stringify(lost)}`);
  if (lost.p_speedrun !== true) throw new Error('a ranked speedrun was not booked as one: it would count for the Online rating');
  await kill();
  const files = readdirSync(dir);
  if (files.join() !== `${lost.p_game_ref}.json`) throw new Error(`after the server was killed the folder should hold the result, but it holds: ${files.join(', ') || 'nothing'}`);
  const saved = readFileSync(join(dir, files[0]), 'utf8');
  if (saved.includes(SECRET) || /anna|boris|carla/.test(saved)) throw new Error('the saved result holds the secret or a name');

  bookings.length = 0;
  bookingStatus = 200;
  await start();
  await until('booking the saved result after the restart', () => bookings.length === 1 && readdirSync(dir).length === 0);
  if (JSON.stringify(bookings[0]) !== JSON.stringify(lost)) throw new Error(`another result was booked: ${JSON.stringify(bookings[0])} instead of ${JSON.stringify(lost)}`);
  results.push('a result that could not be booked before the server was killed is booked after the restart');

  bookings.length = 0;
  bookingStatus = 400;
  await playRanked();
  await until('keeping the refused result', () => readdirSync(dir).some((name) => name.endsWith('.refused')));
  const [refused] = bookings;
  if ('p_speedrun' in refused) throw new Error('a normal ranked game was booked as a speedrun');
  await kill();
  await start();
  await sleep(1500);
  if (bookings.length !== 1) throw new Error(`after a refusal and a restart there should be no more tries, but there were ${bookings.length - 1}`);
  if (readdirSync(dir).join() !== `${refused.p_game_ref}.refused`) throw new Error(`the folder should hold only the refused result: ${readdirSync(dir)}`);
  results.push('a booked result is not booked again; a refused one is kept, but not tried again');
} catch (error) {
  failure = error;
} finally {
  server?.kill('SIGTERM');
  ranked.close();
  rmSync(dir, { recursive: true, force: true });
}

for (const line of results) console.log(`saved results: ${line}`);
if (failure) {
  console.log(`saved results: FAILED: ${failure.message}`);
  console.log('the end of the server log:');
  console.log(serverLog.split('\n').slice(-15).map((line) => `  | ${line}`).join('\n'));
  process.exit(1);
}
process.exit(0);
