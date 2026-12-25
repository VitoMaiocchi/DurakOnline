// Effects of the designs that are made in code: theme.json "effects": { "<kind>": "<name>" } (web/js/theme.js).
// A design only names one of the effects below; their code is loaded the first time a design asks for it, so
// designs without effects load nothing. Kinds:
//   backdrop  an animated background on a canvas behind the page, never taking clicks; a design may offer several
//             with theme.json "backdrops" (the player picks one in Settings → Background)
//   decorate  redraws parts of the page in the design's own way (it watches the page for new elements)
//   play      how cards move on the game screen: played, picked up, beaten (web/js/motion.js, setCardEffects)
// An effect module exports start() → { setScreen(name, facts), stop() }; stop() must leave the page as it found it.
// `facts` (screen-marks.js) tells more about the room; it can be missing.

import { themeEffect, onThemeChange } from './theme.js';

const EFFECTS = {
  backdrop: {
    suits: () => import('./ascii-backdrop.js'), // the ASCII design: suits of characters drifting by
    winter: () => import('./ascii-winter.js'),  // the ASCII design: a snowy cottage at sunset, snow falling
    'winter-bright': () => import('./ascii-winter.js').then((m) => ({ start: m.startBright })), // the same, fuller and glowing
    ocean: () => import('./ascii-ocean.js'),    // the ASCII design: waves on a beach (after @leo.code.art)
    hanriver: () => import('./ascii-hanriver.js'), // the ASCII design: sunset over the Han river (after @leo.code.art)
    space: () => import('./space/backdrop.js'), // the space design: NASA pictures behind the page (docs/space/ROADMAP.md, D19)
  },
  play: {
    dissolve: () => import('./ascii-dissolve.js'), // the ASCII design: cards fall apart into characters, beaten ones burn
  },
  decorate: {
    ascii: () => import('./ascii-decor.js'),    // the ASCII design: room code in big letters, avatars of characters
  },
};

/** Whether an effect of this kind and name exists (Settings offers only backdrops that do). */
export function hasEffect(kind, name) {
  return Object.hasOwn(EFFECTS, kind) && Object.hasOwn(EFFECTS[kind], name);
}

const running = {}; // kind -> { name, instance }
let lastScreen = null;
let lastFacts;

/** Called on every render (web/js/screen-marks.js): starts, switches or stops the design's effects. */
export function updateEffects(screen, facts) {
  lastScreen = screen;
  lastFacts = facts;
  for (const kind of Object.keys(EFFECTS)) update(kind, screen);
}

function update(kind, screen) {
  const name = themeEffect(kind);
  const current = running[kind];
  if (current && current.name === name) {
    current.instance?.setScreen(screen, lastFacts);
    return;
  }
  current?.instance?.stop();
  delete running[kind];
  if (!name || !Object.hasOwn(EFFECTS[kind], name)) return;
  const mine = { name, instance: null };
  running[kind] = mine;
  EFFECTS[kind][name]().then((module) => {
    if (running[kind] !== mine) return; // another design was picked meanwhile
    mine.instance = module.start();
    mine.instance.setScreen(lastScreen, lastFacts);
  }, (error) => console.warn(`Effect ${kind} "${name}" could not be loaded:`, error));
}

// a design picked on the home screen, which is not drawn again for it (also: another backdrop picked in Settings)
onThemeChange(() => { if (lastScreen) updateEffects(lastScreen); });
