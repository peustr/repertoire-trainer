// The drill's workflow: training every line of an opening, with the app playing the opponent.
import {
  boardArrows,
  boardPlacement,
  button,
  expect,
  playMove,
  startWithOpening,
  test,
} from './app.js';

// Its lines: 1. e4 e5 2. Nf3 Nc6 3. Bb5, then 1. e4 e5 2. Bc4 Nf6.
const RUY_LOPEZ = '1. e4 e5 2. Nf3 (2. Bc4 Nf6) Nc6 3. Bb5 *';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR';
const AFTER_NF3_NC6 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R';
const AFTER_BC4_NF6 = 'rnbqkb1r/pppp1ppp/5n2/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR';

test('trains an opening', async ({ page }) => {
  await startWithOpening(page, { name: 'Ruy Lopez', pgn: RUY_LOPEZ });
  await page.getByText('Ruy Lopez', { exact: true }).click();
  await button(page, 'Train').click();
  const heading = page.getByRole('heading');
  const status = page.locator('.status');
  const expectBoard = fen => expect.poll(() => boardPlacement(page)).toBe(fen);
  await expect(heading).toHaveText('Line 1 of 2');
  await expect(status).toHaveText('Your move');

  await playMove(page, 'e2', 'e4');
  await expectBoard(AFTER_E4_E5); // the app's answer
  await playMove(page, 'f1', 'c4');
  await expect(status).toHaveText('Bc4 belongs to another of your lines. Play this line’s move.');
  await playMove(page, 'g1', 'f3');
  await expectBoard(AFTER_NF3_NC6);
  await playMove(page, 'd2', 'd4');
  await expect(status).toHaveText('Not this move. Try again.');
  await expect(page.locator('.board')).toHaveClass(/wrong/);
  await expectBoard(AFTER_NF3_NC6);
  await button(page, 'Show move').click();
  await expect.poll(() => boardArrows(page)).toEqual(['f1b5']);
  await playMove(page, 'f1', 'b5');
  await expect(status).toHaveText('Line complete');

  await expect(heading).toHaveText('Line 2 of 2');
  await playMove(page, 'e2', 'e4');
  await expectBoard(AFTER_E4_E5);
  await playMove(page, 'f1', 'c4');
  await expectBoard(AFTER_BC4_NF6);
  await expect(status).toHaveText('Line complete');

  await expect(heading).toHaveText('Training complete');
  await expect(page.locator('.summary')).toContainText('2 lines done1 line with mistakes');
  await button(page, 'Back to opening').click();
  await expect(heading).toHaveText('Ruy Lopez');
});
