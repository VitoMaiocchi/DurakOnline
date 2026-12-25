// Themes, chosen per device.
//
// Built-in themes: "classic" is the look of the original desktop client (red table, black text),
// "cards" and "blue" are the two themes of Durak Ranked. Their styles are in web/css/style.css.
//
// Folder themes live in web/themes/<id>/ and are listed in web/themes/index.json. An entry with "hidden": true
// (a design still being built) is left out of the picker unless the address has ?preview=<id> or this device
// already uses it; picking another design hides it again.
//   theme.json  { "vars":    { "--bg": "#0d3b66", … }        CSS variables (colours, fonts; no url())
//                 "css":     "theme.css",                     optional stylesheet, url()s relative to it
//                 "assets":  { "cards":   "cards/{key}.png",  {key} = 2_of_clubs … ace_of_spades
//                              "trump":   "cards/trump_of_{key}.png",   {key} = clubs, spades, …
//                              "icons":   { "attack": …, "defend": …, "watch": … },
//                              "end":     { "durak": …, "king": … },
//                              "avatars": { "default": …, "<lowercase name>": … } },
//                 "strings": { "ready": "ROOM!", … },     labels shown by the client (see t() calls)
//                 "cardSets": [ { "id": "portraits", "name": "Portraits", "cards": "cards/{key}.jpg",
//                                 "trump": "cards/trump_of_{key}.jpg" }, … ] }
//                                 several card decks (the first is the design's default; a set whose cards are
//                                 not on the server is left out). Without cardSets: assets.cards/trump.
//                                 Optional in a set:
//                                 "back": true   the set has a card back of its own instead of the design's: in back.css
//                                                with the deck's id as data-back ("<theme id>:<card set id>")
//                                 "play": { "cards": "cards/{key}_play.svg", "ranks": ["jack", …] }   SVGs that show
//                                                once (up to 3 s, ending as the still card) when a card of these ranks
//                                                is played to the table (web/js/card-play.js)
//                 "decor":   { "lobby": { "parts": ["law-body", …], "needs": ["img/law/body.png", …] } }
//                                 empty elements added to a screen, only for the theme's CSS to draw on
//                                 (web/js/screen-marks.js); they never take clicks. If a file in "needs" is not on
//                                 the server (pictures kept out of git), the screen gets no decor and keeps its
//                                 plain look. A plain list instead of { parts, needs } needs no files.
//                 "effects": { "backdrop": "suits" }   pieces made in code (web/js/effects.js lists them);
//                                 a design names them, it brings no code of its own
//                 "graphics": true        the design follows Settings → Graphics (gfx.js), which is shown only then
//                 "credits": "…"          whom the design's pictures are by, shown at the end of Settings (3000 characters)
//                 "backdrops": [ { "id": "winter-bright", "name": "Winter sunset" }, { "id": "suits", … }, … ]
//                                 backdrops (effects.js) the player can pick from, Settings → Background (shown when
//                                 there are two or more); the first is the default. Replaces effects.backdrop.
//                                 The choice is stored per device and per design.
//                 "preload": [ "/fonts/orbitron-var.woff2", … ]   up to 4 font files of web/fonts/ the first screen
//                                 needs; theme-init.js preloads them on the next visit, before the stylesheet asks
//                 Any path may end in a version tag, "cards/{key}.jpg?v=2": raise it whenever the pictures change.
// Decks: the card faces and the card back are one choice, Settings → Cards. A deck is a card set of a folder design
// (its faces + that design's back), or a built-in design (default faces + its striped back). The built-in decks can
// be used with every design; a folder design's decks only while that design is chosen. Picking a design picks its
// default deck; the player can then pick another one it offers. The built-in backs are in web/css/settings.css; a
// folder design brings its back with "back": "back.css" in web/themes/index.json (selectors: see
// web/themes/onepiece/back.css). Every deck is read at the start.
// Everything is optional: whatever a theme leaves out falls back to the default look and images,
// and a theme image that fails to load is replaced by its default (a half-finished theme never breaks).
//
// web/js/theme-init.js applies the saved theme before the first paint, from the cache written here;
// keep KEY, CACHE_KEY, ID and the built-in ids in sync with it.

import { tr } from './i18n.js';

export const THEMES = [
  { id: 'classic', name: 'Classic', description: 'The original red Durak look', color: '#de5d5d' },
  { id: 'cards', name: 'Cards', description: 'Card stock, ink and forest green', color: '#ece6da' },
  { id: 'blue', name: 'Light blue', description: 'Calm blue with white cards', color: '#e8f1f8' },
];

const KEY = 'durak.theme';
const CACHE_KEY = 'durak.themeCache'; // { id, color, vars, css, preload } of the last folder theme, for theme-init.js
const DECK_KEY = 'durak.deck'; // the chosen deck, "<theme id>" or "<theme id>:<card set id>"; missing: the design's
const BACK_CSS_KEY = 'durak.cardBackCss'; // { id, css } of the back of the chosen deck, for theme-init.js
const BACKDROP_KEY = 'durak.backdrop'; // the chosen backdrops, { "<design id>": "<backdrop id>" }; missing: the first
const ACCESS_COOKIE = 'durak-themes'; // the key for the private designs, sent by the browser with every design file
const ID = /^[a-z0-9-]{1,32}$/;
const VAR_NAME = /^--[a-z0-9-]{1,40}$/;
// a relative path, optionally with a version tag ("cards/{key}.jpg?v=2"): browsers keep images for a day, a new
// tag makes them load changed pictures at once (the server ignores everything after "?")
const SAFE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9_./{}-]{0,120}(\?v=[A-Za-z0-9.-]{1,20})?$/;
const COLOR = /^#[0-9a-fA-F]{3,8}$/;

let list = THEMES.slice();
// { id, name, design, back, base, cards, trump, play }: back is a theme id or the deck's own id (data-back), cards/trump/play
// patterns under base
const BUILTIN_DECKS = THEMES.map((t) => ({ id: t.id, name: t.name, design: t.id, back: t.id, base: '', cards: '', trump: '' }));
let decks = BUILTIN_DECKS.slice();
let deck = null; // the deck in use; null: default faces and the design's own striped back
let active = emptyTheme('classic');
const fallbacks = new Map(); // theme image url -> default url (for the error listener below)
const listeners = new Set();
let applying = 0;
let loading = 0;
let listLoaded = false; // the server's list of designs is known: a saved design that is not on it can't be used

function emptyTheme(id) {
  return { id, base: '', assets: {}, strings: {}, decor: {}, effects: {}, backdrops: [], graphics: false, credits: '' };
}

const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* not persisted */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* not persisted */ } },
};

/** All themes for the picker: the built-in ones, then the folder themes once loadThemes() is done. */
export function themes() {
  const preview = new URLSearchParams(location.search).get('preview');
  const current = readTheme();
  return list.filter((t) => !t.hidden || t.id === preview || t.id === current);
}

/** Reads web/themes/index.json ([{ id, name, description, color, swatch: [a, b] }]). Never throws. */
export async function loadThemes() {
  const mine = ++loading;
  let answered = true;
  try {
    const response = await fetch('/themes/index.json', { cache: 'no-cache' });
    const data = response.ok ? await response.json() : [];
    if (mine !== loading) return list; // the list is being read again (setThemeAccess)
    const folder = (Array.isArray(data) ? data : [])
      .filter((t) => t && ID.test(t.id) && !THEMES.some((b) => b.id === t.id) && typeof t.name === 'string')
      .map((t) => ({
        id: t.id,
        name: t.name.slice(0, 24),
        description: typeof t.description === 'string' ? t.description.slice(0, 80) : '',
        color: COLOR.test(t.color) ? t.color : '#888888',
        swatch: Array.isArray(t.swatch) && t.swatch.length === 2 && t.swatch.every((c) => COLOR.test(c)) ? t.swatch : null,
        back: typeof t.back === 'string' && SAFE_PATH.test(t.back) && !t.back.includes('..') ? `/themes/${t.id}/${t.back}` : '',
        hidden: t.hidden === true,
      }));
    list = [...THEMES, ...folder];
  } catch {
    if (mine !== loading) return list;
    list = THEMES.slice();
    answered = false;
  }
  for (const theme of list) if (theme.back) loadBackCss(theme.back);
  // the decks of every folder design (offered only while that design is chosen, see designDecks)
  const found = await Promise.all(list.filter((theme) => !THEMES.includes(theme)).map(loadDecks));
  if (mine !== loading) return list;
  listLoaded = answered;
  decks = [...BUILTIN_DECKS, ...found.flat()];
  // a deck saved with another design (before decks belonged to designs) is not kept; the deck of a private design
  // is, until its player is signed in
  const saved = storage.get(DECK_KEY);
  if (saved && savedTheme() === readTheme() && !designDecks().some((d) => d.id === saved)) storage.remove(DECK_KEY);
  applyDeck();
  notify();
  return list;
}

function loadBackCss(href) {
  if ([...document.querySelectorAll('link.back-css')].some((link) => link.getAttribute('href') === href)) return;
  // before the design's own stylesheet (theme.css), so a design could still restyle every back
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.className = 'back-css';
  link.href = href;
  const themeCss = document.getElementById('theme-css');
  if (themeCss) themeCss.before(link);
  else document.head.append(link);
}

// the card sets of a folder design that are on this server, as decks (with the design's back)
async function loadDecks(theme) {
  try {
    const base = `/themes/${theme.id}/`;
    const response = await fetch(`${base}theme.json`, { cache: 'no-cache' });
    if (!response.ok) return [];
    const data = await response.json();
    const sets = cleanCardSets(data.cardSets);
    const assets = cleanAssets(data.assets);
    if (!sets.length && typeof assets.cards === 'string') {
      sets.push({ id: '', name: theme.name, cards: assets.cards, trump: typeof assets.trump === 'string' ? assets.trump : '' });
    }
    // card pictures may be kept out of git (tools/card-art/SPEC.md): one look whether they are on this server
    const available = await Promise.all(sets.map((set) => exists(base + set.cards.replaceAll('{key}', 'ace_of_spades'))));
    const found = sets.filter((_, i) => available[i]).map((set) => ({
      id: set.id ? `${theme.id}:${set.id}` : theme.id,
      name: set.id && sets.length > 1 ? `${tr(theme.name)}: ${tr(set.name)}` : theme.name,
      design: theme.id, back: set.back ? `${theme.id}:${set.id}` : theme.id, base, cards: set.cards, trump: set.trump, play: set.play,
    }));
    // a design with its own back but no card pictures (on this server): its back with the default faces
    if (!found.length && theme.back) found.push({ id: theme.id, name: theme.name, design: theme.id, back: theme.id, base, cards: '', trump: '' });
    return found;
  } catch {
    return [];
  }
}

// the decks the current design offers: the built-in ones, then its own card sets
function designDecks() {
  const design = readTheme();
  return decks.filter((d) => d.design === design || THEMES.some((t) => t.id === d.design));
}

/** The decks to choose from: [{ id, name, back, preview }] (preview: the picture of one face card). */
export function cardDecks() {
  return designDecks().map((d) => ({
    id: d.id, name: d.name, back: d.back,
    preview: d.cards ? d.base + d.cards.replaceAll('{key}', 'king_of_hearts') : '/assets/cards/king_of_hearts.png',
  }));
}

/** The deck in use: the chosen one if this design offers it (and it is on this server), else the design's default. */
export function readDeck() {
  return currentDeck()?.id ?? '';
}

function currentDeck() {
  const saved = storage.get(DECK_KEY);
  const design = readTheme();
  return designDecks().find((d) => d.id === saved) ?? decks.find((d) => d.design === design) ?? null;
}

export function saveDeck(id) {
  if (!designDecks().some((d) => d.id === id)) return;
  storage.set(DECK_KEY, id);
  applyDeck();
  notify();
}

function applyDeck() {
  deck = currentDeck();
  const back = deck?.back ?? readTheme();
  document.documentElement.dataset.back = back;
  const css = list.find((theme) => theme.id === back.split(':')[0])?.back;
  if (css) storage.set(BACK_CSS_KEY, JSON.stringify({ id: back, css }));
  else storage.remove(BACK_CSS_KEY);
}

// the screens show the new images and labels
function notify() {
  fallbacks.clear();
  for (const callback of listeners) callback(active.id);
}

function savedTheme() {
  const saved = storage.get(KEY);
  return saved && ID.test(saved) ? saved : 'classic';
}

/** The chosen design, or Classic while the server does not offer it (a private design needs its player signed in). */
export function readTheme() {
  const saved = savedTheme();
  return !listLoaded || list.some((theme) => theme.id === saved) ? saved : 'classic';
}

/**
 * The key for the private designs, from the server after a sign-in ('': this player may not see them). The browser
 * sends it as a cookie with every file of a design. A new key: the designs are read again.
 */
export async function setThemeAccess(key) {
  if (typeof key !== 'string' || !/^[0-9a-f]{0,128}$/.test(key)) return; // a server without private designs
  const now = document.cookie.split('; ').find((c) => c.startsWith(`${ACCESS_COOKIE}=`))?.slice(ACCESS_COOKIE.length + 1) ?? '';
  if (now === key) return;
  document.cookie = `${ACCESS_COOKIE}=${key}; path=/; max-age=${key ? 30 * 24 * 3600 : 0}; samesite=strict`
    + (location.protocol === 'https:' ? '; secure' : '');
  for (const link of document.querySelectorAll('link.back-css')) link.remove(); // they may have been refused before
  await loadThemes();
  await applyTheme(readTheme());
}

/** Called after a theme was applied (its images and labels may have changed). */
export function onThemeChange(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

export async function applyTheme(id) {
  const mine = ++applying;
  const builtin = THEMES.find((t) => t.id === id);
  if (builtin || !ID.test(id)) {
    install(emptyTheme((builtin ?? THEMES[0]).id), (builtin ?? THEMES[0]).color, {}, '');
    return;
  }
  document.documentElement.dataset.theme = id;
  try {
    const base = `/themes/${id}/`;
    const response = await fetch(`${base}theme.json`, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`theme ${id}: ${response.status}`);
    const data = await response.json();
    if (mine !== applying) return; // another theme was picked meanwhile
    const theme = { ...emptyTheme(id), base, assets: cleanAssets(data.assets), strings: cleanStrings(data.strings),
      decor: cleanDecor(data.decor), effects: cleanEffects(data.effects), backdrops: cleanBackdrops(data.backdrops),
      graphics: data.graphics === true,
      credits: typeof data.credits === 'string' ? data.credits.slice(0, 3000) : '' };
    // the card pictures come from the deck (Settings → Cards), not from the design
    delete theme.assets.cards;
    delete theme.assets.trump;
    // decor pictures may be kept out of git: the screen gets its decor only if all of them are on this server
    theme.decor = await checkDecor(theme.decor, base);
    // the same for the wanted poster of the end screen: without it the design's normal end pictures are shown
    const poster = theme.assets.end?.poster;
    if (poster && !(await exists(base + poster))) delete theme.assets.end.poster;
    if (mine !== applying) return;
    const vars = cleanVars(data.vars);
    const css = typeof data.css === 'string' && SAFE_PATH.test(data.css) && !data.css.includes('..') ? base + data.css : '';
    const color = (list.find((t) => t.id === id) ?? {}).color ?? vars['--bg'] ?? '#888888';
    const preload = cleanPreload(data.preload);
    install(theme, COLOR.test(color) ? color : '#888888', vars, css, preload);
    storage.set(CACHE_KEY, JSON.stringify({ id, color, vars, css, preload }));
  } catch (error) {
    console.warn('Theme could not be loaded, using Classic:', error);
    if (mine === applying) install(emptyTheme('classic'), THEMES[0].color, {}, '');
  }
}

// picking a design also picks its default deck (Settings → Cards can change it again)
export function saveTheme(id) {
  storage.set(KEY, id);
  storage.remove(DECK_KEY);
  applyDeck();
  return applyTheme(id);
}

function install(theme, color, vars, css, preload = []) {
  const root = document.documentElement;
  // font preloads of the design (a link already added by theme-init.js stays)
  for (const old of document.querySelectorAll('link.theme-preload')) if (!preload.includes(old.getAttribute('href'))) old.remove();
  for (const href of preload) {
    if (document.querySelector(`link.theme-preload[href="${href}"]`)) continue;
    document.head.append(Object.assign(document.createElement('link'),
      { rel: 'preload', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous', href, className: 'theme-preload' }));
  }
  // variables set by an earlier folder theme or by theme-init.js
  for (const name of [...root.style]) if (name.startsWith('--')) root.style.removeProperty(name);
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);

  let link = document.getElementById('theme-css');
  if (css) {
    if (!link) {
      link = document.createElement('link');
      link.id = 'theme-css';
      link.rel = 'stylesheet';
      document.head.append(link);
    }
    if (link.getAttribute('href') !== css) link.setAttribute('href', css);
  } else {
    link?.remove();
  }

  root.dataset.theme = theme.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  active = theme;
  fallbacks.clear();
  for (const callback of listeners) callback(theme.id);
}

async function exists(url) {
  try {
    return (await fetch(url, { method: 'HEAD', cache: 'no-cache' })).ok;
  } catch {
    return false;
  }
}

function cleanCardSets(sets) {
  if (!Array.isArray(sets)) return [];
  const safe = (path) => typeof path === 'string' && SAFE_PATH.test(path) && !path.includes('..');
  return sets.filter((set) => set && ID.test(set.id) && typeof set.name === 'string' && safe(set.cards) && (!set.trump || safe(set.trump)))
    .map((set) => ({ id: set.id, name: set.name.slice(0, 24), cards: set.cards, trump: set.trump || '', back: set.back === true,
      play: safe(set.play?.cards) && Array.isArray(set.play.ranks) ? { cards: set.play.cards, ranks: set.play.ranks } : null }));
}

// keep the pattern in sync with web/js/theme-init.js
const PRELOAD = /^\/fonts\/[a-z0-9-]{1,60}\.woff2$/;
function cleanPreload(list) {
  return Array.isArray(list) ? list.filter((href) => typeof href === 'string' && PRELOAD.test(href)).slice(0, 4) : [];
}

function cleanVars(vars) {
  const out = {};
  if (!vars || typeof vars !== 'object') return out;
  for (const [name, value] of Object.entries(vars)) {
    // colours, sizes and font names only: no url() (it would resolve against the page, not the theme)
    if (VAR_NAME.test(name) && typeof value === 'string' && value.length < 200 && !/url\(|[;{}<>\\]/i.test(value)) {
      out[name] = value;
    }
  }
  return out;
}

function cleanAssets(assets) {
  const out = {};
  if (!assets || typeof assets !== 'object') return out;
  const safe = (path) => typeof path === 'string' && SAFE_PATH.test(path) && !path.includes('..');
  for (const [kind, spec] of Object.entries(assets)) {
    if (safe(spec)) out[kind] = spec;
    else if (spec && typeof spec === 'object') {
      out[kind] = Object.fromEntries(Object.entries(spec).filter(([key, path]) => typeof key === 'string' && safe(path)));
    }
  }
  return out;
}

function cleanStrings(strings) {
  if (!strings || typeof strings !== 'object') return {};
  return Object.fromEntries(Object.entries(strings)
    .filter(([key, text]) => typeof key === 'string' && typeof text === 'string' && text.length <= 80));
}

function cleanDecor(decor) {
  if (!decor || typeof decor !== 'object') return {};
  const safe = (path) => typeof path === 'string' && SAFE_PATH.test(path) && !path.includes('..');
  const out = {};
  for (const [screen, spec] of Object.entries(decor)) {
    const parts = Array.isArray(spec) ? spec : spec?.parts;
    const needs = Array.isArray(spec?.needs) ? spec.needs : [];
    if (!ID.test(screen) || !Array.isArray(parts)) continue;
    out[screen] = {
      parts: parts.filter((name) => typeof name === 'string' && ID.test(name)).slice(0, 12),
      needs: needs.filter(safe).slice(0, 12),
    };
  }
  return out;
}

function cleanEffects(effects) {
  if (!effects || typeof effects !== 'object') return {};
  return Object.fromEntries(Object.entries(effects).filter(([kind, name]) => ID.test(kind) && typeof name === 'string' && ID.test(name)));
}

function cleanBackdrops(backdrops) {
  if (!Array.isArray(backdrops)) return [];
  const out = backdrops.filter((b) => b && typeof b.id === 'string' && ID.test(b.id) && typeof b.name === 'string')
    .map((b) => ({ id: b.id, name: b.name.slice(0, 32) }));
  return out.filter((b, i) => out.findIndex((other) => other.id === b.id) === i).slice(0, 12);
}

function readBackdrops() {
  try {
    const saved = JSON.parse(storage.get(BACKDROP_KEY) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

/** Whether the current design follows Settings → Graphics (web/js/gfx.js). */
export function themeGraphics() {
  return active.graphics;
}

/** Whom the current design's pictures are by (theme.json "credits"), or ''. */
export function themeCredits() {
  return active.credits;
}

/** The backdrops the current design offers to pick from: [{ id, name }], the first is its default. */
export function themeBackdrops() {
  return active.backdrops.slice();
}

/** The backdrop in use: the one picked for this design if it offers it, else its first, else effects.backdrop. */
export function readBackdrop() {
  const offered = active.backdrops;
  if (!offered.length) return Object.hasOwn(active.effects, 'backdrop') ? active.effects.backdrop : null;
  const saved = readBackdrops()[active.id];
  return offered.find((b) => b.id === saved)?.id ?? offered[0].id;
}

/** Picks a backdrop for the current design (stored per device and per design); the running one changes at once. */
export function saveBackdrop(id) {
  if (!active.backdrops.some((b) => b.id === id)) return;
  storage.set(BACKDROP_KEY, JSON.stringify({ ...readBackdrops(), [active.id]: id }));
  notify();
}

/** Only the decor whose files are all on the server, as { screen: [part names] }. */
async function checkDecor(decor, base) {
  const screens = Object.entries(decor);
  const complete = await Promise.all(screens.map(([, spec]) => Promise.all(spec.needs.map((path) => exists(base + path)))
    .then((found) => found.every(Boolean))));
  return Object.fromEntries(screens.filter((_, i) => complete[i]).map(([screen, spec]) => [screen, spec.parts]));
}

/** The name of the current design's effect of this kind ("backdrop", …), or null. */
export function themeEffect(kind) {
  if (kind === 'backdrop') return readBackdrop();
  return Object.hasOwn(active.effects, kind) ? active.effects[kind] : null;
}

/** Names of the decoration elements the current theme wants on a screen ("lobby", "game", …). */
export function themeDecor(screen) {
  return Object.hasOwn(active.decor, screen) ? active.decor[screen] : [];
}

/**
 * The current theme's image for kind/key, or fallback.
 * kind is "cards", "trump" (pattern with {key}, from the chosen deck) or "icons", "end", "avatars" (key -> file, avatars also "default").
 */
export function themeAsset(kind, key, fallback) {
  const fromDeck = kind === 'cards' || kind === 'trump'; // card pictures: from the chosen deck
  const spec = fromDeck ? deck?.[kind] || null : active.assets[kind];
  let path = null;
  if (typeof spec === 'string') {
    if (/^[a-z0-9_]{1,32}$/.test(key)) path = spec.replaceAll('{key}', key);
  } else if (spec) {
    path = Object.hasOwn(spec, key) ? spec[key] : (spec.default ?? null);
  }
  if (!path) return fallback;
  const url = (fromDeck ? deck.base : active.base) + path;
  fallbacks.set(url, fallback);
  return url;
}

/** The chosen deck's moving picture for a card just played, or null (most decks and cards have none). */
export function deckPlayImage(rank, suit) {
  return deck?.play?.ranks.includes(rank) ? deck.base + deck.play.cards.replaceAll('{key}', `${rank}_of_${suit}`) : null;
}

/** The current theme's label for key ({name} is replaced), or fallback. */
export function t(key, fallback, values = {}) {
  const text = Object.hasOwn(active.strings, key) ? active.strings[key] : fallback;
  return text.replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(values, name) ? String(values[name]) : match));
}

// a theme image that does not exist (yet): show the default one instead
document.addEventListener('error', (event) => {
  const img = event.target;
  if (!(img instanceof HTMLImageElement)) return;
  const fallback = fallbacks.get(img.getAttribute('src'));
  if (fallback && img.getAttribute('src') !== fallback) img.setAttribute('src', fallback);
}, true);
