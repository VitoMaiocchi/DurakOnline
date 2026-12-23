// "Learn to play": hints for a new player in a game against bots (a tutorial room, Room on the server).
//
// coachHint() looks at what the player sees (their hand, the table, the roles and the buttons the
// server offers) and says what to do now, in plain words, with one suggested move: the cards to tap,
// the spot on the table and the button. The suggestions follow simple rules of thumb (like the bots):
// attack with the cheapest card, beat with the cheapest card that does it, keep trumps and high cards
// for later, throw in cheap cards, pick up rather than lose a high trump early. Good enough to learn,
// not the best move in every position. No DOM: the screen (app.js) shows the hint and highlights.

import { SLOT_COUNT, cardSuit, cardRank } from './protocol.js';

const RANK_SHORT = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_SYMBOL = ['♣', '♠', '♦', '♥'];
const SUIT_NAME = ['clubs', 'spades', 'diamonds', 'hearts'];
const JACK = 9; // rank index of the jack

export const short = (card) => `${RANK_SHORT[cardRank(card)]}${SUIT_SYMBOL[cardSuit(card)]}`;
export const rankText = (rank) => RANK_SHORT[rank];
export const suitText = (suit) => `${SUIT_SYMBOL[suit]} ${SUIT_NAME[suit]}`;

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
    if (!s.reshuffle.mine) return hint('wait', 'The game starts in a moment', ['A player has 5 or more cards of one suit and may ask for new cards for everyone.']);
    const trumps = hand.filter((c) => isTrump(c, trump)).length;
    return trumps >= 5
      ? hint('act', 'Keep your cards', [`You have ${trumps} trumps (${SUIT_SYMBOL[trump]}), the strongest cards: a great hand.`,
        'With 5 or more cards of one suit you may ask for new cards before the first move. Here, press Keep my cards at the top.'])
      : hint('act', 'New cards, or keep yours?', ['You have 5 or more cards of one suit. That makes it hard to beat the other suits.',
        'So before the first move you may ask for a new deal: press New cards for everyone at the top. Or keep your cards, both are fine.']);
  }

  if (hand.length === 0) {
    if (deckEmpty) return hint('done', 'You are safe! 🎉', ['You have no cards left and the deck is empty, so you can not be the Durak any more. Watch how the others finish.']);
    return hint('wait', 'Wait for new cards', ['When this round ends, you draw back up to 6 cards from the deck.']);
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
  const endTip = deckEmpty ? 'The deck is empty: get rid of your cards, whoever still holds cards at the end is the Durak.' : null;
  const withTip = (lines) => (endTip ? [...lines, endTip] : lines);

  // ---------- defending ----------
  if (me === defender) {
    const who = attackers.map((id) => name(id)).join(' and ') || 'The attackers';
    if (attacks.length === 0) {
      return hint('wait', 'Get ready to defend', [`${who} will attack you now. You must beat every card they play, or pick them all up.`]);
    }
    if (open.length === 0) {
      return hint('wait', 'Everything is beaten 👍', withTip([
        `${who} can still add cards of a rank that is on the table, then you have to beat those too.`,
        'When they press Done, the round is over: the cards go away and you attack next.']));
    }
    if (!actions.pick_up) { // picked up already: the attackers may throw in more, then the cards are yours
      return hint('wait', 'You are picking up', [`${who} may still give you matching cards. Then you take everything from the table, and the next player attacks.`]);
    }
    // the cheapest card for every open attack
    const used = new Set();
    const plan = [];
    for (const slot of open) {
      const attack = middle.get(slot);
      const card = cheapestFirst(hand.filter((c) => !used.has(c) && beats(c, attack, trump)), trump)[0];
      if (card === undefined) {
        return hint('act', 'Pick up', withTip([
          `You can not beat ${short(attack)}: you have no higher ${SUIT_SYMBOL[cardSuit(attack)]} and ${isTrump(attack, trump) ? 'it is a trump itself' : 'no trump'}.`,
          'Press Pick up: you take all cards from the table into your hand. That is allowed, it just means more cards for you.']),
        { button: 'pick_up' });
      }
      used.add(card);
      plan.push({ slot, attack, card });
    }
    const { slot, attack, card } = plan[0];
    const highTrump = plan.some((p) => isTrump(p.card, trump) && cardRank(p.card) >= JACK);
    if (highTrump && s.drawPile > 8) {
      const expensive = plan.find((p) => isTrump(p.card, trump) && cardRank(p.card) >= JACK);
      return hint('act', 'Better pick up this time', [
        `You could beat ${short(expensive.attack)} only with ${short(expensive.card)}, a high trump. High trumps are your best cards: keep them for the end of the game.`,
        'Press Pick up: early in the game, a few more cards are no problem.'],
      { button: 'pick_up' });
    }
    const why = cardSuit(card) === cardSuit(attack)
      ? `same suit, higher rank, so it beats ${short(attack)}`
      : `a trump (${SUIT_SYMBOL[trump]}) beats every card that is not a trump`;
    return hint('act', `Beat ${short(attack)} with ${short(card)}`, withTip([
      `${short(card)}: ${why}.${cardSuit(card) !== cardSuit(attack) ? ` You have no higher ${SUIT_SYMBOL[cardSuit(attack)]}.` : ''}`,
      `Tap ${short(card)} in your hand, then tap the ${short(attack)} on the table.`,
      ...(open.length > 1 ? [`${open.length} cards are not beaten yet: one card on each.`] : [])]),
    { cards: [card], slot });
  }

  // ---------- attacking and throwing in ----------
  if (attackers.includes(me)) {
    const target = name(defender);
    if (attacks.length === 0) {
      if (attackers[0] !== me) return hint('wait', 'Wait for the first card', [`${name(attackers[0])} starts the attack on ${target}. Then you may add cards too.`]);
      const cheap = cheapestFirst(hand, trump);
      const card = cheap.find((c) => !isTrump(c, trump)) ?? cheap[0];
      const twins = hand.filter((c) => cardRank(c) === cardRank(card));
      return hint('act', `Attack ${target}: play ${short(card)}`, withTip([
        `It is your turn to attack. Play any card: ${target} has to beat it.`,
        `Start with a low card that is not a trump${isTrump(card, trump) ? ' (you only have trumps: play the lowest)' : ''}: ${short(card)}. Keep high cards and trumps (${SUIT_SYMBOL[trump]}) for later.`,
        `Tap ${short(card)}, then tap an empty spot on the table.`,
        ...(twins.length > 1 && isCheap(card, trump) ? [`You may even play all your ${RANK_SHORT[cardRank(card)]}s at once: tap them all, then the table.`] : [])]),
      { cards: [card], slot: firstEmpty });
    }
    const matching = cheapestFirst(hand.filter((c) => ranksOnTable.has(cardRank(c))), trump);
    // why giving this card away is good: it is cheap, or the deck is empty and every card has to go
    const why = (card) => (isCheap(card, trump) ? 'is cheap' : 'is one card less in your hand, and with the deck empty that is what counts');
    const giveAway = matching.filter((c) => deckEmpty || isCheap(c, trump));
    const ranks = [...ranksOnTable].sort((a, b) => a - b).map((r) => RANK_SHORT[r]).join(', ');
    const pickingUp = open.length > 0 && actions.ok; // Done before everything is beaten: the defender picks up
    if (pickingUp) {
      if (giveAway.length) {
        return hint('act', `${target} picks up: give ${short(giveAway[0])} too`, withTip([
          `${target} takes all cards from the table. You may add cards of a rank on the table (${ranks}), and ${target} has to take them as well.`,
          `A nice way to get rid of ${short(giveAway[0])} (it ${why(giveAway[0])}): tap it, then an empty spot. Then press Done.`]),
        { cards: [giveAway[0]], slot: firstEmpty });
      }
      return hint('act', `${target} picks up: press Done`, [`You have no cheap card of a rank on the table (${ranks}) to give away. Press Done.`], { button: 'ok' });
    }
    if (open.length > 0) {
      if (giveAway.length) {
        return hint('act', `You may throw in ${short(giveAway[0])}`, withTip([
          `While ${target} defends, attackers may add cards of a rank that is already on the table (${ranks}).`,
          `${short(giveAway[0])} ${why(giveAway[0])}: tap it, then an empty spot. Or just wait.`]),
        { cards: [giveAway[0]], slot: firstEmpty });
      }
      return hint('wait', `Wait: ${target} defends`, [`${target} must beat the cards on the table.`,
        matching.length ? `You could add a ${ranks}, but yours are valuable: keep them.` : `You have no card of a rank on the table (${ranks}), so you can not add anything.`]);
    }
    // everything is beaten
    if (giveAway.length) {
      return hint('act', `Throw in ${short(giveAway[0])}, or press Done`, withTip([
        `${target} beat everything. You may add a card of a rank on the table (${ranks}): ${short(giveAway[0])} ${why(giveAway[0])}, ${target} has to beat it too.`,
        'Or press Done to end the round.']),
      { cards: [giveAway[0]], slot: firstEmpty, button: actions.ok ? 'ok' : null });
    }
    if (actions.ok) {
      return hint('act', 'Press Done', withTip([`${target} beat everything and you have nothing cheap of a rank on the table (${ranks}). Press Done: the beaten cards go away.`]), { button: 'ok' });
    }
    return hint('wait', 'Wait for the others', ['The other attacker may still add cards or press Done.']);
  }

  // ---------- not in this round ----------
  const fighting = `${attackers.map((id) => name(id)).join(' and ') || 'Someone'} against ${name(defender)}`;
  return hint('wait', 'Watch this round', withTip([
    `This round is ${fighting}. Only the defender's neighbours may attack, so you just watch.`,
    'Look at the cards they play: once a card is beaten and goes away, it can never come back.']));
}

// the first lesson, shown when the tutorial game starts
export function introLines(trump) {
  return [
    'Get rid of all your cards. There is no winner: the last player still holding cards is the Durak (the fool).',
    `Trump this game: ${suitText(trump)} (the card under the deck). A trump beats every card that is not a trump.`,
    'The attacker plays a card, the defender beats it with a higher card of the same suit, or with a trump. If the defender can not, they pick up all the cards.',
    'After every round everybody draws back up to 6 cards. The coach above your hand tells you what to do: the suggested card glows.',
  ];
}
