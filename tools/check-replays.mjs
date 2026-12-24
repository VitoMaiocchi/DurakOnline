#!/usr/bin/env node
// Checks the rules engine (web/js/engine.js) against recorded games.
//
//   node tools/check-replays.mjs <replay.json or folder> [...]
//
// Every recorded step is played again in the engine and the result is compared with the recording:
// hands, table, deck, roles, picked up, Done. The cards drawn from the deck are unknown to the
// engine; they are taken from the recording (and checked for duplicates). At the end the engine
// has to name the same durak. Exit code 1 if any recording does not match.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Game, EMPTY, revealDraws, cardsOf } from '../web/js/engine.js';

const ROLE = ['attacker', 'defender', 'co-attacker', 'idle', 'finished'];

function files(paths) {
  const out = [];
  for (const path of paths) {
    if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) if (/^[0-9a-f]{32}\.json$/.test(name)) out.push(join(path, name));
    } else {
      out.push(path);
    }
  }
  return out;
}

const sorted = (cards) => [...cards].sort((a, b) => a - b);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const roleText = (roles) => Object.entries(roles).map(([id, r]) => `${id}:${ROLE[r] ?? r}`).join(' ');

function compare(mine, recorded, multiCardPass) {
  const problems = [];
  for (const id of Object.keys(recorded.hands)) {
    if (!same(sorted(mine.hands[id] ?? []), sorted(recorded.hands[id]))) problems.push(`hand of ${id}: engine ${sorted(mine.hands[id] ?? [])} recorded ${sorted(recorded.hands[id])}`);
  }
  if (!same(mine.middle, recorded.middle)) {
    // a pass on with several cards: the server places them in the order of a std::unordered_set
    const tolerated = multiCardPass && same(sorted(mine.middle), sorted(recorded.middle));
    if (!tolerated) problems.push(`table: engine ${mine.middle} recorded ${recorded.middle}`);
  }
  if (mine.deck !== recorded.deck) problems.push(`deck: engine ${mine.deck} recorded ${recorded.deck}`);
  if (!same(mine.roles, Object.fromEntries(Object.entries(recorded.roles).map(([k, v]) => [Number(k), v])))) {
    problems.push(`roles: engine ${roleText(mine.roles)} recorded ${roleText(recorded.roles)}`);
  }
  if (mine.picked_up !== recorded.picked_up) problems.push(`picked up: engine ${mine.picked_up} recorded ${recorded.picked_up}`);
  if (!same(sorted(mine.done), sorted(recorded.done))) problems.push(`done: engine ${mine.done} recorded ${recorded.done}`);
  return problems;
}

// every card exists once: in a hand, on the table, in the deck, or discarded (and then never again)
function checkCards(snapshot, discarded, deck) {
  const seen = new Set();
  const visible = [...Object.values(snapshot.hands).flat(), ...snapshot.middle.filter((c) => c !== EMPTY)];
  for (const card of visible) {
    if (!deck.has(card)) return `card ${card} is not in the deck of ${deck.size} cards`;
    if (seen.has(card)) return `card ${card} is twice on the table`;
    if (discarded.has(card)) return `card ${card} came back after it was discarded`;
    seen.add(card);
  }
  if (visible.length + snapshot.deck + discarded.size > deck.size) return `more than ${deck.size} cards`;
  return '';
}

function checkReplay(replay) {
  const steps = replay.steps;
  if (!Array.isArray(steps) || !steps.length || steps[0].move.type !== 'deal') return ['no deal step'];
  const game = Game.fromReplay(replay);
  const discarded = new Set();
  const deck = new Set(cardsOf(replay.deck ?? 52));
  let previous = steps[0];

  const start = compare(game.snapshot(), steps[0], false);
  if (start.length) return start.map((p) => `step 0 (deal): ${p}`);
  const dealError = checkCards(steps[0], discarded, deck);
  if (dealError) return [`step 0 (deal): ${dealError}`];

  for (let i = 1; i < steps.length; i++) {
    const step = steps[i];
    const where = `step ${i} (${step.by} ${step.move.type}${step.move.cards ? ' ' + step.move.cards.join(',') : ''}${step.move.slot >= 0 ? ' @' + step.move.slot : ''})`;
    const before = game.clone();
    game.apply(step.by, step.move);

    const revealError = revealDraws(game, step);
    if (revealError) return [`${where}: ${revealError}`];

    const role = before.currentRoles().get(step.by);
    const multiCardPass = step.move.type === 'play' && step.move.cards.length > 1 && role === 1;
    const problems = compare(game.snapshot(), step, multiCardPass);
    if (problems.length) {
      return [`${where}: ${problems.join('; ')}`, `  before: roles ${roleText(previous.roles)}, table ${previous.middle}, deck ${previous.deck}`];
    }
    if (multiCardPass && !same(game.snapshot().middle, step.middle)) {
      game.cm.middle = Array.from({ length: 6 }, (_, s) => [step.middle[s], step.middle[s + 6]]);
    }

    // cards that left the game since the last step were discarded
    const now = new Set([...Object.values(step.hands).flat(), ...step.middle.filter((c) => c !== EMPTY)]);
    for (const card of [...Object.values(previous.hands).flat(), ...previous.middle.filter((c) => c !== EMPTY)]) {
      if (!now.has(card)) discarded.add(card);
    }
    const cardError = checkCards(step, discarded, deck);
    if (cardError) return [`${where}: ${cardError}`];
    previous = step;
  }

  const last = steps[steps.length - 1];
  const result = game.result();
  if (last.move.type === 'forfeit') {
    if (replay.durak !== last.by) return [`forfeit by ${last.by}, but the durak is ${replay.durak}`];
  } else if (result !== replay.durak) {
    return [`the engine says the durak is ${result === undefined ? '(game not over)' : result}, recorded ${replay.durak}`];
  }
  return [];
}

const paths = process.argv.slice(2);
if (!paths.length) {
  console.error('usage: node tools/check-replays.mjs <replay.json or folder> [...]');
  process.exit(2);
}
let failed = 0;
let checked = 0;
let steps = 0;
for (const file of files(paths)) {
  let replay;
  try {
    replay = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    console.log(`SKIP ${file}: ${error.message}`);
    continue;
  }
  checked++;
  steps += replay.steps?.length ?? 0;
  let problems;
  try {
    problems = checkReplay(replay);
  } catch (error) {
    problems = [`engine error: ${error.stack}`];
  }
  if (problems.length) {
    failed++;
    console.log(`FAIL ${file} (${replay.players?.length} players)`);
    for (const p of problems) console.log(`  ${p}`);
  }
}
console.log(`${checked - failed}/${checked} recordings match the engine (${steps} steps)`);
process.exit(failed ? 1 : 0);
