// "Learn to play": hints for a new player in a game against bots (a tutorial room, Room on the server).
//
// coachHint() looks at what the player sees (their hand, the table, the roles and the buttons the
// server offers) and says what to do now, in plain words, with one suggested move: the cards to tap,
// the spot on the table and the button. The suggestions follow simple rules of thumb (like the bots):
// attack with the cheapest card, beat with the cheapest card that does it, keep trumps and high cards
// for later, throw in cheap cards, pick up rather than lose a high trump early. Good enough to learn,
// not the best move in every position. No DOM: the screen (app.js) shows the hint and highlights.

import { SLOT_COUNT, cardSuit, cardRank } from './protocol.js';
import { tr, language } from './i18n.js';

const RANK_SHORT = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_SYMBOL = ['♣', '♠', '♦', '♥'];
const SUIT_NAME = ['clubs', 'spades', 'diamonds', 'hearts'];
const SUIT_TITLE = ['Clubs', 'Spades', 'Diamonds', 'Hearts']; // as in the dictionaries (web/js/lang)
const JACK = 9; // rank index of the jack

export const short = (card) => `${RANK_SHORT[cardRank(card)]}${SUIT_SYMBOL[cardSuit(card)]}`;
export const rankText = (rank) => RANK_SHORT[rank];
export const suitText = (suit) => `${SUIT_SYMBOL[suit]} ${language === 'en' ? SUIT_NAME[suit] : tr(SUIT_TITLE[suit])}`;

// how strong a card is: every trump is stronger than every other card
const worth = (card, trump) => cardRank(card) + (cardSuit(card) === trump ? 13 : 0);
const cheapestFirst = (cards, trump) => [...cards].sort((a, b) => worth(a, trump) - worth(b, trump));
const isTrump = (card, trump) => cardSuit(card) === trump;
const isCheap = (card, trump) => !isTrump(card, trump) && cardRank(card) < JACK;

// does `card` beat `attack`? Same suit and higher, or a trump on a card that is not a trump
export function beats(card, attack, trump) {
  if (cardSuit(card) === cardSuit(attack)) return cardRank(card) > cardRank(attack);
  return isTrump(card, trump);
}

/**
 * The hint for the current moment of the game.
 * @param {object} s  hand, middle (slot -> card), trump, drawPile, me, defender, attackers,
 *                    actions ({ ok, pick_up, pass_on }), name (id -> name), handSize (id -> cards),
 *                    reshuffle (before the first move: { mine } while a player may ask for new cards, else null)
 * @returns {{ title: string, text: string[], cards: number[], slot: number|null, button: string|null, tone: string }}
 *          tone: 'act' (your move), 'wait', 'done'
 */
export function coachHint(s) {
  const hint = (tone, title, text, extra = {}) => ({ tone, title, text, cards: [], slot: null, button: null, ...extra });
  const { hand, middle, trump, me, defender, attackers, actions, name } = s;
  const deckEmpty = s.drawPile === 0;

  if (s.reshuffle) {
    if (!s.reshuffle.mine) return hint('wait', tr('The game starts in a moment'), [tr('A player has 5 or more cards of one suit and may ask for new cards for everyone.')]);
    const trumps = hand.filter((c) => isTrump(c, trump)).length;
    return trumps >= 5
      ? hint('act', tr('Keep your cards'), [tr('You have {0} trumps ({1}), the strongest cards: a great hand.', trumps, SUIT_SYMBOL[trump]),
        tr('With 5 or more cards of one suit you may ask for new cards before the first move. Here, press Keep my cards at the top.')])
      : hint('act', tr('New cards, or keep yours?'), [tr('You have 5 or more cards of one suit. That makes it hard to beat the other suits.'),
        tr('So before the first move you may ask for a new deal: press New cards for everyone at the top. Or keep your cards, both are fine.')]);
  }

  if (hand.length === 0) {
    if (deckEmpty) return hint('done', tr('You are safe! 🎉'), [tr('You have no cards left and the deck is empty, so you can not be the Durak any more. Watch how the others finish.')]);
    return hint('wait', tr('Wait for new cards'), [tr('When this round ends, you draw back up to 6 cards from the deck.')]);
  }

  const attacks = [];
  const open = [];
  const ranksOnTable = new Set();
  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    const attack = middle.get(slot);
    if (attack === undefined) continue;
    attacks.push(slot);
    ranksOnTable.add(cardRank(attack));
    const top = middle.get(slot + SLOT_COUNT);
    if (top === undefined) open.push(slot);
    else ranksOnTable.add(cardRank(top));
  }
  const firstEmpty = Array.from({ length: SLOT_COUNT }, (_, i) => i).find((i) => !middle.has(i)) ?? 0;
  const endTip = deckEmpty ? tr('The deck is empty: get rid of your cards, whoever still holds cards at the end is the Durak.') : null;
  const withTip = (lines) => (endTip ? [...lines, endTip] : lines);

  // ---------- defending ----------
  if (me === defender) {
    const who = attackers.map((id) => name(id)).join(tr(' and ')) || tr('The attackers');
    if (attacks.length === 0) {
      return hint('wait', tr('Get ready to defend'), [tr('{0} will attack you now. You must beat every card they play, or pick them all up.', who)]);
    }
    if (open.length === 0) {
      return hint('wait', tr('Everything is beaten 👍'), withTip([
        tr('{0} can still add cards of a rank that is on the table, then you have to beat those too.', who),
        tr('When they press Done, the round is over: the cards go away and you attack next.')]));
    }
    if (!actions.pick_up) { // picked up already: the attackers may throw in more, then the cards are yours
      return hint('wait', tr('You are picking up'), [tr('{0} may still give you matching cards. Then you take everything from the table, and the next player attacks.', who)]);
    }
    // the cheapest card for every open attack
    const used = new Set();
    const plan = [];
    for (const slot of open) {
      const attack = middle.get(slot);
      const card = cheapestFirst(hand.filter((c) => !used.has(c) && beats(c, attack, trump)), trump)[0];
      if (card === undefined) {
        return hint('act', tr('Pick up'), withTip([
          tr('You can not beat {0}: you have no higher {1} and {2}.', short(attack), SUIT_SYMBOL[cardSuit(attack)], isTrump(attack, trump) ? tr('it is a trump itself') : tr('no trump')),
          tr('Press Pick up: you take all cards from the table into your hand. That is allowed, it just means more cards for you.')]),
        { button: 'pick_up' });
      }
      used.add(card);
      plan.push({ slot, attack, card });
    }
    const { slot, attack, card } = plan[0];
    const highTrump = plan.some((p) => isTrump(p.card, trump) && cardRank(p.card) >= JACK);
    if (highTrump && s.drawPile > 8) {
      const expensive = plan.find((p) => isTrump(p.card, trump) && cardRank(p.card) >= JACK);
      return hint('act', tr('Better pick up this time'), [
        tr('You could beat {0} only with {1}, a high trump. High trumps are your best cards: keep them for the end of the game.', short(expensive.attack), short(expensive.card)),
        tr('Press Pick up: early in the game, a few more cards are no problem.')],
      { button: 'pick_up' });
    }
    const why = cardSuit(card) === cardSuit(attack)
      ? tr('same suit, higher rank, so it beats {0}', short(attack))
      : tr('a trump ({0}) beats every card that is not a trump', SUIT_SYMBOL[trump]);
    return hint('act', tr('Beat {0} with {1}', short(attack), short(card)), withTip([
      `${short(card)}: ${why}.` + (cardSuit(card) !== cardSuit(attack) ? ' ' + tr('You have no higher {0}.', SUIT_SYMBOL[cardSuit(attack)]) : ''),
      tr('Tap {0} in your hand, then tap the {1} on the table.', short(card), short(attack)),
      ...(open.length > 1 ? [tr('{0} cards are not beaten yet: one card on each.', open.length)] : [])]),
    { cards: [card], slot });
  }

  // ---------- attacking and throwing in ----------
  if (attackers.includes(me)) {
    const target = name(defender);
    if (attacks.length === 0) {
      if (attackers[0] !== me) return hint('wait', tr('Wait for the first card'), [tr('{0} starts the attack on {1}. Then you may add cards too.', name(attackers[0]), target)]);
      const cheap = cheapestFirst(hand, trump);
      const card = cheap.find((c) => !isTrump(c, trump)) ?? cheap[0];
      const twins = hand.filter((c) => cardRank(c) === cardRank(card));
      return hint('act', tr('Attack {0}: play {1}', target, short(card)), withTip([
        tr('It is your turn to attack. Play any card: {0} has to beat it.', target),
        isTrump(card, trump) ? tr('Start with your lowest card: {0}. You only have trumps.', short(card))
          : tr('Start with a low card that is not a trump: {0}. Keep high cards and trumps ({1}) for later.', short(card), SUIT_SYMBOL[trump]),
        tr('Tap {0}, then tap an empty spot on the table.', short(card)),
        ...(twins.length > 1 && isCheap(card, trump) ? [tr('You may even play all your {0}s at once: tap them all, then the table.', RANK_SHORT[cardRank(card)])] : [])]),
      { cards: [card], slot: firstEmpty });
    }
    const matching = cheapestFirst(hand.filter((c) => ranksOnTable.has(cardRank(c))), trump);
    // why giving this card away is good: it is cheap, or the deck is empty and every card has to go
    const why = (card) => (isCheap(card, trump) ? tr('is cheap') : tr('is one card less in your hand, and with the deck empty that is what counts'));
    const giveAway = matching.filter((c) => deckEmpty || isCheap(c, trump));
    const ranks = [...ranksOnTable].sort((a, b) => a - b).map((r) => RANK_SHORT[r]).join(', ');
    const pickingUp = open.length > 0 && actions.ok; // Done before everything is beaten: the defender picks up
    if (pickingUp) {
      if (giveAway.length) {
        return hint('act', tr('{0} picks up: give {1} too', target, short(giveAway[0])), withTip([
          tr('{0} takes all cards from the table. You may add cards of a rank on the table ({1}), and {2} has to take them as well.', target, ranks, target),
          tr('A nice way to get rid of {0} (it {1}): tap it, then an empty spot. Then press Done.', short(giveAway[0]), why(giveAway[0]))]),
        { cards: [giveAway[0]], slot: firstEmpty });
      }
      return hint('act', tr('{0} picks up: press Done', target), [tr('You have no cheap card of a rank on the table ({0}) to give away. Press Done.', ranks)], { button: 'ok' });
    }
    if (open.length > 0) {
      if (giveAway.length) {
        return hint('act', tr('You may throw in {0}', short(giveAway[0])), withTip([
          tr('While {0} defends, attackers may add cards of a rank that is already on the table ({1}).', target, ranks),
          tr('{0} {1}: tap it, then an empty spot. Or just wait.', short(giveAway[0]), why(giveAway[0]))]),
        { cards: [giveAway[0]], slot: firstEmpty });
      }
      return hint('wait', tr('Wait: {0} defends', target), [tr('{0} must beat the cards on the table.', target),
        matching.length ? tr('You could add a {0}, but yours are valuable: keep them.', ranks) : tr('You have no card of a rank on the table ({0}), so you can not add anything.', ranks)]);
    }
    // everything is beaten
    if (giveAway.length) {
      return hint('act', tr('Throw in {0}, or press Done', short(giveAway[0])), withTip([
        tr('{0} beat everything. You may add a card of a rank on the table ({1}): {2} {3}, {4} has to beat it too.', target, ranks, short(giveAway[0]), why(giveAway[0]), target),
        tr('Or press Done to end the round.')]),
      { cards: [giveAway[0]], slot: firstEmpty, button: actions.ok ? 'ok' : null });
    }
    if (actions.ok) {
      return hint('act', tr('Press Done'), withTip([tr('{0} beat everything and you have nothing cheap of a rank on the table ({1}). Press Done: the beaten cards go away.', target, ranks)]), { button: 'ok' });
    }
    return hint('wait', tr('Wait for the others'), [tr('The other attacker may still add cards or press Done.')]);
  }

  // ---------- not in this round ----------
  const fighting = tr('{0} against {1}', attackers.map((id) => name(id)).join(tr(' and ')) || tr('Someone'), name(defender));
  return hint('wait', tr('Watch this round'), withTip([
    tr("This round is {0}. Only the defender's neighbours may attack, so you just watch.", fighting),
    tr('Look at the cards they play: once a card is beaten and goes away, it can never come back.')]));
}

// the first lesson, shown when the tutorial game starts
export function introLines(trump) {
  return [
    tr('Get rid of all your cards. There is no winner: the last player still holding cards is the Durak (the fool).'),
    tr('Trump this game: {0} (the card under the deck). A trump beats every card that is not a trump.', suitText(trump)),
    tr('The attacker plays a card, the defender beats it with a higher card of the same suit, or with a trump. If the defender can not, they pick up all the cards.'),
    tr('After every round everybody draws back up to 6 cards. The coach above your hand tells you what to do: the suggested card glows.'),
  ];
}
