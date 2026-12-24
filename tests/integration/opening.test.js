// The opening page's workflows: browsing an opening, exploring moves that aren't in its PGN,
// analysing with Stockfish and changing Stockfish's settings.
import { boardPlacement, button, expect, move, playMove, startWithOpening, test } from './app.js';

const ITALIAN = '{Main ideas} 1. e4 {King pawn} e5 (1... c5 {Sicilian} 2. Nf3) 2. Nf3 Nc6 3. Bc4 *';

// The board after each position the tests reach, as a FEN's first field.
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR';
const AFTER_E4_C5 = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR';
const AFTER_E4_C5_NF3 = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R';
const AFTER_E4_E5_BC4_NF6 = 'rnbqkb1r/pppp1ppp/5n2/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR';

async function openItalian(page) {
  await startWithOpening(page, { name: 'Italian', pgn: ITALIAN });
  await page.getByText('Italian', { exact: true }).click();
  await expect(page.getByRole('heading')).toHaveText('Italian');
}

const comment = page => page.locator('.comment');
const activeMove = page => page.locator('.active');
const expectBoard = (page, fen) => expect.poll(() => boardPlacement(page)).toBe(fen);
const stockfishSwitch = page => page.locator('label.switch');
const engineLines = page => page.locator('.engine-lines .line');
// How long the real Stockfish may take to start and reach its first lines, on a slow CI machine.
const SEARCH_TIME = { timeout: 30_000 };

test('browses an opening', async ({ page }) => {
  await openItalian(page);
  await expect(comment(page)).toHaveText('Main ideas');

  await button(page, 'Next move').click();
  await expect(activeMove(page)).toHaveText('1.e4');
  await expect(comment(page)).toHaveText('King pawn');
  await expectBoard(page, AFTER_E4);
  await move(page, '1...c5').click();
  await expect(comment(page)).toHaveText('Sicilian');
  await expectBoard(page, AFTER_E4_C5);
  await button(page, 'Next move').click();
  await expectBoard(page, AFTER_E4_C5_NF3);
  for (let i = 0; i < 3; i++) await button(page, 'Previous move').click();
  await expectBoard(page, START);
  await button(page, 'Flip board').click();
  await expect(page.locator('.board')).toHaveClass(/orientation-black/);

  await button(page, 'Back').click();
  await expect(page.getByRole('heading')).toHaveText('♞Openings');
});

test('explores moves that are not in the PGN', async ({ page }) => {
  await openItalian(page);
  await move(page, 'e5').click();

  await playMove(page, 'f1', 'c4');
  await playMove(page, 'g8', 'f6');
  await expect(page.locator('.scratch')).toHaveText('Not in the PGN2.Bc4Nf6');
  await expect(page.locator('.left-from')).toHaveText('e5');
  await expectBoard(page, AFTER_E4_E5_BC4_NF6);
  await button(page, 'Previous move').click();
  await button(page, 'Previous move').click();
  await expect(activeMove(page)).toHaveText('e5');
  await expectBoard(page, AFTER_E4_E5);
  await button(page, 'Next move').click();
  await expect(activeMove(page)).toHaveText('2.Bc4');

  await move(page, 'Nc6').click();
  await expect(page.locator('.scratch')).toBeEmpty();
});

test('analyses the positions with Stockfish', async ({ page }) => {
  await openItalian(page);

  await stockfishSwitch(page).click();
  await expect(page.locator('.eval')).toBeVisible();
  expect(page.workers()).toHaveLength(1);
  await expect(engineLines(page)).toHaveCount(3, SEARCH_TIME);
  for (const line of await engineLines(page).all()) {
    await expect(line.locator('.score')).toHaveText(/^([+-]?\d+\.\d|#-?\d+)$/);
    await expect(line.locator('.pv')).toHaveText(/^1\. \S+/);
    await expect(line.locator('.depth')).toHaveText(/^d\d+$/);
  }
  await button(page, 'Next move').click();
  await expect(engineLines(page).first().locator('.pv')).toHaveText(/^1\.\.\. \S+/, SEARCH_TIME);

  await stockfishSwitch(page).click();
  await expect(engineLines(page)).toHaveCount(0);
  await expect(page.locator('.eval')).toBeHidden();
  await expect.poll(() => page.workers().length).toBe(0); // its memory freed
});

test("changes Stockfish's settings", async ({ page }) => {
  await openItalian(page);
  const setting = name => page.getByRole('combobox', { name });

  await button(page, 'Stockfish settings').click();
  await expect(setting('Depth')).toHaveValue('20');
  await expect(setting('Lines')).toHaveValue('3');
  await expect(setting('Memory')).toHaveValue('32');
  await setting('Depth').selectOption('12');
  await setting('Lines').selectOption('1');
  await setting('Memory').selectOption('16 MB');
  await button(page, 'Save').click();
  await stockfishSwitch(page).click();

  await expect(engineLines(page).locator('.depth')).toHaveText(['d12'], SEARCH_TIME);
  await page.waitForTimeout(1000); // Stockfish would pass depth 12 in that time if it went on
  await expect(engineLines(page).locator('.depth')).toHaveText(['d12']);
  await page.reload();
  await button(page, 'Stockfish settings').click();
  await expect(setting('Depth')).toHaveValue('12');
  await expect(setting('Lines')).toHaveValue('1');
  await expect(setting('Memory')).toHaveValue('16');
});
