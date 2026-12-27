#!/usr/bin/env node
// Protocol contract: the numbers the web client uses must match the C++ enums (tools/test/README.md).
//
//   node tools/test/contract.mjs
//
// Messages, game states, actions and room edits travel as plain numbers, so a value that drifts on
// one side doesn't fail anywhere: the client just does the wrong thing (another screen, another
// action). The rules engine (web/js/engine.js, used by the analysis and the bot arena) also mirrors
// the server's roles, battle phases and battle types.
//
// For every pair below, each client name must have the same number as the matching C++ enum entry.
// C++ entries the client doesn't know are only listed (the server has internal messages, and a new
// server message the client ignores is a missing feature, not a broken game). Exit code 1 on a mismatch.

import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');

const MESSAGE_HPP = 'Networking/include/Networking/message.hpp';
const UTIL_HPP = 'Networking/include/Networking/util.hpp';
const BATTLE_HPP = 'Server/include/battle.hpp';
const PROTOCOL_JS = 'web/js/protocol.js';
const ENGINE_JS = 'web/js/engine.js';

/** { NAME: number } of a C++ enum (plain enums, values counted from 0, `= n` respected). */
function cppEnum(path, name) {
  const code = read(path).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const m = code.match(new RegExp(`enum\\s+${name}\\s*\\{([^}]*)\\}`));
  if (!m) throw new Error(`enum ${name} not found in ${path}`);
  const out = {};
  let next = 0;
  for (const part of m[1].split(',')) {
    const [key, value] = part.split('=').map((s) => s.trim());
    if (!key) continue;
    next = value === undefined ? next : Number(value);
    out[key] = next++;
  }
  return out;
}

/** { NAME: number } of `export const Name = Object.freeze({ ... })` in protocol.js (read as text: it imports browser code). */
function jsFrozen(name) {
  const m = read(PROTOCOL_JS).match(new RegExp(`export const ${name} = Object\\.freeze\\((\\{[\\s\\S]*?\\})\\);`));
  if (!m) throw new Error(`${name} not found in ${PROTOCOL_JS}`);
  return Function(`"use strict"; return (${m[1]});`)(); // only keys and numbers
}

/** an array constant of protocol.js, e.g. SUITS */
function jsArray(name) {
  const m = read(PROTOCOL_JS).match(new RegExp(`export const ${name} = (\\[[^\\]]*\\])`));
  if (!m) throw new Error(`${name} not found in ${PROTOCOL_JS}`);
  return Function(`"use strict"; return (${m[1]});`)();
}

const engine = await import(join(ROOT, ENGINE_JS)); // no DOM: loads in Node
const pick = (prefix) => Object.fromEntries(Object.entries(engine)
  .filter(([key, value]) => key.startsWith(prefix) && typeof value === 'number')
  .map(([key, value]) => [key.slice(prefix.length), value]));

// client side (name -> number) | C++ enum | prefix of the C++ names
const PAIRS = [
  { what: 'MessageType (protocol.js)', client: jsFrozen('MessageType'), file: MESSAGE_HPP, cpp: 'MessageType', prefix: 'MESSAGETYPE_' },
  { what: 'GameState (protocol.js)', client: jsFrozen('GameState'), file: UTIL_HPP, cpp: 'GameState', prefix: 'GAMESTATE_' },
  { what: 'ClientAction (protocol.js)', client: jsFrozen('ClientAction'), file: UTIL_HPP, cpp: 'ClientAction', prefix: 'CLIENTACTION_' },
  { what: 'RoomEdit (protocol.js)', client: jsFrozen('RoomEdit'), file: MESSAGE_HPP, cpp: 'RoomEdit', prefix: 'ROOMEDIT_' },
  { what: 'SUITS (protocol.js)', client: Object.fromEntries(jsArray('SUITS').map((s, i) => [s.toUpperCase(), i])), file: UTIL_HPP, cpp: 'Suit', prefix: 'SUIT_' },
  { what: 'roles (engine.js)', client: { ATTACKER: engine.ATTACKER, DEFENDER: engine.DEFENDER, CO_ATTACKER: engine.CO_ATTACKER, IDLE: engine.IDLE, FINISHED: engine.FINISHED }, file: UTIL_HPP, cpp: 'PlayerRole', prefix: '' },
  { what: 'battle phases (engine.js)', client: pick('PHASE_'), file: BATTLE_HPP, cpp: 'BattlePhase', prefix: 'BATTLEPHASE_' },
  { what: 'battle types (engine.js)', client: pick('TYPE_'), file: BATTLE_HPP, cpp: 'BattleType', prefix: 'BATTLETYPE_' },
];

const problems = [];
const notes = [];
for (const { what, client, file, cpp, prefix } of PAIRS) {
  const server = cppEnum(file, cpp);
  for (const [name, value] of Object.entries(client)) {
    const key = prefix + name;
    if (!(key in server)) problems.push(`${what}: ${name} = ${value}, but ${cpp} in ${file} has no ${key}`);
    else if (server[key] !== value) problems.push(`${what}: ${name} = ${value}, but ${key} = ${server[key]} in ${file}`);
  }
  const unknown = Object.keys(server)
    .filter((key) => !key.endsWith('_count') && !(key.slice(prefix.length) in client));
  if (unknown.length) notes.push(`${what}: not used by the client: ${unknown.join(', ')}`);
}

// numbers that are not enums
const ranks = jsArray('RANKS').length;
const rankCount = cppEnum(UTIL_HPP, 'Rank').RANK_count;
if (ranks !== rankCount) problems.push(`RANKS (protocol.js) has ${ranks} ranks, enum Rank has ${rankCount}`);
const slotCount = Number(read(PROTOCOL_JS).match(/export const SLOT_COUNT = (\d+)/)?.[1]);
const topSlot = cppEnum(UTIL_HPP, 'CardSlot').CARDSLOT_1_TOP;
if (slotCount !== topSlot) problems.push(`SLOT_COUNT (protocol.js) is ${slotCount}, CARDSLOT_1_TOP is ${topSlot}`);
for (const name of ['SPEEDRUN_MOVE_SECONDS', 'RANKED_IDLE_SECONDS', 'RANKED_IDLE_WARNING_SECONDS']) {
  const [client, server] = [PROTOCOL_JS, 'Server/include/server.hpp'].map((path) => Number(read(path).match(new RegExp(`\\b${name} = (\\d+)`))?.[1]));
  if (!(client === server)) problems.push(`${name} (protocol.js) is ${client}, ${server} in server.hpp`);
}

for (const note of notes) console.log(`  · ${note}`);
if (problems.length) {
  console.log(`contract: ${problems.length} mismatch${problems.length === 1 ? '' : 'es'} between client and server`);
  for (const p of problems) console.log(`  ✗ ${p}`);
  process.exit(1);
}
console.log(`contract: ${PAIRS.length + 3} client/server number sets match`);
