// The language of the app, chosen at the top of Settings and stored per device. English is the default and the
// language of the code: tr('Join room') looks the English text up in web/js/lang/<language>.js and shows it unchanged
// if it is not there. Texts of the server and names of players are not translated here, only trServer() texts are.
//
// Values are numbered: tr('{0} picks up', name). A link can open the site in a language: /?lang=de.
// The dictionary is read before the first screen; switching reloads the page (the server keeps the seat meanwhile).
// tools/test/languages.mjs checks that every text has a translation. No DOM needed: it also loads in Node (tests).

export const LANGUAGES = [
  { id: 'en', name: 'English' },
  { id: 'de', name: 'Deutsch' },
  { id: 'ru', name: 'Русский' },
  { id: 'uk', name: 'Українська' },
];

const KEY = 'durak.language';
const known = (id) => LANGUAGES.some((l) => l.id === id);

function startLanguage() {
  try {
    const wanted = new URLSearchParams(location.search).get('lang');
    if (known(wanted)) {
      try { localStorage.setItem(KEY, wanted); } catch { /* only for this page */ }
      return wanted;
    }
    const stored = localStorage.getItem(KEY);
    if (known(stored)) return stored;
  } catch { /* storage blocked, or no browser */ }
  return 'en';
}

export const language = startLanguage();

// Notices of the server (Server/src) with a name or a number in them. Notices without one are found by their text.
export const SERVER_TEXTS = [
  'The game is over: {0} is the Durak. You can play the next one.',
  '{0} wants to end the game without a result (nobody loses Elo). Everyone has {1} seconds to agree.',
  '{0} wants to play on: the game continues.',
  '{0} joined and watches the game. They can play in the next one.',
  '{0} left the ranked game and counts as the Durak.',
  '{0} left. Not enough players to continue.',
  '{0} left the game.',
  '{0} lost the connection. If they are not back within {1} seconds, they lose the game.',
  '{0} is back.',
  '{0} did not come back in time and counts as the Durak.',
  '{0} did not move for {1} minutes and counts as the Durak.',
  '{0} switched to speedrun: {1} seconds for every move.',
  '{0} switched speedrun off.',
  '{0} took too long: the server moved for them.',
  '{0} had {1} or more cards of one suit: new cards for everyone.',
  '{0} made the room ranked: the games count for the Durak Ranked rating.',
  '{0} made the room casual: the games do not count for the rating, guests and bots can join.',
  '{0} switched to 36 cards: 6 up to Ace, for 2 to 5 players.',
  '{0} switched to 52 cards: 2 up to Ace.',
  '{0} opened the room: it is listed under Open rooms and anyone can join.',
  '{0} made the room private: only people with the invite code can join.',
  '{0} lost the connection and was removed from the room.',
  'The defender can only take {0} more cards.',
  'Can not pass on: {0} does not have enough cards',
  '{0} passed on.',
  '{0} reflected.',
  '{0} pressed done.',
];

let texts = {};
let serverPatterns = [];
if (language !== 'en') {
  try {
    texts = (await import(`./lang/${language}.js`)).default;
  } catch (error) {
    console.warn('Language could not be loaded, using English:', error);
  }
  // "{0} passed on." -> /^(.+) passed on\.$/
  serverPatterns = SERVER_TEXTS.map((key) => ({
    key, pattern: new RegExp(`^${key.split(/\{\d\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+)')}$`),
  }));
}
if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = language;

/** The text in the chosen language, with {0}, {1}… replaced by the values. */
export function tr(text, ...values) {
  const found = Object.hasOwn(texts, text) ? texts[text] : text;
  return values.length ? found.replace(/\{(\d)\}/g, (all, n) => (n < values.length ? String(values[n]) : all)) : found;
}

/** A text the server sent in English. */
export function trServer(text) {
  if (Object.hasOwn(texts, text)) return texts[text];
  for (const { key, pattern } of serverPatterns) {
    const match = pattern.exec(text);
    if (match) return tr(key, ...match.slice(1));
  }
  return text;
}

/** "card" or "cards", in the form the number needs (Russian and Ukrainian have three). */
export function cardsWord(n) {
  const english = n === 1 ? 'card' : 'cards';
  if (language === 'en') return english;
  return texts[`cards#${new Intl.PluralRules(language).select(n)}`] ?? english;
}

export function saveLanguage(id) {
  if (!known(id) || id === language) return;
  try { localStorage.setItem(KEY, id); } catch { return; }
  const url = new URL(location.href);
  url.searchParams.delete('lang'); // the choice counts now, not the link
  history.replaceState(history.state, '', url);
  location.reload();
}
