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
//   --clock (on .screen)          for endless animations: animation-delay: var(--clock) keeps them in step
//
// Only for decoration: nothing here changes what the player can do.

const MARK_MS = 1600; // longest animation that uses these marks

let screen = null;
let enteredAt = 0;
let players = null; // ids in the lobby at the last render (null: not in the lobby)
let ready = null;
const joinedAt = new Map();
const readyAt = new Map();

/**
 * @param {HTMLElement} root the screen element (`#app > .screen`)
 * @param {{screen: string, players: Map<number, string>, ready: Set<number>}} state
 */
export function markScreen(root, state) {
  if (!root) return;
  const now = performance.now();
  if (state.screen !== screen) {
    screen = state.screen;
    enteredAt = now;
    players = null;
    ready = null;
    joinedAt.clear();
    readyAt.clear();
  }

  // the home screen is built once and kept: mark it once only, a second time would restart its animations
  if (!root.dataset.marked) {
    root.dataset.marked = '1';
    root.style.setProperty('--clock', `${-Math.round(now)}ms`);
    if (now - enteredAt < MARK_MS) {
      root.classList.add('screen-enter');
      root.style.setProperty('--since', `${-Math.round(now - enteredAt)}ms`);
    }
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

function mark(el, className, variable, at, now) {
  if (at === undefined || now - at >= MARK_MS) return;
  el.classList.add(className);
  el.style.setProperty(variable, `${-Math.round(now - at)}ms`);
}
