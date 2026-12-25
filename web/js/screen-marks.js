// Marks for CSS animations of the designs (web/themes/), used by no built-in design.
//
// render() in app.js rebuilds a screen on every message from the server, so a plain CSS animation
// would start again with every update. Instead, the new elements get a class plus a negative delay:
// the time since the event. An animation with `animation-delay: var(--since)` then simply continues
// where it was on the old element. After the animation time the class is no longer added, so the
// element shows its normal (= end) state.
//
//   .screen.screen-enter          the first moments on a screen           --since
//   .player-row.row-joined        lobby: a player who just came in        --join-since
//   .player-row.row-ready         lobby: a player who just became ready   --ready-since
//   .screen.lobby.room-first      the first moments in a room this browser tab has not been in before
//                                 (not again after a game or a reload)                       --first-since
//   --clock (on .screen)          for endless animations: animation-delay: var(--clock) keeps them in step
//   .theme-decor > i.decor-<name> empty elements a design asks for in theme.json ("decor"), to draw on with CSS;
//   .screen.has-decor             set when they are there (not when the design's pictures are missing)
//
// Only for decoration: nothing here changes what the player can do.

import { themeDecor } from './theme.js';
import { updateEffects } from './effects.js';

const MARK_MS = 1600;  // longest animation that uses these marks
const FIRST_MS = 3000; // longest animation that uses room-first
// the design (or the check for its pictures) can arrive just after the room opened, e.g. on an invite link:
// if its decor appears within this time, the room-first intro starts again from the beginning, instead of
// switching from the plain intro to the design's halfway
const LATE_DECOR_MS = 1000;
const ROOMS_KEY = 'durak.roomsSeen'; // sessionStorage: rooms this tab has been in

let screen = null;
let enteredAt = 0;
let players = null; // ids in the lobby at the last render (null: not in the lobby)
let ready = null;
let firstAt = null; // when the lobby of a room new to this tab opened
let hadDecor = false; // this screen already had its decor (so a later appearance is "late")
const joinedAt = new Map();
const readyAt = new Map();

/**
 * @param {HTMLElement} root the screen element (`#app > .screen`)
 * @param {{screen: string, players: Map<number, string>, ready: Set<number>}} state
 */
export function markScreen(root, state) {
  if (!root) return;
  updateEffects(state.screen, sceneFacts(state)); // the design's effects made in code (animated background, …), if it has any
  const now = performance.now();
  if (state.screen !== screen) {
    screen = state.screen;
    enteredAt = now;
    players = null;
    ready = null;
    joinedAt.clear();
    readyAt.clear();
    firstAt = screen === 'lobby' && firstVisit(state.room) ? now : null;
    hadDecor = false;
  }

  // the home screen is built once and kept: mark it once only, a second time would restart its animations
  if (!root.dataset.marked) {
    root.dataset.marked = '1';
    const decor = themeDecor(state.screen);
    if (decor.length && !hadDecor) {
      hadDecor = true;
      if (firstAt !== null && now - firstAt > 0 && now - firstAt < LATE_DECOR_MS) firstAt = now;
    }
    root.style.setProperty('--clock', `${-Math.round(now)}ms`);
    if (now - enteredAt < MARK_MS) {
      root.classList.add('screen-enter');
      root.style.setProperty('--since', `${-Math.round(now - enteredAt)}ms`);
    }
    if (firstAt !== null && now - firstAt < FIRST_MS) {
      root.classList.add('room-first');
      root.style.setProperty('--first-since', `${-Math.round(now - firstAt)}ms`);
    }
    addDecor(root, decor);
  }

  if (state.screen !== 'lobby') return;
  // who is new since the last render (everyone who was there when the lobby opened is not "new")
  if (players) {
    for (const id of state.players.keys()) if (!players.has(id)) joinedAt.set(id, now);
    for (const id of state.ready) if (!ready.has(id)) readyAt.set(id, now);
  }
  players = new Set(state.players.keys());
  ready = new Set(state.ready);

  for (const row of root.querySelectorAll('.player-list > [data-player]')) {
    const id = Number(row.dataset.player);
    mark(row, 'row-joined', '--join-since', joinedAt.get(id), now);
    mark(row, 'row-ready', '--ready-since', ready.has(id) ? readyAt.get(id) : undefined, now);
  }
}

/** What an effect may want to know besides the screen's name. */
function sceneFacts(state) {
  return {
    room: state.room,
    ranked: state.rankedRoom === true,
    tutorial: state.tutorial === true,
    watching: state.watchers?.has(state.myId) === true,
    offer: state.reshuffle?.mine === true,            // I may ask for new cards, and must see mine to decide
    players: state.players.size - (state.watchers?.size ?? 0),
  };
}

function addDecor(root, names) {
  if (!names.length) return;
  const decor = document.createElement('div');
  decor.className = 'theme-decor';
  decor.setAttribute('aria-hidden', 'true');
  for (const name of names) {
    const part = document.createElement('i');
    part.className = `decor-${name}`;
    decor.append(part);
  }
  root.append(decor);
  root.classList.add('has-decor');
}

/** True the first time this tab is in the room (also true when the browser keeps no storage). */
function firstVisit(room) {
  if (!room) return false;
  try {
    const seen = JSON.parse(sessionStorage.getItem(ROOMS_KEY) || '[]');
    if (Array.isArray(seen) && seen.includes(room)) return false;
    sessionStorage.setItem(ROOMS_KEY, JSON.stringify([...(Array.isArray(seen) ? seen : []), room].slice(-20)));
  } catch {
    // no storage: play it every time
  }
  return true;
}

function mark(el, className, variable, at, now) {
  if (at === undefined || now - at >= MARK_MS) return;
  el.classList.add(className);
  el.style.setProperty(variable, `${-Math.round(now - at)}ms`);
}
