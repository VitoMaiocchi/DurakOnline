// Example bot "Random": plays any move the rules allow. The easiest bot to beat.
export default function decide(view) {
  const moves = view.legalMoves;
  return moves[Math.floor(Math.random() * moves.length)];
}
