#!/usr/bin/env node
// The help with playing a card (web/js/move-help.js) against the rules engine (web/js/engine.js, the same rules as
// the server): whole games with random moves, and in every position every card on every spot. A move the engine
// accepts must never be refused or shown as useless; the spot a second tap plays to must work. The few moves only
// the server can judge (see below) may be sent although they fail. Then the texts a player reads.
//
//   node tools/test/move-help.mjs

import { Game, ATTACKER, CO_ATTACKER, DEFENDER, EMPTY } from '../../web/js/engine.js';

// protocol.js brings the card pictures and with them theme.js, which listens to the page: a page that does nothing
globalThis.document = { addEventListener() {}, documentElement: { dataset: {} } };
const { uselessCards, onlySpot, goesWith, whyNot } = await import('../../web/js/move-help.js');

const GAMES = 12; // about 5 s: random moves make long games
let seed = 7;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (list) => list[Math.floor(random() * list.length)];

const failures = [];
const fail = (text) => { if (failures.length < 10) failures.push(text); };
const counts = { positions: 0, moves: 0, refused: 0, leftToServer: 0, secondTaps: 0, useless: 0 };

// what the app knows about the game (app.js moveView)
function view(game, me) {
  const roles = game.currentRoles();
  const withRole = (role) => roles.ids.filter((_, i) => roles.roles[i] === role);
  const shot = game.snapshot();
  return {
    hand: shot.hands[me], middle: new Map(shot.middle.map((card, slot) => [slot, card]).filter(([, card]) => card !== EMPTY)),
    trump: game.cm.trump, me, defender: withRole(DEFENDER)[0], attackers: [...withRole(ATTACKER), ...withRole(CO_ATTACKER)],
    done: new Set(shot.done), pickedUp: shot.picked_up, reshuffle: null, name: (id) => `Player ${id}`,
  };
}
function accepted(game, me, cards, slot) {
  const copy = game.clone();
  const before = game.key();
  copy.play(me, cards, slot);
  return copy.key() !== before;
}
// refused for a reason the app does not know: the limit of attacks, the first round, the next player's hand
function onlyServerKnows(game, s, cards) {
  const b = game.battle;
  if (!b) return s.me !== s.defender && cards.length > Math.min(6, game.cm.handSize(s.defender)); // between two rounds
  if (s.me !== s.defender) return b.currAttacks + cards.length > b.maxAttacks || game.cm.handSize(s.defender) === 0;
  return b.firstBattle || !b.nextDefenderCanTake(b.currAttacks + cards.length, s.me) || b.currAttacks + cards.length > 6;
}

for (let n = 0; n < GAMES; n++) {
  const game = Game.deal(Array.from({ length: 3 + (n % 4) }, (_, i) => i + 1), random);
  for (let turn = 0; turn < 600 && game.result() === undefined; turn++) {
    counts.positions++;
    const all = [];
    for (const me of game.cm.players) {
      const s = view(game, me);
      const where = `game ${n}, turn ${turn}, player ${me}`;
      const useless = uselessCards(s);
      counts.useless += useless.size;
      const twins = s.hand.filter((c, i) => s.hand.findIndex((o) => o % 13 === c % 13) !== i)
        .map((c) => [s.hand.find((o) => o % 13 === c % 13), c]);
      for (const cards of [...s.hand.map((c) => [c]), ...twins]) {
        for (let slot = 0; slot < 6; slot++) {
          counts.moves++;
          const ok = accepted(game, me, cards, slot);
          const why = whyNot(s, cards, slot);
          if (why) counts.refused++;
          if (ok && why) fail(`${where}: ${cards} on ${slot} is allowed, but refused: ${why}`);
          if (ok && cards.length === 1 && useless.has(cards[0])) fail(`${where}: ${cards} is playable, but shown as useless`);
          if (ok && cards.length > 1 && !goesWith(s, cards[1], [cards[0]])) fail(`${where}: ${cards} can be played together, but not selected together`);
          if (!ok && !why) {
            counts.leftToServer++;
            if (!onlyServerKnows(game, s, cards)) fail(`${where}: ${cards} on ${slot} is not allowed, and nothing says why`);
          }
        }
        if (cards.length > 1) continue;
        const spot = onlySpot(s, cards[0]);
        if (spot === null) continue;
        counts.secondTaps++;
        if (!accepted(game, me, cards, spot) && !onlyServerKnows(game, s, cards)) fail(`${where}: a second tap plays ${cards} to ${spot}, which is not allowed`);
      }
      for (const move of game.legalMoves(me)) all.push([me, move]);
    }
    if (!all.length) break;
    game.apply(...pick(all));
  }
}

// ---------- the texts ----------
const card = (suit, rank) => suit * 13 + rank; // clubs, spades, diamonds, hearts; rank 0 is the 2
const base = {
  hand: [], middle: new Map([[0, card(1, 3)]]), trump: 3, me: 1, defender: 1, attackers: [2, 3], done: new Set(), pickedUp: false,
  reshuffle: null, name: (id) => ({ 2: 'Zoro', 3: 'Nami' })[id],
};
const texts = [
  ['a lower card of another suit', whyNot(base, [card(0, 1)], 0), "3♣ can't beat 5♠: you need a higher ♠ spades or a trump."],
  ['against a trump', whyNot({ ...base, middle: new Map([[0, card(3, 3)]]) }, [card(3, 1)], 0), "3♥ can't beat 5♥: you need a higher ♥ hearts."],
  ['a trump beats it', whyNot(base, [card(3, 0)], 0), ''],
  ['throwing in a rank that is not there', whyNot({ ...base, me: 2 }, [card(0, 1)], 1), "3♣ doesn't fit: you can add 5."],
  ['the second attacker before the first card', whyNot({ ...base, me: 3, middle: new Map() }, [card(0, 1)], 0), 'Wait: Zoro plays the first card.'],
];
for (const [what, got, want] of texts) if (got !== want) fail(`${what}: "${got}" instead of "${want}"`);
// two open attacks a trump could beat: the player chooses, a second tap must not
if (onlySpot({ ...base, middle: new Map([[0, card(1, 3)], [1, card(0, 3)]]) }, card(3, 0)) !== null) fail('a card that beats two attacks has one spot');
if (onlySpot({ ...base, me: 2, done: new Set([2]) }, card(0, 3)) !== null) fail('after Done a second tap still plays');

if (counts.useless === 0 || counts.secondTaps === 0 || counts.refused === 0) fail(`nothing was tested: ${JSON.stringify(counts)}`);
if (failures.length) {
  for (const text of failures) console.log(`  ✗ ${text}`);
  console.log('move help: FAILED');
  process.exit(1);
}
console.log(`move help: OK (${GAMES} games, ${counts.positions} positions, ${counts.moves} moves tried: ${counts.refused} explained, `
  + `${counts.leftToServer} left to the server; ${counts.secondTaps} second taps; ${texts.length} texts)`);
