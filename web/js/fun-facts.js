// Fun facts at the end of a game: a few notable things about the game that just ended ("Zoro was dealt
// a +13 hand and still became the Durak"), shown on the end screen and on the watchers' "Last game" card
// (app.js). Only facts past their threshold count, and at most MAX_FACTS: a dull game shows none.
//
// Everything comes from the recording (the replay file, as the server writes it: Server/src/replay.cpp),
// except two things the page passes in:
// - dealLuck: the luck of the deal in points per player (analysis.js, drawLuck of step 0; positive =
//   good cards), when it is known (it takes one short simulation)
// - streaks: games in a row in this room (the server counts them): positive = without losing, negative = lost
//
// Every fact has a score: how far past its threshold it is (1 = just made it). The highest are shown,
// one per player while there are facts about others. No DOM: also runs in Node (tools/test/fun-facts.mjs).

import { tr, language } from './i18n.js';

export const MAX_FACTS = 3;

// the thresholds (tune here)
export const LUCKY_DURAK = 10;     // dealt at least this many points of luck and still the Durak
export const UNLUCKY_OUT = 15;     // dealt at least this many points of bad luck and still got out
export const REFLECTS = 3;         // reflected (passed the attack on) at least this often, more than anyone
export const PICK_UPS = 4;         // picked up at least this often, more than anyone
export const BIG_PICK_UP = 8;      // cards picked up at once
export const MANY_CARDS = 12;      // cards in the hand at one point, more than anyone
export const MANY_TRUMPS = 8;      // different trumps held during the game (of 13); 7 showed up in 3 of 10 games
export const STREAK = 3;           // games in a row without losing, or lost

// ... of 9 with 36 cards (simulated games: 1 in 4 with 3 players, 1 in 10 with 4)
export const MANY_TRUMPS_36 = 6;

const SUIT_SIZE = 13;
const ATTACK_SLOTS = 6;
const DEFENDER = 1; // server role (enum PlayerRole)

const ordinal = (n) => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
};
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');

/**
 * The notable facts of a finished game, best first: [{ text, score, player }] (at most MAX_FACTS).
 *   replay: the recording (JSON of /replays/<id>.json)
 *   options: { nameOf(id), me (my id: "You", with the right verbs), dealLuck: { [id]: points }, streaks: { [id]: n } }
 */
export function factsOf(replay, { nameOf = (id) => String(id), me = 0, dealLuck = null, streaks = null } = {}) {
  const steps = Array.isArray(replay?.steps) ? replay.steps : [];
  const ids = (replay?.players ?? []).map((p) => p.id);
  if (!steps.length || ids.length < 2) return [];
  const durak = replay.durak ?? 0;
  const you = (id) => id === me;
  const facts = [];
  // whole sentences, one about me and one about somebody else ({0} is their name): each can be translated
  const add = (player, score, mine, theirs, ...values) => facts.push({
    player, score, text: you(player) ? tr(mine, '', ...values) : tr(theirs, nameOf(player), ...values),
  });
  // the only player with the highest count, if it reaches the threshold
  const top = (counts, threshold) => {
    const best = Math.max(...ids.map((id) => counts.get(id) ?? 0));
    const at = ids.filter((id) => (counts.get(id) ?? 0) === best);
    return best >= threshold && at.length === 1 ? { id: at[0], n: best } : null;
  };

  // counts over the whole game
  const reflects = new Map();
  const pickUps = new Map();
  const mostCards = new Map();
  const trumps = new Map(ids.map((id) => [id, new Set()]));
  let bigPickUp = null; // { id, n }
  steps.forEach((step, i) => {
    for (const id of ids) {
      const hand = step.hands?.[id] ?? [];
      mostCards.set(id, Math.max(mostCards.get(id) ?? 0, hand.length));
      for (const card of hand) if (Math.floor(card / SUIT_SIZE) === replay.trump_suit) trumps.get(id).add(card);
    }
    const prev = steps[i - 1];
    const by = step.by;
    if (!prev) return;
    // a reflect: the trump shown, or the defender putting a card on a free attack spot
    const defending = prev.roles?.[by] === DEFENDER;
    const reflected = step.move?.type === 'pass_on'
      || (step.move?.type === 'play' && defending && step.move.slot < ATTACK_SLOTS && prev.middle?.[step.move.slot] < 0);
    if (reflected) reflects.set(by, (reflects.get(by) ?? 0) + 1);
    if (step.move?.type === 'pick_up') {
      pickUps.set(by, (pickUps.get(by) ?? 0) + 1);
      // the cards taken: everything on the table when the round ends (more can be thrown in after the pick up)
      let end = i;
      while (end + 1 < steps.length && steps[end + 1].middle?.some((c) => c >= 0)) end++;
      const n = (steps[end].middle ?? []).filter((c) => c >= 0).length;
      if (!bigPickUp || n > bigPickUp.n) bigPickUp = { id: by, n };
    }
  });

  // the luck of the deal against the result
  if (dealLuck) {
    for (const id of ids) {
      const points = Math.round(dealLuck[id] ?? 0);
      if (id === durak && points >= LUCKY_DURAK) {
        add(id, 1.5 * (points / LUCKY_DURAK),
          'You were dealt a {1} hand and still became the Durak.',
          '{0} was dealt a {1} hand and still became the Durak.', signed(points));
      } else if (durak && id !== durak && points <= -UNLUCKY_OUT) {
        add(id, 1.5 * (-points / UNLUCKY_OUT),
          'You were dealt a {1} hand and still got out.',
          '{0} was dealt a {1} hand and still got out.', signed(points));
      }
    }
  }

  const r = top(reflects, REFLECTS);
  if (r) add(r.id, r.n / REFLECTS,
          'You reflected {1} times.',
          '{0} reflected {1} times.', r.n);
  const p = top(pickUps, PICK_UPS);
  if (p) add(p.id, p.n / PICK_UPS,
          'You picked up {1} times.',
          '{0} picked up {1} times.', p.n);
  if (bigPickUp && bigPickUp.n >= BIG_PICK_UP) {
    add(bigPickUp.id, bigPickUp.n / BIG_PICK_UP,
          'You picked up {1} cards at once.',
          '{0} picked up {1} cards at once.', bigPickUp.n);
  }
  const c = top(mostCards, MANY_CARDS);
  if (c) add(c.id, c.n / MANY_CARDS,
          'You held {1} cards at one point.',
          '{0} held {1} cards at one point.', c.n);

  // trumps: the most, or none / one at all
  const trumpCount = new Map(ids.map((id) => [id, trumps.get(id).size]));
  const manyTrumps = replay.deck === 36 ? MANY_TRUMPS_36 : MANY_TRUMPS;
  const t = top(trumpCount, manyTrumps);
  if (t) add(t.id, t.n / manyTrumps,
          'You held {1} of the {2} trumps during the game.',
          '{0} held {1} of the {2} trumps during the game.', t.n, replay.deck === 36 ? 9 : 13);
  for (const id of ids) {
    const n = trumpCount.get(id);
    if (n === 0 && durak && id !== durak) add(id, 1.6,
          'You never held a single trump and still got out.',
          '{0} never held a single trump and still got out.');
    else if (n === 0) add(id, 1.1,
          'You never held a single trump all game.',
          '{0} never held a single trump all game.');
    else if (n === 1) add(id, 1.0,
          'You held only one trump all game.',
          '{0} held only one trump all game.');
  }

  // streaks in this room (after this game)
  for (const id of ids) {
    const n = streaks?.[id] ?? 0;
    if (n >= STREAK) add(id, n / STREAK,
          "You haven't lost in {1} games.",
          "{0} hasn't lost in {1} games.", n);
    else if (-n >= STREAK && id === durak) add(id, 1.2 * (-n / STREAK),
          'You are the Durak for the {1} time in a row.',
          '{0} is the Durak for the {1} time in a row.', language === 'en' ? ordinal(-n) : -n);
  }

  return pick(facts);
}

// the best facts, one per player while there are facts about others
function pick(facts) {
  const sorted = [...facts].sort((a, b) => b.score - a.score);
  const chosen = [];
  const players = new Set();
  for (const fact of sorted) {
    if (chosen.length >= MAX_FACTS) break;
    if (players.has(fact.player)) continue;
    chosen.push(fact);
    players.add(fact.player);
  }
  for (const fact of sorted) {
    if (chosen.length >= MAX_FACTS) break;
    if (!chosen.includes(fact)) chosen.push(fact);
  }
  return chosen.sort((a, b) => b.score - a.score);
}
