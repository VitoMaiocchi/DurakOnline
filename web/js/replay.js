// Replays: watch a finished game again, move by move.
//
// The server records every game (Server/include/replay.hpp) and serves it as /replays/<id>.json:
// the players, the trump, and after every move a snapshot of all hands, the table, the deck and the
// roles. This file only shows those snapshots; it never recalculates the game.
//
// Recently played games are remembered in this browser (localStorage), with the player you were.

import { h } from './dom.js';
import { themeAsset } from './theme.js';
import { rememberFocus } from './keep-focus.js';
import { SLOT_COUNT, cardImage, cardLabel, cardRank, cardSuit, suitLabel, trumpImage, SUITS } from './protocol.js';
import { analysisPanel, gradeBadge } from './replay-analysis.js';

const RECENT_KEY = 'durak.recentReplays';
const RECENT_MAX = 30;
const REPLAY_ID = /^[0-9a-f]{32}$/;
const AUTOPLAY_MS = 1100;

export const validReplayId = (id) => typeof id === 'string' && REPLAY_ID.test(id);

/////////////////////////
// recent games
/////////////////////////

/** [{ id, at, me, players: [names], durak: name or '', iAmDurak, ranked }], newest first */
export function recentReplays() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((r) => r && validReplayId(r.id) && Array.isArray(r.players)) : [];
  } catch {
    return [];
  }
}

export function rememberReplay(entry) {
  if (!validReplayId(entry.id)) return;
  const list = [entry, ...recentReplays().filter((r) => r.id !== entry.id)].slice(0, RECENT_MAX);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch { /* storage blocked */ }
}

/////////////////////////
// loading
/////////////////////////

const isCard = (c) => Number.isInteger(c) && c >= 0 && c < 52;

// the file comes from our own server, but it is checked anyway: the view must never break on it
export function checkReplay(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.players) || !Array.isArray(data.steps)) return null;
  const players = data.players
    .filter((p) => p && Number.isInteger(p.id) && typeof p.name === 'string')
    .map((p) => ({ id: p.id, name: p.name.slice(0, 40) }));
  if (players.length < 2) return null;
  const steps = data.steps.filter((s) => s && s.move && typeof s.move.type === 'string' && s.hands && typeof s.hands === 'object'
    && Array.isArray(s.middle) && s.middle.length === 2 * SLOT_COUNT && s.roles && typeof s.roles === 'object');
  if (!steps.length) return null;
  return {
    id: data.id,
    startedAt: typeof data.started_at === 'string' ? data.started_at : '',
    ranked: data.ranked === true,
    deckCards: data.deck === 36 ? 36 : 52, // older recordings do not say it
    players,
    trumpCard: isCard(data.trump_card) ? data.trump_card : 0,
    trumpSuit: Number.isInteger(data.trump_suit) ? data.trump_suit : 0,
    durak: Number.isInteger(data.durak) ? data.durak : 0,
    steps: steps.map((s) => ({
      by: Number.isInteger(s.by) ? s.by : 0,
      move: {
        type: s.move.type,
        cards: Array.isArray(s.move.cards) ? s.move.cards.filter(isCard) : [],
        slot: Number.isInteger(s.move.slot) ? s.move.slot : -1,
      },
      hands: new Map(Object.entries(s.hands).map(([id, cards]) => [Number(id), Array.isArray(cards) ? cards.filter(isCard) : []])),
      middle: s.middle.map((c) => (isCard(c) ? c : -1)),
      deck: Number.isInteger(s.deck) ? s.deck : 0,
      roles: new Map(Object.entries(s.roles).map(([id, role]) => [Number(id), role])),
      pickedUp: s.picked_up === true,
      done: new Set(Array.isArray(s.done) ? s.done : []),
    })),
  };
}

export async function loadReplay(id) {
  if (!validReplayId(id)) throw new Error('That replay link is not valid.');
  let response;
  try {
    response = await fetch(`/replays/${id}.json`);
  } catch {
    throw new Error('Could not load the replay. Check your connection.');
  }
  if (response.status === 404) throw new Error('This replay does not exist (any more). Replays are kept for 4 months.');
  if (!response.ok) throw new Error('Could not load the replay.');
  const replay = checkReplay(await response.json().catch(() => null));
  if (!replay) throw new Error('This replay could not be read.');
  return replay;
}

/////////////////////////
// the view
/////////////////////////

// server roles (enum PlayerRole): ATTACKER, DEFENDER, CO_ATTACKER, IDLE, FINISHED
const ROLE = ['attack', 'defend', 'attack', 'watch', 'none'];
const ROLE_TEXT = ['attacking', 'defending', 'throws in', 'watching', 'out'];
const ROLE_ICON = { attack: 'attack.png', defend: 'defend.png', watch: 'watch.png' };

const RANK_SHORT = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_SHORT = { clubs: '♣', spades: '♠', diamonds: '♦', hearts: '♥' };
export const short = (card) => `${RANK_SHORT[cardRank(card)]}${SUIT_SHORT[SUITS[cardSuit(card)]]}`;
const list = (cards) => cards.map(short).join(' ');

/**
 * Builds the replay screen. ctx: { avatar(name), me (the player you were, or 0), onClose() }
 * Returns { root, destroy() }. The screen draws itself; the app only shows root.
 */
export function replayView(replay, ctx) {
  const ids = replay.players.map((p) => p.id).sort((a, b) => a - b);
  const names = new Map(replay.players.map((p) => [p.id, p.name]));
  const me = ids.includes(ctx.me) ? ctx.me : 0;
  // the row of players is seen from your seat (or the first player's), like during the game
  const from = me || ids[0];
  const at = ids.indexOf(from);
  const rowOrder = [from, ...ids.slice(at + 1), ...ids.slice(0, at)].reverse();
  const nameOf = (id) => (id === me ? 'You' : names.get(id) ?? 'Someone');
  const durakName = replay.durak ? (replay.durak === me ? 'You were' : `${names.get(replay.durak) ?? 'Someone'} was`) : '';

  // ctx.start: the step to open at (a record of the Records tab: the moment it happened), else the deal
  let step = Math.max(0, Math.min(replay.steps.length - 1, Math.floor(Number(ctx.start) || 0)));
  let viewing = from; // whose hand is shown at the bottom
  let timer = null;

  const root = h('main', { class: 'screen game replay', tabindex: '-1' });
  const slider = h('input', {
    type: 'range', min: '0', max: String(replay.steps.length - 1), value: String(step), class: 'replay-slider',
    'aria-label': 'Move', oninput: () => { stop(); go(Number(slider.value)); },
  });

  function go(n) {
    step = Math.max(0, Math.min(replay.steps.length - 1, n));
    draw();
  }
  function stop() {
    clearInterval(timer);
    timer = null;
  }
  function togglePlay() {
    if (timer) { stop(); draw(); return; }
    if (step >= replay.steps.length - 1) step = 0;
    timer = setInterval(() => {
      if (step >= replay.steps.length - 1) { stop(); draw(); return; }
      go(step + 1);
    }, AUTOPLAY_MS);
    draw();
  }
  function onKey(event) {
    if (event.target instanceof HTMLInputElement && event.target !== slider) return;
    const keys = { ArrowLeft: () => go(step - 1), ArrowRight: () => go(step + 1), Home: () => go(0), End: () => go(Infinity) };
    if (keys[event.key]) { event.preventDefault(); stop(); keys[event.key](); }
    else if (event.key === ' ' && event.target === document.body) { event.preventDefault(); togglePlay(); }
  }
  document.addEventListener('keydown', onKey);

  // the game review (accuracy, Durak chances, move ratings): under the move text, or next to the table on wide screens
  const analysis = analysisPanel({
    replay, ids, nameOf, short, onSeek: (n) => { stop(); go(n); }, onView: (id) => { viewing = id; draw(); },
    // the badge on the table appears as soon as the move on screen is rated
    onRating: (n) => { if (showAnalysis && n === step) draw(); },
  });
  let showAnalysis = analysis.done; // a game analysed before opens with its analysis
  function toggleAnalysis() {
    showAnalysis = !showAnalysis;
    if (showAnalysis) analysis.start(); // does nothing if it already ran
    draw();
  }

  // what happened in this step, in words
  function describe(i) {
    const s = replay.steps[i];
    const prev = replay.steps[i - 1];
    const who = (id) => nameOf(id);
    const defenderOf = (st) => [...st.roles].find(([, r]) => r === 1)?.[0];
    if (s.move.type === 'deal') {
      const attacker = [...s.roles].find(([, r]) => r === 0)?.[0];
      const defender = defenderOf(s);
      return `Cards dealt. Trump is ${suitLabel(replay.trumpSuit)}. ${who(attacker)} attack${attacker === me ? '' : 's'} `
        + `${defender === me ? 'you' : who(defender)} first.`;
    }
    const by = who(s.by);
    const verb = (word) => (s.by === me ? word : `${word}s`); // You beat / X beats
    const tableBefore = prev ? prev.middle.some((c) => c >= 0) : false;
    const tableAfter = s.middle.some((c) => c >= 0);
    let text = '';
    switch (s.move.type) {
      case 'play': {
        const cards = list(s.move.cards);
        // the defender beats a card by playing on its spot (either slot number), or passes the attack
        // on by playing on an empty spot
        const attacked = prev ? prev.middle[s.move.slot % SLOT_COUNT] : -1;
        const defender = prev && prev.roles.get(s.by) === 1;
        if (defender && attacked >= 0) {
          text = `${by} ${verb('beat')} ${short(attacked)} with ${cards}.`;
        } else if (defender) {
          text = `${by} ${s.by === me ? 'pass' : 'passes'} the attack on with ${cards}.`;
        } else if (!tableBefore) {
          text = `${by} ${verb('attack')} with ${cards}.`;
        } else {
          text = `${by} ${s.by === me ? 'throw' : 'throws'} in ${cards}.`;
        }
        break;
      }
      case 'ok': text = `${by} ${s.by === me ? 'press' : 'presses'} Done.`; break;
      case 'pick_up': text = `${by} ${s.by === me ? 'pick' : 'picks'} up.`; break;
      case 'pass_on': {
        const trump = prev ? (prev.hands.get(s.by) ?? []).find((c) => cardSuit(c) === replay.trumpSuit
          && prev.middle.slice(0, SLOT_COUNT).some((m) => m >= 0 && cardRank(m) === cardRank(c))) : undefined;
        text = `${by} ${s.by === me ? 'reflect' : 'reflects'}${trump !== undefined ? ` by showing ${short(trump)}` : ''}: the attack passes on.`;
        break;
      }
      case 'leave': text = `${by} left the game.`; break;
      case 'forfeit': text = `${by} left the ranked game or did not move in time, and ${s.by === me ? 'count' : 'counts'} as the Durak.`; break;
      default: text = `${by} moved.`;
    }
    // the round ended in this step (also by an automatic Done): say how
    if (tableBefore && !tableAfter && prev) {
      const defender = defenderOf(prev);
      text += prev.pickedUp || s.move.type === 'pick_up'
        ? ` ${who(defender)} ${defender === me ? 'take' : 'takes'} all the cards.`
        : ' The defence held: the cards are discarded.';
    }
    if (i === replay.steps.length - 1) {
      text += replay.durak ? ` Game over: ${durakName} the Durak.` : ' Game over: a draw.';
    }
    return text;
  }

  function seat(id, s) {
    const role = s.roles.get(id);
    const kind = ROLE[role] ?? 'none';
    const cards = s.hands.get(id)?.length ?? 0;
    const isDurak = step === replay.steps.length - 1 && id === replay.durak;
    return h('button', {
      type: 'button',
      class: `seat seat-${kind}${id === viewing ? ' seat-viewing' : ''}${id === me ? ' seat-me' : ''}`,
      'data-player': id,
      'data-focus': `seat-${id}`,
      'aria-pressed': id === viewing ? 'true' : 'false',
      title: `Show the hand of ${nameOf(id)}`,
      onclick: () => { viewing = id; draw(); },
    },
    h('div', { class: 'seat-avatar' },
      ctx.avatar(names.get(id) ?? ''),
      ROLE_ICON[kind] ? h('img', { class: 'role-icon', src: themeAsset('icons', kind, `/assets/icons/${ROLE_ICON[kind]}`), alt: '' }) : null),
    h('div', { class: 'seat-name' }, nameOf(id)),
    h('div', { class: 'seat-info muted small' },
      h('span', { class: 'seat-cards' }, String(cards), h('span', { class: 'seat-cards-word' }, cards === 1 ? ' card' : ' cards')),
      h('span', { class: 'seat-role' }, ` · ${isDurak ? 'Durak' : ROLE_TEXT[role] ?? 'out'}`)),
    s.done.has(id) ? h('span', { class: 'seat-done', title: 'pressed done' }, '✓', h('span', { class: 'seat-done-word' }, ' done')) : null,
    role === 1 && s.pickedUp ? h('span', { class: 'tag tag-warn seat-tag' }, 'picks up') : null,
    isDurak ? h('span', { class: 'tag tag-warn seat-tag' }, 'Durak') : null,
    // the grade of a move without a card (Done, picking up, reflecting), with the review open
    showAnalysis && s.by === id && s.move.type !== 'play' && analysis.ratingAt(step)
      ? gradeBadge(analysis.ratingAt(step).grade, ' seat-grade') : null);
  }

  function draw() {
    const s = replay.steps[step];
    const played = new Set(s.move.type === 'play' ? s.move.cards : []);
    // with the review open: the grade of the move as a badge on the card that was played (or on the
    // seat of the player, for Done, picking up and reflecting)
    const grade = showAnalysis ? analysis.ratingAt(step)?.grade : undefined;
    slider.value = String(step);

    const deck = h('div', { class: 'deck' },
      s.deck > 0
        ? h('div', { class: 'deck-stack' },
          h('img', { class: 'card-img trump-card', src: cardImage(replay.trumpCard), alt: `Trump card: ${cardLabel(replay.trumpCard)}` }),
          h('div', { class: 'card-back' }, String(s.deck)))
        : h('img', { class: 'card-img', src: trumpImage(replay.trumpSuit), alt: `Trump: ${suitLabel(replay.trumpSuit)}` }),
      h('p', { class: 'small' }, `Trump: ${suitLabel(replay.trumpSuit)}`),
      h('p', { class: 'muted small' }, `${s.deck} card${s.deck === 1 ? '' : 's'} left`));

    const slots = h('div', { class: 'slots' },
      Array.from({ length: SLOT_COUNT }, (_, slot) => {
        const bottom = s.middle[slot];
        const top = s.middle[slot + SLOT_COUNT];
        const img = (card, extra) => h('img', {
          class: `card-img${extra}${played.has(card) ? ' replay-new' : ''}`, src: cardImage(card), alt: cardLabel(card),
        });
        return h('div', { class: `slot${bottom < 0 ? ' slot-empty' : ''}` },
          bottom >= 0 ? img(bottom, '') : null,
          top >= 0 ? img(top, ' card-top') : null,
          grade && played.has(bottom) && !played.has(top) ? gradeBadge(grade, ' card-grade') : null,
          grade && played.has(top) ? gradeBadge(grade, ' card-grade card-grade-top') : null);
      }));

    // the hand of the player looked at, sorted like in the game (trumps last)
    const trump = replay.trumpSuit;
    const handCards = [...(s.hands.get(viewing) ?? [])].sort((a, b) =>
      (cardSuit(a) === trump) - (cardSuit(b) === trump) || cardSuit(a) - cardSuit(b) || cardRank(a) - cardRank(b));
    const prevHand = new Set(replay.steps[step - 1]?.hands.get(viewing) ?? handCards);
    const hand = h('div', { class: 'hand', role: 'group', 'aria-label': `Hand of ${nameOf(viewing)}` },
      handCards.map((card) => h('span', { class: `hand-card${cardSuit(card) === trump ? ' is-trump' : ''}${step > 0 && !prevHand.has(card) ? ' replay-drawn' : ''}` },
        h('img', { class: 'card-img', src: cardImage(card), alt: cardLabel(card), draggable: 'false' }))));
    hand.style.setProperty('--count', String(Math.max(handCards.length, 1)));

    const button = (label, title, onclick, disabled = false) =>
      h('button', { type: 'button', class: 'btn btn-ghost btn-small', title, 'aria-label': title, disabled, onclick }, label);
    const last = replay.steps.length - 1;
    const controls = h('div', { class: 'replay-controls' },
      button('⏮', 'First move', () => { stop(); go(0); }, step === 0),
      button('◀', 'Previous move', () => { stop(); go(step - 1); }, step === 0),
      h('button', { type: 'button', class: 'btn btn-secondary btn-small replay-play', onclick: togglePlay }, timer ? 'Pause' : 'Play'),
      button('▶', 'Next move', () => { stop(); go(step + 1); }, step === last),
      button('⏭', 'Last move', () => { stop(); go(last); }, step === last),
      slider,
      h('span', { class: 'muted small replay-count' }, `${step} / ${last}`));

    const date = replay.startedAt ? new Date(replay.startedAt) : null;
    const when = date && !Number.isNaN(date.getTime())
      ? date.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

    const restoreFocus = rememberFocus(root);
    // replaceChildren would show a null as the text "null": leave the missing parts out
    root.replaceChildren(...[
      h('header', { class: 'topbar' },
        h('span', { class: 'muted small' }, `Replay${when ? ` · ${when}` : ''}${replay.ranked ? ' · ranked' : ''} · ${replay.deckCards} cards`),
        h('span', { class: 'status-text' }, replay.durak ? `${durakName} the Durak` : 'Draw: nobody was the Durak'),
        h('span', { class: 'replay-top-buttons' },
          h('button', {
            type: 'button', class: `btn ${showAnalysis ? 'btn-secondary' : 'btn-ghost'}`, 'aria-pressed': showAnalysis ? 'true' : 'false',
            onclick: toggleAnalysis,
          }, 'Analysis'),
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => ctx.onClose() }, 'Close'))),
      h('section', { class: 'opponents', 'aria-label': 'Players in turn order, counter-clockwise. Pick one to see their hand.' },
        h('span', { class: 'turn-arrow turn-wrap', 'aria-hidden': 'true' }, '↻'),
        rowOrder.flatMap((id, i) => [i > 0 ? h('span', { class: 'turn-arrow', 'aria-hidden': 'true' }, '‹') : null, seat(id, s)])),
      h('p', { class: 'turn-hint replay-move', 'aria-live': 'polite' }, describe(step)),
      showAnalysis ? analysis.el : null,
      h('section', { class: 'table', 'aria-label': 'Table' }, deck, slots),
      h('section', { class: 'me' }, controls),
      h('p', { class: 'hint muted small' }, `${viewing === me ? 'Your hand' : `Hand of ${nameOf(viewing)}`}. Tap a player to see their hand.`),
      hand,
    ].filter(Boolean));
    restoreFocus();
    root.classList.toggle('with-analysis', showAnalysis);
    if (showAnalysis) analysis.update(step, viewing);
  }

  draw();
  return {
    root,
    redraw: draw,
    destroy() {
      stop();
      analysis.destroy();
      document.removeEventListener('keydown', onKey);
    },
  };
}
