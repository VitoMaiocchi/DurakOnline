// Card weights: how strong every card is right now, from the cards that are still in the game.
//
// A card is strong when many of the cards still in play can not beat it (it is a safe attack) and
// it beats many of them (it is a good defence). Its weight is the average of the two shares, 0..1.
// On top of that a bonus for its rank (up to RANK_BONUS, a share of its weight): the fewer cards of
// the same rank the others can still play, the safer the card. Nobody can throw in another card of that rank on it,
// and an attack with it can not be passed on. A rank-mate in the player's own hand counts as out
// of reach too.
// The weights change during the game: every card that goes to the discard pile makes the cards it
// could beat weaker and the cards it could beat them with stronger, and its rank-mates safer.
// K♠ (trump) is worth a little less than A♠ at the start, and is unbeatable once A♠ is discarded;
// the 2♠ (trump) gains once the other three 2s are gone.
//
// The value of a hand, while there are cards in the deck: every card counts with how much stronger
// it is than an average card still in play (a weak card is a burden, a strong one a help; the hand
// is refilled to six, cards above six cost a bit: little early in the game, when collecting strong
// cards by picking up can pay off, more the smaller the deck gets). Once the deck is empty every card has to be
// played out, so every card is a burden: a weak card a big one (1 - weight, it is hard to get rid
// of), a strong card a small one, and each one costs CARD_COST_ENDGAME on top.
//
// Only what everybody knows goes in: the discard pile is public, the cards nobody has seen count at
// the average weight of the unseen cards. No DOM: used by analysis.js (in a worker and in Node).

import { EMPTY, UNKNOWN, suitOf, rankOf, lowestRank } from './engine.js';

export const CARD_COST_ENDGAME = 0.25; // what every card in the hand costs once the deck is empty
export const CARD_COST_EXTRA = 0.05;   // ... before that, every card above six, at the start
export const CARD_COST_EXTRA_LATE = 0.25; // ... and this much more when the deck is nearly empty
export const RANK_BONUS = 0.2;         // how much stronger a card gets when its three rank-mates are gone

/**
 * The cards still in the game (not discarded) of a game state: Uint8Array(52), 1 = still in play.
 * seen: every card that was ever in a hand or on the table (Game.replayStates); a seen card that
 * is in no hand and not on the table any more went to the discard pile.
 */
export function liveCards(game, seen) {
  const live = new Uint8Array(52);
  const lowest = lowestRank(game.cm.deckCards); // a deck of 36 has nothing below the 6
  for (let card = 0; card < 52; card++) if (rankOf(card) >= lowest) live[card] = 1;
  const placed = new Uint8Array(52);
  for (const id of game.cm.players) for (const card of game.cm.hand(id)) if (card !== UNKNOWN) placed[card] = 1;
  for (const [attack, defence] of game.cm.middle) {
    if (attack !== EMPTY) placed[attack] = 1;
    if (defence !== EMPTY) placed[defence] = 1;
  }
  for (const card of seen) if (card >= 0 && card < 52 && !placed[card]) live[card] = 0;
  return live;
}

/**
 * The weight of every card (Float64Array(52), 0..1) with the cards in `live` still in play, for the
 * player holding `hand` (their own cards are out of reach of the others).
 */
export function cardWeights(live, trump, hand = []) {
  const weights = new Float64Array(52);
  const count = live.reduce((sum, x) => sum + x, 0);
  if (count < 2) return weights.fill(1);
  const mine = new Uint8Array(52);
  for (const card of hand) if (card >= 0 && card < 52) mine[card] = 1;
  // per suit: how many live cards are below / above each rank
  for (let card = 0; card < 52; card++) {
    const suit = suitOf(card);
    const rank = rankOf(card);
    let beats = 0;
    let beatenBy = 0;
    for (let other = 0; other < 52; other++) {
      if (!live[other] || other === card) continue;
      const otherSuit = suitOf(other);
      if (otherSuit === suit) {
        if (rankOf(other) < rank) beats++;
        else beatenBy++;
      } else if (suit === trump) {
        beats++;
      } else if (otherSuit === trump) {
        beatenBy++;
      }
    }
    let matesGone = 0;
    for (let s = 0; s < 4; s++) {
      const mate = s * 13 + rank;
      if (mate !== card && (!live[mate] || mine[mate])) matesGone++;
    }
    const strength = (beats + (count - 1 - beatenBy)) / (2 * (count - 1));
    weights[card] = Math.min(1, strength * (1 + RANK_BONUS * matesGone / 3));
  }
  return weights;
}

/** The average weight of the live cards: an average card, and what an unseen card is worth. */
export function averageWeight(weights, live) {
  let sum = 0;
  let count = 0;
  for (let card = 0; card < 52; card++) if (live[card]) { sum += weights[card]; count++; }
  return count ? sum / count : 0.5;
}

/**
 * The value of a hand (UNKNOWN cards: drawn, not seen yet, count as average). deckLeft: cards in the
 * deck; late: how far the deck is used up, 0 (full) .. 1 (empty).
 */
export function handValue(hand, weights, average, deckLeft, late = 0) {
  let value = 0;
  if (deckLeft === 0) {
    for (const card of hand) value -= 1 - (card === UNKNOWN ? average : weights[card]) + CARD_COST_ENDGAME;
    return value;
  }
  for (const card of hand) value += card === UNKNOWN ? 0 : weights[card] - average;
  return value - (CARD_COST_EXTRA + CARD_COST_EXTRA_LATE * late) * Math.max(0, hand.length - 6);
}

/** The value of `player`'s hand in a game state, with the weights of that state. */
export function positionValue(game, seen, player) {
  const live = liveCards(game, seen);
  const weights = cardWeights(live, game.cm.trump, game.cm.hand(player));
  const startDeck = Math.max(1, game.cm.deckCards - 6 * game.cm.players.length);
  const late = Math.min(1, Math.max(0, 1 - game.cm.deck.length / startDeck));
  return handValue(game.cm.hand(player), weights, averageWeight(weights, live), game.cm.deck.length, late);
}
