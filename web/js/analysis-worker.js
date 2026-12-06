// Runs the analysis of a recorded game (analysis.js) in the background, so the page stays smooth.
// The page starts several of these workers (one per CPU core) and hands out the steps one by one
// (replay-analysis.js). Every step has its own seed, so the results do not depend on which worker
// computed them.
//
// in:  { type: 'init', id, graphRollouts, rateRollouts }  -> { type: 'ready' } | { type: 'error', message }
//      { type: 'chance', step }  -> { type: 'chance', step, chances: { [id]: 0..1 } }  Durak chances after the step
//      { type: 'rating', step }  -> { type: 'rating', step, rating }                   the rating of the move (or null)

import { Game } from './engine.js';
import { durakChances, rateMove } from './analysis.js';

let replay = null;
let states = null;
let players = [];
let graphRollouts = 200;
let rateRollouts = 200;

async function init(data) {
  if (!/^[0-9a-f]{32}$/.test(data.id)) throw new Error('invalid replay id');
  graphRollouts = data.graphRollouts ?? graphRollouts;
  rateRollouts = data.rateRollouts ?? rateRollouts;
  const response = await fetch(`/replays/${data.id}.json`);
  if (!response.ok) throw new Error('could not load the replay');
  replay = await response.json();
  states = Game.replayStates(replay);
  players = states[0].game.cm.players;
}

function chance(step) {
  // the end is known (also after a forfeit, which the engine does not see as the end)
  if (step === states.length - 1) return Object.fromEntries(players.map((p) => [p, p === replay.durak ? 1 : 0]));
  return durakChances(states[step], players, graphRollouts, 1 + step * 104729);
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      await init(data);
      self.postMessage({ type: 'ready' });
    } else if (data.type === 'chance') {
      self.postMessage({ type: 'chance', step: data.step, chances: chance(data.step) });
    } else if (data.type === 'rating') {
      const rating = rateMove(states[data.step - 1], replay.steps[data.step], rateRollouts, 7 + data.step * 15485863);
      self.postMessage({ type: 'rating', step: data.step, rating });
    }
  } catch (error) {
    self.postMessage({ type: 'error', message: String(error?.message ?? error) });
  }
};
