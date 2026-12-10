// Durak puzzles: the last cards of a game between two players, with both hands open (at the end
// of a game every card can be counted). You have to get rid of your cards before the opponent does.
//
// The rules are the server's (engine.js, Game.endgame). The solver plays the position out to the
// end and knows for every move whether it still wins. It judges your moves and plays the opponent,
// who always defends as long as possible. tools/make-puzzles.mjs uses the same code to make the
// puzzles of web/puzzles/bank.json and to grade them.
//
// Turns: the attacker opens a round, adds cards once everything is beaten, throws in after a
// pick-up and says Done; while a card lies unbeaten the defender answers (beat, reflect or pick
// up). On the server both may act at the same time; in a puzzle they take turns.
//
// No DOM: it runs in the browser (puzzles.js) and in Node.

import { Game, ATTACKER, DEFENDER, PHASE_OPEN, PHASE_FIRST_ATTACK, PHASE_DEFENDED, PHASE_POST_PICKUP, EMPTY, suitOf, rankOf } from './engine.js';

export const ME = 1;
export const OPPONENT = 2;
const WIN = 1000;

/** The game at the start of a puzzle: { trump, me: [cards], opponent: [cards], attacker, lead? } */
export function startPosition(puzzle) {
  const game = Game.endgame({ [ME]: puzzle.me, [OPPONENT]: puzzle.opponent }, puzzle.trump, puzzle.attacker);
  // a puzzle where you defend starts with the opponent's attack already on the table
  for (const card of puzzle.lead ?? []) game.play(OPPONENT, [card], 0);
  return game;
}

/** Who moves now (ME or OPPONENT), 0 when the game is over. */
export function toMove(game) {
  if (game.result() !== undefined) return 0;
  const phase = game.battle?.phase ?? PHASE_FIRST_ATTACK;
  return game.currentRoles().find(phase === PHASE_OPEN ? DEFENDER : ATTACKER) ?? 0;
}

/** Everything the rules care about: two games with the same key play on the same way. */
export function stateKey(game) {
  const cm = game.cm;
  let hands = '';
  for (const id of cm.players) {
    let low = 0, high = 0; // the hand as a set of cards: bits 0-25 and 26-51
    for (const card of cm.hand(id)) {
      if (card < 26) low |= 1 << card;
      else high |= 1 << (card - 26);
    }
    hands += `${low}.${high}/`;
  }
  const roles = game.currentRoles();
  const b = game.battle;
  const battle = b
    ? [b.phase, b.previousPhase, b.currAttacks, b.maxAttacks, b.defenseStarted ? 1 : 0, b.firstBattle ? 1 : 0, b.ok[ATTACKER] ? 1 : 0].join()
    : '-';
  // which slot holds which pair does not matter (a new attack takes the first free one)
  const table = cm.middle.filter(([a]) => a !== EMPTY).map(([a, d]) => a * 64 + d + 1).sort((x, y) => x - y).join('.');
  return `${hands}|${table}|${roles.ids.join('.')}:${roles.roles.join('.')}|${battle}`;
}

/**
 * The moves of `id` that change something: [{ move, game, key }] with the game after the move.
 * Moves that lead to the same position are listed once. Like Game.legalMoves, one card at a time.
 */
export function moveOptions(game, id) {
  const options = [];
  const seen = new Set([stateKey(game)]);
  const tryMove = (move) => {
    const next = game.clone();
    next.apply(id, move);
    const key = stateKey(next);
    if (seen.has(key)) return;
    seen.add(key);
    options.push({ move, game: next, key });
  };
  // only moves the rules can allow are tried (the engine still decides): a defending card has to
  // beat the attack, a reflected or added card has to match a rank on the table
  const cm = game.cm;
  const role = game.currentRoles().get(id);
  const hand = [...new Set(cm.hand(id))].sort((a, b) => worth(a, cm.trump) - worth(b, cm.trump));
  if (role === DEFENDER) {
    const middle = cm.middle;
    const firstEmpty = middle.findIndex(([a]) => a === EMPTY);
    for (const card of hand) {
      middle.forEach(([a, d], slot) => {
        if (a !== EMPTY && d === EMPTY && cm.beats(a, card)) tryMove({ type: 'play', cards: [card], slot });
      });
      if (firstEmpty >= 0 && cm.rankOnTable(rankOf(card))) tryMove({ type: 'play', cards: [card], slot: firstEmpty }); // reflect
    }
    tryMove({ type: 'pick_up' });
    tryMove({ type: 'pass_on' });
  } else if (role === ATTACKER) {
    const opening = !game.battle || game.battle.currAttacks === 0;
    for (const card of hand) if (opening || cm.rankOnTable(rankOf(card))) tryMove({ type: 'play', cards: [card], slot: 0 });
    tryMove({ type: 'ok' });
  }
  return options;
}

// how much a card is worth keeping: trumps above everything else
const worth = (card, trump) => rankOf(card) + (suitOf(card) === trump ? 13 : 0);

// a value one move earlier: a win (or loss) is one move further away
const earlier = (value) => (value > 0 ? value - 1 : value < 0 ? value + 1 : 0);

/**
 * Exact values for ME of every position that can come up from `start`: WIN - moves when ME wins
 * (sooner is higher), -(WIN - moves) when ME ends up the Durak, 0 for a draw.
 *
 * Cards can go round in circles (reflect, pick up, reflect back...), on the server too, so the
 * positions are not a tree. The solver first lists every position that can come up, then works
 * backwards from the ends of the game (retrograde analysis): a position is won once one move wins
 * for the player to move, and lost once every move loses. A position that never gets decided is a
 * draw: neither player can force the end, and the cards go round forever.
 *
 * tooBig: more than maxPositions positions came up; then nothing is solved.
 */
export class Solver {
  constructor(start, maxPositions = Infinity) {
    this.index = new Map(); // key -> number of the position
    this.values = [];
    this.tooBig = false;
    const movers = [];
    const children = [];
    const add = (key) => {
      let i = this.index.get(key);
      if (i === undefined) {
        i = this.values.length;
        this.index.set(key, i);
        this.values.push(undefined);
      }
      return i;
    };

    // every position that can come up
    const queue = [start];
    add(stateKey(start));
    for (let at = 0; at < queue.length; at++) {
      const game = queue[at];
      queue[at] = null;
      const result = game.result();
      if (result !== undefined) {
        movers.push(0);
        children.push([]);
        this.values[at] = result === OPPONENT ? WIN : result === ME ? -WIN : 0;
        continue;
      }
      const id = toMove(game);
      const list = [];
      for (const option of id ? moveOptions(game, id) : []) {
        const before = this.values.length;
        const i = add(option.key);
        if (i === before) queue.push(option.game);
        list.push(i);
      }
      movers.push(id);
      children.push(list);
      if (!list.length) this.values[at] = 0; // stuck (does not happen with the server's rules)
      if (this.values.length > maxPositions) {
        this.tooBig = true;
        return;
      }
    }
    this.positions = this.values.length;

    // backwards from the decided positions, nearest first (a queue: distances only grow)
    const parents = this.values.map(() => []);
    children.forEach((list, p) => { for (const c of list) parents[c].push(p); });
    const open = children.map((list) => list.length); // moves that are not known to lose yet
    const decided = [];
    this.values.forEach((value, i) => { if (value !== undefined && value !== 0) decided.push(i); });
    for (let at = 0; at < decided.length; at++) {
      const c = decided[at];
      const value = earlier(this.values[c]);
      const meWins = value > 0;
      for (const p of parents[c]) {
        if (this.values[p] !== undefined) continue;
        if ((movers[p] === ME) === meWins) {
          this.values[p] = value; // the player to move takes the first (nearest) win
          decided.push(p);
        } else if (--open[p] === 0) {
          this.values[p] = value; // every move loses: the last one found is the furthest away
          decided.push(p);
        }
      }
    }
    for (let i = 0; i < this.values.length; i++) if (this.values[i] === undefined) this.values[i] = 0;
  }

  /** The solved positions, to send from a worker (puzzle-worker.js) to the page: see fromTable. */
  table() {
    return { keys: [...this.index.keys()], values: this.values };
  }

  /** A solver from table(): nothing to solve again. */
  static fromTable({ keys, values }) {
    const solver = Object.create(Solver.prototype);
    solver.index = new Map(keys.map((key, i) => [key, i]));
    solver.values = values;
    solver.positions = values.length;
    solver.tooBig = false;
    return solver;
  }

  value(game) {
    const i = this.index.get(stateKey(game));
    return i === undefined ? new Solver(game).value(game) : this.values[i];
  }

  /** The moves of whoever is to move, each with its value for ME, the best for that player first. */
  rated(game) {
    const id = toMove(game);
    if (!id) return [];
    const options = moveOptions(game, id).map((o) => ({ ...o, value: earlier(this.value(o.game)) }));
    // stable sort: equal values keep the cheap cards first
    options.sort((a, b) => (id === ME ? b.value - a.value : a.value - b.value));
    return options;
  }

  /** Does ME still win from here? */
  wins(game) { return this.value(game) > 0; }
}

/////////////////////////
// the obvious play, to grade the puzzles
/////////////////////////

/**
 * What most players would do without thinking: attack with the cheapest card, beat with the
 * cheapest card that beats (else pick up), throw in cheap cards after a pick-up, otherwise Done.
 */
export function obviousMove(game, id) {
  const cm = game.cm;
  const trump = cm.trump;
  const cheap = (cards) => [...cards].sort((a, b) => worth(a, trump) - worth(b, trump));
  const phase = game.battle?.phase ?? PHASE_FIRST_ATTACK;
  const hand = cheap(cm.hand(id));
  if (phase === PHASE_FIRST_ATTACK) return { type: 'play', cards: [hand[0]], slot: 0 };
  if (phase === PHASE_OPEN) {
    const slot = cm.middle.findIndex(([a, d]) => a !== EMPTY && d === EMPTY);
    const card = hand.find((c) => cm.beats(cm.middle[slot][0], c));
    return card === undefined ? { type: 'pick_up' } : { type: 'play', cards: [card], slot };
  }
  if (phase === PHASE_POST_PICKUP) {
    const card = hand.find((c) => suitOf(c) !== trump && cm.rankOnTable(rankOf(c)) && game.battle.fitsMaxAttacks(1));
    if (card !== undefined) return { type: 'play', cards: [card], slot: 0 };
  }
  if (phase === PHASE_DEFENDED || phase === PHASE_POST_PICKUP) return { type: 'ok' };
  return null;
}

/**
 * How hard a puzzle is, or null if it can not be won (or is too big to solve quickly in a browser).
 * line: your moves along the best line; critical: your moves there that have a losing alternative;
 * only: your moves where exactly one move wins; obviousWins: the obvious play wins anyway.
 */
export function grade(puzzle, maxPositions = Infinity) {
  const start = startPosition(puzzle);
  if (toMove(start) !== ME) return null;
  const solver = new Solver(start, maxPositions);
  if (solver.tooBig || solver.value(start) <= 0) return null;

  let line = 0, critical = 0, only = 0;
  let game = start;
  while (toMove(game)) {
    const id = toMove(game);
    const options = solver.rated(game);
    if (id === ME) {
      line++;
      const winning = options.filter((o) => o.value > 0).length;
      if (winning < options.length) critical++;
      if (winning === 1 && options.length > 1) only++;
    }
    game = options[0].game;
  }

  game = start;
  while (toMove(game)) {
    const id = toMove(game);
    let next = null;
    if (id === ME) {
      const move = obviousMove(game, ME);
      if (move) {
        next = game.clone();
        next.apply(ME, move);
        if (stateKey(next) === stateKey(game)) next = null;
      }
    }
    game = next ?? solver.rated(game)[0].game;
  }
  const obviousWins = game.result() === OPPONENT;

  const first = solver.rated(start);
  return {
    line, critical, only, obviousWins, positions: solver.positions,
    choices: first.length, winningChoices: first.filter((o) => o.value > 0).length,
  };
}

/////////////////////////
// making puzzles
/////////////////////////

// what a puzzle of each level looks like (hand sizes), what it has to ask of you, and how many
// positions it may have at most (the browser solves even the biggest in about a second)
export const LEVELS = [
  null,
  { name: 'Easy', me: [2, 3], opponent: [2, 3], max: 80_000, ok: (g) => g.critical >= 1 },
  { name: 'Medium', me: [3, 4], opponent: [3, 4], max: 80_000, ok: (g) => g.critical >= 1 && (!g.obviousWins || g.only >= 1) },
  { name: 'Hard', me: [4, 4], opponent: [3, 5], max: 80_000, ok: (g) => g.critical >= 2 && !g.obviousWins },
  { name: 'Expert', me: [4, 5], opponent: [4, 5], max: 120_000, ok: (g) => g.critical >= 3 && g.only >= 1 && !g.obviousWins },
  { name: 'Master', me: [5, 5], opponent: [4, 5], max: 120_000, ok: (g) => g.critical >= 3 && g.only >= 2 && !g.obviousWins && g.winningChoices <= 2 },
];

const between = (random, [low, high]) => low + Math.floor(random() * (high - low + 1));

/**
 * A random position of a level, or null if this one is not a good puzzle (try again).
 * The cards come from 6 to ace, so that ranks meet often (throwing in, reflecting).
 */
export function randomPuzzle(level, random) {
  const spec = LEVELS[level];
  const deck = [];
  for (let suit = 0; suit < 4; suit++) for (let rank = 4; rank < 13; rank++) deck.push(suit * 13 + rank);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const me = deck.splice(0, between(random, spec.me));
  const opponent = deck.splice(0, between(random, spec.opponent));
  const trump = Math.floor(random() * 4);
  const puzzle = { trump, me, opponent, attacker: ME };

  // a third of the puzzles: you defend, against the opponent's best first attack
  if (random() < 0.35) {
    const start = startPosition({ ...puzzle, attacker: OPPONENT });
    const solver = new Solver(start, spec.max);
    if (solver.tooBig || solver.value(start) <= 0) return null;
    const attacks = solver.rated(start).filter((o) => o.move.type === 'play');
    if (!attacks.length) return null;
    Object.assign(puzzle, { attacker: OPPONENT, lead: attacks[0].move.cards });
  }

  const g = grade(puzzle, spec.max);
  if (!g || !spec.ok(g)) return null;
  return { ...puzzle, grade: g };
}
