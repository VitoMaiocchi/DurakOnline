// Game analysis: how likely is every player to become the Durak, after every move of a recorded game,
// and how good was each move?
//
// The method (Monte Carlo with determinization):
// - The Durak chance graph knows every hand, but never the order of the deck: for every simulated
//   game the cards nobody has seen yet are shuffled.
// - A move is rated only by what the player could know when they made it: their own hand and the
//   cards of the others everybody saw (picked up, the trump card, a reflect). The other cards of the
//   other hands are shuffled together with the deck (determinizeFor in engine.js).
// - From there the game is played to the end by simple bots (policyMove below) many times. The
//   Durak chance of a player is the share of those games they lose.
// - A move is rated by playing out every move the player could have made instead, with the same
//   shuffled decks and the same bot dice for every alternative (so only the move makes the
//   difference).
// - Next to that, every move is weighed by the cards (card-weights.js): how strong the player's
//   hand is after it, with every card weighted by how strong it is right now (dynamic weights: a
//   card gains weight when the cards that beat it are discarded). Spending a strong card where a
//   weak one would do costs a little, even when the simulated games can not tell the moves apart.
// - The score of a move: the Durak chance after it, plus the card weight it gave away compared with
//   the move that keeps the strongest hand (ECON_WEIGHT per point, at most ECON_CAP). The loss of a
//   move is how much worse its score is than the best move's.
//
// Luck: the moves are rated by the average over every card that could come, so drawing a good card
// does not make a move better. The luck is measured on its own: after cards were drawn from the
// deck, every player's Durak chance with the cards that came, against the average over all cards
// that could have come (drawChances). The luck of a player (luckScores): how much the cards lowered
// their Durak chance, the deal included, in percentage points (positive: lucky).
//
// The numbers are estimates: the bots play reasonably, not perfectly, and a few hundred games per
// position leave a few percent of noise. No DOM: runs in a worker (analysis-worker.js) and in Node.

import {
  Game, ATTACKER, DEFENDER, CO_ATTACKER, EMPTY, UNKNOWN,
  PHASE_FIRST_ATTACK, PHASE_OPEN, PHASE_DEFENDED, PHASE_POST_PICKUP, TYPE_ENDGAME,
  suitOf, rankOf,
} from './engine.js';
import { liveCards, cardWeights, averageWeight, handValue } from './card-weights.js';

export const ANALYSIS_VERSION = 6; // raise when the results change (cached analyses are dropped)
// games per position for the luck (drawChances): a draw moves the chances by a few points, so it takes
// more games than the graph, or the noise would add up over a game. The review and the luck service
// (luck/) use the same number, so they agree.
export const LUCK_ROLLOUTS = 2000;

const MAX_MOVES = 1500; // a simulated game that takes longer is stopped (counts as no result)

// the rating of a move from its loss (how much higher the Durak chance is than after the best move)
export const GRADES = [
  { max: 0.02, key: 'best', label: 'Best move' },
  { max: 0.06, key: 'good', label: 'Good move' },
  { max: 0.12, key: 'inaccuracy', label: 'Inaccuracy' },
  { max: 0.25, key: 'mistake', label: 'Mistake' },
  { max: Infinity, key: 'blunder', label: 'Blunder' },
];
export const gradeOf = (loss) => GRADES.find((g) => loss <= g.max);
// a best move is a great move when every other move was clearly worse (the only good move), and
// it was not obvious: picking up does not count as a choice (a defender with one card that beats
// the attack only has "beat it or pick up"), and neither does playing out the last cards at the end
export const GREAT_MARGIN = 0.15;
// the card weights in the score: how much a point of hand value (card-weights.js) counts, as Durak
// chance, and at most how much they can add (about one grade)
export const ECON_WEIGHT = 0.05;
export const ECON_CAP = 0.08;
// ... and brilliant when it is also a sacrifice (picking up although the attack could be beaten, or
// a trump or a much higher card although a cheap one would do) that was clearly better than the
// natural move (the cheap card, or beating the attack)
export const BRILLIANT_MARGIN = 0.1;
const SACRIFICE_WEIGHT = 0.2; // how much more weight a sacrificed card has than the cheap one

// the natural move a sacrifice was played instead of, or undefined if the move is no sacrifice
function sacrificed(results, mine, weights) {
  const plays = results.filter((r) => r.move.type === 'play' && r !== mine);
  if (!plays.length) return undefined;
  const worth = (move) => Math.max(...move.cards.map((card) => weights[card]));
  const natural = plays.reduce((a, b) => (worth(b.move) < worth(a.move) ? b : a));
  if (mine.move.type === 'pick_up') return plays.reduce((a, b) => (b.score < a.score ? b : a)); // the best defence
  if (mine.move.type === 'play' && worth(mine.move) - worth(natural.move) >= SACRIFICE_WEIGHT) return natural;
  return undefined;
}

/** How accurate a move was, 0..100, from its loss (the formula of lichess.org, with the loss in percentage points). */
export const accuracyOf = (loss) => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss * 100) - 3.1669));

/** A small, fast random number generator with a seed (mulberry32): () => [0, 1) */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/////////////////////////
// the bots of the simulated games
/////////////////////////

// how much a card is worth keeping: trumps above everything else
const worth = (card, trump) => rankOf(card) + (suitOf(card) === trump ? 13 : 0);

function cheapest(cards, trump) {
  let best = UNKNOWN;
  for (const card of cards) if (best === UNKNOWN || worth(card, trump) < worth(best, trump)) best = card;
  return best;
}

// the cheapest card of the hand that beats `attack`, or UNKNOWN
function cheapestBeating(cm, hand, attack, used) {
  let best = UNKNOWN;
  for (const card of hand) {
    if (used.has(card) || !cm.beats(attack, card)) continue;
    if (best === UNKNOWN || worth(card, cm.trump) < worth(best, cm.trump)) best = card;
  }
  return best;
}

/**
 * The next move of the simulated game: [player, move] or null. Simple rules of thumb with a bit of
 * chance, so that the simulated games differ:
 * - attack with the cheapest card; throw in cheap cards of a rank on the table, trumps only late
 * - defend with the cheapest card that beats; pick up if not everything can be beaten or the defence
 *   would cost high trumps early; pass on or reflect when that is cheap
 */
export function policyMove(game, random) {
  const cm = game.cm;
  const trump = cm.trump;
  const battle = game.battle;
  const roles = game.currentRoles();
  const phase = battle ? battle.phase : PHASE_FIRST_ATTACK;
  const lateGame = cm.deck.length === 0;

  if (phase === PHASE_FIRST_ATTACK) {
    const attacker = roles.find(ATTACKER);
    if (attacker === undefined) return null;
    const hand = cm.hand(attacker);
    if (!hand.length) return null;
    let card = cheapest(hand, trump);
    if (random() < 0.15) card = hand[Math.floor(random() * hand.length)];
    return [attacker, { type: 'play', cards: [card], slot: 0 }];
  }

  if (phase === PHASE_OPEN) {
    const defender = roles.find(DEFENDER);
    if (defender === undefined) return null;
    const hand = cm.hand(defender);
    const open = [];
    cm.middle.forEach(([a, d], slot) => { if (a !== EMPTY && d === EMPTY) open.push(slot); });

    // reflect (only shows a trump) or pass on with a cheap card of the same rank
    if (battle.reflectCard(defender) !== undefined && random() < 0.7) return [defender, { type: 'pass_on' }];
    if (!battle.firstBattle && battle.topSlotsClear()) {
      const rank = rankOf(cm.middle.find(([a]) => a !== EMPTY)[0]);
      if (battle.passOnRankMatch(rank)) {
        const same = hand.filter((card) => rankOf(card) === rank && suitOf(card) !== trump);
        const free = cm.middle.findIndex(([a]) => a === EMPTY);
        if (same.length && free >= 0 && battle.nextDefenderCanTake(battle.currAttacks + 1, defender) && random() < 0.5) {
          return [defender, { type: 'play', cards: [same[0]], slot: free }];
        }
      }
    }

    // beat the most valuable attacks first, each with the cheapest card that does it
    open.sort((x, y) => worth(cm.middle[y][0], trump) - worth(cm.middle[x][0], trump));
    const used = new Set();
    const plan = [];
    for (const slot of open) {
      const card = cheapestBeating(cm, hand, cm.middle[slot][0], used);
      if (card === UNKNOWN) return [defender, { type: 'pick_up' }];
      used.add(card);
      plan.push([card, slot]);
    }
    // a defence that costs high trumps while the deck is still big is often not worth it
    const highTrumps = plan.filter(([card]) => suitOf(card) === trump && rankOf(card) >= 9).length;
    if (highTrumps && cm.deck.length > 8 && random() < 0.35 * highTrumps) return [defender, { type: 'pick_up' }];
    if (!plan.length) return [defender, { type: 'pick_up' }];
    const [card, slot] = plan[0];
    return [defender, { type: 'play', cards: [card], slot }];
  }

  if (phase === PHASE_DEFENDED || phase === PHASE_POST_PICKUP) {
    // the attackers throw in what is cheap, then press Done
    const attackers = [];
    roles.ids.forEach((id, i) => {
      const role = roles.roles[i];
      if ((role === ATTACKER || role === CO_ATTACKER) && !battle.ok[role]) attackers.push(id);
    });
    if (!attackers.length) return null;
    if (attackers.length > 1 && random() < 0.5) attackers.reverse();
    for (const id of attackers) {
      if (battle.currAttacks >= battle.maxAttacks) break;
      const hand = cm.hand(id);
      let best = UNKNOWN;
      for (const card of hand) {
        if (!cm.rankOnTable(rankOf(card))) continue;
        const isTrump = suitOf(card) === trump;
        if (isTrump && !lateGame) continue;
        if (!lateGame && rankOf(card) >= 10 && random() < 0.6) continue; // keep high cards for later
        if (best === UNKNOWN || worth(card, trump) < worth(best, trump)) best = card;
      }
      if (best !== UNKNOWN && random() < 0.85 && battle.isValidMove(best, id, 0)) {
        return [id, { type: 'play', cards: [best], slot: 0 }];
      }
    }
    const first = attackers.find((id) => roles.get(id) === ATTACKER) ?? attackers[0];
    if (battle.type === TYPE_ENDGAME && roles.get(first) !== ATTACKER) return null;
    return [first, { type: 'ok' }];
  }
  return null;
}

/**
 * Plays the game to the end with the bots. Returns the durak (0: a draw), or -1 if the game got stuck
 * or took too long. Changes `game`. policy: the bots, (game, random) -> [player, move] | null
 * (another one only to compare them: tools/analysis-strength.mjs).
 */
export function playOut(game, random, policy = policyMove) {
  for (let moves = 0; moves < MAX_MOVES; moves++) {
    const result = game.result();
    if (result !== undefined) return result;
    let next = policy(game, random);
    const before = game.fingerprint();
    if (next) game.apply(next[0], next[1]);
    if (!next || game.fingerprint() === before) {
      // the bots did not find a move the server accepts: take any move that changes something
      const options = game.cm.players.flatMap((id) => game.legalMoves(id).map((move) => [id, move]));
      if (!options.length) return -1;
      next = options[Math.floor(random() * options.length)];
      game.apply(next[0], next[1]);
    }
  }
  return -1;
}

/////////////////////////
// the analysis
/////////////////////////

/**
 * The Durak chance of every player in a position: { [id]: 0..1 }, from `rollouts` simulated games.
 * seed: the same seed gives the same decks and bot dice.
 */
export function durakChances(state, players, rollouts, seed) {
  const lost = Object.fromEntries(players.map((id) => [id, 0]));
  let counted = 0;
  for (let i = 0; i < rollouts; i++) {
    const random = seeded(seed + i * 7919);
    const game = state.game.clone();
    game.determinize(state.seen, random);
    const durak = playOut(game, random);
    if (durak < 0) continue;
    counted++;
    if (durak) lost[durak]++;
  }
  for (const id of players) lost[id] = counted ? lost[id] / counted : 0;
  return lost;
}

/**
 * After a step in which cards were drawn: every player's Durak chance before the drawn cards were
 * known (expected: the average over all cards that could have come) and with the cards that came
 * (actual), both { [id]: 0..1 } from the same seeds; null without a draw. A draw moves the chances
 * by a few points, so this takes more games than the graph (the noise would add up over a game).
 */
export function drawChances(state, players, rollouts, seed) {
  if (!state.undrawn) return null;
  return {
    expected: durakChances({ game: state.undrawn, seen: state.seenBeforeDraw }, players, rollouts, seed),
    actual: durakChances(state, players, rollouts, seed),
  };
}

/** The luck of one draw (drawChances): { [id]: percentage points, positive when the cards lowered the Durak chance }. */
export function drawLuck(draw, players) {
  return Object.fromEntries(players.map((id) => [id, 100 * ((draw.expected[id] ?? 0) - (draw.actual[id] ?? 0))]));
}

/**
 * The luck of every player in a game, in percentage points (positive: the cards lowered their
 * Durak chance): { [id]: { total, deal, draws } }. The luck of all players adds up to 0.
 *   draws: per step { expected, actual } (drawChances), null/undefined for steps without a draw;
 *   step 0 is the deal: the Durak chances after it against an even share (1 in the number of players)
 */
export function luckScores(draws, players) {
  const luck = Object.fromEntries(players.map((id) => [id, { total: 0, deal: 0, draws: 0 }]));
  draws.forEach((draw, step) => {
    if (!draw) return;
    const points = drawLuck(draw, players);
    for (const id of players) {
      luck[id][step === 0 ? 'deal' : 'draws'] += points[id];
      luck[id].total += points[id];
    }
  });
  return luck;
}

// the same move, written differently (a defence on slot 3 or 9 is the same move)
const moveKey = (move) => `${move.type}:${(move.cards ?? []).slice().sort((a, b) => a - b).join(',')}:${move.type === 'play' ? move.slot % 6 : ''}`;

/**
 * Rates the move of a recording: the Durak chance of the player after each move they could have
 * made (with the same decks and dice), the value of their hand after it (card weights), the best
 * move, and the loss of the move that was made. Returns null for steps that are not a choice (the
 * deal, leaving); grade 'forced' when there was nothing else to do.
 *   chance, bestChance: Durak chance after the move / after the best move
 *   hand: [[card, weight]] the player's hand before the move, with the card weights of then
 *   value, bestValue: the hand value after the move / after the move that keeps the most
 *   valueBest: that move, when the card weights prefer another move than the one made
 * policy: the bots of the simulated games (see playOut)
 */
export function rateMove(before, step, rollouts, seed, policy = policyMove) {
  if (!['play', 'ok', 'pick_up', 'pass_on'].includes(step.move.type)) return null;
  const player = step.by;
  const options = before.game.legalMoves(player);
  const played = moveKey(step.move);
  if (!options.some((move) => moveKey(move) === played)) options.push(step.move); // e.g. several cards at once
  // the same move on another slot number counts once
  const unique = [...new Map(options.map((move) => [moveKey(move), move])).values()];
  // no other choice: nothing to rate (and nothing to play out)
  if (unique.length < 2) return { player, chance: null, best: null, bestChance: null, loss: 0, grade: 'forced', options: 1 };

  // the card weights now, and the hand value after every move
  const live = liveCards(before.game, before.seen);
  const weights = cardWeights(live, before.game.cm.trump, before.game.cm.hand(player));
  const hand = before.game.cm.hand(player).map((card) => [card, Math.round(weights[card] * 100) / 100]);
  // every move is valued the same way, with the deck of now (a Done that empties the deck would
  // otherwise be valued as an endgame hand and the others not)
  const deckNow = before.game.cm.deck.length;
  const late = Math.min(1, Math.max(0, 1 - deckNow / Math.max(1, before.game.cm.deckCards - 6 * before.game.cm.players.length)));
  const valueAfter = (move) => {
    const game = before.game.clone();
    game.apply(player, move);
    const liveAfter = liveCards(game, before.seen);
    const weightsAfter = cardWeights(liveAfter, game.cm.trump, game.cm.hand(player));
    return handValue(game.cm.hand(player), weightsAfter, averageWeight(weightsAfter, liveAfter), deckNow, late);
  };

  const results = unique.map((move) => {
    let lost = 0;
    let counted = 0;
    for (let i = 0; i < rollouts; i++) {
      const random = seeded(seed + i * 7919);
      const game = before.game.clone();
      game.determinizeFor(player, before.seen, before.shown, random);
      game.apply(player, move);
      const durak = playOut(game, random, policy);
      if (durak < 0) continue;
      counted++;
      if (durak === player) lost++;
    }
    return { move, chance: counted ? lost / counted : 0, value: valueAfter(move) };
  });
  const bestValue = Math.max(...results.map((r) => r.value));
  for (const r of results) r.score = r.chance + Math.min(ECON_CAP, ECON_WEIGHT * (bestValue - r.value));
  results.sort((a, b) => a.score - b.score);
  const mine = results.find((r) => moveKey(r.move) === played);
  const best = results[0];
  const loss = Math.max(0, mine.score - best.score);
  const isBest = moveKey(best.move) === played;

  // great: every real alternative clearly worse (picking up is no real alternative), and not
  // just playing out the last cards when the deck is empty
  const lastCards = before.game.cm.deck.length === 0 && mine.move.type === 'play'
    && mine.move.cards.length === before.game.cm.handSize(player);
  const real = results.filter((r) => r !== mine && r.move.type !== 'pick_up');
  const great = isBest && !lastCards && real.length > 0 && Math.min(...real.map((r) => r.score)) - mine.score >= GREAT_MARGIN;
  const natural = isBest && !lastCards ? sacrificed(results, mine, weights) : undefined;
  const brilliant = natural !== undefined && natural.score - mine.score >= BRILLIANT_MARGIN;
  const byValue = results.reduce((a, b) => (b.value > a.value ? b : a));
  const round2 = (x) => Math.round(x * 100) / 100;
  return {
    player,
    chance: mine.chance,
    best: isBest ? null : best.move,
    bestChance: best.chance,
    loss,
    grade: brilliant ? 'brilliant' : great ? 'great' : gradeOf(loss).key,
    options: results.length,
    hand,
    value: round2(mine.value),
    bestValue: round2(bestValue),
    valueBest: moveKey(byValue.move) === played || byValue.value - mine.value < 0.05 ? null : byValue.move,
  };
}
