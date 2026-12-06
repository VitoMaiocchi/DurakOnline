// Settings: the gear button at the top right of every screen opens a sheet with the design, the card faces
// (when the design has several card sets) and the card back. Everything is stored per device (web/js/theme.js).
// The fixed button lives outside #app, so it stays when a screen is rebuilt; the game screen has its own one in
// its top row, next to Leave (a fixed one would cover it on phones).

import { h, svg } from './dom.js';
import {
  themes, readTheme, saveTheme, onThemeChange, cardSets, readCardSet, saveCardSet,
  cardBacks, readCardBack, saveCardBack,
} from './theme.js';

export function installSettingsButton() {
  document.body.append(settingsButton('settings-fixed'));
}

/** The gear button that opens Settings; styled like the Leave button, so every design already makes it readable. */
export function settingsButton(extraClass = '') {
  return h('button', {
    type: 'button',
    class: `btn btn-ghost settings-button ${extraClass}`.trim(),
    title: 'Settings',
    'aria-label': 'Settings',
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
  const closeButton = h('button', { type: 'button', class: 'btn btn-ghost btn-small' }, 'Close');
  const body = h('div', { class: 'sheet-body settings-body' });
  const dialog = h('dialog', { class: 'sheet settings-sheet', 'aria-labelledby': 'settings-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'settings-title' }, 'Settings'), closeButton),
    body);

  const fill = () => body.replaceChildren(...[designSection(), cardSetSection(), backSection(),
    h('p', { class: 'settings-note' }, 'Saved on this device only. Other players keep their own look.')].filter(Boolean));
  fill();
  // the card sets are known once the design is loaded; picking a design also picks its card back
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
    title: item.description || null,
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

function designSection() {
  const { group } = radioGroup('theme-option', 'Design', themes(), readTheme(), saveTheme,
    (theme) => [swatch(theme), theme.name]);
  group.className = 'theme-options';
  return section('Design', group);
}

function cardSetSection() {
  const sets = cardSets();
  if (sets.length < 2) return null;
  const { group } = radioGroup('chip', 'Card faces', sets, readCardSet(), saveCardSet, (set) => set.name);
  group.className = 'chips';
  // the chips are styled by aria-pressed
  for (const chip of group.children) chip.setAttribute('aria-pressed', chip.getAttribute('aria-checked'));
  group.addEventListener('click', () => {
    for (const chip of group.children) chip.setAttribute('aria-pressed', chip.getAttribute('aria-checked'));
  });
  return section('Card faces', group);
}

function backSection() {
  const { group } = radioGroup('back-option', 'Card back', cardBacks(), readCardBack(), saveCardBack,
    (back) => [h('span', { class: 'card-back', 'data-back': back.id, 'aria-hidden': 'true' }), back.name]);
  group.className = 'back-options';
  return section('Card back', group);
}

function swatch(theme) {
  const el = h('span', { class: `swatch swatch-${theme.id}`, 'aria-hidden': 'true' });
  if (theme.swatch) el.style.setProperty('--swatch', `linear-gradient(135deg, ${theme.swatch[0]} 50%, ${theme.swatch[1]} 50%)`);
  return el;
}
