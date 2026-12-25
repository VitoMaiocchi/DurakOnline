#!/usr/bin/env node
// The real server's HTTP caching and connection limits (tools/test/README.md), without a browser: starts the C++
// server on a free port and talks to it with fetch and WebSocket (Node 22). About 8 seconds.
//
//   node tools/test/server-limits.mjs [--server build_test/Server/DurakServer]
//
// Checks:
// - a file the browser already has comes back as "304 Not Modified" (ETag), a changed one in full;
// - an address that connects and drops again and again keeps at most 8 sessions waiting for a reconnect: the
//   oldest ends early, the others can still be resumed (Networking/src/network_server.cpp, MAX_DORMANT_PER_IP);
// - a private design (DURAK_PRIVATE_THEMES) is hidden from guests and other players, and a chosen player who signs
//   in (at a fake Supabase in this file) gets it, never in a way that lets a cache hand it on.
//
// Needs the server built (tools/test/run.sh builds it in build_test/) and Node 22.

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, waitForHttp } from './browser.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_DORMANT_PER_IP = 8; // as in network_server.cpp
const CLIENT_AUTH_EVENT = 16; // web/js/protocol.js
const AUTH_UPDATE = 17;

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
// a fake Supabase: the access token "token.<username>.x" belongs to that player
const PLAYERS = { friend: '11111111-1111-4111-8111-111111111111', stranger: '22222222-2222-4222-8222-222222222222',
  early: '33333333-3333-4333-8333-333333333333', undated: '44444444-4444-4444-8444-444444444444' };
const CREATED = { friend: '2026-12-24T12:40:00.5Z', stranger: '2026-12-24T12:40:00Z', early: '2026-12-24T12:39:59.999999Z' };
const supabase = createServer((request, response) => {
  const name = /^Bearer token\.(\w+)\.x$/.exec(request.headers.authorization ?? '')?.[1];
  const id = PLAYERS[name];
  response.writeHead(id ? 200 : 401, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(!id ? {} : request.url.startsWith('/auth/v1/user') ? { id, created_at: CREATED[name] } : [{ username: name }]));
});
await new Promise((r) => supabase.listen(0, '127.0.0.1', r));
Object.assign(env, {
  DURAK_SUPABASE_URL: `http://127.0.0.1:${supabase.address().port}`, DURAK_SUPABASE_KEY: 'sb_publishable_test',
  DURAK_PRIVATE_THEMES: 'onepiece', DURAK_PRIVATE_THEME_USERS: 'someone, Friend',
  DURAK_PRIVATE_THEME_BEFORE: '2026-12-24T12:40:00Z',
});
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

/** Signs in as `name` and returns the theme key the server answers with ('' = none). */
async function themeKey(name, ms = 30000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const answer = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      const timer = setTimeout(() => { ws.close(); resolve(null); }, 5000);
      const done = (value) => { clearTimeout(timer); ws.close(); resolve(value); };
      ws.onopen = () => ws.send(JSON.stringify({ session: '' }));
      ws.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.session) ws.send(JSON.stringify({ message_type: CLIENT_AUTH_EVENT, content: { access_token: `token.${name}.x` } }));
        else if (message.message_type === AUTH_UPDATE && message.content.signed_in) done(message.content);
      };
      ws.onerror = () => { clearTimeout(timer); resolve(null); }; // refused (429); no close(): Node 22 recurses
    });
    if (answer) return answer.theme_key;
    if (Date.now() > deadline) throw new Error(`${name} could not sign in`);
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
  for (let i = 0; i <= MAX_DORMANT_PER_IP; i++) {
    dropped.push(await session(''));
    // each connection has its own server thread: let this one start waiting before the next, or "oldest" is a race
    await new Promise((r) => setTimeout(r, 200));
  }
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

  // 3. private designs: only a chosen player gets them
  const files = ['theme.json', 'theme.css', 'back.css', 'img/king.svg', 'img/ink-mask.png'].map((f) => `/themes/onepiece/${f}`);
  const look = async (who, cookie, allowed) => {
    const headers = cookie ? { Cookie: cookie } : {};
    for (const file of [...files, files[0].replace('onepiece', '%6fnepiece')]) {
      const answer = await fetch(base + file, { headers });
      await answer.arrayBuffer();
      if (answer.status !== (allowed ? 200 : 404)) throw new Error(`${who} got HTTP ${answer.status} for the private file ${file}`);
      const caching = answer.headers.get('cache-control') ?? '';
      if (allowed && !caching.includes('private')) throw new Error(`${file} was sent with "Cache-Control: ${caching}": Cloudflare would hand it to everybody`);
    }
    const list = await fetch(`${base}/themes/index.json`, { headers });
    const ids = (await list.json()).map((theme) => theme.id);
    if (ids.includes('onepiece') !== allowed) throw new Error(`${who} ${allowed ? 'does not see' : 'sees'} the private design in the list (${ids})`);
    if (!ids.includes('ascii')) throw new Error(`${who} does not see the public design ascii in the list (${ids})`);
    if (!list.headers.get('cache-control').includes('private')) throw new Error('the list of designs may be cached for everybody');
  };
  await look('a guest', '', false);
  await look('a guest with a made-up key', `durak-themes=${'0'.repeat(64)}`, false);
  for (const [name, who] of [['stranger', 'a new player who is not on the list'], ['undated', 'a player whose account has no date']]) {
    const key = await themeKey(name);
    if (key !== '') throw new Error(`${who} got the theme key "${key}"`);
  }
  for (const [name, who] of [['friend', 'a new player on the list'], ['early', 'a player with an older account']]) {
    const key = await themeKey(name);
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error(`${who} got no theme key ("${key}")`);
    await look(who, `other=1; durak-themes=${key}`, true);
  }
  results.push('private designs: hidden from guests and new players, older accounts and players on the list get them, no shared caching');
} catch (error) {
  failure = error;
} finally {
  server.kill('SIGTERM');
  supabase.close();
}

if (failure) {
  console.log(`server limits: FAILED: ${failure.message}`);
  console.log('the end of the server log:');
  console.log(serverLog.split('\n').slice(-15).map((line) => `  | ${line}`).join('\n'));
  process.exit(1);
}
for (const line of results) console.log(`server limits: ${line}`);
