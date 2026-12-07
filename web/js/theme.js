// Themes, chosen per device.
//
// Built-in themes: "classic" is the look of the original desktop client (red table, black text),
// "cards" and "blue" are the two themes of Durak Ranked. Their styles are in web/css/style.css.
//
// Folder themes live in web/themes/<id>/ and are listed in web/themes/index.json:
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
//                                 several card decks to choose from (the first is the default; a set whose
//                                 cards are not on the server is left out). Without cardSets: assets.cards/trump.
//                 "decor":   { "lobby": { "parts": ["law-body", …], "needs": ["img/law/body.png", …] } }
//                                 empty elements added to a screen, only for the theme's CSS to draw on
//                                 (web/js/screen-marks.js); they never take clicks. If a file in "needs" is not on
//                                 the server (pictures kept out of git), the screen gets no decor and keeps its
//                                 plain look. A plain list instead of { parts, needs } needs no files.
//                 Any path may end in a version tag, "cards/{key}.jpg?v=2": raise it whenever the pictures change.
// Everything is optional: whatever a theme leaves out falls back to the default look and images,
// and a theme image that fails to load is replaced by its default (a half-finished theme never breaks).
//
// web/js/theme-init.js applies the saved theme before the first paint, from the cache written here;
// keep KEY, CACHE_KEY, ID and the built-in ids in sync with it.

export const THEMES = [
  { id: 'classic', name: 'Classic', description: 'The original red Durak look', color: '#de5d5d' },
  { id: 'cards', name: 'Cards', description: 'Card stock, ink and forest green', color: '#ece6da' },
  { id: 'blue', name: 'Light blue', description: 'Calm blue with white cards', color: '#e8f1f8' },
];

const KEY = 'durak.theme';
const CACHE_KEY = 'durak.themeCache'; // { id, color, vars, css } of the last folder theme, for theme-init.js
const CARD_SET_KEY = 'durak.cardSet.'; // + theme id: the card set chosen for that design
const ID = /^[a-z0-9-]{1,32}$/;
const VAR_NAME = /^--[a-z0-9-]{1,40}$/;
// a relative path, optionally with a version tag ("cards/{key}.jpg?v=2"): browsers keep images for a day, a new
// tag makes them load changed pictures at once (the server ignores everything after "?")
const SAFE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9_./{}-]{0,120}(\?v=[A-Za-z0-9.-]{1,20})?$/;
const COLOR = /^#[0-9a-fA-F]{3,8}$/;

let list = THEMES.slice();
let active = emptyTheme('classic');
const fallbacks = new Map(); // theme image url -> default url (for the error listener below)
const listeners = new Set();
let applying = 0;

function emptyTheme(id) {
  return { id, base: '', assets: {}, strings: {}, cardSets: [], cardSet: '', decor: {} };
}

const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* not persisted */ } },
};

/** All themes for the picker: the built-in ones, then the folder themes once loadThemes() is done. */
export function themes() {
  return list;
}

/** Reads web/themes/index.json ([{ id, name, description, color, swatch: [a, b] }]). Never throws. */
export async function loadThemes() {
  try {
    const response = await fetch('/themes/index.json', { cache: 'no-cache' });
    const data = response.ok ? await response.json() : [];
    const folder = (Array.isArray(data) ? data : [])
      .filter((t) => t && ID.test(t.id) && !THEMES.some((b) => b.id === t.id) && typeof t.name === 'string')
      .map((t) => ({
        id: t.id,
        name: t.name.slice(0, 24),
        description: typeof t.description === 'string' ? t.description.slice(0, 80) : '',
        color: COLOR.test(t.color) ? t.color : '#888888',
        swatch: Array.isArray(t.swatch) && t.swatch.length === 2 && t.swatch.every((c) => COLOR.test(c)) ? t.swatch : null,
      }));
    list = [...THEMES, ...folder];
  } catch {
    list = THEMES.slice();
  }
  return list;
}

export function readTheme() {
  const saved = storage.get(KEY);
  return saved && ID.test(saved) ? saved : 'classic';
}

/** Called after a theme was applied (its images and labels may have changed). */
export function onThemeChange(callback) {
  listeners.add(callback);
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
      decor: cleanDecor(data.decor) };
    // card pictures may be kept out of git (tools/card-art/SPEC.md): one look whether they are on this server
    const onServer = (pattern) => exists(base + pattern.replaceAll('{key}', 'ace_of_spades'));
    theme.decor = await checkDecor(theme.decor, base);
    if (mine !== applying) return;
    const sets = cleanCardSets(data.cardSets);
    const available = await Promise.all(sets.map((set) => onServer(set.cards)));
    theme.cardSets = sets.filter((_, i) => available[i]);
    if (!theme.cardSets.length && typeof theme.assets.cards === 'string' && !(await onServer(theme.assets.cards))) {
      delete theme.assets.cards;
      delete theme.assets.trump;
    }
    if (mine !== applying) return;
    if (theme.cardSets.length) useCardSet(theme, storage.get(CARD_SET_KEY + id));
    const vars = cleanVars(data.vars);
    const css = typeof data.css === 'string' && SAFE_PATH.test(data.css) && !data.css.includes('..') ? base + data.css : '';
    const color = (list.find((t) => t.id === id) ?? {}).color ?? vars['--bg'] ?? '#888888';
    install(theme, COLOR.test(color) ? color : '#888888', vars, css);
    storage.set(CACHE_KEY, JSON.stringify({ id, color, vars, css }));
  } catch (error) {
    console.warn('Theme could not be loaded, using Classic:', error);
    if (mine === applying) install(emptyTheme('classic'), THEMES[0].color, {}, '');
  }
}

export function saveTheme(id) {
  storage.set(KEY, id);
  return applyTheme(id);
}

function install(theme, color, vars, css) {
  const root = document.documentElement;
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
    .map((set) => ({ id: set.id, name: set.name.slice(0, 24), cards: set.cards, trump: set.trump || '' }));
}

// the chosen card set (or the first one) becomes the theme's card pictures
function useCardSet(theme, id) {
  const set = theme.cardSets.find((s) => s.id === id) ?? theme.cardSets[0];
  theme.cardSet = set.id;
  theme.assets.cards = set.cards;
  if (set.trump) theme.assets.trump = set.trump;
  else delete theme.assets.trump;
}

/** The card sets of the current design that are on this server: [{ id, name }] (fewer than 2: nothing to choose). */
export function cardSets() {
  return active.cardSets.map(({ id, name }) => ({ id, name }));
}

export function readCardSet() {
  return active.cardSet;
}

export function saveCardSet(id) {
  if (!active.cardSets.some((s) => s.id === id)) return;
  storage.set(CARD_SET_KEY + active.id, id);
  useCardSet(active, id);
  fallbacks.clear();
  for (const callback of listeners) callback(active.id);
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

/** Only the decor whose files are all on the server, as { screen: [part names] }. */
async function checkDecor(decor, base) {
  const screens = Object.entries(decor);
  const complete = await Promise.all(screens.map(([, spec]) => Promise.all(spec.needs.map((path) => exists(base + path)))
    .then((found) => found.every(Boolean))));
  return Object.fromEntries(screens.filter((_, i) => complete[i]).map(([screen, spec]) => [screen, spec.parts]));
}

/** Names of the decoration elements the current theme wants on a screen ("lobby", "game", …). */
export function themeDecor(screen) {
  return Object.hasOwn(active.decor, screen) ? active.decor[screen] : [];
}

/**
 * The current theme's image for kind/key, or fallback.
 * kind is "cards", "trump" (pattern with {key}) or "icons", "end", "avatars" (key -> file, avatars also "default").
 */
export function themeAsset(kind, key, fallback) {
  const spec = active.assets[kind];
  let path = null;
  if (typeof spec === 'string') {
    if (/^[a-z0-9_]{1,32}$/.test(key)) path = spec.replaceAll('{key}', key);
  } else if (spec) {
    path = Object.hasOwn(spec, key) ? spec[key] : (spec.default ?? null);
  }
  if (!path) return fallback;
  const url = active.base + path;
  fallbacks.set(url, fallback);
  return url;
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
