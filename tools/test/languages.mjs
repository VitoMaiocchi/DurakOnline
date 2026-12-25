// The languages (web/js/i18n.js, web/js/lang/*.js): every text the code asks for is in every language, with the
// same placeholders, nothing is left over, and the notices of the server are still worded as the dictionaries expect.
//
//   node tools/test/languages.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const js = join(root, 'web', 'js');
const load = (file) => import(pathToFileURL(join(js, file)).href);
const { LANGUAGES, SERVER_TEXTS, tr, trServer, cardsWord } = await load('i18n.js');

let checks = 0;
const problems = [];
const check = (ok, text) => { checks += 1; if (!ok) problems.push(text); };

const LITERAL = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"`;
const JOINED = new RegExp(String.raw`(?:${LITERAL})(?:\s*\+\s*(?:${LITERAL}))*`, 'g');
const value = (code) => [...code.matchAll(new RegExp(LITERAL, 'g'))]
  .map(([part]) => part.slice(1, -1).replace(/\\(.)/g, (all, c) => (c === 'n' ? '\n' : c))).join('');

// the texts in the code: all literals (a text may be stored first and translated later), and those right in tr('…')
const literals = new Set();
const wanted = new Map(); // text -> file
for (const file of readdirSync(js).filter((name) => name.endsWith('.js'))) {
  const code = readFileSync(join(js, file), 'utf8').split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
  for (const [text] of code.matchAll(JOINED)) literals.add(value(text));
  for (const [, text] of code.matchAll(new RegExp(String.raw`(?<![\w.])tr\(\s*((?:${LITERAL})(?:\s*\+\s*(?:${LITERAL}))*)`, 'g'))) wanted.set(value(text), file);
}
for (const { id, name, description } of JSON.parse(readFileSync(join(root, 'web', 'themes', 'index.json'), 'utf8'))) {
  literals.add(name).add(description);
  const { cardSets = [] } = JSON.parse(readFileSync(join(root, 'web', 'themes', id, 'theme.json'), 'utf8'));
  for (const set of cardSets) literals.add(set.name); // the deck names in Settings
}
const server = ['src', 'include'].flatMap((folder) => readdirSync(join(root, 'Server', folder)).map((name) => join(root, 'Server', folder, name)))
  .filter((file) => /\.[ch]pp$/.test(file)).map((file) => readFileSync(file, 'utf8')).join('\n').replace(/"\s*\n\s*"/g, '');

const holes = (text) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort().join(' ');
const RANKS = ['Jack', 'Queen', 'King', 'Ace'];  // built from the enum names in protocol.js
const inServer = (key) => key.split(/\{\d\}/).every((part) => server.includes(part.trim().replace(/"/g, '\\"')));
const dictionaries = {};
for (const { id } of LANGUAGES.filter((l) => l.id !== 'en')) dictionaries[id] = (await load(`lang/${id}.js`)).default;

const keys = Object.keys(dictionaries.de);
for (const [id, texts] of Object.entries(dictionaries)) {
  for (const [text, file] of wanted) check(Object.hasOwn(texts, text), `${id}: no translation for ${JSON.stringify(text)} (${file})`);
  for (const text of SERVER_TEXTS) check(Object.hasOwn(texts, text), `${id}: no translation for the server text ${JSON.stringify(text)}`);
  check(keys.length === Object.keys(texts).length && keys.every((key) => Object.hasOwn(texts, key)), `${id}: not the same texts as de`);
  for (const [key, text] of Object.entries(texts)) {
    check(typeof text === 'string' && text !== '', `${id}: empty: ${JSON.stringify(key)}`);
    check(holes(key) === holes(text), `${id}: other placeholders: ${JSON.stringify(key)} -> ${JSON.stringify(text)}`);
    check(/^\s/.test(key) === /^\s/.test(text) || /^[.,]/.test(text), `${id}: space at the start: ${JSON.stringify(key)}`);
    check(/\s$/.test(key) === /\s$/.test(text), `${id}: space at the end: ${JSON.stringify(key)}`);
  }
}
for (const key of keys) {
  check(literals.has(key) || RANKS.includes(key) || key.startsWith('cards#') || inServer(key), `not used any more: ${JSON.stringify(key)}`);
}
for (const text of SERVER_TEXTS) check(inServer(text), `the server no longer says ${JSON.stringify(text)}`);

// English is the default: nothing is changed
check(tr('Join room') === 'Join room' && tr('{0} picks up', 'Ann') === 'Ann picks up', 'English texts changed');
check(trServer('Ann passed on.') === 'Ann passed on.' && cardsWord(1) === 'card' && cardsWord(3) === 'cards', 'English notices changed');

// German and Russian, loaded the way the browser does it
for (const [id, notice, form] of [['de', 'Ann hat geschoben.', 'Karten'], ['ru', 'Ann переводит.', 'карт'], ['uk', 'Ann переводить.', 'карт']]) {
  globalThis.location = new URL(`http://localhost/?lang=${id}`);
  const other = await import(`${pathToFileURL(join(js, 'i18n.js')).href}?${id}`);
  check(other.language === id, `${id}: ?lang= is ignored`);
  check(other.trServer('Ann passed on.') === notice, `${id}: "Ann passed on." became ${other.trServer('Ann passed on.')}`);
  check(other.trServer('A $& (b) is back.').includes('A $& (b)'), `${id}: special characters in a name`);
  check(other.cardsWord(5) === form && other.cardsWord(21) !== undefined, `${id}: 5 cards is ${other.cardsWord(5)}`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`languages: ${problems.length} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`languages: ${keys.length} texts in ${Object.keys(dictionaries).join(', ')}, ${checks} checks OK`);
