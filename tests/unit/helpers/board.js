// Playing on a chessground board and reading it, in the unit tests.
import { expect, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { arrows, placement, squareCentre } from '../../shared/board.js';
import { nextFrame } from './frame.js';

export { arrows, placement };

// The first field of a FEN, to compare with placement().
export const placementOf = fen => fen.split(' ')[0];

// The squares with a highlight, such as squaresMarked(board, 'last-move') → ['e2', 'e4'].
// Chessground hides a highlight it no longer shows, rather than removing it.
export const squaresMarked = (boardEl, highlight) =>
  [...boardEl.querySelectorAll(`square.${highlight}`)]
    .filter(square => square.style.display !== 'none')
    .map(square => square.cgKey)
    .sort();

export const isFlipped = boardEl => boardEl.classList.contains('orientation-black');

// What the board shows once it has drawn the latest change, which chessground does in the next
// frame: a node's position, and arrows as moves such as "e2e4".
export async function expectPosition(boardEl, node) {
  await nextFrame();
  expect(placement(boardEl)).toBe(placementOf(node.fen));
}
export async function expectArrows(boardEl, moves) {
  await nextFrame();
  expect(arrows(boardEl)).toEqual(moves);
}

// Taps a square, once chessground has sized the board (in the frame after it makes it).
export async function tapSquare(boardEl, square) {
  const board = boardEl.querySelector('cg-board');
  while (!board.getBoundingClientRect().width) await nextFrame();
  await userEvent.click(board, { position: squareCentre(boardEl, square) });
}

// Plays a move by tapping its two squares, as the user can. Chessground tells the app about the
// move a millisecond later; this waits for that, with fake timers too.
export async function playMove(boardEl, from, to) {
  await tapSquare(boardEl, from);
  await tapSquare(boardEl, to);
  if (vi.isFakeTimers()) vi.advanceTimersByTime(1);
  else await new Promise(resolve => setTimeout(resolve, 1));
}
