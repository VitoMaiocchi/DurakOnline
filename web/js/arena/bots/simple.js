// Example bot "Simple": a few rules of thumb, no card counting. A good start for your own bot.
//
// A card is a number 0..51: suit = Math.floor(card / 13), rank = card % 13 (0 = 2 ... 12 = A).

const suit = (card) => Math.floor(card / 13);
const rank = (card) => card % 13;

export default function decide(view) {
  const trump = view.trumpSuit;
  // how much a card is worth keeping: trumps above everything else
  const worth = (card) => rank(card) + (suit(card) === trump ? 13 : 0);
  const cheapest = (cards) => cards.reduce((best, card) => (best === undefined || worth(card) < worth(best) ? card : best), undefined);
  const plays = view.legalMoves.filter((m) => m.type === 'play');
  const find = (type) => view.legalMoves.find((m) => m.type === type);
  const lateGame = view.deck === 0;

  if (view.role === 'defender') {
    // reflecting only shows a trump: always good
    if (find('pass_on')) return find('pass_on');
    // beat the open attacks, each with the cheapest card; pick up if one can not be beaten
    const open = view.table.map((s, slot) => ({ ...s, slot })).filter((s) => s.attack !== null && s.defense === null);
    const used = new Set();
    let firstMove = null;
    for (const slot of open) {
      const options = plays.filter((m) => m.slot % 6 === slot.slot && !used.has(m.cards[0]));
      const card = cheapest(options.map((m) => m.cards[0]));
      if (card === undefined) return find('pick_up');
      used.add(card);
      firstMove ??= { type: 'play', cards: [card], slot: slot.slot };
    }
    // do not waste high trumps early
    const highTrumps = [...used].filter((card) => suit(card) === trump && rank(card) >= 9).length;
    if (highTrumps && view.deck > 8) return find('pick_up');
    return firstMove ?? find('pick_up');
  }

  // attacking: the cheapest card; throwing in: cheap cards only (any card at the end of the game)
  const tableEmpty = view.table.every((s) => s.attack === null);
  if (tableEmpty) {
    const card = cheapest(plays.map((m) => m.cards[0]));
    return plays.find((m) => m.cards[0] === card) ?? view.legalMoves[0];
  }
  const throwIns = plays.filter((m) => lateGame || (suit(m.cards[0]) !== trump && rank(m.cards[0]) < 9));
  if (throwIns.length) {
    const card = cheapest(throwIns.map((m) => m.cards[0]));
    return throwIns.find((m) => m.cards[0] === card);
  }
  return find('ok') ?? view.legalMoves[0];
}
