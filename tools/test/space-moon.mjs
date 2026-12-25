#!/usr/bin/env node
// The space design's Moon (web/js/space/moon.js, docs/space/ROADMAP.md step A6): the frame picked for a time, with
// the real new-moon table, and which time zones see the Moon the other way up. No browser.
//
//   node tools/test/space-moon.mjs

import { readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { moonFrame, isSouth, FRAMES } from '../../web/js/space/moon.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const { newMoons } = JSON.parse(readFileSync(join(ROOT, 'web/themes/space/assets/new-moons.json'), 'utf8'));
const errors = [];
const check = (ok, what) => { if (!ok) errors.push(what); };
const near = (frame, want) => Math.min((frame - want + FRAMES) % FRAMES, (want - frame + FRAMES) % FRAMES) <= 1;

// at a new moon, just after it, just before the next one, and half-way
for (const i of [1, 20, 100]) {
  const a = newMoons[i], b = newMoons[i + 1];
  check(moonFrame(a, newMoons) === 0, `new moon ${i}: frame ${moonFrame(a, newMoons)}, want 0`);
  check(moonFrame(a + 3600, newMoons) === 0, `an hour after new moon ${i}: want 0`);
  check(moonFrame(b - 3600, newMoons) === 0, `an hour before new moon ${i + 1}: want 0 (wraps)`);
  check(moonFrame((a + b) / 2, newMoons) === 15, `half-way through lunation ${i}: want 15`);
  for (let j = 1; j < FRAMES; j++) {
    const f = moonFrame(a + ((b - a) * j) / FRAMES, newMoons);
    check(f === j, `lunation ${i}, age ${j}/${FRAMES}: frame ${f}`);
  }
}

// full moons (PyEphem, UT; not from the table's own formula): within one frame of the middle
const FULL = {
  '2026-10-26T04:11:45Z': 'before the table', '2027-01-22T12:17:18Z': '2027', '2031-06-05T11:58:23Z': '2031',
  '2040-03-28T15:11:23Z': '2040', '2041-06-14T10:58:22Z': 'after the table',
};
for (const [time, what] of Object.entries(FULL)) {
  const f = moonFrame(Date.parse(time) / 1000, newMoons);
  check(near(f, 15), `full moon ${time} (${what}): frame ${f}, want 15 +- 1`);
}
// far outside the table the frame stays in range
for (const t of [0, 4e9]) { const f = moonFrame(t, newMoons); check(Number.isInteger(f) && f >= 0 && f < FRAMES, `t=${t}: frame ${f}`); }

// time zones
for (const z of ['Australia/Sydney', 'Pacific/Auckland', 'America/Argentina/Salta', 'America/Sao_Paulo',
  'Africa/Johannesburg', 'Asia/Jakarta', 'Antarctica/McMurdo', 'America/Lima']) check(isSouth(z), `${z} is south`);
for (const z of ['Europe/Zurich', 'America/New_York', 'Asia/Tokyo', 'Asia/Singapore', 'America/Bogota',
  'Africa/Lagos', 'UTC', '', undefined]) check(!isSouth(z), `${z} is not south`);

if (errors.length) {
  console.error(`space Moon: ${errors.length} failed\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log('space Moon: frames and hemispheres ok');
