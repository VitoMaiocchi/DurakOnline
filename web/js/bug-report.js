// The bug button, on every screen: one tap takes a screenshot of the page and opens a small form; the
// player can say what went wrong (or not) and sends the report. The server keeps it and opens a GitHub
// issue for it (Server/include/bug_reports.hpp).
//
// A report holds what is needed to recreate the bug: the screenshot, the app's state (app.js and the
// open tab add theirs with setBugContext), its last messages with the server, the last taps, the errors
// of the page and its HTML. The report is public (the GitHub issue links it), so nothing private goes
// in: no tokens, no chat messages, no friends. What the server alone knows (every hand of the running
// game) it keeps to itself.
//
// The inbox: a bug report admin (DURAK_BUG_REPORT_ADMINS on the server) sees every report below the
// form, with its screenshot, and deletes the ones that are fixed. The form asks the server for the
// list whenever it opens signed in; the server answers only the admins.
//
// The screenshot is drawn by html2canvas-pro 2.6.6 (web/js/vendor, MIT licence; a fork of html2canvas that knows
// the colour functions of style.css, like color-mix), loaded on the first tap only.

import { h, svg } from './dom.js';
import { outgoing } from './protocol.js';
import { tr } from './i18n.js';

const HTML2CANVAS = '/js/vendor/html2canvas-pro.min.js';
const MESSAGES_KEPT = 120;
const ERRORS_KEPT = 30;
const TAPS_KEPT = 40;
const MESSAGE_CHARS = 1500;   // one logged message with the server, at most
const NOTE_CHARS = 1000;      // what the player writes
const PART_CHARS = 60000;     // one part of a report (the server takes 64 KB, MAX_BUG_REPORT_PART_BYTES)
const MAX_PARTS = 24;         // MAX_BUG_REPORT_PARTS
const PART_GAP_MS = 100;      // the server allows 15 messages a second, the game needs some of them
const SCREENSHOT_MAX_PX = 1800;
const SCREENSHOT_TIMEOUT_MS = 10000;

let sendText = () => false;   // connection.send: false when not connected
let appState = () => ({});
const contexts = new Map();   // name -> () => state, for the report (setBugContext)
const messages = [];          // [{ at, dir: 'in' | 'out', text }]
const errors = [];            // [{ at, text }]
const taps = [];              // [{ at, target, x, y }]
let waiting = null;           // a report that could not be sent yet (offline): sent when back online
let sending = false;

const keep = (list, entry, max) => { list.push(entry); if (list.length > max) list.splice(0, list.length - max); };
const cut = (text, max) => (text.length > max ? `${text.slice(0, max)}…` : text);

// ---- what happened before the tap ----

// tokens never go into a report
const SECRET_KEYS = /token|secret|password|session/i;
const hideSecrets = (text) => text.replace(/"([^"]*)"\s*:\s*"[^"]*"/g, (all, key) => (SECRET_KEYS.test(key) ? `"${key}":"[hidden]"` : all));

/** Every message with the server (connection.js): the last ones go into a report. */
export function noteMessage(dir, text) {
  if (typeof text !== 'string' || text.includes('"data":"') && text.includes('"parts":')) return; // reports themselves
  if (/"message_type":\s*36\b/.test(text)) return; // the inbox: other people's reports stay out of a new one
  keep(messages, { at: Date.now(), dir, text: cut(hideSecrets(text), MESSAGE_CHARS) }, MESSAGES_KEPT);
}

function noteError(text) {
  keep(errors, { at: Date.now(), text: cut(String(text), 2000) }, ERRORS_KEPT);
}

window.addEventListener('error', (event) => {
  const where = event.filename ? ` (${event.filename.replace(location.origin, '')}:${event.lineno}:${event.colno})` : '';
  noteError(`${event.message}${where}${event.error?.stack ? `\n${event.error.stack}` : ''}`);
});
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  noteError(`Unhandled rejection: ${reason instanceof Error ? `${reason.message}\n${reason.stack}` : String(reason)}`);
});
for (const level of ['error', 'warn']) {
  const original = console[level].bind(console);
  console[level] = (...args) => {
    noteError(`console.${level}: ${args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(' ')}`);
    original(...args);
  };
}

// a short description of what was tapped: enough to find it again, no typed text
function describe(el) {
  const parts = [];
  for (let node = el; node && node !== document.body && parts.length < 4; node = node.parentElement) {
    let part = node.tagName.toLowerCase();
    if (node.id) part += `#${node.id}`;
    if (node.classList.length) part += `.${[...node.classList].slice(0, 3).join('.')}`;
    const label = node.getAttribute('aria-label') ?? node.getAttribute('title');
    if (label) part += `[${cut(label, 40)}]`;
    parts.unshift(part);
  }
  const text = el.closest('button, a')?.textContent?.trim();
  return parts.join(' > ') + (text ? ` "${cut(text, 40)}"` : '');
}
document.addEventListener('click', (event) => {
  if (!(event.target instanceof Element) || event.target.closest('.bug-sheet')) return;
  keep(taps, { at: Date.now(), target: describe(event.target), x: Math.round(event.clientX), y: Math.round(event.clientY) }, TAPS_KEPT);
}, { capture: true, passive: true });

// ---- setup ----

/**
 * @param {{ send: (text: string) => boolean, state: () => object }} options
 *   send: the game connection; state: the app's state for a report (nothing private, see the top)
 */
export function installBugReports({ send, state }) {
  sendText = send;
  appState = state;
}

/** More state for a report while it matters (e.g. the puzzle being played); null removes it. */
export function setBugContext(name, read) {
  if (read) contexts.set(name, read);
  else contexts.delete(name);
}

/** The connection is back: a report that waited is sent now. */
export function bugReportsOnline() {
  if (waiting && !sending) sendReport(waiting);
}

// ---- the button ----

function bugIcon() {
  // a beetle: head, body with a line down its back, three legs on each side, two feelers
  const line = (x1, y1, x2, y2) => svg('line', { x1, y1, x2, y2 });
  return svg('svg', {
    viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'aria-hidden': 'true',
  },
    svg('path', { d: 'M9 7.5a3 3 0 0 1 6 0' }),
    svg('rect', { x: 7, y: 8, width: 10, height: 12, rx: 5 }),
    line(12, 11, 12, 19),
    line(7, 12, 3.5, 10.5), line(7, 15, 3, 15), line(7.5, 18, 4, 20),
    line(17, 12, 20.5, 10.5), line(17, 15, 21, 15), line(16.5, 18, 20, 20),
    line(10, 5.5, 8.5, 3), line(14, 5.5, 15.5, 3));
}

/** The bug button; styled like the gear (settings.js), so every design already makes it readable. */
export function bugButton(extraClass = '') {
  return h('button', {
    type: 'button',
    class: `btn btn-ghost bug-button ${extraClass}`.trim(),
    title: tr('Report a bug'),
    'aria-label': tr('Report a bug'),
    'aria-haspopup': 'dialog',
    onclick: openBugReport,
  }, bugIcon());
}

/** The button for the screens without one of their own (next to the fixed gear). */
export function installBugButton() {
  document.body.append(bugButton('bug-fixed'));
}

// ---- the report ----

function plain(value, depth = 0) {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return cut(value, 20000);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'function' || value instanceof Node || value instanceof Worker) return undefined;
  if (depth > 8) return '[deeper]';
  if (value instanceof Map) return plain(Object.fromEntries([...value].map(([k, v]) => [String(k), v])), depth);
  if (value instanceof Set) return plain([...value], depth);
  if (Array.isArray(value)) {
    const list = value.slice(0, 400).map((v) => plain(v, depth + 1) ?? null);
    if (value.length > 400) list.push(`[${value.length - 400} more]`);
    return list;
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      if (SECRET_KEYS.test(key)) continue;
      const p = plain(v, depth + 1);
      if (p !== undefined) out[key] = p;
    }
    return out;
  }
  return String(value);
}

// the settings of this device (design, deck, seats…), never the session or the account
const SETTINGS = /^durak\.(theme|deck|motion|arrival|emblem|seats|sortByRank|openRoom|puzzleStreak|puzzleTimes)/;
function settings() {
  const out = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (SETTINGS.test(key)) out[key] = cut(localStorage.getItem(key) ?? '', 2000);
    }
  } catch { /* storage blocked */ }
  return out;
}

// the page as HTML, without the chat (other players' words are not ours to publish)
function pageHtml() {
  const copy = document.documentElement.cloneNode(true);
  // (.ascii-big: the ASCII design's room code drawn in '#', which no text replacement would find)
  copy.querySelectorAll('.chat-log, .bubble, .bug-sheet, script, .ascii-big').forEach((el) => el.remove());
  return copy.outerHTML;
}

async function gzipBase64(text) {
  if (typeof CompressionStream !== 'function') return '';
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// everything at the moment of the tap (the screenshot comes later, it takes a moment)
function snapshot() {
  const state = { app: plain(appState()) };
  for (const [name, read] of contexts) {
    try { state[name] = plain(read()); } catch (error) { state[name] = `could not be read: ${error}`; }
  }
  return {
    version: 1,
    at: new Date().toISOString(),
    url: location.pathname + location.search + location.hash,
    userAgent: navigator.userAgent,
    language: navigator.language,
    viewport: {
      width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
      scrollX: Math.round(scrollX), scrollY: Math.round(scrollY),
      touch: matchMedia('(pointer: coarse)').matches,
      standalone: matchMedia('(display-mode: standalone)').matches,
    },
    design: document.documentElement.dataset.theme ?? '',
    screen: document.body.dataset.screen ?? '',
    settings: settings(),
    state,
    messages: [...messages],
    errors: [...errors],
    taps: [...taps],
    html: pageHtml(),
  };
}

let html2canvasLoad = null;
function loadHtml2canvas() {
  html2canvasLoad ??= new Promise((resolve, reject) => {
    // the script sets window.html2canvas to its exports, the function is their default
    const found = () => window.html2canvas?.default ?? (typeof window.html2canvas === 'function' ? window.html2canvas : null);
    if (found()) { resolve(found()); return; }
    const script = h('script', { src: HTML2CANVAS });
    script.addEventListener('load', () => (found() ? resolve(found()) : reject(new Error('html2canvas missing'))));
    script.addEventListener('error', () => { html2canvasLoad = null; reject(new Error('html2canvas did not load')); });
    document.head.append(script);
  });
  return html2canvasLoad;
}

// invite codes stay out of a report: it is public, and anybody could join with one
const HIDDEN = '******';

// in the copy of the page that is drawn: the code as shown (lobby, top bar, invites) and as typed
function hideInPage(root, hideRoom) {
  for (const element of root.querySelectorAll('.room-code')) element.textContent = HIDDEN; // also drawn big in ASCII
  const texts = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) node.data = hideRoom(node.data);
  for (const input of root.querySelectorAll('input, textarea')) input.value = hideRoom(input.value);
}

// a JPEG of what is on the screen right now (the form is left out), or '' if it can not be drawn
// (view: the window at the tap; a phone keyboard that opens for the form must not change it)
async function screenshot(view, hideRoom) {
  try {
    const html2canvas = await loadHtml2canvas();
    const scale = Math.min(view.dpr || 1, 2, SCREENSHOT_MAX_PX / Math.max(view.width, view.height));
    const work = html2canvas(document.body, {
      scale, logging: false,
      onclone: (doc, body) => hideInPage(body, hideRoom),
      backgroundColor: getComputedStyle(document.body).backgroundColor || '#ffffff',
      x: view.scrollX, y: view.scrollY, width: view.width, height: view.height,
      windowWidth: view.width, windowHeight: view.height,
      // the form, and the labels only screen readers get (html2canvas ignores their clip and would draw them)
      ignoreElements: (el) => ['bug-sheet', 'bug-fixed', 'sr-only'].some((name) => el.classList?.contains(name)),
    });
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('screenshot timed out')), SCREENSHOT_TIMEOUT_MS));
    const canvas = await Promise.race([work, timeout]);
    return { canvas, jpeg: canvas.toDataURL('image/jpeg', 0.75) };
  } catch (error) {
    noteError(`bug report: no screenshot: ${error instanceof Error ? error.message : error}`);
    return { canvas: null, jpeg: '' };
  }
}

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// the report as one JSON text in plain ASCII (one character, one byte: the server counts bytes),
// made smaller until it fits into MAX_PARTS parts
function encode(report, shot) {
  const ascii = (value) => JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  const limit = PART_CHARS * MAX_PARTS - 1000;
  let text = ascii(report);
  if (text.length > limit) { delete report.html_gzip_base64; text = ascii(report); }
  if (text.length > limit && shot.canvas) { report.screenshot = shot.canvas.toDataURL('image/jpeg', 0.45); text = ascii(report); }
  if (text.length > limit) { report.messages = report.messages.slice(-30); text = ascii(report); }
  if (text.length > limit) { report.screenshot = ''; report.state = { note: 'too big to send' }; text = ascii(report); }
  return text;
}

async function sendReport(item) {
  sending = true;
  waiting = null;
  const parts = [];
  for (let i = 0; i < item.text.length; i += PART_CHARS) parts.push(item.text.slice(i, i + PART_CHARS));
  for (let i = 0; i < parts.length; i++) {
    if (!sendText(outgoing.bugReport(item.id, i, parts.length, parts[i]))) {
      waiting = item; // the connection is gone: all over again when it is back (bugReportsOnline)
      sending = false;
      return false;
    }
    if (i + 1 < parts.length) await new Promise((resolve) => setTimeout(resolve, PART_GAP_MS));
  }
  sending = false;
  return true; // the server answers with "Bug reported" (or why it could not take it)
}

// ---- the inbox (only the bug report admins: the server answers nobody else) ----

let visits = {};       // visitors and first games: { day: { link: { visitors, first_games } } } (visits.js)
let inbox = null;      // the reports, as the server sent them last (newest first)
let inboxView = null;  // the inbox section of the open form

/** BugReportListUpdate from the server (app.js). */
export function receiveBugReportList(content) {
  let list;
  try { list = JSON.parse(content.data); } catch { return; }
  if (!Array.isArray(list)) return;
  inbox = list;
  try { visits = JSON.parse(content.visits) ?? {}; } catch { visits = {}; }
  if (inboxView?.isConnected) drawInbox(inboxView);
}

const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);

function inboxItem(r) {
  const id = /^[0-9a-f]{32}$/.test(r.id) ? r.id : '';
  const base = `/bug-reports/${id}`;
  const remove = h('button', { type: 'button', class: 'btn btn-ghost btn-small bug-delete' }, 'Delete');
  remove.addEventListener('click', () => {
    if (!remove.dataset.sure) { remove.dataset.sure = '1'; remove.textContent = 'Delete: sure?'; return; }
    remove.disabled = true;
    sendText(outgoing.bugReportDelete(id)); // the server sends the new list
  });
  const who = `${r.reporter || 'somebody'}${r.signed_in ? '' : ' (guest)'}`;
  const facts = [r.time, who, r.screen && `screen: ${r.screen}`, r.design && `design: ${r.design}`, r.window].filter(Boolean).join(' · ');
  const more = [r.room && `room: ${r.room}`, r.puzzle && `puzzle ${r.puzzle}`, r.errors ? `${r.errors} page errors` : '', r.url].filter(Boolean).join(' · ');
  return h('li', { class: 'bug-item' },
    r.screenshot
      ? h('a', { href: `${base}.jpg`, target: '_blank', rel: 'noopener', class: 'bug-item-shot' }, h('img', { src: `${base}.jpg`, alt: 'Screenshot', loading: 'lazy' }))
      : h('div', { class: 'bug-item-shot bug-item-noshot muted small' }, 'no screenshot'),
    h('div', { class: 'bug-item-text' },
      h('p', { class: `bug-item-message${r.message ? '' : ' muted'}` }, r.message || '(nothing written)'),
      h('p', { class: 'muted small' }, facts),
      more ? h('p', { class: 'muted small' }, more) : null,
      r.browser ? h('p', { class: 'muted small bug-item-browser' }, r.browser) : null,
      h('p', { class: 'bug-item-links small' },
        link(`${base}.json`, 'Full report'),
        typeof r.issue === 'string' && r.issue.startsWith('https://github.com/') ? link(r.issue, 'GitHub issue') : null,
        r.replay ? link(`/?replay=${encodeURIComponent(r.replay)}`, 'Replay') : null,
        remove)));
}

// the visitors per link (?src=…): the last 30 days and all together
function visitTable() {
  const since = new Date(Date.now() - 29 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const rows = new Map(); // link -> [visitors, first games, the same since the start]
  for (const [day, links] of Object.entries(visits)) {
    for (const [link, count] of Object.entries(links)) {
      const row = rows.get(link) ?? [0, 0, 0, 0];
      if (day >= since) { row[0] += count.visitors; row[1] += count.first_games; }
      row[2] += count.visitors;
      row[3] += count.first_games;
      rows.set(link, row);
    }
  }
  if (!rows.size) return h('p', { class: 'muted small' }, 'No visitors counted yet. Use links like /?src=search-ads.');
  const sorted = [...rows].sort((a, b) => b[1][0] - a[1][0] || b[1][2] - a[1][2]);
  return h('div', { class: 'visit-table-box' }, h('table', { class: 'visit-table small' },
    h('thead', {}, h('tr', {}, ['Link', 'Visitors, 30 days', 'First games, 30 days', 'Visitors, all', 'First games, all'].map((text) => h('th', { scope: 'col' }, text)))),
    h('tbody', {}, sorted.map(([link, row]) => h('tr', {}, h('th', { scope: 'row' }, link), row.map((n) => h('td', {}, n)))))));
}

function drawInbox(view) {
  view.hidden = false;
  view.closest('dialog')?.classList.add('bug-sheet-inbox');
  view.replaceChildren(
    h('h3', {}, 'Visitors'),
    visitTable(),
    h('h3', {}, `Reported bugs (${inbox.length})`),
    inbox.length ? h('ol', { class: 'bug-list' }, inbox.map(inboxItem)) : h('p', { class: 'muted small' }, 'No bug reports.'));
}

// ---- the form ----

let toastText = () => {};
/** How the app shows a short message (app.js). */
export function setBugToast(toast) { toastText = toast; }

export function openBugReport() {
  if (document.querySelector('.bug-sheet')) return;
  const report = snapshot();
  // the invite codes stay out (the report is public: anybody could join with one); the server knows the room's.
  // The room we are in, one typed or linked but not joined yet, and friends' invites
  const codes = [report.state.app?.room, document.querySelector('#room')?.value,
    new URLSearchParams(location.search).get('room'), ...(report.state.app?.invites ?? []).map((i) => i?.room)]
    .map((c) => String(c ?? '').trim()).filter((c) => /^[a-z0-9]{4,}$/i.test(c));
  const pattern = codes.length ? new RegExp(codes.join('|'), 'gi') : null;
  const hideRoom = (text) => (pattern ? text.replace(pattern, HIDDEN) : text);
  const html = hideRoom(report.html);
  delete report.html;
  const compressed = gzipBase64(html).then((b64) => (b64 ? { html_gzip_base64: b64 } : { html: cut(html, 200000) }));

  const note = h('textarea', {
    class: 'bug-note', rows: 3, maxlength: String(NOTE_CHARS),
    placeholder: tr('What went wrong? (optional)'), 'aria-label': tr('What went wrong (optional)'),
  });
  const preview = h('div', { class: 'bug-preview muted small' }, tr('Taking a screenshot…'));
  const sendButton = h('button', { type: 'submit', class: 'btn btn-primary bug-send' }, bugIcon(), tr('Send bug report'));
  const cancel = h('button', { type: 'button', class: 'btn btn-ghost btn-small' }, tr('Cancel'));
  const form = h('form', { class: 'sheet-body', method: 'dialog' },
    note,
    preview,
    h('p', { class: 'muted small bug-public' }, tr('The report is public on GitHub: a screenshot, what you write and the state of the app (no chat, no passwords).')),
    sendButton);
  inboxView = h('section', { class: 'bug-inbox', 'aria-label': 'Reported bugs' });
  inboxView.hidden = true;
  const dialog = h('dialog', { class: 'sheet bug-sheet', 'aria-labelledby': 'bug-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'bug-title' }, tr('Report a bug')), cancel),
    form, inboxView);
  if (appState().account?.signedIn) sendText(outgoing.bugReportList()); // only an admin gets an answer

  // the screenshot starts now: the form is left out of it
  const shot = screenshot(report.viewport, hideRoom).then((result) => {
    if (result.canvas) {
      const thumb = h('canvas', { class: 'bug-thumb', width: 120, height: Math.round(120 * result.canvas.height / result.canvas.width), 'aria-hidden': 'true' });
      thumb.getContext('2d').drawImage(result.canvas, 0, 0, thumb.width, thumb.height);
      preview.replaceChildren(thumb, h('span', {}, tr('Screenshot attached')));
    } else {
      preview.textContent = tr('No screenshot (it could not be taken), the rest is sent.');
    }
    return result;
  });

  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sendButton.disabled) return;
    sendButton.disabled = true;
    report.message = note.value.trim().slice(0, NOTE_CHARS);
    dialog.close();
    const result = await shot;
    report.errors = [...errors]; // with any since the tap (a screenshot that failed)
    const full = { ...JSON.parse(hideRoom(JSON.stringify(report))), ...(await compressed), screenshot: result.jpeg };
    const item = { id: randomId(), text: encode(full, result) };
    while (sending) await new Promise((resolve) => setTimeout(resolve, 200)); // one report at a time
    if (!(await sendReport(item))) {
      waiting = item;
      toastText(tr('Bug report saved. It is sent when you are back online.'));
    }
  });

  document.body.append(dialog);
  dialog.showModal();
  if (inbox && appState().account?.signedIn) drawInbox(inboxView); // the last list, until the new one is here
}
