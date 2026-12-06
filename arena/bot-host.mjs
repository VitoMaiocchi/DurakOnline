// Runs ONE uploaded bot, in its own process (started by main.mjs with Node's permission model: no
// file access, no child processes; the container has no network). The code comes over the IPC
// channel, never from a file.
//
// in:  { type: 'load', code }        -> { type: 'loaded' } | { type: 'error', message }
//      { type: 'decide', id, view }  -> { type: 'move', id, move } | { type: 'error', id, message }
// The bot's console output is collected and sent along with its moves (the first lines only).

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
  process.send(message);
};

process.on('message', async (message) => {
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
      send({ type: 'move', id: message.id, move: move ?? null });
    } catch (error) {
      send({ type: 'error', id: message.id, message: clean(error) });
    }
  }
});

// a bot that throws outside of decide (in a timer, a promise nobody waits for) must not kill the host
process.on('uncaughtException', () => {});
process.on('unhandledRejection', () => {});
