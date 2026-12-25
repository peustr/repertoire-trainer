// The drill's workflow: training every line of an opening, with the app playing the opponent.
import {
  AFTER_BC4_NF6,
  AFTER_E4_E5,
  boardArrows,
  button,
  expect,
  expectBoard,
  playMove,
  startWithOpening,
  test,
} from './app.js';

// Its lines: 1. e4 e5 2. Nf3 Nc6 3. Bb5, then 1. e4 e5 2. Bc4 Nf6.
const RUY_LOPEZ = '1. e4 e5 2. Nf3 (2. Bc4 Nf6) Nc6 3. Bb5 *';
const AFTER_NF3_NC6 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R';

test('trains an opening', async ({ page }) => {
  await startWithOpening(page, { name: 'Ruy Lopez', pgn: RUY_LOPEZ });
  await page.getByText('Ruy Lopez', { exact: true }).click();
  await button(page, 'Train').click();
  const heading = page.getByRole('heading');
  const status = page.locator('.status');
  await expect(heading).toHaveText('Line 1 of 2');
  await expect(status).toHaveText('Your move');

  await playMove(page, 'e2', 'e4');
  await expectBoard(page, AFTER_E4_E5); // the app's answer
  await playMove(page, 'f1', 'c4');
  await expect(status).toHaveText('Bc4 belongs to another of your lines. Play this line’s move.');
  await playMove(page, 'g1', 'f3');
  await expectBoard(page, AFTER_NF3_NC6);
  // The red flash lasts 0.6s: the board counts it as it starts.
  await page.locator('.board').evaluate(board => {
    board.dataset.flashes = 0;
    board.addEventListener('animationstart', () => board.dataset.flashes++);
  });
  await playMove(page, 'd2', 'd4');
  await expect(status).toHaveText('Not this move. Try again.');
  await expect(page.locator('.board')).toHaveAttribute('data-flashes', '1');
  await expectBoard(page, AFTER_NF3_NC6);
  await button(page, 'Show move').click();
  await expect.poll(() => boardArrows(page)).toEqual(['f1b5']);
  await playMove(page, 'f1', 'b5');
  await expect(status).toHaveText('Line complete');

  await expect(heading).toHaveText('Line 2 of 2');
  await playMove(page, 'e2', 'e4');
  await expectBoard(page, AFTER_E4_E5);
  await playMove(page, 'f1', 'c4');
  await expectBoard(page, AFTER_BC4_NF6);
  await expect(status).toHaveText('Line complete');

  await expect(heading).toHaveText('Training complete');
  await expect(page.locator('.summary')).toContainText('2 lines done1 line with mistakes');
  await button(page, 'Back to opening').click();
  await expect(heading).toHaveText('Ruy Lopez');
});
