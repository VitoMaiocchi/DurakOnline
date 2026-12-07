// Headless Chrome over the DevTools protocol, without npm packages (Node 22: built-in fetch and WebSocket).
// Used by frames.mjs and inspect.mjs. Chrome: CHROME=/path, else Playwright's Chromium, else chromium / google-chrome.
import { spawn, execSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts Chrome with a fresh profile. Returns { send(method, params), evaluate(expression), close() (async) }. */
export async function launch(width = 1280, height = 800) {
  const chrome = process.env.CHROME || findChrome();
  const port = 9300 + Math.floor(Math.random() * 500);
  const profile = mkdtempSync(join(tmpdir(), 'durak-chrome-'));
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--hide-scrollbars', '--no-first-run',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise((resolve) => proc.once('exit', resolve));
  const close = async () => {
    proc.kill();
    await Promise.race([exited, sleep(3000)]); // Chrome writes to its profile until it has exited
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    let url;
    for (let i = 0; i < 100 && !url; i++) {
      try {
        const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
        url = pages.find((p) => p.type === 'page')?.webSocketDebuggerUrl;
      } catch {
        await sleep(100);
      }
    }
    if (!url) throw new Error('Chrome did not start');
    const socket = new WebSocket(url);
    await new Promise((resolve) => socket.addEventListener('open', resolve));
    let id = 0;
    const pending = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    });
    const send = (method, params = {}) => new Promise((resolve) => {
      pending.set(++id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) =>
      (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
    await send('Emulation.setDeviceMetricsOverride', { width: +width, height: +height, deviceScaleFactor: 1, mobile: false });
    return { send, evaluate, close: () => { socket.close(); return close(); } };
  } catch (error) {
    await close();
    throw error;
  }
}

function findChrome() {
  const cache = join(homedir(), '.cache', 'ms-playwright');
  try {
    for (const dir of readdirSync(cache).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
      for (const sub of ['chrome-linux64', 'chrome-linux']) {
        const path = join(cache, dir, sub, 'chrome');
        try { execSync(`test -x "${path}"`); return path; } catch { /* next */ }
      }
    }
  } catch { /* not installed */ }
  for (const name of ['chromium', 'chromium-browser', 'google-chrome']) {
    try { return execSync(`command -v ${name}`).toString().trim(); } catch { /* next */ }
  }
  throw new Error('No Chrome found: install Chromium or run "npx playwright install chromium", or set CHROME=...');
}
