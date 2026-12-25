// Settings: the gear button at the top right of every screen opens a sheet with the design, the cards (a deck: card
// faces and card back together; the built-in decks with every design, a design's own decks only with it) and, if the
// design offers several, its background. Everything is stored per device (web/js/theme.js).
// The fixed button lives outside #app, so it stays when a screen is rebuilt; the game screen has its own one in
// its top row, next to Leave (a fixed one would cover it on phones).

import { h, svg } from './dom.js';
import {
  themes, readTheme, saveTheme, onThemeChange, cardDecks, readDeck, saveDeck, themeBackdrops, readBackdrop, saveBackdrop,
  themeGraphics, themeCredits,
} from './theme.js';
import { tr, LANGUAGES, language, saveLanguage } from './i18n.js';
import { hasEffect } from './effects.js';
import { readMotion, saveMotion } from './motion.js';
import { readGfx, saveGfx } from './gfx.js';
import { readArrival, saveArrival, readEmblem, saveEmblem } from './space/prefs.js';

// where the players sit on the game screen (app.js seatArea / roundTable)
const SEATS_KEY = 'durak.seats';
const SEAT_LAYOUTS = [
  { id: 'table', name: tr('Around the table'), description: tr('Everyone sits around the table, you at the bottom') },
  { id: 'row', name: tr('In a row'), description: tr('Everyone in one line at the top, you on the far right') },
];
const seatListeners = new Set();
export function readSeats() {
  let stored = null;
  try { stored = localStorage.getItem(SEATS_KEY); } catch { /* storage unavailable */ }
  return stored === 'row' ? 'row' : 'table';
}
function saveSeats(id) {
  try { localStorage.setItem(SEATS_KEY, id); } catch { /* the choice just is not remembered */ }
  for (const listener of seatListeners) listener();
}
export function onSeatsChange(listener) {
  seatListeners.add(listener);
  return () => seatListeners.delete(listener);
}

// while defending: cards that can't beat the attack are darker (app.js buildGame, move-help.js)
const CARD_HELP_KEY = 'durak.card-help';
const cardHelpListeners = new Set();
export function readCardHelp() {
  let stored = null;
  try { stored = localStorage.getItem(CARD_HELP_KEY); } catch { /* storage unavailable */ }
  return stored === 'off' ? 'off' : 'on';
}
function saveCardHelp(id) {
  try { localStorage.setItem(CARD_HELP_KEY, id); } catch { /* the choice just is not remembered */ }
  for (const listener of cardHelpListeners) listener();
}
export function onCardHelpChange(listener) {
  cardHelpListeners.add(listener);
  return () => cardHelpListeners.delete(listener);
}

export function installSettingsButton() {
  document.body.append(settingsButton('settings-fixed'));
}

/** The gear button that opens Settings; styled like the Leave button, so every design already makes it readable. */
export function settingsButton(extraClass = '') {
  return h('button', {
    type: 'button',
    class: `btn btn-ghost settings-button ${extraClass}`.trim(),
    title: tr('Settings'),
    'aria-label': tr('Settings'),
    'aria-haspopup': 'dialog',
    onclick: openSettings,
  }, gearIcon());
}

function gearIcon() {
  // eight teeth around a ring, drawn in the text colour of the button
  const teeth = Array.from({ length: 8 }, (_, i) => svg('rect', {
    x: 10.4, y: 1.5, width: 3.2, height: 5, rx: 0.8, transform: `rotate(${i * 45} 12 12)`,
  }));
  return svg('svg', { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'currentColor', 'aria-hidden': 'true' },
    teeth,
    svg('circle', { cx: 12, cy: 12, r: 7, fill: 'none', stroke: 'currentColor', 'stroke-width': 3.4 }));
}

export function openSettings() {
  const closeButton = h('button', { type: 'button', class: 'btn btn-ghost btn-small' }, tr('Close'));
  const body = h('div', { class: 'sheet-body settings-body' });
  const dialog = h('dialog', { class: 'sheet settings-sheet', 'aria-labelledby': 'settings-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'settings-title' }, tr('Settings')), closeButton),
    body);

  const fill = () => body.replaceChildren(languageSection(), designSection(), deckSection(), backdropSection(), graphicsSection(), ...spaceSections(),
    seatsSection(),
    motionSection(),
    cardHelpSection(),
    h('p', { class: 'settings-note' }, tr('Saved on this device only. Other players keep their own look.')),
    themeCredits() ? h('p', { class: 'settings-note design-credits' }, themeCredits()) : '');
  fill();
  // the decks are known once the designs are loaded; picking a design also picks its deck
  const stop = onThemeChange(fill);

  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => { stop(); dialog.remove(); });
  document.body.append(dialog);
  dialog.showModal();
  closeButton.focus();
}

// one group of radio buttons; clicking one marks it at once (the rest of the sheet follows via onThemeChange)
function radioGroup(className, label, items, current, pick, content) {
  const buttons = items.map((item) => h('button', {
    type: 'button',
    role: 'radio',
    class: className,
    'aria-checked': item.id === current ? 'true' : 'false',
    title: item.description ? tr(item.description) : null,
    onclick: () => {
      for (const [i, button] of buttons.entries()) button.setAttribute('aria-checked', items[i].id === item.id ? 'true' : 'false');
      pick(item.id);
    },
  }, content(item)));
  return { buttons, group: h('div', { role: 'radiogroup', 'aria-label': label }, buttons) };
}

function section(title, group, extraClass = '') {
  return h('fieldset', { class: `settings-section ${extraClass}`.trim() }, h('legend', {}, title), group);
}

// at the top, under names everybody can read: whoever looks for it may not understand the rest
function languageSection() {
  const { group } = radioGroup('theme-option language-option', tr('Language'), LANGUAGES, language, saveLanguage,
    (l) => [h('span', { lang: l.id }, l.name)]);
  group.className = 'theme-options language-options';
  return section(tr('Language'), group);
}

function designSection() {
  const { group } = radioGroup('theme-option', tr('Design'), themes(), readTheme(), saveTheme,
    (theme) => [swatch(theme), tr(theme.name)]);
  group.className = 'theme-options';
  return section(tr('Design'), group);
}

// the decks: card back and one face card side by side
function deckSection() {
  const { group } = radioGroup('deck-option', tr('Cards'), cardDecks(), readDeck(), saveDeck, (d) => [
    h('span', { class: 'deck-preview', 'aria-hidden': 'true' },
      h('span', { class: 'card-back', 'data-back': d.back }),
      h('img', { class: 'deck-face', src: d.preview, alt: '' })),
    tr(d.name)]);
  group.className = 'deck-options';
  return section(tr('Cards'), group);
}

// the backgrounds the design offers (theme.json "backdrops"); nothing when it has fewer than two
function backdropSection() {
  const choices = themeBackdrops().filter((b) => hasEffect('backdrop', b.id));
  if (choices.length < 2) return '';
  const { group } = radioGroup('theme-option seat-option backdrop-option', tr('Background'), choices, readBackdrop(), saveBackdrop,
    (choice) => [h('strong', {}, choice.name)]);
  group.className = 'theme-options seat-options';
  return section(tr('Background'), group);
}

// only for designs that follow it (theme.json "graphics"; web/js/gfx.js)
const GRAPHICS_CHOICES = [
  { id: 'auto', name: tr('Auto'), description: tr('Lite on touch devices, else Full') },
  { id: 'full', name: tr('Full'), description: tr('Large pictures and blurred glass') },
  { id: 'lite', name: tr('Lite'), description: tr('Smaller pictures and solid panels') },
  { id: 'off', name: tr('Off'), description: tr('Like Lite, and the background never moves') },
];
function graphicsSection() {
  if (!themeGraphics()) return '';
  const { group } = radioGroup('theme-option seat-option graphics-option', tr('Graphics'), GRAPHICS_CHOICES, readGfx(), saveGfx,
    (choice) => [h('strong', {}, choice.name), h('span', { class: 'muted small' }, choice.description)]);
  group.className = 'theme-options seat-options';
  return section(tr('Graphics'), group);
}

// only for the space design (web/js/space/prefs.js)
const ARRIVAL_CHOICES = [
  { id: 'room', name: tr('Once per room'), description: tr('The first time you are in the lobby of a room') },
  { id: 'visit', name: tr('Every visit'), description: tr('Each time you come to a lobby from the home screen, also after a reload') },
  { id: 'day', name: tr('Once a day'), description: tr('The first lobby of the day') },
  { id: 'off', name: tr('Off'), description: tr('The lobby shows at once, and there is no walk to the camp at game start') },
];
const EMBLEM_CHOICES = [
  { id: 'show', name: tr('With hammer and sickle'), description: tr('The flag at the camp, seen at the first game of a room') },
  { id: 'hide', name: tr('Without'), description: tr('A star only') },
];
function spaceSections() {
  if (readBackdrop() !== 'space') return [];
  return [[tr('Moon landing'), ARRIVAL_CHOICES, readArrival(), saveArrival, 'arrival-option'],
    [tr('Soviet flag'), EMBLEM_CHOICES, readEmblem(), saveEmblem, 'emblem-option']].map(([title, choices, current, save, name]) => {
    const { group } = radioGroup(`theme-option seat-option ${name}`, title, choices, current, save, (choice) => [
      h('strong', {}, choice.name), h('span', { class: 'muted small' }, choice.description)]);
    group.className = 'theme-options seat-options';
    return section(title, group);
  });
}

function seatsSection() {
  const { group } = radioGroup('theme-option seat-option', tr('Seats'), SEAT_LAYOUTS, readSeats(), saveSeats, (layout) => [
    h('strong', {}, layout.name), h('span', { class: 'muted small' }, layout.description)]);
  group.className = 'theme-options seat-options';
  return section(tr('Seats'), group);
}

// cards flying to the table and to the players (web/js/motion.js)
const MOTION_CHOICES = [
  { id: 'on', name: tr('On'), description: tr('Cards fly to the table and to the players') },
  { id: 'off', name: tr('Off'), description: tr('Cards just appear in their place') },
];
function motionSection() {
  const { group } = radioGroup('theme-option seat-option', tr('Animations'), MOTION_CHOICES, readMotion(), saveMotion, (choice) => [
    h('strong', {}, choice.name), h('span', { class: 'muted small' }, choice.description)]);
  group.className = 'theme-options seat-options';
  return section(tr('Animations'), group);
}

const CARD_HELP_CHOICES = [
  { id: 'on', name: tr('On'), description: tr("When you defend, cards that can't beat the attack are darker") },
  { id: 'off', name: tr('Off'), description: tr('All your cards look the same') },
];
function cardHelpSection() {
  const { group } = radioGroup('theme-option seat-option', tr('Card help'), CARD_HELP_CHOICES, readCardHelp(), saveCardHelp, (choice) => [
    h('strong', {}, choice.name), h('span', { class: 'muted small' }, choice.description)]);
  group.className = 'theme-options seat-options';
  return section(tr('Card help'), group);
}

function swatch(theme) {
  const el = h('span', { class: `swatch swatch-${theme.id}`, 'aria-hidden': 'true' });
  if (theme.swatch) el.style.setProperty('--swatch', `linear-gradient(135deg, ${theme.swatch[0]} 50%, ${theme.swatch[1]} 50%)`);
  return el;
}
