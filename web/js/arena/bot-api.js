// The bot arena: what a bot sees, who moves when, and one game between bots.
//
// Used by the arena tab (testing a bot in the browser, arena-test-worker.js) and by the tournament
// service (arena/). The rules are the server's (engine.js); this file only adds the order of play
// and the view of one player.
//
// A bot is one JavaScript module without imports:
//
//   export default function decide(view) { return view.legalMoves[0]; }
//
// view (everything a player at the table can know, nothing more):
//   me            my player id
//   role          'attacker' | 'defender' | 'co-attacker' | 'idle'
//   hand          my cards
//   table         6 slots: { attack, defense } (cards or null); defend by playing on the slot of the attack
//   trumpSuit     0 clubs, 1 spades, 2 diamonds, 3 hearts; trumpCard: the card under the deck
//   deck          cards left in the deck (the trump card is the last one)
//   players       in seating order: { id, cards (how many), role, done (pressed Done), known (cards we saw them pick up) }
//   discard       cards out of the game
//   pickingUp     the defender is taking the cards (the attackers may still throw in)
//   attacksLeft   how many more cards the defender can be given in this round
//   firstRound    no passing on in the first round
//   history       every move so far: [player, type, cards] (type: play | ok | pick_up | pass_on)
//   legalMoves    the moves the server accepts now (one card at a time)
//
// A card is a number 0..51: suit = Math.floor(card / 13), rank = card % 13 (0 = 2, 8 = 10, 9 = J,
// 10 = Q, 11 = K, 12 = A). A move: { type: 'play', cards: [card], slot } | { type: 'ok' } (Done)
// | { type: 'pick_up' } | { type: 'pass_on' } (reflect: show a trump of the attacked rank).
// Several cards of one rank at once are allowed too (cards: [a, b]). A move the server would not
// accept counts as illegal: the bot then picks up / presses Done (or plays its first legal move).

import {
  Game, ATTACKER, DEFENDER, CO_ATTACKER, IDLE, FINISHED, EMPTY,
  PHASE_FIRST_ATTACK, PHASE_OPEN, PHASE_DEFENDED, PHASE_POST_PICKUP,
} from '../engine.js';

const ROLE_NAMES = { [ATTACKER]: 'attacker', [DEFENDER]: 'defender', [CO_ATTACKER]: 'co-attacker', [IDLE]: 'idle', [FINISHED]: 'idle' };

/** Who has to move now (the others wait), or undefined if nobody can. */
export function actingPlayer(game) {
  const battle = game.battle;
  const roles = game.currentRoles();
  if (!battle || battle.phase === PHASE_FIRST_ATTACK) return roles.find(ATTACKER);
  if (battle.phase === PHASE_OPEN) return roles.find(DEFENDER);
  if (battle.phase === PHASE_DEFENDED || battle.phase === PHASE_POST_PICKUP) {
    // the attacker first; the co-attacker once the attacker pressed Done
    for (const role of [ATTACKER, CO_ATTACKER]) {
      const id = roles.find(role);
      if (id !== undefined && !battle.ok[role] && game.cm.handSize(id) > 0) return id;
    }
    for (const role of [ATTACKER, CO_ATTACKER]) {
      const id = roles.find(role);
      if (id !== undefined && !battle.ok[role]) return id;
    }
  }
  return undefined;
}

/** What player `me` sees (see the top of this file). */
export function makeView(game, me, track, legalMoves) {
  const cm = game.cm;
  const battle = game.battle;
  const roles = game.currentRoles();
  const roleOf = (id) => ROLE_NAMES[roles.get(id)] ?? 'idle';
  const done = (id) => {
    const role = roles.get(id);
    return !!battle && (role === ATTACKER || role === CO_ATTACKER) && battle.ok[role];
  };
  return {
    me,
    role: roleOf(me),
    hand: [...cm.hand(me)],
    table: cm.middle.map(([a, d]) => ({ attack: a === EMPTY ? null : a, defense: d === EMPTY ? null : d })),
    trumpSuit: cm.trump,
    trumpCard: cm.trumpCard,
    deck: cm.deckSize(),
    players: cm.players.map((id) => ({
      id, cards: cm.handSize(id), role: roleOf(id), done: done(id), known: [...(track.known.get(id) ?? [])],
    })),
    discard: [...track.discard],
    pickingUp: !!battle && battle.phase === PHASE_POST_PICKUP,
    attacksLeft: battle ? Math.max(0, battle.maxAttacks - battle.currAttacks) : Math.min(6, cm.handSize(roles.find(DEFENDER))),
    firstRound: battle ? battle.firstBattle : false,
    history: track.history.map((entry) => [...entry]),
    legalMoves,
  };
}

// the move a bot makes when its own move was illegal: the passive one
function fallbackMove(legal) {
  return legal.find((m) => m.type === 'pick_up') ?? legal.find((m) => m.type === 'ok') ?? legal[0];
}

function cleanMove(move) {
  if (!move || typeof move !== 'object') return null;
  if (move.type === 'ok' || move.type === 'pick_up' || move.type === 'pass_on') return { type: move.type };
  if (move.type !== 'play' || !Array.isArray(move.cards) || !move.cards.length || move.cards.length > 6) return null;
  if (!move.cards.every((c) => Number.isInteger(c) && c >= 0 && c < 52)) return null;
  const slot = Number.isInteger(move.slot) && move.slot >= 0 && move.slot < 12 ? move.slot : 0;
  return { type: 'play', cards: [...new Set(move.cards)], slot };
}

/**
 * Plays one game. seats: [{ id, decide(view) -> move | Promise<move> }], in any order; the ids
 * decide the seating. random: the dice of the deal. Returns
 * { durak (id, 0 draw, -1 unfinished), moves, stats: Map id -> { decisions, illegal, errors: [], thinkMs, maxMs } }
 */
export async function playGame({ seats, random, maxMoves = 3000, now = () => performance.now() }) {
  const ids = seats.map((s) => s.id);
  const decideOf = new Map(seats.map((s) => [s.id, s.decide]));
  const game = Game.deal(ids, random);
  const track = { known: new Map(ids.map((id) => [id, new Set()])), discard: new Set(), history: [] };
  const stats = new Map(ids.map((id) => [id, { decisions: 0, illegal: 0, errors: [], thinkMs: 0, maxMs: 0 }]));

  for (let moves = 0; moves < maxMoves; moves++) {
    const result = game.result();
    if (result !== undefined) return { durak: result, moves, stats };
    const id = actingPlayer(game);
    if (id === undefined) return { durak: -1, moves, stats };
    const legal = game.legalMoves(id);
    if (!legal.length) return { durak: -1, moves, stats };

    const stat = stats.get(id);
    stat.decisions++;
    let move = null;
    const started = now();
    try {
      move = cleanMove(await decideOf.get(id)(makeView(game, id, track, legal)));
      if (!move) stat.illegal++;
    } catch (error) {
      if (stat.errors.length < 5) stat.errors.push(String(error?.stack ?? error).slice(0, 600));
    }
    const took = now() - started;
    stat.thinkMs += took;
    stat.maxMs = Math.max(stat.maxMs, took);

    const tableBefore = game.cm.middle.flat().filter((c) => c !== EMPTY);
    const before = game.fingerprint();
    if (move) game.apply(id, move);
    if (!move || game.fingerprint() === before) {
      if (move) stat.illegal++;
      move = fallbackMove(legal);
      game.apply(id, move);
    }
    // what everybody saw: played cards leave the "known" cards; cards that left the table were
    // either picked up (now known in that hand) or discarded
    track.history.push([id, move.type, move.cards ? [...move.cards] : []]);
    if (move.type === 'play') for (const card of move.cards) track.known.get(id).delete(card);
    const tableNow = new Set(game.cm.middle.flat());
    for (const card of tableBefore) {
      if (tableNow.has(card)) continue;
      const holder = ids.find((other) => game.cm.hand(other).includes(card));
      if (holder !== undefined) track.known.get(holder).add(card);
      else track.discard.add(card);
    }
  }
  return { durak: -1, moves: maxMoves, stats };
}
