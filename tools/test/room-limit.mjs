#!/usr/bin/env node
// A few addresses must not be able to take every room (tools/test/README.md). Starts the C++ server on a free port,
// behind a pretended proxy (X-Forwarded-For), and talks to it without a browser (Node 22). About 20 seconds.
//
//   node tools/test/room-limit.mjs [--server build_test/Server/DurakServer]
//
// Checks (Server/include/server.hpp, BUSY_ROOMS and MAX_ROOMS_PER_ADDRESS):
// - while the server is less than half full, one address may create more than 10 rooms;
// - from then on an address with 10 or more rooms can not create another one, but can still join a room;
// - other addresses can still create rooms, and a closed room makes space for a new one.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const BUSY_ROOMS = 100; // as in server.hpp
const PER_ADDRESS = 10;
const NEW_CONNECTIONS = 10; // at once per address, then one every 5 s (network_server.cpp, HANDSHAKE_BURST_PER_IP)
// as in web/js/protocol.js (which needs a browser)
const MessageType = { SEND_POPUP: 1, CLIENT_CONNECT_EVENT: 10, ROOM_UPDATE: 12 };

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const serverPath = option('--server') ?? ['build_test', 'build'].map((d) => join(ROOT, d, 'Server/DurakServer')).find(existsSync);
if (!serverPath || !existsSync(serverPath)) {
  console.log('room limit: no server binary: build it first (tools/test/run.sh builds it in build_test/) or pass --server');
  process.exit(1);
}

const port = await freePort();
const env = { ...process.env, DURAK_PORT: String(port), DURAK_BIND: '127.0.0.1', DURAK_WEB_ROOT: join(ROOT, 'web'), DURAK_TRUST_PROXY: '1', DURAK_RECONNECT_GRACE: '1' };
for (const key of ['DURAK_SUPABASE_URL', 'DURAK_SUPABASE_KEY', 'DURAK_RANKED_RESULT_SECRET', 'DURAK_BOTS_DIR', 'DURAK_ARENA_DIR', 'DURAK_REPLAY_DIR', 'DURAK_PROXY_HEADER']) delete env[key];
let serverLog = '';
const server = spawn(serverPath, [], { env, cwd: ROOT });
const onLog = (d) => { serverLog = (serverLog + d).slice(-20000); };
server.stdout.on('data', onLog);
server.stderr.on('data', onLog);

/** A player who connects from `address` (tried again for a while if it made too many new connections). */
async function player(address, ms = 15000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'X-Forwarded-For': address } });
    const waiting = [];
    ws.onmessage = ({ data }) => { const message = JSON.parse(data); for (const w of [...waiting]) w(message); };
    const next = (wanted) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no answer within 10 s')), 10000);
      const look = (message) => {
        if (!wanted(message)) return;
        clearTimeout(timer);
        waiting.splice(waiting.indexOf(look), 1);
        resolve(message);
      };
      waiting.push(look);
    });
    const opened = await new Promise((resolve) => { ws.onopen = () => resolve(true); ws.onerror = () => resolve(false); });
    if (opened) {
      const hello = next((m) => m.session);
      ws.send(JSON.stringify({ session: '' }));
      await hello;
      /** Joins the room `room` ('' = creates one): its code, or null and the server's notice. */
      const enter = async (room = '') => {
        const answer = next((m) => m.message_type === MessageType.ROOM_UPDATE || m.message_type === MessageType.SEND_POPUP);
        ws.send(JSON.stringify({ message_type: MessageType.CLIENT_CONNECT_EVENT, content: { username: 'Player', room } }));
        const { content } = await answer;
        return { code: content.code ?? null, notice: content.code ? '' : JSON.stringify(content) };
      };
      return { enter, close: () => ws.close() };
    }
    if (Date.now() > deadline) throw new Error(`${address}: the server refused new connections`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function create(address) {
  const client = await player(address);
  const { code, notice } = await client.enter();
  if (!code) throw new Error(`${address} could not create a room: ${notice}`);
  return { client, code };
}

let failure = null;
const results = [];
try {
  if (!(await waitForHttp(`http://127.0.0.1:${port}/healthz`))) throw new Error('the server did not start');
  const crowd = '198.51.100.1';
  const rooms = await Promise.all(Array.from({ length: NEW_CONNECTIONS }, () => create(crowd)));
  rooms.push(await create(crowd));
  results.push(`${rooms.length} rooms from one address while the server is less than half full`);

  // other addresses fill the server up to one more than half
  let others = 0;
  for (let made = rooms.length, n = 1; made < BUSY_ROOMS + 1; n++) {
    const count = Math.min(NEW_CONNECTIONS - 1, BUSY_ROOMS + 1 - made);
    await Promise.all(Array.from({ length: count }, () => create(`203.0.113.${n}`)));
    made += count;
    others = n;
  }
  results.push(`${BUSY_ROOMS + 1} rooms: ${others} other addresses could create theirs`);

  const blocked = await player(crowd);
  const refused = await blocked.enter();
  if (refused.code) throw new Error(`an address with ${rooms.length} rooms created another one although the server is half full`);
  if (!refused.notice.includes('many rooms from your network')) throw new Error(`the wrong notice: ${refused.notice}`);
  const joined = await blocked.enter(rooms[0].code);
  if (joined.code !== rooms[0].code) throw new Error(`after the refusal the player could not join a room either: ${joined.notice}`);
  results.push('the address with too many rooms can not create another one, but can join one');

  // two of its rooms close (the players are gone after the grace period): 9 rooms left. Two more from a new
  // address keep the server half full, so it is the address' own count that makes the difference
  await Promise.all([create('192.0.2.1'), create('192.0.2.1')]);
  rooms[1].client.close();
  rooms[2].client.close();
  for (const { code } of [rooms[1], rooms[2]]) {
    const until = Date.now() + 10000;
    while (!serverLog.includes(`room ${code} closed`)) {
      if (Date.now() > until) throw new Error(`room ${code} was not closed`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  await create(crowd); // 9 -> 10
  const again = await (await player(crowd)).enter();
  if (again.code) throw new Error(`the address created room number ${PER_ADDRESS + 1} although the server is half full`);
  results.push('a closed room makes space for exactly one new one');
} catch (error) {
  failure = error;
} finally {
  server.kill('SIGTERM');
}

for (const line of results) console.log(`room limit: ${line}`);
if (failure) {
  console.log(`room limit: FAILED: ${failure.message}`);
  console.log('the end of the server log:');
  console.log(serverLog.split('\n').slice(-15).map((line) => `  | ${line}`).join('\n'));
  process.exit(1);
}
process.exit(0);
