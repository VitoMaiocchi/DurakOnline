// Runs ONE uploaded bot, in its own process (started by main.mjs with Node's permission model: no
// file access, no child processes; the container has no network). The code comes over the IPC
// channel, never from a file.
//
// in:  { type: 'load', code }        -> { type: 'loaded' } | { type: 'error', message }
//      { type: 'load', wasm }        (a C++ bot, compiled by compile-cpp.mjs, base64)
//      { type: 'decide', id, view }  -> { type: 'move', id, move } | { type: 'error', id, message }
// The bot's console output is collected and sent along with its moves (the first lines only).
//
// A JavaScript bot runs in this process, so it is shut in further before its code is loaded:
// - it can not import anything (no node: modules, no other code), see the hook below;
// - "process" is taken away: with it, a bot could send signals to the arena and the other bots
//   (all run as the same user) or send the arena whatever messages it likes;
// - only a clean move goes back: type, slot and up to 6 card numbers.
// main.mjs also freezes this process (SIGSTOP) while it is not the bot's turn.

import { registerHooks } from 'node:module';

// the bot's code is a data: url; anything it tries to import is refused
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith('data:')) throw new Error('Bots can not import anything.');
    return nextResolve(specifier, context);
  },
});

const ipc = process; // the only reference to process from here on
const MAX_LOG_LINES = 40;
let logLines = 0;
let pendingLogs = [];
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  console[level] = (...args) => {
    if (logLines >= MAX_LOG_LINES) return;
    logLines++;
    pendingLogs.push(args.map((a) => {
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a); } catch { return String(a); }
    }).join(' ').slice(0, 300));
  };
}

// error texts for the owner: "bot.js" instead of the data: url the code was loaded from
const clean = (error) => String(error?.stack ?? error)
  .replace(/data:text\/javascript;base64,[A-Za-z0-9+/=]+/g, 'bot.js')
  .split('\n').filter((line) => !line.includes('node:internal') && !line.includes('bot-host.mjs')).join('\n')
  .slice(0, 600);

let decide = null;
const send = (message) => {
  if (pendingLogs.length) {
    message.logs = pendingLogs;
    pendingLogs = [];
  }
  ipc.send(message);
};

// what the bot returned, as a plain move; anything else in it is dropped
function cleanMove(move) {
  if (!move || typeof move !== 'object') return null;
  const type = MOVE_TYPES.includes(move.type) ? move.type : null;
  if (!type) return null;
  if (type !== 'play') return { type };
  const cards = Array.isArray(move.cards) ? move.cards.slice(0, 6).filter(Number.isInteger) : [];
  return { type, slot: Number.isInteger(move.slot) ? move.slot : 0, cards };
}

/////////////////////////
// C++ bots: WebAssembly with the interface of web/js/arena/cpp/durak_bot.hpp
/////////////////////////

const ROLE_NUMBERS = { attacker: 0, defender: 1, 'co-attacker': 2, idle: 3 };
const MOVE_TYPES = ['play', 'ok', 'pick_up', 'pass_on'];
const typeNumber = (type) => Math.max(0, MOVE_TYPES.indexOf(type));
const int = (x) => (Number.isInteger(x) ? x : -1);

// the view as numbers, in the order durak::detail::read() reads them
function encodeView(view) {
  const out = [];
  const cards = (list) => { out.push(list.length); for (const card of list) out.push(int(card)); };
  out.push(view.me, ROLE_NUMBERS[view.role] ?? 3, view.trumpSuit, int(view.trumpCard), view.deck,
    view.pickingUp ? 1 : 0, view.attacksLeft, view.firstRound ? 1 : 0);
  cards(view.hand);
  for (const slot of view.table) out.push(slot.attack ?? -1, slot.defense ?? -1);
  out.push(view.players.length);
  for (const p of view.players) { out.push(p.id, p.cards, ROLE_NUMBERS[p.role] ?? 3, p.done ? 1 : 0); cards(p.known); }
  cards(view.discard);
  out.push(view.history.length);
  for (const [player, type, played] of view.history) { out.push(player, typeNumber(type)); cards(played ?? []); }
  out.push(view.legalMoves.length);
  for (const move of view.legalMoves) { out.push(typeNumber(move.type), move.slot ?? 0); cards(move.cards ?? []); }
  return Int32Array.from(out);
}

function wasmBot(bytes) {
  let memory = null;
  let pending = '';
  const view = () => new DataView(memory.buffer);
  // the WASI functions the C++ standard library asks for: output goes to the log, nothing else works
  const ENOSYS = 52;
  const wasi = {
    fd_write(fd, iovs, count, written) {
      const data = view();
      let total = 0;
      for (let i = 0; i < count; i++) {
        const ptr = data.getUint32(iovs + i * 8, true);
        const len = data.getUint32(iovs + i * 8 + 4, true);
        if (fd === 1 || fd === 2) pending += Buffer.from(memory.buffer, ptr, len).toString('utf8');
        total += len;
      }
      data.setUint32(written, total, true);
      const lines = pending.split('\n');
      pending = lines.pop().slice(-1000);
      for (const line of lines) console.log(line);
      return 0;
    },
    random_get(ptr, len) {
      crypto.getRandomValues(new Uint8Array(memory.buffer, ptr, len));
      return 0;
    },
    clock_time_get(_id, _precision, out) {
      view().setBigUint64(out, BigInt(Math.round(performance.now() * 1e6)), true);
      return 0;
    },
    environ_sizes_get(count, size) { view().setUint32(count, 0, true); view().setUint32(size, 0, true); return 0; },
    environ_get() { return 0; },
    args_sizes_get(count, size) { view().setUint32(count, 0, true); view().setUint32(size, 0, true); return 0; },
    args_get() { return 0; },
    proc_exit(code) { throw new Error(`The bot called exit(${code}).`); },
    sched_yield() { return 0; },
  };
  const module = new WebAssembly.Module(bytes);
  const imports = {};
  for (const entry of WebAssembly.Module.imports(module)) {
    if (entry.kind !== 'function') throw new Error(`The bot needs "${entry.module}.${entry.name}", which the arena does not have.`);
    imports[entry.module] ??= {};
    imports[entry.module][entry.name] = entry.module === 'wasi_snapshot_preview1' && wasi[entry.name] ? wasi[entry.name] : () => ENOSYS;
  }
  const instance = new WebAssembly.Instance(module, imports);
  const e = instance.exports;
  if (!(e.memory instanceof WebAssembly.Memory) || typeof e.durak_decide !== 'function') {
    throw new Error('The bot needs "Move decide(const View& view)" (see durak_bot.hpp).');
  }
  memory = e.memory;
  e._initialize?.();
  return (v) => {
    const input = encodeView(v);
    const ptr = e.durak_buffer(input.length);
    new Int32Array(memory.buffer, ptr, input.length).set(input);
    const size = e.durak_decide(input.length);
    const out = new Int32Array(memory.buffer, e.durak_output(), Math.max(0, size));
    if (size < 3) return null;
    const type = MOVE_TYPES[out[0]] ?? 'ok';
    if (type !== 'play') return { type };
    return { type, slot: out[1], cards: Array.from(out.subarray(3, 3 + Math.min(out[2], 6))) };
  };
}

ipc.on('message', async (message) => {
  if (message.type === 'load' && typeof message.wasm === 'string') {
    try {
      decide = wasmBot(Buffer.from(message.wasm, 'base64'));
      send({ type: 'loaded' });
    } catch (error) {
      send({ type: 'error', message: String(error?.message ?? error).slice(0, 600) });
    }
    return;
  }
  if (message.type === 'load') {
    try {
      const url = `data:text/javascript;base64,${Buffer.from(message.code, 'utf8').toString('base64')}`;
      const module = await import(url);
      if (typeof module.default !== 'function') throw new Error('The bot needs "export default function decide(view) { ... }".');
      decide = module.default;
      send({ type: 'loaded' });
    } catch (error) {
      send({ type: 'error', message: clean(error) });
    }
    return;
  }
  if (message.type === 'decide') {
    try {
      const move = await decide(message.view);
      send({ type: 'move', id: message.id, move: cleanMove(move) });
    } catch (error) {
      send({ type: 'error', id: message.id, message: clean(error) });
    }
  }
});

// a bot that throws outside of decide (in a timer, a promise nobody waits for) must not kill the host
ipc.on('uncaughtException', () => {});
ipc.on('unhandledRejection', () => {});

// gone before any code of the bot runs (it is imported later, on the 'load' message)
delete globalThis.process;
