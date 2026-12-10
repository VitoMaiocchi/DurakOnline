#!/usr/bin/env node
// The real server's HTTP caching and connection limits (tools/test/README.md), without a browser: starts the C++
// server on a free port and talks to it with fetch and WebSocket (Node 22). About 6 seconds.
//
//   node tools/test/server-limits.mjs [--server build_test/Server/DurakServer]
//
// Checks:
// - a file the browser already has comes back as "304 Not Modified" (ETag), a changed one in full;
// - an address that connects and drops again and again keeps at most 8 sessions waiting for a reconnect: the
//   oldest ends early, the others can still be resumed (Networking/src/network_server.cpp, MAX_DORMANT_PER_IP).
//
// Needs the server built (tools/test/run.sh builds it in build_test/) and Node 22.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_DORMANT_PER_IP = 8; // as in network_server.cpp

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const serverPath = option('--server') ?? ['build_test', 'build'].map((d) => join(ROOT, d, 'Server/DurakServer')).find(existsSync);
if (!serverPath || !existsSync(serverPath)) {
  console.log('server limits: no server binary: build it first (tools/test/run.sh builds it in build_test/) or pass --server');
  process.exit(1);
}

const port = await freePort();
const env = { ...process.env, DURAK_PORT: String(port), DURAK_BIND: '127.0.0.1', DURAK_WEB_ROOT: join(ROOT, 'web') };
for (const key of ['DURAK_SUPABASE_URL', 'DURAK_SUPABASE_KEY', 'DURAK_RANKED_RESULT_SECRET', 'DURAK_BOTS_DIR', 'DURAK_ARENA_DIR', 'DURAK_REPLAY_DIR', 'DURAK_TRUST_PROXY']) delete env[key];
let serverLog = '';
const logWaiters = [];
const server = spawn(serverPath, [], { env, cwd: ROOT });
const onLog = (d) => {
  serverLog = (serverLog + d).slice(-20000);
  for (const waiter of [...logWaiters]) if (waiter.pattern.test(serverLog)) waiter.resolve();
};
server.stdout.on('data', onLog);
server.stderr.on('data', onLog);
const base = `http://127.0.0.1:${port}`;

/** Resolves when the server's log matches `pattern`, or fails after `ms` with `what`. */
function logLine(pattern, ms, what) {
  if (pattern.test(serverLog)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const waiter = { pattern, resolve: () => { clearTimeout(timer); logWaiters.splice(logWaiters.indexOf(waiter), 1); resolve(); } };
    const timer = setTimeout(() => { logWaiters.splice(logWaiters.indexOf(waiter), 1); reject(new Error(`no "${what}" in the server log after ${ms / 1000} s`)); }, ms);
    logWaiters.push(waiter);
  });
}

/**
 * One websocket session: sends the hello with `token` ('' = a new session) and returns the server's answer
 * { session, client_id, resumed }, then drops the connection like a phone losing its signal (no "leave").
 * The server allows 10 new connections per address at once and one every 5 s after that: a refused upgrade
 * (429) is tried again until `ms` has passed.
 */
async function session(token, ms = 10000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const answer = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      ws.onopen = () => ws.send(JSON.stringify({ session: token }));
      ws.onmessage = ({ data }) => { ws.close(); resolve(JSON.parse(data)); };
      ws.onerror = () => resolve(null); // refused (429): the address used up its new connections for now
    });
    if (answer) return answer;
    if (Date.now() > deadline) throw new Error(`the server refused new connections for ${ms / 1000} s`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

const results = [];
let failure = null;
try {
  if (!(await waitForHttp(`${base}/`))) throw new Error('the server did not start');

  // 1. HTTP caching: a file the browser already has comes back as "304 Not Modified", not again in full
  const first = await fetch(`${base}/js/app.js`);
  const bytes = (await first.arrayBuffer()).byteLength;
  const etag = first.headers.get('etag');
  if (!etag) throw new Error('/js/app.js came without an ETag: browsers download every file again on each visit');
  const again = await fetch(`${base}/js/app.js`, { headers: { 'If-None-Match': etag } });
  const againBytes = (await again.arrayBuffer()).byteLength;
  if (again.status !== 304) {
    throw new Error(`/js/app.js came again in full (HTTP ${again.status}, ${againBytes} bytes) although the browser sent its ETag ${etag}`);
  }
  const changed = await fetch(`${base}/js/app.js`, { headers: { 'If-None-Match': '"0123456789abcdef"' } });
  if (changed.status !== 200) throw new Error(`/js/app.js with an old ETag answered HTTP ${changed.status} instead of the file`);
  await changed.arrayBuffer();
  results.push(`caching: a file the browser has: 304 with ${againBytes} bytes (instead of ${bytes})`);

  // 2. waiting sessions: one more than allowed connects and drops; the oldest ends early, the next is still there
  const dropped = [];
  for (let i = 0; i <= MAX_DORMANT_PER_IP; i++) dropped.push(await session(''));
  const oldest = dropped[0];
  const second = dropped[1];
  await logLine(new RegExp(`session ${oldest.client_id} ended early`), 5000, `session ${oldest.client_id} ended early`);
  // the second first: trying the oldest makes a new session, and when that drops the second becomes the oldest
  const resumeSecond = await session(second.session);
  if (!resumeSecond.resumed || resumeSecond.client_id !== second.client_id) {
    throw new Error(`the second-oldest dropped session could not be resumed (${JSON.stringify(resumeSecond)}): the limit ended more than the oldest`);
  }
  const resumeOldest = await session(oldest.session);
  if (resumeOldest.resumed) {
    throw new Error(`the oldest of ${dropped.length} dropped sessions could still be resumed: one address can keep more than ${MAX_DORMANT_PER_IP} sessions waiting`);
  }
  results.push(`waiting sessions: ${dropped.length} dropped from one address, the oldest ended, the others can reconnect`);
} catch (error) {
  failure = error;
} finally {
  server.kill('SIGTERM');
}

if (failure) {
  console.log(`server limits: FAILED: ${failure.message}`);
  console.log('the end of the server log:');
  console.log(serverLog.split('\n').slice(-15).map((line) => `  | ${line}`).join('\n'));
  process.exit(1);
}
for (const line of results) console.log(`server limits: ${line}`);
