// The opening page's workflows: browsing an opening, exploring moves that aren't in its PGN,
// analysing with Stockfish and changing Stockfish's settings.
import {
  AFTER_BC4_NF6,
  AFTER_E4_E5,
  button,
  dragMove,
  expect,
  expectBoard,
  finger,
  move,
  playMove,
  startWithOpening,
  test,
} from './app.js';
import { framesAskedFor, setPageHidden } from '../shared/page.js';

const ITALIAN = '{Main ideas} 1. e4 {King pawn} e5 (1... c5 {Sicilian} 2. Nf3) 2. Nf3 Nc6 3. Bc4 *';

// The board after each position the tests reach, as a FEN's first field.
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR';
const AFTER_E4_C5 = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR';
const AFTER_E4_C5_NF3 = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R';

async function openItalian(page) {
  await startWithOpening(page, { name: 'Italian', pgn: ITALIAN });
  await page.getByText('Italian', { exact: true }).click();
  await expect(page.getByRole('heading')).toHaveText('Italian');
}

const comment = page => page.locator('.comment');
const activeMove = page => page.locator('.active');
const stockfishSwitch = page => page.locator('label.switch');
const engineLines = page => page.locator('.engine-lines .line');
// Restarts the app as Android may while it is out of sight, which a reload stands in for: the
// page's history entry is kept, and everything else starts anew. A reload keeps the tab's session
// storage, which a restarted app's new WebView starts without.
const restartApp = async page => {
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
};
// How long the real Stockfish may take to start and reach its first lines, on a slow CI machine.
// The tests that wait for it are marked slow, which gives them three times Playwright's 30 s.
const SEARCH_TIME = { timeout: 30_000 };

// Records Stockfish's output as the page gets it, from the next page load on, and returns a
// function that gives its last message. (The script runs in the page.)
async function recordStockfish(page) {
  await page.addInitScript(() => {
    globalThis.stockfishSaid = [];
    globalThis.Worker = class extends globalThis.Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event =>
          globalThis.stockfishSaid.push(String(event.data)),
        );
      }
    };
  });
  return () => page.evaluate(() => globalThis.stockfishSaid.at(-1));
}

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
  await move(page, '1...c5').click();

  await button(page, 'Back').click();
  await expect(page.getByRole('heading')).toHaveText('♞Openings');
  await restartApp(page);
  await page.getByText('Italian', { exact: true }).click();
  await expect(activeMove(page)).toHaveText('1...c5'); // where it was left
  await expectBoard(page, AFTER_E4_C5);
});

// A font arriving late can wrap the header onto a second row without resizing the board.
// Reproduce the shift directly so this also works with different fallback fonts on CI.
test('taps and drags follow a board that moved without resizing', async ({ page }) => {
  await openItalian(page);
  const board = page.locator('cg-board');
  await expect(board).toBeVisible();
  const before = await board.boundingBox();
  const header = page.locator('header');
  await header.evaluate(el => (el.style.minHeight = '101px'));
  const after = await board.boundingBox();
  expect(after.y).toBeGreaterThan(before.y + before.height / 16);
  expect(after.width).toBe(before.width);

  await playMove(page, 'e2', 'e4');
  await expectBoard(page, AFTER_E4);
  await header.evaluate(el => el.style.removeProperty('min-height'));
  await dragMove(page, 'e7', 'e5');
  await expectBoard(page, AFTER_E4_E5);
});

test('explores moves that are not in the PGN', async ({ page }) => {
  await openItalian(page);
  await move(page, 'e5').click();

  await playMove(page, 'f1', 'c4');
  await dragMove(page, 'g8', 'f6'); // moves are dragged as well as tapped
  await expect(page.locator('.scratch')).toHaveText('Not in the PGN2.Bc4Nf6');
  await expect(page.locator('.left-from')).toHaveText('e5');
  await expectBoard(page, AFTER_BC4_NF6);
  await button(page, 'Previous move').click();
  await button(page, 'Previous move').click();
  await expect(activeMove(page)).toHaveText('e5');
  await expectBoard(page, AFTER_E4_E5);
  await button(page, 'Next move').click();
  await expect(activeMove(page)).toHaveText('2.Bc4');

  await move(page, 'Nc6').click();
  await expect(page.locator('.scratch')).toBeEmpty();

  // A drag that Android cuts short puts its piece back, and the board stops following it; as it
  // does when the user leaves the page with a finger still on a piece.
  const touch = await finger(page);
  await touch.drag('d2', 'd3');
  await expect(page.locator('piece.dragging')).toHaveCount(1);
  await touch.cancel();
  await expect(page.locator('piece.dragging')).toHaveCount(0);
  expect(await page.evaluate(framesAskedFor)).toBe(0);
  await touch.drag('d2', 'd3');
  await expect(page.locator('piece.dragging')).toHaveCount(1);
  await page.evaluate(() => globalThis.appBack()); // Android's back button
  await expect(page.getByRole('heading')).toHaveText('♞Openings');
  expect(await page.evaluate(framesAskedFor)).toBe(0);
});

test('analyses the positions with Stockfish', async ({ page }) => {
  test.slow();
  const lastSaid = await recordStockfish(page);
  const setHidden = hidden => page.evaluate(setPageHidden, hidden);
  await openItalian(page);

  await stockfishSwitch(page).click();
  await expect.poll(() => page.workers().length).toBe(1); // Playwright lists it a moment later
  await expect(engineLines(page)).toHaveCount(3, SEARCH_TIME);
  await expect(page.locator('.eval')).toBeVisible(); // showing the score, which came with them
  for (const line of await engineLines(page).all()) {
    await expect(line.locator('.score')).toHaveText(/^([+-]?\d+\.\d|#-?\d+)$/);
    await expect(line.locator('.pv')).toHaveText(/^1\. \S+/);
    await expect(line.locator('.depth')).toHaveText(/^d\d+$/);
  }
  await button(page, 'Next move').click();
  await expect(engineLines(page).first().locator('.pv')).toHaveText(/^1\.\.\. \S+/, SEARCH_TIME);

  // Out of sight, Stockfish stops before depth 20.
  await setHidden(true);
  await expect.poll(lastSaid).toMatch(/^bestmove/);
  const depth = await engineLines(page).first().locator('.depth').textContent();
  expect(Number(depth.slice(1))).toBeLessThan(20);
  await setHidden(false);
  await expect.poll(lastSaid).not.toMatch(/^bestmove/); // searching again

  // It stays on from one visit to the next, also after Android restarts the app on the library.
  await button(page, 'Back').click();
  await restartApp(page);
  await page.getByText('Italian', { exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Stockfish' })).toBeChecked();
  await expect(engineLines(page)).toHaveCount(3, SEARCH_TIME);
  await stockfishSwitch(page).click();
  await expect(engineLines(page)).toHaveCount(0);
  await expect(page.locator('.eval')).toBeHidden();
  await expect.poll(() => page.workers().length).toBe(0); // its memory freed
});

test("changes Stockfish's settings", async ({ page }) => {
  test.slow();
  const lastSaid = await recordStockfish(page);
  await openItalian(page);
  const setting = name => page.getByRole('combobox', { name });

  await button(page, 'Stockfish settings').click();
  await expect(setting('Depth')).toHaveValue('20');
  await expect(setting('Lines')).toHaveValue('3');
  await expect(setting('Memory')).toHaveValue('32');
  await setting('Depth').selectOption('12');
  await setting('Lines').selectOption('1');
  await setting('Memory').selectOption('128 MB');
  await button(page, 'Save').click();
  await stockfishSwitch(page).click();

  await expect.poll(lastSaid, SEARCH_TIME).toMatch(/^bestmove/); // the search ended
  await expect(engineLines(page).locator('.depth')).toHaveText(['d12']);
  await page.reload();
  await button(page, 'Stockfish settings').click();
  await expect(setting('Depth')).toHaveValue('12');
  await expect(setting('Lines')).toHaveValue('1');
  await expect(setting('Memory')).toHaveValue('128');
});
