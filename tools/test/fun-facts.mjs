#!/usr/bin/env node
// The fun facts at the end of a game (web/js/fun-facts.js): every fact appears just past its threshold
// and not just below it, the wording for "You", at most three facts, one per player first, and the test
// recording (fixtures/replay.json) gives a short list of sentences. Small made-up recordings, no browser.
//
//   node tools/test/fun-facts.mjs

import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as F from '../../web/js/fun-facts.js';
import { recordsOfGame } from '../../web/js/records-tab.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const NAMES = { 1: 'Luffy', 2: 'Zoro', 3: 'Nami' };
const nameOf = (id) => NAMES[id];
const HEARTS = 3; // the trump suit of the made-up games
const card = (suit, rank) => suit * 13 + rank;
const EMPTY_TABLE = Array(12).fill(-1);

// a made-up recording: every player holds a club and three trumps (no trump fact) unless `hands` says
// otherwise; extra steps after the deal
function game({ durak = 3, steps = [], hands = {} } = {}) {
  const deal = {
    1: [card(0, 0), card(HEARTS, 0), card(HEARTS, 1), card(HEARTS, 2)],
    2: [card(0, 1), card(HEARTS, 3), card(HEARTS, 4), card(HEARTS, 5)],
    3: [card(0, 2), card(HEARTS, 6), card(HEARTS, 7), card(HEARTS, 8)],
    ...hands,
  };
  const step = (s) => ({
    by: 0, move: { type: 'deal' }, hands: deal, middle: EMPTY_TABLE, deck: 0, roles: { 1: 0, 2: 1, 3: 3 }, picked_up: false, done: [], ...s,
  });
  return {
    id: '0'.repeat(32), players: [1, 2, 3].map((id) => ({ id, name: NAMES[id] })), trump_card: card(HEARTS, 0), trump_suit: HEARTS, durak,
    steps: [step({}), ...steps.map(step)],
  };
}
const reflect = (by) => ({ by, move: { type: 'pass_on' } });
const pickUp = (by) => ({ by, move: { type: 'pick_up' } });
const table = (n) => [...Array(n).fill(card(1, 5)), ...Array(12 - n).fill(-1)];
const trumpsInHand = (n) => Array.from({ length: n }, (_, i) => card(HEARTS, i));

const problems = [];
let checks = 0;
function expectFact(what, facts, pattern) {
  checks++;
  if (!facts.some((f) => pattern.test(f.text))) problems.push(`${what}: expected a fact like ${pattern}, got ${JSON.stringify(facts.map((f) => f.text))}`);
}
function expectNoFact(what, facts, pattern) {
  checks++;
  const found = facts.find((f) => pattern.test(f.text));
  if (found) problems.push(`${what}: did not expect "${found.text}"`);
}

// the deal: a good hand and still the Durak, a bad hand and still out
expectFact('lucky deal, still the Durak', F.factsOf(game(), { nameOf, dealLuck: { 3: F.LUCKY_DURAK } }), /^Nami was dealt a \+10 hand and still became the Durak\.$/);
expectNoFact('a deal just below the threshold', F.factsOf(game(), { nameOf, dealLuck: { 3: F.LUCKY_DURAK - 1 } }), /dealt/);
expectFact('unlucky deal, still out', F.factsOf(game(), { nameOf, dealLuck: { 1: -F.UNLUCKY_OUT } }), /^Luffy was dealt a −15 hand and still got out\.$/);
expectNoFact('a lucky deal of a winner is no surprise', F.factsOf(game(), { nameOf, dealLuck: { 1: 30 } }), /dealt/);
expectFact('"You" with the right verb', F.factsOf(game(), { nameOf, me: 3, dealLuck: { 3: 12 } }), /^You were dealt a \+12 hand and still became the Durak\.$/);

// counts: reflects and pick-ups (only the one player with the most), the biggest pick-up, the most cards
expectFact('most reflects', F.factsOf(game({ steps: Array(F.REFLECTS).fill(reflect(2)) }), { nameOf }), /^Zoro reflected 3 times\.$/);
expectNoFact('reflects below the threshold', F.factsOf(game({ steps: Array(F.REFLECTS - 1).fill(reflect(2)) }), { nameOf }), /reflected/);
expectNoFact('reflects tied', F.factsOf(game({ steps: [...Array(3).fill(reflect(2)), ...Array(3).fill(reflect(1))] }), { nameOf }), /reflected/);
expectFact('most pick-ups', F.factsOf(game({ steps: Array(F.PICK_UPS).fill(pickUp(2)) }), { nameOf }), /^Zoro picked up 4 times\.$/);
expectFact('biggest pick-up (cards thrown in after it count)', F.factsOf(game({
  steps: [{ ...pickUp(2), middle: table(5) }, { by: 1, move: { type: 'play', cards: [], slot: 3 }, middle: table(F.BIG_PICK_UP) }, { by: 1, move: { type: 'ok' } }],
}), { nameOf }), /^Zoro picked up 8 cards at once\.$/);
expectNoFact('a small pick-up', F.factsOf(game({ steps: [{ ...pickUp(2), middle: table(F.BIG_PICK_UP - 1) }] }), { nameOf }), /cards at once/);
expectFact('most cards at once', F.factsOf(game({ hands: { 1: Array(F.MANY_CARDS).fill(card(0, 3)) } }), { nameOf }), /^Luffy held 12 cards at one point\.$/);

// trumps: the most, none (still out / the Durak), one
expectFact('most trumps', F.factsOf(game({ hands: { 1: trumpsInHand(F.MANY_TRUMPS) } }), { nameOf }), new RegExp(`^Luffy held ${F.MANY_TRUMPS} of the 13 trumps during the game\\.$`));
const with36 = (n) => F.factsOf({ ...game({ hands: { 1: trumpsInHand(9).slice(-n) } }), deck: 36 }, { nameOf });
expectFact('most trumps of 36 cards', with36(F.MANY_TRUMPS_36), new RegExp(`^Luffy held ${F.MANY_TRUMPS_36} of the 9 trumps during the game\\.$`));
expectNoFact('trumps of 36 cards below the threshold', with36(F.MANY_TRUMPS_36 - 1), /of the 9 trumps/);
expectNoFact('trumps below the threshold', F.factsOf(game({ hands: { 1: trumpsInHand(F.MANY_TRUMPS - 1) } }), { nameOf }), /of the 13 trumps/);
const noTrumps = F.factsOf(game({ hands: { 1: [card(0, 0)] } }), { nameOf });
expectFact('no trump and still out', noTrumps, /^Luffy never held a single trump and still got out\.$/);
expectFact('only one trump', F.factsOf(game({ hands: { 1: trumpsInHand(1) } }), { nameOf }), /^Luffy held only one trump all game\.$/);
expectNoFact('trumps for everyone', F.factsOf(game(), { nameOf }), /trump/);

// streaks in the room
expectFact('games without losing', F.factsOf(game(), { nameOf, streaks: { 1: F.STREAK } }), /^Luffy hasn't lost in 3 games\.$/);
expectFact('"You" in a streak', F.factsOf(game(), { nameOf, me: 1, streaks: { 1: 4 } }), /^You haven't lost in 4 games\.$/);
expectFact('the Durak again and again', F.factsOf(game(), { nameOf, streaks: { 3: -F.STREAK } }), /^Nami is the Durak for the 3rd time in a row\.$/);
expectNoFact('a short streak', F.factsOf(game(), { nameOf, streaks: { 1: F.STREAK - 1, 3: -(F.STREAK - 1) } }), /lost in|in a row/);

// at most three, one per player first
const busy = F.factsOf(game({ steps: [...Array(6).fill(reflect(2)), ...Array(6).fill(pickUp(2))], hands: { 1: trumpsInHand(9) } }),
  { nameOf, dealLuck: { 3: 20 }, streaks: { 1: 5, 2: 6 } });
checks++;
if (busy.length !== F.MAX_FACTS) problems.push(`a busy game: expected ${F.MAX_FACTS} facts, got ${busy.length}`);
checks++;
if (new Set(busy.map((f) => f.player)).size !== busy.length) problems.push(`a busy game: two facts about one player while others had facts too: ${JSON.stringify(busy.map((f) => f.text))}`);

// the records a game set (records-tab.js): only its own, new or tied, several holders of one game together
const holder = (name, replay) => ({ name, replay, step: 0, date: '2026-12-01' });
const RECORDS_JSON = { records: [
  { id: 'most_cards', value: 19, holders: [holder('Luffy', 'a')] },
  { id: 'pick_ups', value: 1, holders: [holder('Zoro', 'b'), holder('Luffy', 'a')] },
  { id: 'endgame', value: 30, holders: [holder('Luffy', 'a'), holder('Nami', 'a')] },
  { id: 'reflects', value: 5, holders: [holder('Zoro', 'b')] },
  { id: 'from_a_newer_server', value: 5, holders: [holder('Luffy', 'a')] },
] };
const expectSame = (what, got, wanted) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(wanted)) problems.push(`${what}: expected ${JSON.stringify(wanted)}, got ${JSON.stringify(got)}`);
};
expectSame('the records of a game', recordsOfGame(RECORDS_JSON, 'a'), [
  { title: 'Biggest hand', value: '19 cards', names: ['Luffy'], tied: false },
  { title: 'Most pick-ups', value: '1 pick-up', names: ['Luffy'], tied: true },
  { title: 'Longest endgame', value: '30 moves', names: ['Luffy', 'Nami'], tied: false },
]);
expectSame('a game without records', recordsOfGame(RECORDS_JSON, 'c'), []);
expectSame('no records file', recordsOfGame(null, 'a'), []);

// the test recording: a few plain sentences, never more than three
const fixture = JSON.parse(readFileSync(join(ROOT, 'tools/test/fixtures/replay.json'), 'utf8'));
const real = F.factsOf(fixture, { nameOf: (id) => fixture.players.find((p) => p.id === id)?.name ?? '?' });
checks++;
if (real.length > F.MAX_FACTS || real.some((f) => typeof f.text !== 'string' || !/^[A-Z].*\.$/.test(f.text))) {
  problems.push(`the test recording: ${JSON.stringify(real)}`);
}

if (problems.length) {
  console.log(`fun facts: ${problems.length} of ${checks} checks failed`);
  for (const p of problems) console.log(`  ✗ ${p}`);
  process.exit(1);
}
console.log(`fun facts: ${checks} checks OK (the test recording: ${real.map((f) => f.text).join(' / ') || 'nothing notable'})`);
