// Example bot "Simple Fast 2.0": the rules of thumb of the arena bot "le bot", without its search. Fast
// (a few microseconds a move), so the game analysis can use it for its simulated games.
//
// - Every card in the hand has a weight: its rank, and later in the game more and more how strong it
//   is against the cards still out there. Trumps weigh a lot more.
// - Defending: pass on with a cheap card if possible, else reflect; else beat all open attacks with
//   the cheapest set of cards (a card of a rank the attackers may still have costs a bit extra,
//   because it invites more attacks). Pick up a small cheap attack instead of spending a high trump.
// - Attacking: the lightest cards, several of one rank at once; at the end, cards the defender
//   probably can't beat, and not so many that a defender with few cards gets out.
//
// A card is a number 0..51: suit = Math.floor(card / 13), rank = card % 13 (0 = 2 ... 12 = A).

const suit = (card) => Math.floor(card / 13);
const rank = (card) => card % 13;
const JACK = 9;

export default function decide(view) {
  const legal = view.legalMoves;
  if (legal.length === 1) return legal[0];
  const trump = view.trumpSuit;
  const isTrump = (card) => suit(card) === trump;
  const beats = (attack, card) => (suit(card) === suit(attack) ? rank(card) > rank(attack) : isTrump(card));
  const late = view.deck === 0;
  const find = (type) => legal.find((m) => m.type === type);
  const pickup = find('pick_up');
  const done = find('ok');
  const reflect = find('pass_on');
  const plays = legal.filter((m) => m.type === 'play');

  // what is where: out of the game, in my hand, on the table, known in another hand
  const dead = new Array(52).fill(false);
  const mine = new Array(52).fill(false);
  const onTable = new Array(52).fill(false);
  const owner = new Array(52).fill(-1);
  const tableRanks = new Array(13).fill(0);
  const handRanks = new Array(13).fill(0);
  const gone = new Array(13).fill(0);
  let attacks = 0;
  for (const card of view.discard) dead[card] = true;
  for (const card of view.hand) { mine[card] = true; handRanks[rank(card)]++; }
  for (const p of view.players) for (const card of p.known) owner[card] = p.id;
  for (const s of view.table) {
    if (s.attack !== null) { onTable[s.attack] = true; tableRanks[rank(s.attack)]++; attacks++; }
    if (s.defense !== null) { onTable[s.defense] = true; tableRanks[rank(s.defense)]++; }
  }
  for (let c = 0; c < 52; c++) if (dead[c]) gone[rank(c)]++;
  const live = (c) => !dead[c] && !mine[c] && !onTable[c] && !(view.deck && c === view.trumpCard);

  // the weight of every card in my hand: absolute strength early, strength against the live cards late
  const weight = new Array(52).fill(0);
  const phase = 1 - Math.min(1, view.deck / 22);
  for (const c of view.hand) {
    let higher = 0, lower = 0, others = 0;
    for (let x = 0; x < 52; x++) {
      if (!live(x)) continue;
      if (suit(x) === suit(c)) { if (rank(x) > rank(c)) higher++; else if (rank(x) < rank(c)) lower++; }
      if (rank(x) === rank(c)) others++;
    }
    weight[c] = rank(c) * 0.82 + phase * ((2.2 * lower) / (1 + lower + higher) + 2.5 / (1 + higher));
    if (isTrump(c)) {
      weight[c] += 15 + rank(c) * 0.25;
      weight[c] += phase * (1.2 * gone[rank(c)] + (gone[rank(c)] === 3 ? 3.5 : 0));
      if (higher === 0) weight[c] += 2 * phase;
      if (others > 0) weight[c] += 0.5; // a trump of a live rank can also reflect
    }
  }

  if (late) for (const m of plays) if (m.cards.length === view.hand.length) return m;

  if (view.role === 'defender') {
    // pass on (play a card of the attacked rank on an empty spot) with the lightest card that is no trump
    let pass = null;
    for (const m of plays) {
      if (view.table[m.slot % 6].attack === null && !isTrump(m.cards[0]) && (!pass || weight[m.cards[0]] < weight[pass.cards[0]])) pass = m;
    }
    if (pass) return pass;
    if (reflect) return reflect;

    // the cheapest set of cards that beats every open attack (dynamic programming over the open spots)
    const slots = [];
    for (let i = 0; i < 6; i++) if (view.table[i].attack !== null && view.table[i].defense === null) slots.push(i);
    const k = slots.length;
    const full = (1 << k) - 1;
    const cost = new Array(1 << k).fill(Infinity);
    const first = new Array(1 << k).fill(null);
    const high = new Array(1 << k).fill(0);
    cost[0] = 0;
    const attackerIds = new Set(view.players.filter((p) => p.role === 'attacker' || p.role === 'co-attacker').map((p) => p.id));
    for (const c of view.hand) {
      // a card of a rank not on the table yet invites the attackers to throw in more
      let threat = 0;
      if (!tableRanks[rank(c)] && view.attacksLeft) {
        for (let x = 0; x < 52; x++) {
          if (rank(x) !== rank(c) || !live(x)) continue;
          if (owner[x] < 0) threat += 0.4;
          else if (attackerIds.has(owner[x])) threat += 1.3;
        }
      }
      const price = weight[c] + threat;
      for (let mask = full - 1; mask >= 0; mask--) {
        if (cost[mask] === Infinity) continue;
        for (let j = 0; j < k; j++) {
          if (mask >> j & 1 || !beats(view.table[slots[j]].attack, c)) continue;
          const move = plays.find((m) => m.cards[0] === c && m.slot % 6 === slots[j]);
          if (!move) continue;
          const next = mask | 1 << j;
          if (cost[mask] + price < cost[next]) {
            cost[next] = cost[mask] + price;
            first[next] = mask ? first[mask] : move;
            high[next] = high[mask] + (isTrump(c) && rank(c) >= JACK ? 1 : 0);
          }
        }
      }
    }
    if (cost[full] === Infinity) {
      const anyPass = plays.find((m) => view.table[m.slot % 6].attack === null);
      if (anyPass) return anyPass;
      if (pickup) return pickup;
    } else if (k) {
      // take a small, cheap pile instead of spending a high trump
      if (pickup && view.deck > 8 && attacks <= 2 && high[full] && view.hand.length >= 5) {
        const cheap = view.table.every((s) => s.attack === null || (!isTrump(s.attack) && s.defense === null));
        if (cheap) return pickup;
      }
      return first[full];
    }
    return pickup ?? legal[0];
  }

  // attacking or throwing in
  const defender = view.players.find((p) => p.role === 'defender');
  // the chance that the defender can not beat card c (from the cards we know and the unknown ones)
  const risk = (c) => {
    if (!defender) return 0;
    let candidates = 0, counters = 0, known = 0;
    for (let x = 0; x < 52; x++) {
      if (!live(x)) continue;
      if (owner[x] === defender.id) { known++; if (beats(c, x)) return 0; }
      else if (owner[x] < 0) { candidates++; if (beats(c, x)) counters++; }
    }
    const draws = Math.min(candidates, Math.max(0, defender.cards - known));
    let q = 1;
    for (let i = 0; i < draws; i++) q *= Math.max(0, candidates - counters - i) / (candidates - i);
    return q;
  };

  // every single card, and every group of cards of one rank
  const byCard = new Map();
  for (const m of plays) if (!byCard.has(m.cards[0])) byCard.set(m.cards[0], m);
  const candidates = [...byCard.values()];
  for (let r = 0; r < 13; r++) {
    const group = [...byCard.keys()].filter((c) => rank(c) === r);
    for (let mask = 1; mask < 1 << group.length; mask++) {
      const cards = group.filter((_, j) => mask >> j & 1);
      if (cards.length > 1 && cards.length <= view.attacksLeft) candidates.push({ type: 'play', cards, slot: byCard.get(cards[0]).slot });
    }
  }

  let best = done ?? legal[0];
  let bestScore = done ? 0 : -Infinity;
  for (const m of candidates) {
    if (late && m.cards.length === view.hand.length) return m;
    let score = 0;
    let allowed = true;
    for (const c of m.cards) {
      if (!late && attacks && (isTrump(c) || rank(c) >= JACK)) { allowed = false; break; }
      score += (late ? 13 : 10) - weight[c] * (late ? 0.38 : 1);
      if (late && !view.pickingUp) score += 2 * risk(c);
      if (view.pickingUp && isTrump(c)) score -= late ? 3 : 8;
    }
    if (!allowed) continue;
    if (!attacks) score += 0.8 * (handRanks[rank(m.cards[0])] - 1);
    if (m.cards.length > 1) score += 0.6 * (m.cards.length - 1);
    // don't help a defender with a small hand that can beat it get out
    if (late && defender && !view.pickingUp && m.cards.length >= defender.cards) score -= 3 * (1 - risk(m.cards[0]));
    if (score > bestScore) { bestScore = score; best = m; }
  }
  return best;
}
