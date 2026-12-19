#!/usr/bin/env node
// Settings → Graphics (web/js/gfx.js, docs/space/ROADMAP.md step A9): which tier a choice gives. No browser.
//
//   node tools/test/space-gfx.mjs

import { resolveTier, GFX_CHOICES } from '../../web/js/gfx.js';

// [choice, coarse pointer, ?gfx=, tier]
const CASES = [
  ['auto', false, null, 'full'], ['auto', true, null, 'lite'],
  ['full', false, null, 'full'], ['full', true, null, 'full'],
  ['lite', false, null, 'lite'], ['lite', true, null, 'lite'],
  ['off', false, null, 'lite'], ['off', true, null, 'lite'],
  ['lite', true, 'full', 'full'], ['full', false, 'lite', 'lite'],
  ['auto', true, 'off', 'lite'], ['auto', false, 'nonsense', 'full'],
];
const errors = CASES.filter(([choice, coarse, override, want]) => resolveTier(choice, coarse, override) !== want)
  .map((c) => c.join(' '));
if (GFX_CHOICES.join() !== 'auto,full,lite,off') errors.push(`choices: ${GFX_CHOICES.join()}`);

if (errors.length) {
  console.error(`space graphics: ${errors.length} failed\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log('space graphics: tiers ok');
