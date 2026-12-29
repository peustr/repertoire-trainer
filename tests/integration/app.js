// What the integration tests share: a `test` that fails when the page logs or throws an error, and
// the steps of a user that several workflows take.
import { test as base, expect } from '@playwright/test';
import { arrows, placement, squareCentre } from '../shared/board.js';

export { expect };

export const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => message.type() === 'error' && errors.push(message.text()));
    await use(page);
    expect(errors).toEqual([]);
  },
});

export const button = (page, name) => page.getByRole('button', { name, exact: true });

// An opening's card in the library.
export const card = (page, name) => page.locator('.card').filter({ hasText: name });

// A move in the move list or the scratch line, by the text it shows, such as "1...c5".
export const move = (page, text) =>
  page.locator('button.move').filter({ hasText: new RegExp(`^${RegExp.escape(text)}$`) });

// Starts the app and adds an opening by pasting its PGN.
export async function startWithOpening(page, { name, pgn, colour = 'White' }) {
  await page.goto('/');
  await button(page, 'Add opening').click();
  await page.getByPlaceholder('…or paste PGN here').fill(pgn);
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('radio', { name: colour }).check();
  await button(page, 'Add').click();
  await expect(card(page, name)).toBeVisible();
}

const board = page => page.locator('.board');

// The board after 1. e4 e5, and after 1. e4 e5 2. Bc4 Nf6, as a FEN's first field.
export const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR';
export const AFTER_BC4_NF6 = 'rnbqkb1r/pppp1ppp/5n2/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR';

// Waits for the pieces on the board to be as a FEN's first field gives them.
export const expectBoard = (page, fen) =>
  expect.poll(() => board(page).evaluate(placement)).toBe(fen);

// The arrows drawn on the board, such as "f1b5".
export const boardArrows = page => board(page).evaluate(arrows);

// Where a square's centre is on the board, from its top left corner, once chessground has sized
// the board, which it does in the frame after it makes it. (A page can show its text first.)
async function squareOnBoard(page, square) {
  const cgBoard = page.locator('cg-board');
  await expect
    .poll(() => cgBoard.evaluate(el => el.getBoundingClientRect().width))
    .toBeGreaterThan(0);
  return board(page).evaluate(squareCentre, square);
}

// Plays a move by tapping its two squares.
export async function playMove(page, from, to) {
  for (const square of [from, to]) {
    const position = await squareOnBoard(page, square);
    await page.locator('cg-board').tap({ position });
  }
}

// Where a square's centre is on the page.
async function pointOf(page, square) {
  const { x, y } = await squareOnBoard(page, square);
  const box = await page.locator('cg-board').boundingBox();
  return { x: box.x + x, y: box.y + y };
}

// Plays a move by dragging its piece, in steps as a finger moves.
export async function dragMove(page, from, to) {
  const [start, end] = [await pointOf(page, from), await pointOf(page, to)];
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
}

// A finger on the board, as Chrome's DevTools protocol sends touches: real touch events, which
// chessground takes (it leaves out those a script makes). drag() puts it down on a square and moves
// it to another, without lifting it; cancel() ends the touch as Android does when another app takes
// the screen.
export async function finger(page) {
  const devTools = await page.context().newCDPSession(page);
  const send = (type, touchPoints) =>
    devTools.send('Input.dispatchTouchEvent', { type, touchPoints });
  return {
    async drag(from, to) {
      const [start, end] = [await pointOf(page, from), await pointOf(page, to)];
      await send('touchStart', [start]);
      for (let step = 1; step <= 5; step++) {
        const x = start.x + ((end.x - start.x) * step) / 5;
        await send('touchMove', [{ x, y: start.y + ((end.y - start.y) * step) / 5 }]);
      }
    },
    cancel: () => send('touchCancel', []),
  };
}
