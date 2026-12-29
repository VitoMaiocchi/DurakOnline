#!/usr/bin/env node
// Closed tabs must not keep bot games for long (tools/test/README.md). Starts the C++ server on a free port with its
// normal reconnect time (90 s) and talks to it without a browser (Node 22). About 40 seconds.
//
//   node tools/test/bot-room.mjs [--server build_test/Server/DurakServer]
//
// Checks (Server/include/server.hpp, BOT_ROOM_RECONNECT_SECONDS), all at the same time:
// - a player alone with bots who comes back after 5 or 25 seconds is in the same running game;
// - after 30 seconds the room is closed, and the player starts with a new session (their app shows the home screen);
// - with another real player in the room, or alone in a lobby without bots, the seat is still there after that.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BOT_ROOM_SECONDS = 30; // as in server.hpp
// as in web/js/protocol.js (which needs a browser)
const MessageType = { GAME_STATE_UPDATE: 6, CLIENT_CONNECT_EVENT: 10, ROOM_UPDATE: 12, PLAYER_UPDATE: 3, CLIENT_ROOM_EDIT_EVENT: 32 };
const GAME = 1;
const ADD_BOT = 0;

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const serverPath = option('--server') ?? ['build_test', 'build'].map((d) => join(ROOT, d, 'Server/DurakServer')).find(existsSync);
if (!serverPath || !existsSync(serverPath)) {
  console.log('bot room: no server binary: build it first (tools/test/run.sh builds it in build_test/) or pass --server');
  process.exit(1);
}

const port = await freePort();
const env = { ...process.env, DURAK_PORT: String(port), DURAK_BIND: '127.0.0.1', DURAK_WEB_ROOT: join(ROOT, 'web') };
for (const key of ['DURAK_SUPABASE_URL', 'DURAK_SUPABASE_KEY', 'DURAK_RANKED_RESULT_SECRET', 'DURAK_BOTS_DIR', 'DURAK_ARENA_DIR', 'DURAK_REPLAY_DIR', 'DURAK_RECONNECT_GRACE']) delete env[key];
let serverLog = '';
const server = spawn(serverPath, [], { env, cwd: ROOT });
const onLog = (d) => { serverLog += d; };
server.stdout.on('data', onLog);
server.stderr.on('data', onLog);

const sleep = (seconds) => new Promise((r) => setTimeout(r, seconds * 1000));

/** A connection with the session `token` ('' = a new one). */
async function connect(token = '') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const messages = [];
  ws.onmessage = ({ data }) => messages.push(JSON.parse(data));
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('no connection')); });
  /** The first message (since the connection opened) that `wanted` accepts. */
  const get = async (wanted, what) => {
    for (const end = Date.now() + 5000; Date.now() < end; await sleep(0.02)) {
      const found = messages.find(wanted);
      if (found) return found;
    }
    throw new Error(`no answer: ${what}`);
  };
  ws.send(JSON.stringify({ session: token }));
  const hello = await get((m) => m.session, 'the session');
  return {
    token: hello.session,
    resumed: hello.resumed,
    send: (type, content) => ws.send(JSON.stringify({ message_type: type, content })),
    room: async () => (await get((m) => m.message_type === MessageType.ROOM_UPDATE, 'the room')).content.code,
    running: () => get((m) => m.message_type === MessageType.GAME_STATE_UPDATE && m.content.state === GAME, 'the running game'),
    players: (count) => get((m) => m.message_type === MessageType.PLAYER_UPDATE && Object.keys(m.content.player_names).length === count, `${count} players`),
    drop: () => ws.close(), // like a closed tab or a lost network, not the Leave button
  };
}
async function enter(room = '', tutorial = false) {
  const player = await connect();
  player.send(MessageType.CLIENT_CONNECT_EVENT, { username: 'Player', room, tutorial });
  player.code = await player.room();
  return player;
}
async function expectSeat(player, what, running) {
  const back = await connect(player.token);
  if (!back.resumed) throw new Error(`${what}: the session was gone`);
  const code = await back.room();
  if (code !== player.code) throw new Error(`${what}: back in room ${code} instead of ${player.code}`);
  if (running) await back.running();
  return `${what}: ${running ? 'the same running game' : 'the seat is still there'}`;
}

async function comesBack(seconds) {
  const player = await enter('', true);
  await player.running();
  player.drop();
  await sleep(seconds);
  return expectSeat(player, `alone with bots, back after ${seconds} s`, true);
}
async function staysAway() {
  const player = await enter('', true);
  await player.running();
  player.drop();
  const start = Date.now();
  while (!serverLog.includes(`room ${player.code} closed`)) {
    if (Date.now() - start > (BOT_ROOM_SECONDS + 5) * 1000) throw new Error(`the bot room is still open after ${BOT_ROOM_SECONDS + 5} s`);
    await sleep(0.1);
  }
  const seconds = (Date.now() - start) / 1000;
  if (seconds < BOT_ROOM_SECONDS - 1) throw new Error(`the bot room closed after ${seconds.toFixed(1)} s already`);
  const back = await connect(player.token);
  if (back.resumed) throw new Error('the room is gone but the session is not: the app would wait for it forever');
  return `alone with bots, gone: the room closed after ${Math.round(seconds)} s, then a new session`;
}
async function withAFriend() {
  const player = await enter();
  const friend = await enter(player.code);
  player.send(MessageType.CLIENT_ROOM_EDIT_EVENT, { edit: ADD_BOT, player: 0 });
  await friend.players(3);
  player.drop();
  await sleep(BOT_ROOM_SECONDS + 6);
  return expectSeat(player, `a friend and a bot in the room, back after ${BOT_ROOM_SECONDS + 6} s`, false);
}
async function waitingAlone() {
  const player = await enter();
  player.drop();
  await sleep(BOT_ROOM_SECONDS + 6);
  return expectSeat(player, `alone in the lobby without bots, back after ${BOT_ROOM_SECONDS + 6} s`, false);
}

let results = [];
try {
  if (!(await waitForHttp(`http://127.0.0.1:${port}/healthz`))) throw new Error('the server did not start');
  results = await Promise.allSettled([comesBack(5), comesBack(25), staysAway(), withAFriend(), waitingAlone()]);
} catch (error) {
  results = [{ status: 'rejected', reason: error }];
} finally {
  server.kill('SIGTERM');
}

for (const r of results) console.log(`bot room: ${r.status === 'fulfilled' ? r.value : `FAILED: ${r.reason.message}`}`);
if (results.some((r) => r.status === 'rejected')) {
  console.log('the end of the server log:');
  console.log(serverLog.split('\n').slice(-15).map((line) => `  | ${line}`).join('\n'));
  process.exit(1);
}
process.exit(0);
