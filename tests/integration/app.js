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

// Plays a move by tapping its two squares.
export async function playMove(page, from, to) {
  for (const square of [from, to]) {
    const position = await board(page).evaluate(squareCentre, square);
    await page.locator('cg-board').tap({ position });
  }
}

// Plays a move by dragging its piece, in steps as a finger moves.
export async function dragMove(page, from, to) {
  const box = await page.locator('cg-board').boundingBox();
  const at = async square => {
    const { x, y } = await board(page).evaluate(squareCentre, square);
    return [box.x + x, box.y + y];
  };
  const [fromX, fromY] = await at(from);
  const [toX, toY] = await at(to);
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page.mouse.move(toX, toY, { steps: 10 });
  await page.mouse.up();
}
