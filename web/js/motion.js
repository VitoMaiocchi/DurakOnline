// Card motion on the game screen: cards fly from the hand or a seat to the table, from the table to the
// defender (picked up) or off the table (beaten), and from the deck to the players when new cards are handed out.
// Also the short callouts on a seat ("Done", "Picks up", "Reflects").
//
// render() in app.js rebuilds the whole screen on every message from the server, so nothing here animates an
// element of the screen: before the screen is replaced, captureScene() notes where every card and seat is;
// afterwards animateScene() compares the game state with the one of the last render and lets copies of the cards
// fly in a fixed layer outside #app (.motion-layer), which no render touches. The real card at the end of a
// flight is hidden (.motion-pending) until its copy lands, also on screens built in between.
//
// Handing out follows the server (CardManager::distributeNewCards): the player who attacked first in the round
// draws first, then the others around the table, the defender last. Every card update arrives in one message,
// so the order is rebuilt here from the roles of the round that just ended.
//
// Only the client is involved: the game goes on at once, the cards just arrive a moment later on the screen.
// Switched off by Settings → Animations (off by default with the system setting "reduce motion").

import { cardImage, cardPlayImage, SLOT_COUNT } from './protocol.js';
import { h } from './dom.js';
import { keepPlaying, playCard, prepareCard, stopPlaying } from './card-play.js';

const MOTION_KEY = 'durak.motion';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const listeners = new Set();

/** 'on' or 'off'; without a choice on this device: off when the system asks for less motion. */
export function readMotion() {
  let stored = null;
  try { stored = localStorage.getItem(MOTION_KEY); } catch { /* storage unavailable */ }
  if (stored === 'on' || stored === 'off') return stored;
  return reducedMotion.matches ? 'off' : 'on';
}
export function saveMotion(value) {
  try { localStorage.setItem(MOTION_KEY, value); } catch { /* the choice just is not remembered */ }
  if (value === 'off') stopPlaying();
  for (const listener of listeners) listener();
}
export function onMotionChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
const motionOn = () => readMotion() === 'on' && !document.hidden;
// moving card pictures (card-play.js) are decoration: not even with Animations on if the system asks for less motion
const picturesMove = () => motionOn() && !reducedMotion.matches;

// timings (ms)
const PLAY_MS = 340;      // hand or seat → table
const CLEAR_MS = 480;     // table → defender, table → away
const DRAW_MS = 420;      // deck → a player
const DRAW_GAP = 85;      // between two cards of one player
const PLAYER_GAP = 140;   // between two players
const DEAL_GAP = 55;      // dealing at the start, one card at a time around the table
const CALLOUT_MS = 2000;

let layer = null;
function motionLayer() {
  if (!layer || !layer.isConnected) {
    layer = h('div', { class: 'motion-layer', 'aria-hidden': 'true' });
    document.body.append(layer);
  }
  return layer;
}

// ---- where things are on the screen ----

/** Rectangles (viewport coordinates) of the cards, the seats and the deck of the game screen in `root`. */
export function captureScene(root) {
  const rects = new Map();
  const screen = root?.querySelector(':scope > .screen.game');
  if (!screen) return rects;
  const put = (key, el) => { if (el && !rects.has(key)) rects.set(key, el.getBoundingClientRect()); };
  for (const el of screen.querySelectorAll('.hand [data-card]')) put(`hand:${el.dataset.card}`, el);
  for (const el of screen.querySelectorAll('.slots:not(.slots-leaving) [data-card]')) put(`table:${el.dataset.card}`, el);
  for (const el of screen.querySelectorAll('.slots.slots-leaving [data-card]')) put(`gone:${el.dataset.card}`, el);
  for (const el of screen.querySelectorAll('.seat[data-player], .seat-mine[data-player]')) put(`seat:${el.dataset.player}`, el);
  put('deck', screen.querySelector('.deck-stack .card-back')); // the pile (none when it is empty)
  put('deck-area', screen.querySelector('.deck .card-img') ?? screen.querySelector('.deck'));
  put('table', screen.querySelector('.table'));
  return rects;
}

// keys of cards on the screen that wait for their flying copy: 'hand:<card>' or 'table:<card>'
const pending = new Set();
function hidePending(root) {
  for (const el of root.querySelectorAll('.motion-pending')) el.classList.remove('motion-pending');
  for (const key of pending) {
    const [where, card] = key.split(':');
    const selector = where === 'hand' ? '.hand' : '.slots:not(.slots-leaving)';
    root.querySelector(`${selector} [data-card="${card}"]`)?.classList.add('motion-pending');
  }
}
function release(key) {
  pending.delete(key);
  const [where, card] = key.split(':');
  const selector = where === 'hand' ? '.hand' : '.slots:not(.slots-leaving)';
  document.querySelector(`#app ${selector} [data-card="${card}"]`)?.classList.remove('motion-pending');
}

// ---- a design's own card effects (web/js/effects.js, kind "play") ----

// Each one gets the card, where it is (rectangles in viewport coordinates, angle: how far it is turned, in degrees)
// and a delay; it must call onLand when the card has arrived, or fallback() (the normal flight) when it can not.
//   play({ from, to, card, delay, spin, fromHand, onLand, fallback })   a played card: hand or seat → table
//   take({ from, angle, to, card, delay, toHand, onLand, fallback })    picked up: table → my hand or a seat
//   burn({ from, angle, card, delay, onLand, fallback })                beaten: off the table
let cardEffects = {};
export function setCardEffects(effects) {
  cardEffects = effects ?? {};
}

// ---- one flying card ----

const center = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/**
 * A copy of a card that flies from one rectangle to another.
 * face: the card (a number) or null for a card back; flip: starts as a back and turns over on the way.
 * to.small: the target is a seat, the card shrinks into it.
 */
function fly({ from, to, card = null, flip = false, delay = 0, ms = DRAW_MS, fade = false, small = false, spin = 0, onLand }) {
  const width = from.width > 0 && from.height > from.width ? from.width : Math.max(28, Math.min(to.width, 80));
  const height = width * 1.452;
  const el = h('div', { class: `motion-card${flip ? ' motion-flip' : ''}` },
    card === null || flip ? h('div', { class: 'card-back motion-back' }) : null,
    card !== null ? h('img', { class: 'card-img motion-face', src: cardImage(card), alt: '' }) : null);
  el.style.setProperty('--card-w', `${width}px`);
  el.style.width = `${width}px`;
  el.style.height = `${height}px`;
  const a = center(from);
  const b = center(to);
  el.style.left = `${a.x - width / 2}px`;
  el.style.top = `${a.y - height / 2}px`;
  motionLayer().append(el);

  const endScale = small ? 0.45 : Math.max(0.3, Math.min(3, (to.width || width) / width));
  const turn = (deg) => (flip ? ` rotateY(${deg}deg)` : '');
  const startScale = from.width > 0 && from.height > from.width ? 1 : 0.6;
  const frames = [
    { transform: `perspective(900px) translate(0px, 0px) scale(${startScale}) rotate(0deg)${turn(0)}`, opacity: 1 },
    { transform: `perspective(900px) translate(${(b.x - a.x).toFixed(1)}px, ${(b.y - a.y).toFixed(1)}px) scale(${endScale.toFixed(3)}) rotate(${spin}deg)${turn(180)}`,
      opacity: fade || small ? 0 : 1 },
  ];
  if (small || fade) frames.splice(1, 0, { offset: 0.8, opacity: 1 }); // stays visible most of the way
  const animation = el.animate(frames, { duration: ms, delay, easing: 'cubic-bezier(0.25, 0.8, 0.3, 1)', fill: 'both' });
  const done = () => { el.remove(); onLand?.(); };
  animation.finished.then(done, done);
}

// ---- what changed since the last render ----

let last = null;  // the game state of the last render (null: not on the game screen)
let round = null; // the round on the table: { first: who attacked first, defender }

const sum = (map) => [...map.values()].reduce((a, b) => a + b, 0);

/**
 * After render() built a new game screen in `root`: let the cards that moved fly.
 * @param {Map} before captureScene() of the screen that was replaced
 * @param {object} view { screen, me, ids (players at the table, in turn order by id), hand, middle, counts,
 *                        drawPile, attackers, defender }
 */
export function animateScene(before, root, view) {
  if (view.screen !== 'game') { forgetScene(); return; }
  const now = {
    hand: new Set(view.hand), middle: new Map(view.middle), counts: new Map(view.counts), deck: view.drawPile,
  };
  const prev = last;
  last = now;

  // the roles of the round: only taken from card updates during the round. The new roles of the next round
  // arrive (BATTLE_STATE_UPDATE) before the cards are handed out (CARD_UPDATE).
  const tableChanged = !prev || !sameMap(prev.middle, now.middle);
  if (now.middle.size > 0 && tableChanged) {
    if (!round || (prev && prev.middle.size === 0)) round = { first: view.attackers[0] ?? 0, defender: view.defender };
    round.defender = view.defender; // a reflect or a pass on moves the defence on
  }

  if (prev && motionOn() && (tableChanged || prev.deck !== now.deck || !sameSet(prev.hand, now.hand) || !sameMap(prev.counts, now.counts))) {
    const after = captureScene(root);
    const rect = (key) => after.get(key) ?? before.get(key);
    if (prev.deck === 0 && sum(prev.counts) === 0 && prev.hand.size === 0 && now.middle.size === 0
        && [...now.counts.values()].every((n) => n === 6)) {
      deal(now, view, before, after);
    } else if (prev.middle.size === 0 && now.middle.size === 0 && prev.deck === now.deck && sameMap(prev.counts, now.counts)) {
      deal(now, view, before, after); // another hand with nothing played: new cards for everyone (a reshuffle)
    } else if (prev.middle.size > 0 && now.middle.size === 0) {
      endOfRound(prev, now, view, before, after);
    } else {
      played(prev, now, view, before, rect);
    }
  }
  keepPlaying(root);
  hidePending(root);
}

/** Not on the game screen (replay, home): the next game screen starts without flights. */
export function forgetScene() {
  last = null;
  round = null;
  pending.clear();
  stopPlaying();
}

function sameMap(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}
function sameSet(a, b) {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

// a card (or a few of the same rank) came onto the table
function played(prev, now, view, before, rect) {
  const added = [...now.middle].filter(([slot, card]) => prev.middle.get(slot) !== card);
  if (!added.length || added.length > 6) return;
  // whose cards: mine come from my hand, the others from the seat whose count went down
  const dropped = [...prev.counts].filter(([id, n]) => (now.counts.get(id) ?? 0) < n).map(([id]) => id);
  const other = dropped.find((id) => id !== view.me) ?? dropped[0];
  // a deck can have a moving picture for a card just played; of several at once only the last one moves
  const moving = picturesMove() ? added.map(([, card]) => card).filter((card) => cardPlayImage(card)).pop() : undefined;
  if (moving !== undefined) prepareCard(moving);
  added.forEach(([slot, card], i) => {
    const to = rect(`table:${card}`);
    const from = before.get(`hand:${card}`) ?? (other !== undefined ? rect(`seat:${other}`) : null);
    if (!to || !from) return;
    const key = `table:${card}`;
    pending.add(key);
    const flight = { from, to, card, delay: i * 70, spin: slot >= SLOT_COUNT ? 8 : 0, onLand: () => { release(key); if (card === moving) playCard(card); } };
    const normal = () => fly({ ...flight, ms: PLAY_MS });
    if (cardEffects.play) cardEffects.play({ ...flight, fromHand: before.has(`hand:${card}`), fallback: normal });
    else normal();
  });
}

// the table was cleared: the defender took the cards or they are out; then everyone draws
function endOfRound(prev, now, view, before, after) {
  const slots = [...prev.middle];
  const table = slots.map(([, card]) => card);
  let beaten = true;
  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    if (prev.middle.has(slot) && !prev.middle.has(slot + SLOT_COUNT)) beaten = false;
  }
  const defender = round?.defender ?? 0;
  const tableBox = after.get('table') ?? before.get('table');

  slots.forEach(([slot, card], i) => {
    const from = before.get(`table:${card}`);
    if (!from) return;
    const angle = slot >= SLOT_COUNT ? 8 : 0; // the beating card lies turned on the one it beats
    if (beaten) {
      // off the table to the right, turning a little, fading
      const to = tableBox
        ? { left: tableBox.right - from.width, top: from.top - 10, width: from.width, height: from.height }
        : { left: from.left + 200, top: from.top, width: from.width, height: from.height };
      const normal = () => fly({ from, to, card, delay: i * 30, ms: CLEAR_MS, fade: true, spin: 25 });
      if (cardEffects.burn) cardEffects.burn({ from, angle, card, delay: i * 90, onLand: () => {}, fallback: normal });
      else normal();
    } else if (defender === view.me && after.get(`hand:${card}`)) {
      const key = `hand:${card}`;
      pending.add(key);
      const to = after.get(key);
      const normal = () => fly({ from, to, card, delay: i * 40, ms: CLEAR_MS, onLand: () => release(key) });
      if (cardEffects.take) cardEffects.take({ from, angle, to, card, delay: i * 40, toHand: true, onLand: () => release(key), fallback: normal });
      else normal();
    } else {
      const seat = after.get(`seat:${defender}`) ?? before.get(`seat:${defender}`);
      if (!seat) return;
      const normal = () => fly({ from, to: seat, card, delay: i * 40, ms: CLEAR_MS, small: true });
      if (cardEffects.take) cardEffects.take({ from, angle, to: seat, card, delay: i * 40, toHand: false, onLand: () => {}, fallback: normal });
      else normal();
    }
  });

  // then the new cards, in the server's order
  const picked = beaten ? 0 : table.length;
  const drawn = new Map();
  for (const id of view.ids) {
    let n = (now.counts.get(id) ?? 0) - (prev.counts.get(id) ?? 0);
    if (id === defender) n -= picked;
    if (n > 0) drawn.set(id, n);
  }
  let budget = Math.max(0, prev.deck - now.deck); // never more cards than left the deck
  const start = table.length ? CLEAR_MS * 0.6 : 0;
  let t = start;
  for (const id of drawOrder(view.ids, round?.first, defender)) {
    const n = Math.min(drawn.get(id) ?? 0, budget);
    if (!n) continue;
    budget -= n;
    const mine = id === view.me ? newCards(prev, now, table) : [];
    for (let k = 0; k < n; k++) {
      drawOne(id, mine[k], t, view, before, after);
      t += DRAW_GAP;
    }
    t += PLAYER_GAP - DRAW_GAP;
  }
}

// the cards in my hand that came from the deck (not picked up from the table)
function newCards(prev, now, table) {
  return [...now.hand].filter((card) => !prev.hand.has(card) && !table.includes(card));
}

// who draws first: the first attacker, then around the table, the defender always last
export function drawOrder(ids, first, defender) {
  const sorted = [...ids].sort((a, b) => a - b);
  let at = sorted.indexOf(first);
  if (at < 0) at = 0;
  const order = [...sorted.slice(at), ...sorted.slice(0, at)].filter((id) => id !== defender);
  if (sorted.includes(defender)) order.push(defender);
  return order;
}

function drawOne(id, card, delay, view, before, after) {
  // the pile; at the start of the game the old screen had none yet, then the new one; empty: the trump in its place
  const from = before.get('deck') ?? after.get('deck') ?? before.get('deck-area') ?? after.get('deck-area');
  if (!from) return;
  if (card !== undefined) { // mine: to its place in my hand, turning over on the way
    const key = `hand:${card}`;
    const to = after.get(key);
    if (!to) return;
    pending.add(key);
    fly({ from, to, card, flip: true, delay, ms: DRAW_MS, onLand: () => release(key) });
    return;
  }
  const seat = after.get(`seat:${id}`);
  if (seat) fly({ from, to: seat, delay, ms: DRAW_MS, small: true });
}

// the start of a game: six cards each, one at a time around the table
function deal(now, view, before, after) {
  const order = drawOrder(view.ids, view.attackers[0], -1);
  const mine = [...now.hand];
  let t = 0;
  for (let k = 0; k < 6; k++) {
    for (const id of order) {
      if ((now.counts.get(id) ?? 0) <= k) continue;
      drawOne(id, id === view.me ? mine[k] : undefined, t, view, before, after);
      t += DEAL_GAP;
    }
  }
}

// ---- callouts on a seat: what a player just did ----

const callouts = []; // waiting for the next render (the seat may not be drawn yet)
const CALLOUT_FALLBACK_MS = 100; // no render came (it is drawn once per frame, about 16 ms): show them anyway

/** Shows `text` on the seat of `id` for a moment. kind: done | take | pass (colours, see style.css). */
export function callout(id, text, kind) {
  callouts.push({ id, text, kind });
  setTimeout(showCallouts, CALLOUT_FALLBACK_MS);
}

/** Shows the waiting callouts; render() calls it once the new screen is drawn. */
export function showCallouts() {
  while (callouts.length) {
    const { id, text, kind } = callouts.shift();
    const seat = document.querySelector(`#app .screen.game .seat[data-player="${id}"], #app .screen.game .seat-mine[data-player="${id}"]`);
    if (!seat) continue;
    const r = seat.getBoundingClientRect();
    const el = h('div', { class: `motion-callout callout-${kind}`, role: 'presentation' }, text);
    motionLayer().append(el);
    const w = el.offsetWidth;
    const x = Math.min(Math.max(r.left + r.width / 2 - w / 2, 4), window.innerWidth - w - 4);
    // on the top edge of the seat: the name and the picture stay readable
    const y = Math.max(r.top - el.offsetHeight * 0.7, 4);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    const moving = readMotion() === 'on';
    const frames = moving
      ? [{ transform: 'scale(0.6)', opacity: 0 }, { transform: 'scale(1.12)', opacity: 1, offset: 0.1 },
        { transform: 'scale(1)', opacity: 1, offset: 0.18 }, { transform: 'translateY(-6px)', opacity: 1, offset: 0.85 },
        { transform: 'translateY(-14px)', opacity: 0 }]
      : [{ opacity: 1 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }];
    const animation = el.animate(frames, { duration: CALLOUT_MS, easing: 'ease-out', fill: 'both' });
    animation.finished.then(() => el.remove(), () => el.remove());
  }
}
