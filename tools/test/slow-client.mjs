#!/usr/bin/env node
// One player who does not read what the server sends must not hold up everybody else (tools/test/README.md).
// Starts the C++ server on a free port and talks to it without a browser (Node 22). About 10 seconds.
//
//   node tools/test/slow-client.mjs [--server build_test/Server/DurakServer]
//
// The slow player sends pings and never reads the answers, until the buffers between the server and them are full.
// Then somebody in their room chats, so the game thread has a message for the slow player too. Meanwhile a third
// player asks for the open rooms again and again. Checks:
// - every answer to the third player comes quickly (before, the game thread waited up to 5 s for the slow player);
// - the server drops the slow player, so what waits for them can not grow without end.

import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
// as in web/js/protocol.js (which needs a browser)
const MessageType = { CLIENT_CONNECT_EVENT: 10, ROOM_UPDATE: 12, CLIENT_ROOM_LIST_REQUEST: 22, ROOM_LIST_UPDATE: 23, CLIENT_CHAT_EVENT: 24 };
const MAX_ANSWER_MS = 1000; // normally a few ms; a blocked game thread took up to 5000
const DROPPED_WITHIN_MS = 15000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const serverPath = option('--server') ?? ['build_test', 'build'].map((d) => join(ROOT, d, 'Server/DurakServer')).find(existsSync);
if (!serverPath || !existsSync(serverPath)) {
  console.log('slow client: no server binary: build it first (tools/test/run.sh builds it in build_test/) or pass --server');
  process.exit(1);
}

const port = await freePort();
const env = { ...process.env, DURAK_PORT: String(port), DURAK_BIND: '127.0.0.1', DURAK_WEB_ROOT: join(ROOT, 'web') };
for (const key of ['DURAK_SUPABASE_URL', 'DURAK_SUPABASE_KEY', 'DURAK_RANKED_RESULT_SECRET', 'DURAK_BOTS_DIR', 'DURAK_ARENA_DIR', 'DURAK_REPLAY_DIR', 'DURAK_TRUST_PROXY']) delete env[key];
let serverLog = '';
const server = spawn(serverPath, [], { env, cwd: ROOT });
const onLog = (d) => { serverLog = (serverLog + d).slice(-20000); };
server.stdout.on('data', onLog);
server.stderr.on('data', onLog);

/** A normal player. next(type) waits for the next message of that type and returns its content. */
async function player() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const waiting = [];
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const i = waiting.findIndex((w) => (w.type === 'hello' ? message.session : message.message_type === w.type));
    if (i >= 0) waiting.splice(i, 1)[0].resolve(message.content ?? message);
  };
  const next = (type, ms = 10000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no message ${type} within ${ms / 1000} s`)), ms);
    waiting.push({ type, resolve: (content) => { clearTimeout(timer); resolve(content); } });
  });
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('no connection')); });
  const hello = next('hello');
  ws.send(JSON.stringify({ session: '' }));
  await hello;
  return { next, send: (type, content) => ws.send(JSON.stringify({ message_type: type, content })), close: () => ws.close() };
}

/** One frame of a websocket client (payload up to 65535 bytes, masked with zeros). */
function frame(opcode, payload) {
  const body = Buffer.from(payload);
  const head = body.length < 126 ? Buffer.from([0x80 | opcode, 0x80 | body.length])
    : Buffer.from([0x80 | opcode, 0x80 | 126, body.length >> 8, body.length & 255]);
  return Buffer.concat([head, Buffer.alloc(4), body]);
}

/** The slow player: a plain socket, because a browser's WebSocket always reads. */
async function slowPlayer() {
  const socket = connect(port, '127.0.0.1');
  const slow = { socket, closed: false };
  socket.on('error', () => { slow.closed = true; });
  socket.on('close', () => { slow.closed = true; });
  const until = (text) => new Promise((resolve) => {
    let got = '';
    const onData = (d) => { got += d.toString('latin1'); if (got.includes(text)) { socket.off('data', onData); resolve(got); } };
    socket.on('data', onData);
  });
  socket.write(`GET /ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
    + `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`);
  await until('\r\n\r\n');
  socket.write(frame(1, JSON.stringify({ session: '' })));
  await until('"client_id"');
  const answer = until('"code"');
  socket.write(frame(1, JSON.stringify({ message_type: MessageType.CLIENT_CONNECT_EVENT, content: { username: 'Slow', room: '' } })));
  slow.room = /"code":"(\w+)"/.exec(await answer)[1];
  return slow;
}

let failure = null;
const results = [];
try {
  if (!(await waitForHttp(`http://127.0.0.1:${port}/healthz`))) throw new Error('the server did not start');
  const slow = await slowPlayer();
  const friend = await player();
  const joined = friend.next(MessageType.ROOM_UPDATE);
  friend.send(MessageType.CLIENT_CONNECT_EVENT, { username: 'Friend', room: slow.room });
  await joined;
  const other = await player();

  // from now on the slow player reads nothing, but asks for answers until the server stops taking more or drops them
  slow.socket.pause();
  const pings = Buffer.concat(Array(500).fill(frame(9, 'x'.repeat(125))));
  const started = Date.now();
  let stalled = false;
  while (!slow.closed && !stalled && Date.now() - started < DROPPED_WITHIN_MS) {
    if (slow.socket.write(pings)) { await sleep(0); continue; }
    stalled = await Promise.race([new Promise((r) => { slow.socket.once('drain', () => r(false)); slow.socket.once('close', () => r(false)); }), sleep(500).then(() => true)]);
  }
  const filled = Date.now() - started;

  // the room chats, and somebody else asks for the open rooms
  const times = [];
  for (let i = 0; i < 20; i++) {
    if (i % 5 === 0) friend.send(MessageType.CLIENT_CHAT_EVENT, { text: `hello ${i}` });
    const asked = performance.now();
    const rooms = other.next(MessageType.ROOM_LIST_UPDATE, 30000);
    other.send(MessageType.CLIENT_ROOM_LIST_REQUEST, {});
    await rooms;
    times.push(performance.now() - asked);
    await sleep(100);
  }
  const slowest = Math.max(...times);
  results.push(`buffers full after ${(filled / 1000).toFixed(1)} s, the slowest answer to another player took ${slowest.toFixed(0)} ms`);
  if (slowest > MAX_ANSWER_MS) {
    throw new Error(`another player waited ${(slowest / 1000).toFixed(1)} s for an answer: one player who does not read holds up the server`);
  }
  // resumed: a paused socket does not notice that it was closed
  slow.socket.resume();
  while (!slow.closed && Date.now() - started < DROPPED_WITHIN_MS + 5000) await sleep(50);
  if (!slow.closed) throw new Error('the player who reads nothing was never dropped');
  results.push('the player who reads nothing was dropped');
  friend.close();
  other.close();
} catch (error) {
  failure = error;
} finally {
  server.kill('SIGTERM');
}

for (const line of results) console.log(`slow client: ${line}`);
if (failure) {
  console.log(`slow client: FAILED: ${failure.message}`);
  console.log('the end of the server log:');
  console.log(serverLog.split('\n').slice(-15).map((line) => `  | ${line}`).join('\n'));
  process.exit(1);
}
process.exit(0);
