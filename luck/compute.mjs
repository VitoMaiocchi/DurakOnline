// The luck of every player in a recorded game, exactly as the game review computes it
// (web/js/replay-analysis.js + analysis-worker.js): the same steps, rollouts and seeds, so the
// numbers here are the numbers a player sees in the review.
//
// Luck: how many percentage points the cards lowered a player's Durak chance, against the average
// over all cards that could have come: the deal (step 0, against an even share) and every later
// step in which cards were drawn from the deck. Positive is lucky; all players together add up to 0.

import { Game } from '../web/js/engine.js';
import { ANALYSIS_VERSION, LUCK_ROLLOUTS, durakChances, drawChances, luckScores } from '../web/js/analysis.js';

export { ANALYSIS_VERSION };

/**
 * The luck of a finished recording: { version, players: [{ name, total, deal, draws }] } in the
 * order of replay.players (the seat order), in percentage points.
 */
export function gameLuck(replay, rollouts = LUCK_ROLLOUTS) {
  const states = Game.replayStates(replay);
  const ids = states[0].game.cm.players;
  const last = replay.steps.length - 1;
  const draws = [];
  // the deal, and every step in which cards were drawn from the deck; not the last step, that is
  // the result (as in replay-analysis.js queueSteps)
  for (let n = 0; n < last; n++) {
    if (n > 0 && !(replay.steps[n].deck < replay.steps[n - 1].deck)) continue;
    const seed = 3 + n * 7368787; // analysis-worker.js 'draw'
    draws[n] = n === 0
      ? { expected: Object.fromEntries(ids.map((p) => [p, 1 / ids.length])), actual: durakChances(states[0], ids, rollouts, seed) }
      : drawChances(states[n], ids, rollouts, seed);
  }
  const luck = luckScores(draws, ids);
  return {
    version: ANALYSIS_VERSION,
    players: replay.players.map((p) => ({ name: p.name, ...(luck[p.id] ?? { total: 0, deal: 0, draws: 0 }) })),
  };
}
