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
// The pieces on the board as a FEN's first field, and the arrows drawn on it ("f1b5").
export const boardPlacement = page => board(page).evaluate(placement);
export const boardArrows = page => board(page).evaluate(arrows);

// Plays a move by tapping its two squares.
export async function playMove(page, from, to) {
  for (const square of [from, to]) {
    const position = await board(page).evaluate(squareCentre, square);
    await page.locator('cg-board').tap({ position });
  }
}
