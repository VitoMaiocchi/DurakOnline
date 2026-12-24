// Help with playing a card: which cards can not beat the attack (shown darker), the one spot a card can go to
// (tap a selected card again to play it), and why a move is not possible, in words. The server decides what is
// allowed (Server/src/battle.cpp); this only looks at what the player sees. When it can not be sure (was this the
// first round? can the next player take that many cards?) it says nothing and the server answers.
// tools/test/move-help.mjs compares it with the rules engine. No DOM.
//
// s: hand, middle (slot -> card), trump, me, defender, attackers, done (Set), pickedUp, reshuffle, name (id -> name)

import { SLOT_COUNT, cardSuit, cardRank } from './protocol.js';
import { beats, short, rankText, suitText } from './coach.js';
import { tr } from './i18n.js';

const SPOTS = Array.from({ length: SLOT_COUNT }, (_, slot) => slot);

function table(s) {
  const attacks = SPOTS.filter((slot) => s.middle.has(slot));
  return {
    attacks,
    open: attacks.filter((slot) => !s.middle.has(slot + SLOT_COUNT)),
    firstEmpty: SPOTS.find((slot) => !s.middle.has(slot)) ?? null,
    ranks: new Set([...s.middle.values()].map(cardRank)),
  };
}

const defending = (s) => s.me === s.defender && !s.pickedUp && !s.reshuffle;
const attacking = (s) => s.attackers.includes(s.me) && !s.done.has(s.me) && !s.reshuffle;

// may these cards pass the attack on? Nothing beaten yet, and every card on the table has their rank
function canPassOn(s, t, cards) {
  return t.firstEmpty !== null && t.attacks.length > 0 && t.open.length === t.attacks.length
    && cards.every((card) => t.attacks.every((slot) => cardRank(s.middle.get(slot)) === cardRank(card)));
}

// may these cards be played as an attack (thrown in)?
function canAttack(s, t, cards) {
  if (t.firstEmpty === null) return false;
  if (t.attacks.length === 0) return s.attackers[0] === s.me && cards.every((card) => cardRank(card) === cardRank(cards[0]));
  return cards.every((card) => t.ranks.has(cardRank(card)));
}

/** While I defend: the cards of my hand that can neither beat an open card nor pass the attack on. */
export function uselessCards(s) {
  const t = table(s);
  if (!defending(s) || t.open.length === 0) return new Set();
  return new Set(s.hand.filter((card) => !t.open.some((slot) => beats(card, s.middle.get(slot), s.trump)) && !canPassOn(s, t, [card])));
}

/** The spot for this card if there is only one that makes sense, else null (none, or the player has to choose). */
export function onlySpot(s, card) {
  const t = table(s);
  if (defending(s)) {
    const spots = t.open.filter((slot) => beats(card, s.middle.get(slot), s.trump));
    if (canPassOn(s, t, [card])) spots.push(t.firstEmpty);
    return spots.length === 1 ? spots[0] : null;
  }
  // attacks have no fixed place: the server puts them on the next free spot
  return attacking(s) && canAttack(s, t, [card]) ? t.firstEmpty : null;
}

/** Can `card` be played together with the cards selected already? If not, it replaces them. */
export function goesWith(s, card, selected) {
  const t = table(s);
  const cards = [...selected, card];
  if (defending(s) && t.open.length) return canPassOn(s, t, cards); // one card beats one card
  if (attacking(s)) return canAttack(s, t, cards);
  return true; // not my turn: whatever the player prepares
}

/** Why the cards can not go to this spot, for the player; '' if they can, or if only the server knows. */
export function whyNot(s, cards, slot) {
  const t = table(s);
  if (s.me === s.defender) {
    if (s.pickedUp) return tr('You are picking up: you can not play cards now.');
    if (t.attacks.length === 0) return tr('Wait for the attack: you defend this round.');
    if (t.open.length === 0) return tr('Everything is beaten. Wait for the attackers.');
    const attack = s.middle.get(slot);
    if (attack !== undefined) {
      if (cards.length > 1) return tr('One card beats one card: select only one.');
      if (s.middle.has(slot + SLOT_COUNT)) return tr('{0} is beaten already.', short(attack));
      if (beats(cards[0], attack, s.trump)) return '';
      const need = cardSuit(attack) === s.trump ? tr('a higher {0}', suitText(s.trump)) : tr('a higher {0} or a trump', suitText(cardSuit(attack)));
      return tr("{0} can't beat {1}: you need {2}.", short(cards[0]), short(attack), need);
    }
    if (canPassOn(s, t, cards)) return '';
    if (t.open.length < t.attacks.length) return tr('Tap the card you want to beat. Passing on is only possible before you beat a card.');
    return tr('Tap the card you want to beat. To pass on, your card needs the same rank as the attack.');
  }
  if (s.attackers.includes(s.me)) {
    if (t.attacks.length === 0) {
      if (s.attackers[0] !== s.me) return tr('Wait: {0} plays the first card.', s.name(s.attackers[0]));
      return canAttack(s, t, cards) ? '' : tr('Cards played together need the same rank.');
    }
    const wrong = cards.find((card) => !t.ranks.has(cardRank(card)));
    if (wrong === undefined) return '';
    return tr("{0} doesn't fit: you can add {1}.", short(wrong), [...t.ranks].sort((a, b) => a - b).map(rankText).join(', '));
  }
  return tr('You only watch this round.');
}
