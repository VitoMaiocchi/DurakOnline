// The Durak rules engine: the server's game rules in JavaScript.
//
// It is a port of Server/src/game.cpp, battle.cpp and card_manager.cpp, kept as close to the C++ as
// possible: the same phases, the same checks, the same role rotation, quirks included. A move the
// server ignores (an illegal move) changes nothing here either. That is what makes it useful for
// analysis: a simulated game behaves exactly like a game on the server.
//
// tools/check-replays.mjs replays recorded games through this engine and compares every step with
// the recording. Run it after changing the rules on the server, and change this file the same way.
//
// No DOM: it runs in the browser and in Node.
//
// Cards are numbers (Card::toInt: suit * 13 + rank). The seating order is the order of the
// ClientIDs, like std::set / std::map on the server. A card nobody has seen yet (the deck in a
// recorded game) is UNKNOWN.

export const ATTACKER = 0;
export const DEFENDER = 1;
export const CO_ATTACKER = 2;
export const IDLE = 3;
export const FINISHED = 4;

export const UNKNOWN = -1;
export const EMPTY = -1;

export const PHASE_FIRST_ATTACK = 0;
export const PHASE_OPEN = 1;
export const PHASE_DEFENDED = 2;
export const PHASE_POST_PICKUP = 3;

export const TYPE_FIRST = 0;
export const TYPE_NORMAL = 1;
export const TYPE_ENDGAME = 2;

const RANKS = 13;
/** The lowest rank of a deck of 52 (0: the 2) or 36 cards (4: the 6). The card numbers are the same in both. */
export const lowestRank = (deckCards) => RANKS - deckCards / 4;
/** All cards of a deck. */
export const cardsOf = (deckCards) => Array.from({ length: 4 * RANKS }, (_, card) => card).filter((card) => rankOf(card) >= lowestRank(deckCards));
export const suitOf = (card) => Math.floor(card / RANKS);
export const rankOf = (card) => card % RANKS;

/////////////////////////
// a std::map<ClientID, PlayerRole>: sorted by id
/////////////////////////

class RoleMap {
  constructor(entries = []) {
    this.ids = entries.map(([id]) => id);
    this.roles = entries.map(([, role]) => role);
  }

  static from(object) {
    const entries = Object.entries(object).map(([id, role]) => [Number(id), role]);
    entries.sort((a, b) => a[0] - b[0]);
    return new RoleMap(entries);
  }

  clone() {
    const copy = new RoleMap();
    copy.ids = [...this.ids];
    copy.roles = [...this.roles];
    return copy;
  }

  get size() { return this.ids.length; }
  index(id) { return this.ids.indexOf(id); }
  has(id) { return this.ids.includes(id); }
  get(id) { const i = this.index(id); return i < 0 ? undefined : this.roles[i]; }

  // operator[]: a missing id is inserted with the default role (0 = ATTACKER), like std::map does
  ref(id) {
    if (!this.has(id)) this.set(id, ATTACKER);
    return this.get(id);
  }

  set(id, role) {
    const i = this.index(id);
    if (i >= 0) { this.roles[i] = role; return; }
    let at = this.ids.findIndex((other) => other > id);
    if (at < 0) at = this.ids.length;
    this.ids.splice(at, 0, id);
    this.roles.splice(at, 0, role);
  }

  eraseAt(i) {
    this.ids.splice(i, 1);
    this.roles.splice(i, 1);
  }

  nextIndex(i) { return (i + 1) % this.size; }
  prevIndex(i) { return (i - 1 + this.size) % this.size; }

  // the first id with this role (std::find_if), or undefined
  find(role) { const i = this.roles.indexOf(role); return i < 0 ? undefined : this.ids[i]; }

  toObject() {
    const out = {};
    this.ids.forEach((id, i) => { out[id] = this.roles[i]; });
    return out;
  }
}

/////////////////////////
// CardManager
/////////////////////////

class CardManager {
  // empty = false: for clone(), which fills in the table itself
  constructor(empty = true) {
    this.players = []; // sorted ids, never changes (left players stay, with an empty hand)
    this.hands = new Map();
    this.deck = []; // front is drawn first, the last card is the trump card
    this.middle = empty ? Array.from({ length: 6 }, () => [EMPTY, EMPTY]) : null;
    this.trump = 0;
    this.trumpCard = 0;
    // the rules of the server that recorded the game (replay.cpp), so that old games still replay:
    // before 2, with 3 players a pass on kept the attack limit of the player who passed (a server bug);
    // before 3, a fully beaten round only ended with Done, also when nobody could add a card any more,
    // and a Done pressed before that (empty table, open attack) was stored and counted later;
    // before 4, when somebody left, an attacker who had just played their last card was out too, even with cards to draw
    this.rules = 4;
    this.deckCards = 52; // the cards the game is played with: 52 or 36
  }

  clone() {
    const copy = new CardManager(false);
    copy.players = this.players;
    for (const [id, hand] of this.hands) copy.hands.set(id, [...hand]);
    copy.deck = [...this.deck];
    copy.middle = this.middle.map((slot) => [...slot]);
    copy.trump = this.trump;
    copy.trumpCard = this.trumpCard;
    copy.rules = this.rules;
    copy.deckCards = this.deckCards;
    return copy;
  }

  hand(id) { return this.hands.get(id) ?? []; }
  handSize(id) { return this.hand(id).length; }
  deckSize() { return this.deck.length; }

  activePlayers() {
    if (this.deck.length) return this.hands.size;
    let count = 0;
    for (const hand of this.hands.values()) if (hand.length) count++;
    return count;
  }

  hasCards(id, cards) {
    const hand = this.hands.get(id);
    return !!hand && cards.every((card) => hand.includes(card));
  }

  removeFromHand(id, card) {
    const hand = this.hand(id);
    const at = hand.indexOf(card);
    if (at < 0) throw new Error(`card ${card} is not in the hand of ${id}`);
    hand.splice(at, 1);
  }

  attackCard(card, id) {
    const free = this.middle.findIndex((slot) => slot[0] === EMPTY);
    if (free < 0) throw new Error('no free slot in the middle');
    this.middle[free][0] = card;
    this.removeFromHand(id, card);
  }

  defendCard(card, id, slot) {
    this.removeFromHand(id, card);
    this.middle[slot % 6][1] = card;
  }

  // slot 0-5: the attack card, 6-11: the card on top of it
  slot(i) { return this.middle[i % 6][i >= 6 ? 1 : 0]; }

  clearMiddle() {
    for (const slot of this.middle) { slot[0] = EMPTY; slot[1] = EMPTY; }
  }

  pickUp(defender) {
    const hand = this.hand(defender);
    for (const slot of this.middle) {
      if (slot[0] !== EMPTY) hand.push(slot[0]);
      if (slot[1] !== EMPTY) hand.push(slot[1]);
      slot[0] = EMPTY;
      slot[1] = EMPTY;
    }
  }

  // everybody draws up to 6, starting with `first` and going round; the defender draws last
  distributeNewCards(first, roles) {
    if (!roles.size) return;
    let start = roles.index(first);
    if (start < 0) start = 0;
    let i = start;
    let defender = 0;
    do {
      if (roles.roles[i] === DEFENDER) defender = roles.ids[i];
      else this.draw(roles.ids[i]);
      i = roles.nextIndex(i);
    } while (i !== start);
    if (defender !== 0) this.draw(defender);
  }

  draw(id) {
    if (!this.hands.has(id)) this.hands.set(id, []);
    const hand = this.hands.get(id);
    while (hand.length < 6 && this.deck.length) hand.push(this.deck.shift());
  }

  // can `card` beat `attack`?
  beats(attack, card) {
    if (suitOf(attack) === this.trump) return suitOf(card) === this.trump && rankOf(card) > rankOf(attack);
    return suitOf(card) === this.trump || (suitOf(card) === suitOf(attack) && rankOf(card) > rankOf(attack));
  }

  rankOnTable(rank) {
    return this.middle.some(([a, d]) => (a !== EMPTY && rankOf(a) === rank) || (d !== EMPTY && rankOf(d) === rank));
  }
}

/////////////////////////
// Battle (one round)
/////////////////////////

class Battle {
  constructor(type, roles, cards) {
    this.cm = cards;
    this.type = type;
    this.roles = roles.clone();
    this.firstBattle = type === TYPE_FIRST;
    this.moveCouldEndGame = type === TYPE_ENDGAME && !this.cm.deckSize(); // two players: not while there are cards to draw
    this.phase = PHASE_FIRST_ATTACK;
    this.previousPhase = PHASE_FIRST_ATTACK;
    this.currAttacks = 0;
    this.defenseStarted = false;
    this.ok = { [ATTACKER]: false, [CO_ATTACKER]: false };
    this.done = false;
    this.leaving = 0; // set while playerLeft moves the roles
    if (this.firstBattle) {
      this.maxAttacks = 5;
    } else {
      const defenderCards = this.cm.handSize(this.currentDefender());
      this.maxAttacks = defenderCards < 6 ? defenderCards : 6;
    }
    this.firstAttackerId = 0;
    for (const id of this.cm.players) if (this.roles.get(id) === ATTACKER) this.firstAttackerId = id;
  }

  clone(cards) {
    const copy = Object.create(Battle.prototype);
    Object.assign(copy, this);
    copy.cm = cards;
    copy.roles = this.roles.clone();
    copy.ok = { ...this.ok };
    return copy;
  }

  currentDefender() {
    let id = -1;
    this.roles.ids.forEach((other, i) => { if (this.roles.roles[i] === DEFENDER) id = other; });
    return id;
  }

  currentAttacker() {
    let id = 0;
    this.roles.ids.forEach((other, i) => { if (this.roles.roles[i] === ATTACKER) id = other; });
    return id;
  }

  // who draws first after the battle
  firstAttacker() {
    if (this.firstAttackerId !== 0 && this.roles.has(this.firstAttackerId)) return this.firstAttackerId;
    return this.currentAttacker();
  }

  nextInOrderIndex(i) {
    let next = this.roles.nextIndex(i);
    let guard = 0;
    while (this.roles.roles[next] === FINISHED) {
      next = this.roles.nextIndex(next);
      if (++guard > this.roles.size) break;
    }
    return next;
  }

  nextInOrder(id) { return this.roles.ids[this.nextInOrderIndex(this.roles.index(id))]; }

  attackedWithMaxCards() { return this.currAttacks === this.maxAttacks; }
  fitsMaxAttacks(count) { return this.currAttacks + count <= this.maxAttacks; }

  topSlotsClear() { return this.cm.middle.every(([, d]) => d === EMPTY); }

  passOnRankMatch(rank) { return this.cm.middle.every(([a]) => a === EMPTY || rankOf(a) === rank); }

  successfulDefend() { return this.cm.middle.every(([a, d]) => a === EMPTY || d !== EMPTY); }

  nextDefenderCanTake(attacks, defender) {
    const next = this.nextInOrder(defender);
    if (next === defender) return false;
    return this.cm.handSize(next) >= attacks;
  }

  isValidMove(card, id, slot) {
    const defenderCards = this.cm.handSize(this.currentDefender());
    if (!this.cm.hand(id).includes(card)) return false;
    const role = this.roles.ref(id);
    if (role === DEFENDER) {
      const [first, second] = this.cm.middle[slot % 6];
      if (first === EMPTY) {
        if (this.defenseStarted) return false;
        return this.cm.middle.some(([a]) => a !== EMPTY && rankOf(a) === rankOf(card));
      }
      if (second !== EMPTY) return false;
      return this.cm.beats(first, card);
    }
    if (role === ATTACKER || role === CO_ATTACKER) {
      if (this.currAttacks === this.maxAttacks || defenderCards === 0) return false;
      if (this.currAttacks === 0) return role === ATTACKER;
      if (this.currAttacks < this.maxAttacks) return this.cm.rankOnTable(rankOf(card));
    }
    return false;
  }

  attack(id, card) {
    this.cm.attackCard(card, id);
    if (this.cm.handSize(id) === 0 && this.moveCouldEndGame) this.roles.set(id, FINISHED);
    this.currAttacks++;
    this.ok[ATTACKER] = false;
    this.ok[CO_ATTACKER] = false;
    if (!this.cm.deckSize() && this.cm.activePlayers() === 2) {
      for (const other of this.roles.ids) if (this.cm.handSize(other) === 1) this.moveCouldEndGame = true;
    }
  }

  defend(id, card, slot) {
    this.cm.defendCard(card, id, slot);
    if (this.cm.handSize(id) === 0 && this.moveCouldEndGame) this.roles.set(id, FINISHED);
    this.defenseStarted = true;
  }

  // all cards of one play must have a rank that is on the table (before the play)
  ranksOnTable(cards) { return cards.every((card) => this.cm.rankOnTable(rankOf(card))); }

  throwInAfterPickUp(cards, id, slot) {
    if (!this.fitsMaxAttacks(cards.length)) return;
    for (const card of cards) if (!this.isValidMove(card, id, slot)) return;
    for (const card of cards) this.attack(id, card);
    this.phase = PHASE_POST_PICKUP;
    if (this.attackedWithMaxCards()) this.tryPickUp();
  }

  attackerCardEvent(cards, id, slot) {
    if (this.phase === PHASE_POST_PICKUP) { this.throwInAfterPickUp(cards, id, slot); return; }
    if (!this.fitsMaxAttacks(cards.length)) return;
    if (cards.length === 1) {
      if (this.isValidMove(cards[0], id, slot)) {
        this.attack(id, cards[0]);
        this.phase = PHASE_OPEN;
      }
      return;
    }
    if (this.currAttacks > 0) {
      if (!this.ranksOnTable(cards)) return;
    } else if (cards.some((card) => rankOf(card) !== rankOf(cards[0]))) {
      return;
    }
    for (const card of cards) { this.attack(id, card); this.phase = PHASE_OPEN; }
  }

  coAttackerCardEvent(cards, id, slot) {
    if (this.phase === PHASE_POST_PICKUP) { this.throwInAfterPickUp(cards, id, slot); return; }
    if (this.currAttacks === 0) return;
    if (!this.fitsMaxAttacks(cards.length)) return;
    if (cards.length === 1) {
      if (this.isValidMove(cards[0], id, slot)) {
        this.attack(id, cards[0]);
        this.phase = PHASE_OPEN;
      }
      return;
    }
    if (!this.ranksOnTable(cards)) return;
    for (const card of cards) { this.attack(id, card); this.phase = PHASE_OPEN; }
  }

  defenderCardEvent(cards, id, slot) {
    if (this.phase !== PHASE_OPEN) return;
    if (this.previousPhase === PHASE_POST_PICKUP) return;

    if (this.cm.slot(slot % 6) !== EMPTY) {
      if (cards.length > 1) return;
      if (this.isValidMove(cards[0], id, slot)) {
        this.defend(id, cards[0], slot);
        if (this.successfulDefend()) this.phase = PHASE_DEFENDED;
      }
      return;
    }

    // the slot is empty: pass the attack on
    if (cards.some((card) => rankOf(card) !== rankOf(cards[0]))) return;
    if (!this.topSlotsClear()) return;
    if (!this.passOnRankMatch(rankOf(cards[0]))) return;
    if (this.firstBattle) return;
    if (!this.nextDefenderCanTake(this.currAttacks + cards.length, id)) return;
    this.passOn(cards, id, slot);
    this.phase = PHASE_OPEN;
  }

  passOn(cards, id, slot) {
    if (this.currAttacks + cards.length > 6) return false;
    for (const card of cards) if (!this.isValidMove(card, id, slot)) return false;
    this.movePlayerRoles();
    for (const card of cards) this.attack(id, card);
    const role = this.roles.get(id);
    return this.cm.middle.some(([a]) => a === cards[0]) && (role === ATTACKER || role === FINISHED);
  }

  handleCardEvent(cards, id, slot) {
    if (!cards.length || !this.roles.has(id)) return;
    const role = this.roles.get(id);
    if (role === ATTACKER) this.attackerCardEvent(cards, id, slot);
    else if (role === CO_ATTACKER) this.coAttackerCardEvent(cards, id, slot);
    else if (role === DEFENDER) this.defenderCardEvent(cards, id, slot);
    this.autoDoneForEmptyHands();
  }

  // the end of a round: the cards on the table are discarded, everybody draws, the roles move
  endRound() {
    this.cm.clearMiddle();
    this.cm.distributeNewCards(this.firstAttacker(), this.roles);
    this.movePlayerRoles();
    this.currAttacks = 0;
    this.ok[ATTACKER] = false;
    this.ok[CO_ATTACKER] = false;
    this.phase = PHASE_FIRST_ATTACK;
    this.done = true;
  }

  // in the first round of a two player game there is no co-attacker
  attackersDone() { return this.ok[ATTACKER] && (this.ok[CO_ATTACKER] || this.roles.size === 2); }

  tryPickUp() {
    const enough = this.type === TYPE_ENDGAME
      ? this.ok[ATTACKER] || this.attackedWithMaxCards()
      : this.attackersDone() || this.attackedWithMaxCards();
    if (!enough) return;
    this.cm.pickUp(this.currentDefender());
    this.cm.clearMiddle();
    this.cm.distributeNewCards(this.firstAttacker(), this.roles);
    this.movePlayerRoles();
    this.movePlayerRoles(); // the defender loses the right to attack
    this.currAttacks = 0;
    this.ok[ATTACKER] = false;
    this.ok[CO_ATTACKER] = false;
    this.phase = PHASE_FIRST_ATTACK;
    this.firstBattle = false;
    this.done = true;
  }

  autoDoneForEmptyHands() {
    if (this.phase !== PHASE_POST_PICKUP && this.phase !== PHASE_DEFENDED) return;
    const emptyHanded = [];
    this.roles.ids.forEach((id, i) => {
      const role = this.roles.roles[i];
      if (role !== ATTACKER && role !== CO_ATTACKER) return;
      if (this.ok[role]) return;
      if (this.cm.handSize(id) === 0) emptyHanded.push(id);
    });
    for (const id of emptyHanded) {
      if (this.done) return;
      this.doneEvent(id);
    }

    // everything is beaten and nothing can be added (the defender has no cards left or the table is at
    // the limit): the round ends without Done. Not in recordings before version 3 (see CardManager).
    if (this.done || this.phase !== PHASE_DEFENDED || this.cm.rules < 3) return;
    const d = this.roles.roles.indexOf(DEFENDER);
    if (d >= 0 && this.cm.handSize(this.roles.ids[d]) > 0 && this.currAttacks < this.maxAttacks) return;
    const attackers = this.roles.ids.filter((id, i) => {
      const role = this.roles.roles[i];
      return (role === ATTACKER || role === CO_ATTACKER) && !this.ok[role];
    });
    for (const id of attackers) {
      if (this.done) return;
      this.doneEvent(id);
    }
  }

  doneEvent(id) {
    const role = this.roles.get(id);
    if (role !== ATTACKER && role !== CO_ATTACKER) return;
    // from version 3 on Done only counts when the app shows the button (see CardManager)
    if (this.cm.rules >= 3 && this.phase !== PHASE_DEFENDED && this.phase !== PHASE_POST_PICKUP) return;
    this.ok[role] = true;
    if (this.type === TYPE_NORMAL || this.type === TYPE_FIRST) {
      if (this.phase === PHASE_DEFENDED) {
        if (this.attackersDone()) this.endRound();
        return;
      }
      if (this.phase === PHASE_POST_PICKUP) this.tryPickUp();
      return;
    }
    // endgame: only the attacker has to press Done
    if (this.phase === PHASE_DEFENDED) {
      if (this.ok[ATTACKER]) { this.endRound(); this.firstBattle = false; }
    } else if (this.phase === PHASE_POST_PICKUP) {
      this.tryPickUp();
    }
  }

  reflectCard(id) {
    if (this.roles.get(id) !== DEFENDER) return undefined;
    if (this.phase !== PHASE_OPEN) return undefined;
    if (this.firstBattle) return undefined;
    if (!this.topSlotsClear()) return undefined;
    if (!this.nextDefenderCanTake(this.currAttacks, id)) return undefined;
    return this.cm.hand(id).find((card) => suitOf(card) === this.cm.trump && this.passOnRankMatch(rankOf(card)));
  }

  reflectEvent(id) {
    if (this.reflectCard(id) === undefined) return;
    this.movePlayerRoles();
  }

  pickupEvent(id) {
    if (this.roles.get(id) !== DEFENDER || this.phase !== PHASE_OPEN) return;
    this.phase = PHASE_POST_PICKUP;
    this.previousPhase = PHASE_POST_PICKUP;
    this.tryPickUp();
  }

  handleActionEvent(id, action) {
    if (action === 'pass_on') this.reflectEvent(id);
    else if (action === 'ok') this.doneEvent(id);
    else if (action === 'pick_up') this.pickupEvent(id);
    this.autoDoneForEmptyHands();
  }

  // players without cards leave the rotation; the roles are fixed up around them
  removeFinishedPlayers() {
    const r = this.roles;
    // somebody left while there are cards to draw: only they are out
    const onlyLeaving = this.leaving && this.cm.deckSize() > 0 && this.cm.rules >= 4;
    const f = r.ids.findIndex((id) => this.cm.handSize(id) === 0 && (!onlyLeaving || id === this.leaving));
    if (f < 0) {
      if (r.size === 3 || r.size === 2) {
        let i = r.roles.indexOf(ATTACKER);
        if (i < 0) return;
        i = this.nextInOrderIndex(i);
        r.roles[i] = DEFENDER;
        if (r.size === 3) r.roles[this.nextInOrderIndex(i)] = CO_ATTACKER;
      }
      return;
    }
    const role = r.roles[f];
    if (role === ATTACKER) {
      r.roles[r.prevIndex(f)] = ATTACKER;
      r.eraseAt(f);
      this.removeFinishedPlayers();
    } else if (role === DEFENDER) {
      const prev = r.prevIndex(f);
      const prePrev = r.prevIndex(prev);
      r.roles[prePrev] = r.roles[prev];
      r.roles[prev] = r.roles[f]; // not DEFENDER: with two players prePrev is f itself (as on the server)
      r.eraseAt(f);
      this.movePlayerRoles();
    } else if (role === CO_ATTACKER) {
      const next = r.nextIndex(f);
      if (r.roles[next] === ATTACKER) {
        r.eraseAt(f);
        this.removeFinishedPlayers();
        return;
      }
      r.roles[next] = CO_ATTACKER;
      r.eraseAt(f);
    } else {
      r.eraseAt(f);
    }
    this.removeFinishedPlayers();
  }

  movePlayerRoles() {
    if (this.phase !== PHASE_OPEN) this.removeFinishedPlayers();
    const r = this.roles;
    if (r.size === 3) {
      const a = r.roles.indexOf(ATTACKER);
      const d = r.roles.indexOf(DEFENDER);
      const c = r.roles.indexOf(CO_ATTACKER);
      if (a < 0 || d < 0 || c < 0) return;
      r.roles[a] = CO_ATTACKER;
      r.roles[c] = DEFENDER;
      r.roles[d] = ATTACKER;
      // the new defender's cards limit the attack (before version 2: the old defender's, see CardManager)
      this.maxAttacks = Math.min(this.cm.handSize(r.ids[this.cm.rules < 2 ? d : c]), 6);
      return;
    }
    if (r.size) {
      const last = r.roles[r.size - 1];
      for (let i = r.size - 1; i > 0; i--) r.roles[i] = r.roles[i - 1];
      r.roles[0] = last;
    }
    const d = r.roles.indexOf(DEFENDER);
    if (d >= 0) this.maxAttacks = Math.min(this.cm.handSize(r.ids[d]), 6);
    if (this.phase === PHASE_OPEN) this.removeFinishedPlayers();
  }

  playerLeft(id) {
    const wasDefender = this.roles.get(id) === DEFENDER;
    this.leaving = id;
    this.removeFinishedPlayers();
    this.leaving = 0;
    if (this.roles.size === 2 && this.type !== TYPE_ENDGAME) {
      this.type = TYPE_ENDGAME;
      this.firstBattle = false;
      this.moveCouldEndGame = !this.cm.deckSize();
    }
    this.ok[ATTACKER] = false;
    this.ok[CO_ATTACKER] = false;
    if (wasDefender && this.currAttacks > 0) {
      this.cm.clearMiddle();
      this.cm.distributeNewCards(this.firstAttacker(), this.roles);
      this.currAttacks = 0;
      this.defenseStarted = false;
      this.phase = PHASE_FIRST_ATTACK;
      this.done = true;
    }
  }
}

/////////////////////////
// Game
/////////////////////////

export class Game {
  constructor() {
    this.cm = new CardManager();
    this.roles = new RoleMap(); // the roles between two battles
    this.battle = null;
  }

  /**
   * A new game with a random deal, like the server's Game constructor.
   * @param players the ClientIDs; @param random () => [0, 1) ; @param firstAttacker optional (a rematch)
   * @param deckCards 52 or 36
   */
  static deal(players, random = Math.random, firstAttacker = 0, deckCards = 52) {
    const game = new Game();
    const cm = game.cm;
    cm.players = [...players].sort((a, b) => a - b);
    cm.deckCards = deckCards;
    const deck = cardsOf(deckCards);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    for (const id of cm.players) cm.hands.set(id, deck.splice(0, 6));
    cm.deck = deck;
    cm.trumpCard = deck[deck.length - 1];
    cm.trump = suitOf(cm.trumpCard);

    let lowest = RANKS - 1;
    let starter = 0;
    for (const id of cm.players) {
      for (const card of cm.hand(id)) {
        if (suitOf(card) === cm.trump && rankOf(card) <= lowest) { lowest = rankOf(card); starter = id; }
      }
    }
    if (firstAttacker && cm.players.includes(firstAttacker)) starter = firstAttacker;
    if (!starter) starter = cm.players[Math.floor(random() * cm.players.length)];
    game.startRoles(starter);
    return game;
  }

  /**
   * Two players at the end of a game (the deck is empty), for the puzzles (puzzles-engine.js).
   * hands: { [id]: cards }; attacker: the id that attacks next. The first card played starts an
   * endgame battle (createBattle), like on the server once only two players hold cards.
   */
  static endgame(hands, trumpSuit, attacker) {
    const game = new Game();
    const cm = game.cm;
    cm.players = Object.keys(hands).map(Number).sort((a, b) => a - b);
    for (const id of cm.players) cm.hands.set(id, [...hands[id]]);
    cm.trump = trumpSuit;
    cm.trumpCard = UNKNOWN; // drawn long ago: never used without a deck
    game.roles = new RoleMap(cm.players.map((id) => [id, id === attacker ? ATTACKER : DEFENDER]));
    return game;
  }

  /**
   * The game of a recording at its first step (the deal). The deck is UNKNOWN except the trump card.
   */
  static fromReplay(replay) {
    const start = replay.steps[0];
    const game = new Game();
    const cm = game.cm;
    cm.players = Object.keys(start.hands).map(Number).sort((a, b) => a - b);
    for (const id of cm.players) cm.hands.set(id, [...start.hands[id]]);
    cm.deck = Array(start.deck).fill(UNKNOWN);
    if (cm.deck.length) cm.deck[cm.deck.length - 1] = replay.trump_card;
    cm.trumpCard = replay.trump_card;
    cm.trump = replay.trump_suit;
    cm.rules = Number.isInteger(replay.version) ? replay.version : 1;
    cm.deckCards = replay.deck === 36 ? 36 : 52; // recordings from before the 36 cards do not say it
    game.roles = RoleMap.from(start.roles);
    game.battle = new Battle(TYPE_FIRST, game.roles, cm);
    return game;
  }

  /**
   * The game after every step of a recording: [{ game, seen, shown }], one entry per step.
   * seen: every card that was in a hand or on the table up to then (the rest is in the deck or was
   * never drawn). shown: { [id]: Set } the cards in each hand that every player knows about (picked
   * up from the table, the trump card drawn last, a trump shown to reflect).
   * After a step in which cards were drawn from the deck also: undrawn, the game right after the
   * move with the drawn cards still UNKNOWN, and seenBeforeDraw (for the luck of the draw).
   * The deck stays UNKNOWN (except the trump card); see determinize(). Throws if the recording
   * does not match the engine (tools/check-replays.mjs says where).
   */
  static replayStates(replay) {
    const game = Game.fromReplay(replay);
    const seen = new Set();
    const remember = (step) => {
      for (const hand of Object.values(step.hands)) for (const card of hand) seen.add(card);
      for (const card of step.middle) if (card !== EMPTY) seen.add(card);
    };
    remember(replay.steps[0]);
    const shown = new Map(game.cm.players.map((id) => [id, new Set()]));
    const copyShown = () => new Map([...shown].map(([id, cards]) => [id, new Set(cards)]));
    const states = [{ game: game.clone(), seen: new Set(seen), shown: copyShown() }];
    for (let i = 1; i < replay.steps.length; i++) {
      const step = replay.steps[i];
      const table = new Set(game.cm.middle.flat().filter((card) => card !== EMPTY));
      const reflected = step.move.type === 'pass_on' ? game.battle?.reflectCard(step.by) : undefined;
      game.apply(step.by, step.move);
      const drew = game.cm.players.some((id) => game.cm.hand(id).includes(UNKNOWN));
      const undrawn = drew ? game.clone() : null;
      const seenBeforeDraw = drew ? new Set(seen) : null;
      const error = revealDraws(game, step);
      if (error) throw new Error(`step ${i}: ${error}`);
      // a pass on with several cards: the server's order of the cards on the table can differ
      game.cm.middle = Array.from({ length: 6 }, (_, s) => [step.middle[s], step.middle[s + 6]]);
      remember(step);
      for (const id of game.cm.players) {
        const hand = game.cm.hand(id);
        const known = shown.get(id);
        for (const card of known) if (!hand.includes(card)) known.delete(card); // played
        for (const card of hand) if (table.has(card) || card === game.cm.trumpCard) known.add(card);
      }
      if (reflected !== undefined) shown.get(step.by).add(reflected);
      const state = { game: game.clone(), seen: new Set(seen), shown: copyShown() };
      if (undrawn) { state.undrawn = undrawn; state.seenBeforeDraw = seenBeforeDraw; }
      states.push(state);
    }
    return states;
  }

  /** The cards of this game's deck nobody has seen yet (without the trump card). */
  unseenCards(seen) {
    const unseen = [];
    const lowest = lowestRank(this.cm.deckCards);
    for (let card = 0; card < 4 * RANKS; card++) {
      if (rankOf(card) >= lowest && !seen.has(card) && card !== this.cm.trumpCard) unseen.push(card);
    }
    return unseen;
  }

  /** Fills the UNKNOWN cards of the hands (drawn, not revealed yet) and the deck with the cards nobody has seen, in a random order. */
  determinize(seen, random) {
    const unseen = this.unseenCards(seen);
    for (let i = unseen.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [unseen[i], unseen[j]] = [unseen[j], unseen[i]];
    }
    for (const hand of this.cm.hands.values()) {
      for (let i = 0; i < hand.length; i++) if (hand[i] === UNKNOWN) hand[i] = unseen.pop() ?? UNKNOWN;
    }
    const deck = this.cm.deck;
    for (let i = 0; i < deck.length; i++) if (deck[i] === UNKNOWN) deck[i] = unseen.pop() ?? UNKNOWN;
  }

  /**
   * Like determinize(), as seen by `viewer`: they know their own hand and the `shown` cards of the
   * others (see replayStates), nothing else. The other cards of the other hands and the deck are
   * shuffled together and dealt back, every hand keeps its size.
   */
  determinizeFor(viewer, seen, shown, random) {
    const pool = this.unseenCards(seen);
    const hidden = []; // [hand, index] of every card the viewer does not know
    for (const id of this.cm.players) {
      if (id === viewer) continue;
      const known = shown.get(id);
      const hand = this.cm.hand(id);
      hand.forEach((card, i) => {
        if (known?.has(card)) return;
        pool.push(card);
        hidden.push([hand, i]);
      });
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    for (const [hand, i] of hidden) hand[i] = pool.pop();
    const deck = this.cm.deck;
    for (let i = 0; i < deck.length; i++) if (deck[i] === UNKNOWN) deck[i] = pool.pop() ?? UNKNOWN;
  }

  /** A cheap summary of the state: changes whenever a move changes something. */
  fingerprint() {
    const b = this.battle;
    let text = `${this.cm.deck.length}|${this.cm.middle.join()}|`;
    for (const id of this.cm.players) text += `${this.cm.handSize(id)},`;
    const roles = this.currentRoles();
    text += `|${roles.ids.join()}|${roles.roles.join()}`;
    if (b) text += `|${b.phase}|${b.ok[ATTACKER] ? 1 : 0}${b.ok[CO_ATTACKER] ? 1 : 0}`;
    return text;
  }

  startRoles(starter) {
    const ids = this.cm.players;
    const at = ids.indexOf(starter);
    const defender = ids[(at + 1) % ids.length];
    const second = ids[(at + 2) % ids.length];
    this.roles = new RoleMap(ids.map((id) => [id,
      id === starter ? ATTACKER : id === defender ? DEFENDER : id === second ? CO_ATTACKER : IDLE]));
    this.battle = new Battle(TYPE_FIRST, this.roles, this.cm);
  }

  clone() {
    const copy = new Game();
    copy.cm = this.cm.clone();
    copy.roles = this.roles.clone();
    copy.battle = this.battle ? this.battle.clone(copy.cm) : null;
    return copy;
  }

  createBattle() {
    const type = this.cm.activePlayers() === 2 ? TYPE_ENDGAME : TYPE_NORMAL;
    this.battle = new Battle(type, this.roles, this.cm);
  }

  closeBattleIfDone() {
    if (this.battle && this.battle.done) {
      this.roles = this.battle.roles.clone();
      this.battle = null;
    }
  }

  /** A card play (PlayCardEvent). Cards that are not all in the hand are refused, like Room does. */
  play(id, cards, slot) {
    if (!this.cm.players.includes(id) || !cards.length) return;
    const unique = [...new Set(cards)];
    if (!this.cm.hasCards(id, unique)) return;
    if (!this.battle) this.createBattle();
    this.battle.handleCardEvent(unique, id, slot);
    this.closeBattleIfDone();
  }

  /** 'ok' (Done), 'pick_up' or 'pass_on' (reflect with a trump). */
  action(id, action) {
    if (!this.cm.players.includes(id) || !this.battle) return;
    this.battle.handleActionEvent(id, action);
    this.closeBattleIfDone();
  }

  /** A player left the game: the hand is emptied and the roles move around them. */
  leave(id) {
    const hand = this.cm.hands.get(id);
    if (hand) hand.length = 0;
    if (!this.battle) this.createBattle();
    this.battle.playerLeft(id);
    this.closeBattleIfDone();
  }

  /** undefined while the game runs, else the durak (0: a draw) */
  result() {
    if (this.cm.deckSize() > 0) return undefined;
    const holding = this.cm.players.filter((id) => this.cm.handSize(id) > 0);
    if (holding.length > 1) return undefined;
    return holding.length ? holding[0] : 0;
  }

  currentRoles() { return this.battle ? this.battle.roles : this.roles; }

  /** The same fields as a step of a recording (Server/src/replay.cpp). */
  snapshot() {
    const hands = {};
    for (const id of this.cm.players) hands[id] = [...this.cm.hand(id)];
    const middle = Array(12).fill(EMPTY);
    this.cm.middle.forEach(([a, d], i) => { middle[i] = a; middle[i + 6] = d; });
    const roles = this.currentRoles();
    const done = [];
    if (this.battle) {
      roles.ids.forEach((id, i) => {
        const role = roles.roles[i];
        if ((role === ATTACKER || role === CO_ATTACKER) && this.battle.ok[role]) done.push(id);
      });
    }
    return {
      hands,
      middle,
      deck: this.cm.deckSize(),
      roles: roles.toObject(),
      picked_up: !!this.battle && this.battle.phase === PHASE_POST_PICKUP,
      done,
    };
  }

  /** A short key of everything that is visible on the table; equal keys = the move changed nothing. */
  key() {
    const s = this.snapshot();
    return JSON.stringify([s.hands, s.middle, s.deck, s.roles, s.picked_up, s.done]);
  }

  /**
   * The moves of a player that the server would accept (they change something), one card at a time.
   * [{ type: 'play', cards: [card], slot } | { type: 'ok' | 'pick_up' | 'pass_on' }]
   */
  legalMoves(id) {
    const moves = [];
    if (this.result() !== undefined) return moves;
    const before = this.key();
    const changes = (move) => {
      const copy = this.clone();
      copy.apply(id, move);
      return copy.key() !== before;
    };
    const role = this.currentRoles().get(id);
    if (role === undefined || role === IDLE || role === FINISHED) return moves;

    const hand = this.cm.hand(id);
    if (role === DEFENDER) {
      const firstEmpty = this.cm.middle.findIndex(([a]) => a === EMPTY);
      for (const card of new Set(hand)) {
        this.cm.middle.forEach(([a, d], slot) => {
          if (a !== EMPTY && d === EMPTY) {
            const move = { type: 'play', cards: [card], slot };
            if (changes(move)) moves.push(move);
          }
        });
        if (firstEmpty >= 0) {
          const move = { type: 'play', cards: [card], slot: firstEmpty };
          if (changes(move)) moves.push(move);
        }
      }
    } else {
      for (const card of new Set(hand)) {
        const move = { type: 'play', cards: [card], slot: 0 };
        if (changes(move)) moves.push(move);
      }
    }
    for (const type of ['ok', 'pick_up', 'pass_on']) {
      const move = { type };
      if (changes(move)) moves.push(move);
    }
    return moves;
  }

  /** Applies a move as it is stored in a recording. */
  apply(id, move) {
    if (move.type === 'play') this.play(id, move.cards, move.slot);
    else if (move.type === 'ok' || move.type === 'pick_up' || move.type === 'pass_on') this.action(id, move.type);
    else if (move.type === 'leave') this.leave(id);
    // 'deal' and 'forfeit' change nothing on the table
  }
}

/**
 * After a move of a recording, the engine holds UNKNOWN cards where players drew from the deck:
 * they are taken from the recorded hands. Returns an error text if the hands do not fit, else ''.
 */
export function revealDraws(game, step) {
  for (const id of game.cm.players) {
    const mine = game.cm.hand(id);
    const theirs = step.hands[id] ?? [];
    if (mine.length !== theirs.length) return `player ${id} has ${mine.length} cards, recorded ${theirs.length}`;
    const left = [...theirs];
    for (const card of mine) {
      if (card === UNKNOWN) continue;
      const at = left.indexOf(card);
      if (at < 0) return `player ${id} holds ${card}, the recording does not`;
      left.splice(at, 1);
    }
    game.cm.hands.set(id, [...theirs]); // the recorded order (draws are appended in deck order)
  }
  return '';
}
