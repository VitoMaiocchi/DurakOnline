#!/usr/bin/env node
// The 36-card deck (6 up to Ace) in everything that counts cards: made-up games with 2 to 5 players are
// played to the end by the simulation bots and recorded like the server does. Then, after every step, the
// cards nobody has seen are dealt out as the analysis does it, and no card may appear that is not in the
// deck, none twice, none missing. The same with 52 cards, and with a recording that does not name its deck (52).
// A wrong deck gives no error in the analysis, only wrong Durak chances.
//
//   node tools/test/deck.mjs

import { Game, UNKNOWN, EMPTY, cardsOf } from '../../web/js/engine.js';
import { policyMove, rateMove, seeded } from '../../web/js/analysis.js';
import { liveCards, cardWeights } from '../../web/js/card-weights.js';

const problems = [];
let checks = 0;
const expect = (ok, what) => { checks++; if (!ok && problems.length < 20) problems.push(what); };

// a whole game of the bots, as a recording (Server/src/replay.cpp)
function record(players, deckCards, random) {
  const ids = Array.from({ length: players }, (_, i) => i + 1);
  const game = Game.deal(ids, random, 0, deckCards);
  const replay = { version: 4, id: '0'.repeat(32), deck: deckCards, trump_card: game.cm.trumpCard, trump_suit: game.cm.trump,
    players: ids.map((id) => ({ id, name: `P${id}` })), steps: [{ by: 0, move: { type: 'deal' }, ...game.snapshot() }] };
  for (let i = 0; i < 1500 && game.result() === undefined; i++) {
    const next = policyMove(game, random);
    if (!next) break;
    const before = game.fingerprint();
    game.apply(next[0], next[1]);
    if (game.fingerprint() !== before) replay.steps.push({ by: next[0], move: next[1], ...game.snapshot() });
  }
  replay.durak = game.result();
  return replay;
}

// every card of the game: hands, table, deck
const allCards = (game) => [...game.cm.players.flatMap((id) => game.cm.hand(id)), ...game.cm.middle.flat().filter((c) => c !== EMPTY), ...game.cm.deck];

function checkGame(replay, deck, what) {
  const random = seeded(7);
  const cards = new Set(deck);
  Game.replayStates(replay).forEach((state, i) => {
    for (const viewer of [0, ...state.game.cm.players]) { // 0: all hands known (the graph), else as this player sees it
      const game = state.game.clone();
      if (viewer) game.determinizeFor(viewer, state.seen, state.shown, random);
      else game.determinize(state.seen, random);
      const all = allCards(game);
      const wrong = all.filter((card) => card === UNKNOWN || !cards.has(card));
      expect(!wrong.length, `${what}, step ${i}, viewer ${viewer}: dealt cards that are not in the deck: ${wrong}`);
      expect(new Set(all).size === all.length, `${what}, step ${i}, viewer ${viewer}: a card twice`);
    }
    const live = liveCards(state.game, state.seen);
    expect(live.every((on, card) => !on || cards.has(card)), `${what}, step ${i}: the card weights count cards that are not in the deck`);
  });
}

for (const deckCards of [36, 52]) {
  const deck = cardsOf(deckCards);
  expect(deck.length === deckCards && new Set(deck).size === deckCards, `cardsOf(${deckCards}) has ${deck.length} cards`);
  expect(Math.min(...deck.map((card) => card % 13)) === (deckCards === 36 ? 4 : 0), `cardsOf(${deckCards}): wrong lowest rank`);
  for (let players = 2; players <= 5; players++) {
    for (let seed = 1; seed <= 6; seed++) {
      const what = `${deckCards} cards, ${players} players, game ${seed}`;
      const replay = record(players, deckCards, seeded(seed * 100 + players));
      expect(replay.durak !== undefined, `${what}: the game never ended`);
      const { deck: left, hands } = replay.steps[0];
      expect(left === deckCards - 6 * players && Object.values(hands).every((hand) => hand.length === 6), `${what}: wrong deal`);
      checkGame(replay, deck, what);
    }
  }
}

// at the start the 6 is the weakest card of 36 (nothing below it): it beats no card of its own suit
const small = Game.deal([1, 2], seeded(1), 0, 36);
const plain = [0, 1, 2, 3].find((suit) => suit !== small.cm.trump);
const weights = cardWeights(liveCards(small, new Set()), small.cm.trump);
expect(cardsOf(36).every((card) => weights[card] >= weights[plain * 13 + 4] - 1e-9), 'the 6 is not the weakest of 36 cards');

// the rating of a move plays out games with the cards of the deck only
const rated = record(3, 36, seeded(5));
const states = Game.replayStates(rated);
const watch = (game, random) => {
  const wrong = allCards(game).filter((card) => card !== UNKNOWN && card % 13 < 4);
  expect(!wrong.length, `rateMove plays with cards below 6: ${wrong}`);
  return policyMove(game, random);
};
for (let i = 1; i <= 4; i++) rateMove(states[i - 1], rated.steps[i], 5, 1, watch);

// a recording from before the 36 cards
const old = record(3, 52, seeded(9));
delete old.deck;
expect(Game.fromReplay(old).cm.deckCards === 52, 'a recording without a deck is not opened with 52 cards');
checkGame(old, cardsOf(52), 'a recording without a deck');

for (const problem of problems) console.log(`  ✗ ${problem}`);
console.log(problems.length ? `deck: FAILED (${checks} checks)` : `deck: ${checks} checks OK (games with 36 and 52 cards, 2 to 5 players)`);
process.exit(problems.length ? 1 : 0);
