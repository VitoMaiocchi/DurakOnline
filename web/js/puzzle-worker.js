// Solves a puzzle (puzzles-engine.js) in the background, so the page stays smooth while the
// bigger puzzles are solved (up to about a second).
//
// in:  { puzzle }  -> { table } (Solver.table(), for Solver.fromTable) | { error }

import { Solver, startPosition } from './puzzles-engine.js';

self.onmessage = ({ data }) => {
  try {
    self.postMessage({ table: new Solver(startPosition(data.puzzle)).table() });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
