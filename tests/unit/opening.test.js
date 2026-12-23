// opening.js: the opening page, with its board, move list, scratch line and Stockfish (replaced by
// the stand-in of fakeStockfish).
import { beforeEach, describe, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import * as store from '../../web/js/store.js';
import { pageState } from '../../web/js/ui.js';
import { expectPosition, isFlipped, placement, playMove } from './helpers/board.js';
import { freshCopy } from './helpers/modules.js';
import { button, openingOf, showPage } from './helpers/pages.js';
import { fakeStockfish, info } from './helpers/stockfish.js';
import { nodeAt } from './helpers/tree.js';

// Its lines: 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5; 1. e4 c5 2. Nf3; 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6.
const ITALIAN =
  '{Main ideas} 1. e4 {King pawn} e5 (1... c5 {Sicilian} 2. Nf3) 2. Nf3! Nc6 3. Bc4 (3. Bb5 a6) ' +
  '3... Bc5 *';

let renderOpening;
let stockfish;
// opening.js remembers, while the app runs, where each opening was left and whether Stockfish is
// on; each test has a copy of its own.
beforeEach(async () => {
  stockfish = fakeStockfish();
  ({ renderOpening } = await freshCopy('opening.js'));
});

// Shows the opening page for a PGN, returning its tree, its board and leave().
function showOpening(pgn = ITALIAN, colour = 'white') {
  const [opening, tree] = openingOf(pgn, colour);
  return { tree, ...showPage('opening', renderOpening, opening, tree) };
}

// The move list as text, each variation in brackets: "1.e4 e5 (1...c5 2.Nf3) 2.Nf3".
function moveList() {
  const read = el =>
    [...el.children]
      .map(child => (child.matches('.variation') ? `(${read(child)})` : child.textContent))
      .join(' ');
  return read(document.querySelector('.moves'));
}
const textOf = selector => [...document.querySelectorAll(selector)].map(el => el.textContent);
const activeMove = () => textOf('.active')[0];
const scratchMoves = () => textOf('.scratch button');
// The comment as the page shows it.
const comment = () => document.querySelector('.comment').innerText;
// Stockfish's lines as shown: [score, moves, depth] for each.
const engineLines = () =>
  [...document.querySelectorAll('.engine-lines .line')].map(line =>
    [...line.children].map(part => part.textContent),
  );
const engineMessage = () => document.querySelector('.engine-lines').textContent;
const evalBar = () => document.querySelector('.eval');
const whiteShareOfBar = () => parseFloat(document.querySelector('.eval-fill').style.width);
const stockfishSwitch = () => page.getByRole('checkbox', { name: 'Stockfish' });
// Taps a move in the move list or the scratch line, found by the text it shows ("1...c5").
const tapMove = text =>
  userEvent.click(
    [...document.querySelectorAll('button.move')].find(el => el.textContent === text),
  );
// Whether an element is wholly in a scrolling box's view.
function isInView(box, el) {
  const outer = box.getBoundingClientRect();
  const inner = el.getBoundingClientRect();
  return inner.top >= outer.top && inner.bottom <= outer.bottom;
}
const moveListBox = () => document.querySelector('.opening .scroll');

// Forty moves of knights going out and back: more than the move list shows at once.
const KNIGHT_SHUFFLE =
  Array.from({ length: 20 }, (_, i) => `${2 * i + 1}. Nf3 Nf6 ${2 * i + 2}. Ng1 Ng8`).join(' ') +
  ' *';

describe('moving through the opening', () => {
  test("lists the moves with their variations, marking annotations and the user's moves", () => {
    showOpening();

    expect(moveList()).toBe('1.e4 e5 (1...c5 2.Nf3) 2.Nf3! Nc6 3.Bc4 (3.Bb5 a6) 3...Bc5');
    expect(textOf('.move.mine')).toEqual(['1.e4', '2.Nf3', '2.Nf3!', '3.Bc4', '3.Bb5']);
  });

  test('starts at the start, and steps along the shown line no further than its ends', async () => {
    const { tree, boardEl } = showOpening();
    expect(comment()).toBe('Main ideas');

    await button('Previous move').click();
    await expectPosition(boardEl, tree);
    await button('Next move').click();
    expect(activeMove()).toBe('1.e4');
    expect(comment()).toBe('King pawn');
    for (let i = 0; i < 6; i++) await button('Next move').click();

    expect(activeMove()).toBe('3...Bc5');
    await expectPosition(boardEl, nodeAt(tree, 'e4 e5 Nf3 Nc6 Bc4 Bc5'));
  });

  test('shows a comment that the PGN wraps across lines as running text', async () => {
    // Exporters such as ChessBase wrap a PGN at about 80 characters, inside comments too.
    showOpening('1. e4 {Develops quickly and\naims at f7.} *');

    await button('Next move').click();

    expect(comment()).toBe('Develops quickly and aims at f7.');
  });

  test('jumps to a tapped move, then steps along the line through it', async () => {
    const { tree, boardEl } = showOpening();

    await tapMove('1...c5');
    await expectPosition(boardEl, nodeAt(tree, 'e4 c5'));
    expect(comment()).toBe('Sicilian');
    await button('Next move').click();

    expect(activeMove()).toBe('2.Nf3');
    await expectPosition(boardEl, nodeAt(tree, 'e4 c5 Nf3'));
  });

  test('follows a move played on the board into the PGN, variations included', async () => {
    const { tree, boardEl } = showOpening();

    await playMove(boardEl, 'e2', 'e4');
    await playMove(boardEl, 'c7', 'c5');

    expect(activeMove()).toBe('1...c5');
    expect(scratchMoves()).toEqual([]);
    await expectPosition(boardEl, nodeAt(tree, 'e4 c5'));
  });

  test('flips the board, keeping the flip in the page’s saved state', async () => {
    const { boardEl } = showOpening();

    await button('Flip board').click();
    expect(isFlipped(boardEl)).toBe(true);
    expect(pageState().flipped).toBe(true);

    await button('Flip board').click();
    expect(isFlipped(boardEl)).toBe(false);
    expect(pageState().flipped).toBe(false);
  });

  test("opens the opening's drill from Train", async () => {
    showOpening();

    await button('Train').click();

    expect(location.hash).toBe('#/drill/op1');
  });
});

describe('exploring moves that are not in the PGN', () => {
  // Shows the opening after 1. e4 e5, then plays 2. Bc4 Nf6, which aren't in the PGN.
  async function exploreBishopsOpening() {
    const shown = showOpening();
    await tapMove('e5');
    await playMove(shown.boardEl, 'f1', 'c4');
    await playMove(shown.boardEl, 'g8', 'f6');
    return shown;
  }

  test('lists them as a scratch line, outlining the move of the PGN where it starts', async () => {
    const { boardEl, tree } = await exploreBishopsOpening();

    expect(textOf('.scratch .caption')).toEqual(['Not in the PGN']);
    expect(scratchMoves()).toEqual(['2.Bc4', 'Nf6']);
    expect(activeMove()).toBe('Nf6');
    expect(textOf('.moves .left-from')).toEqual(['e5']);
    expect(pageState().at).toEqual([0, 0]); // the opening reopens on e5, in the PGN
    await expect
      .poll(() => placement(boardEl))
      .toBe('rnbqkb1r/pppp1ppp/5n2/4p3/2B1P3/8/PPPP1PPP/RNBQK1NR');
    expect(nodeAt(tree, 'e4 e5 Bc4')).toBeUndefined(); // the PGN's tree is unchanged
  });

  test('steps back into the PGN, keeping the scratch line when its move is replayed', async () => {
    const { boardEl } = await exploreBishopsOpening();

    await button('Previous move').click();
    await button('Previous move').click();
    expect(activeMove()).toBe('e5');
    expect(textOf('.left-from')).toEqual([]);
    expect(scratchMoves()).toEqual(['2.Bc4', 'Nf6']);

    await playMove(boardEl, 'f1', 'c4');
    expect(activeMove()).toBe('2.Bc4');
    await button('Next move').click();
    expect(activeMove()).toBe('Nf6');
  });

  test('replaces the rest of the scratch line when another move is played', async () => {
    const { boardEl } = await exploreBishopsOpening();

    await tapMove('2.Bc4');
    expect(activeMove()).toBe('2.Bc4');
    await playMove(boardEl, 'b8', 'c6');

    expect(scratchMoves()).toEqual(['2.Bc4', 'Nc6']);
  });

  test('drops the scratch line when a move of the PGN is tapped', async () => {
    await exploreBishopsOpening();

    await tapMove('2.Nf3!');

    expect(scratchMoves()).toEqual([]);
    expect(textOf('.scratch .caption')).toEqual([]);
    expect(activeMove()).toBe('2.Nf3!');
  });
});

describe('reopening', () => {
  test('reopens on the last PGN move shown, Stockfish as it was, while the app runs', async () => {
    const first = showOpening();
    await stockfishSwitch().click();
    await tapMove('e5');
    await playMove(first.boardEl, 'f1', 'c4');
    first.leave();

    history.pushState({ openedInApp: true }, '', '#/opening/op1'); // opened again from the library
    const { tree, boardEl } = showOpening();

    expect(activeMove()).toBe('e5');
    await expectPosition(boardEl, nodeAt(tree, 'e4 e5'));
    await expect.element(stockfishSwitch()).toBeChecked();
    expect(stockfish.worker.received).toContain(`position fen ${nodeAt(tree, 'e4 e5').fen}`);
  });

  test('takes the position, Stockfish and flip from a restarted app’s saved state', async () => {
    history.replaceState({ at: [0, 0, 0], engine: true, flipped: true }, '');

    const { tree, boardEl } = showOpening();

    expect(activeMove()).toBe('2.Nf3!');
    await expectPosition(boardEl, nodeAt(tree, 'e4 e5 Nf3'));
    expect(isFlipped(boardEl)).toBe(true);
    expect(stockfish.worker.received).toContain(`position fen ${nodeAt(tree, 'e4 e5 Nf3').fen}`);
  });

  test('scrolls the move list, and nothing else, to show the move on the board', async () => {
    history.replaceState({ at: Array(80).fill(0) }, '');

    showOpening(KNIGHT_SHUFFLE);

    expect(moveListBox().scrollTop).toBeGreaterThan(0);
    expect(isInView(moveListBox(), document.querySelector('.moves .active'))).toBe(true);
    expect(document.scrollingElement.scrollTop).toBe(0);
  });
});

describe('Stockfish', () => {
  // The start position's best line by Stockfish, twelve moves long.
  const BEST_LINE = 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d4 e5d4 c3d4 c5b4';

  test('shows its lines and the eval bar while on, and ends when turned off', async () => {
    showOpening();
    expect(evalBar().hidden).toBe(true);

    await stockfishSwitch().click();
    expect(engineMessage()).toBe('Analysing…');
    expect(evalBar().hidden).toBe(false);
    stockfish.say(
      info(12, { multipv: 1, cp: 30, pv: BEST_LINE }),
      info(12, { multipv: 2, cp: 22, pv: 'd2d4' }),
    );

    await expect.poll(engineLines).toEqual([
      ['+0.3', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4', 'd12'],
      ['+0.2', '1. d4', 'd12'],
    ]);
    expect(whiteShareOfBar()).toBeCloseTo(52.76, 1); // 30 centipawns by Lichess's formula

    await stockfishSwitch().click();
    expect(stockfish.worker.terminated).toBe(true);
    expect(engineMessage()).toBe('');
    expect(evalBar().hidden).toBe(true);
  });

  test('cuts a line too long for the page short, keeping its depth in view', async () => {
    showOpening();
    await stockfishSwitch().click();

    stockfish.say(info(12, { multipv: 1, cp: 30, pv: BEST_LINE }));
    await expect.poll(() => engineLines().length).toBe(1);

    const box = document.querySelector('.engine-lines').getBoundingClientRect();
    const depth = document.querySelector('.engine-lines .depth').getBoundingClientRect();
    expect(depth.right).toBeLessThanOrEqual(box.right);
  });

  // Stockfish's lines take as much room as the settings ask for from the moment it is on, so that
  // the move list stays where it is, the move on the board in view.
  test.each([1, 3, 5])('keeps the move list in place as %i lines arrive', async lines => {
    store.saveEngineSettings({ depth: 20, lines, memory: 32 });
    showOpening();
    await stockfishSwitch().click();
    const top = moveListBox().getBoundingClientRect().top;

    stockfish.say(
      ...Array.from({ length: lines }, (_, i) =>
        info(12, { multipv: i + 1, cp: 30 - i, pv: 'e2e4 e7e5' }),
      ),
    );
    await expect.poll(() => engineLines().length).toBe(lines);

    expect(moveListBox().getBoundingClientRect().top).toBe(top);
  });

  test('keeps the move on the board in view when it is switched on', async () => {
    store.saveEngineSettings({ depth: 20, lines: 5, memory: 32 });
    showOpening(KNIGHT_SHUFFLE);
    // The last move that the move list shows whole, at the bottom of its view.
    const bottom = moveListBox().getBoundingClientRect().bottom;
    const lowest = [...document.querySelectorAll('.moves .move')]
      .filter(move => move.getBoundingClientRect().bottom <= bottom)
      .at(-1);
    await userEvent.click(lowest);

    await stockfishSwitch().click();

    expect(isInView(moveListBox(), lowest)).toBe(true);
  });

  test('analyses each position the board shows', async () => {
    const { tree } = showOpening();
    await stockfishSwitch().click();

    await button('Next move').click();
    stockfish.say('bestmove e2e4');

    expect(stockfish.worker.received.slice(-2)).toEqual([
      `position fen ${nodeAt(tree, 'e4').fen}`,
      'go depth 20',
    ]);
  });

  test.each([
    ['15 centipawns for White', '+0.2', { cp: 15 }],
    ['15 centipawns for Black', '-0.2', { cp: -15 }],
    ['4 centipawns for White', '0.0', { cp: 4 }],
    ['4 centipawns for Black', '0.0', { cp: -4 }],
    ['mate in 3 by White', '#3', { mate: 3 }],
    ['mate in 2 by Black', '#-2', { mate: -2 }],
  ])('shows a score of %s as %s', async (_, shown, score) => {
    history.replaceState({ engine: true }, '');
    showOpening();

    stockfish.say(info(10, { ...score, pv: 'e2e4' }));

    await expect.poll(() => engineLines()[0]?.[0]).toBe(shown);
  });

  test('fills the eval bar for the side that mates', async () => {
    history.replaceState({ engine: true }, '');
    showOpening();

    stockfish.say(info(20, { mate: 5, pv: 'e2e4' }));
    await expect.poll(whiteShareOfBar).toBe(100);
    stockfish.say(info(21, { mate: -5, pv: 'e2e4' }));
    await expect.poll(whiteShareOfBar).toBe(0);
  });

  // Each PGN ends in the position named, after its number of moves (plies).
  test.each([
    ['checkmate', '1. f3 e5 2. g4 Qh4# *', 4, 'Checkmate', 0],
    [
      'stalemate',
      '1. e3 a5 2. Qh5 Ra6 3. Qxa5 h5 4. h4 Rah6 5. Qxc7 f6 6. Qxd7+ Kf7 7. Qxb7 Qd3 8. Qxb8 Qh7 ' +
        '9. Qxc8 Kg6 10. Qe6 *',
      19,
      'Stalemate',
      50,
    ],
  ])('says %s instead of analysing, stopping the search', async (_, pgn, plies, message, bar) => {
    history.replaceState({ at: Array(plies - 1).fill(0), engine: true }, ''); // the move before
    showOpening(pgn);

    await button('Next move').click();

    expect(engineMessage()).toBe(message);
    expect(whiteShareOfBar()).toBe(bar);
    expect(stockfish.worker.received.at(-1)).toBe('stop');
    stockfish.say('bestmove (none)');
    expect(stockfish.worker.received.at(-1)).toBe('stop');
  });

  test('reopens on checkmate without starting Stockfish, the bar full for the winner', async () => {
    history.replaceState({ at: Array(7).fill(0), engine: true }, '');

    showOpening('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# *');

    expect(engineMessage()).toBe('Checkmate');
    expect(whiteShareOfBar()).toBe(100);
    expect(stockfish.workers).toEqual([]);
  });

  test('says when Stockfish could not start', async () => {
    showOpening();
    await stockfishSwitch().click();

    stockfish.crash();

    expect(engineMessage()).toBe('Stockfish could not start.');
  });

  test('ends Stockfish when the page is left', async () => {
    const { leave } = showOpening();
    await stockfishSwitch().click();

    leave();

    expect(stockfish.worker.terminated).toBe(true);
  });
});

describe('Stockfish settings', () => {
  const setting = name => page.getByRole('combobox', { name });

  test('show the current settings; saving them restarts Stockfish with the new ones', async () => {
    showOpening();
    await stockfishSwitch().click();
    const before = stockfish.worker;

    await button('Stockfish settings').click();
    await expect.element(setting('Depth')).toHaveValue('20');
    await expect.element(setting('Lines')).toHaveValue('3');
    await expect.element(setting('Memory')).toHaveValue('32');
    await setting('Depth').selectOptions('16');
    await setting('Lines').selectOptions('2');
    await setting('Memory').selectOptions('64 MB');
    await button('Save').click();

    expect(store.engineSettings()).toEqual({ depth: 16, lines: 2, memory: 64 });
    expect(before.terminated).toBe(true);
    expect(stockfish.worker.received).toEqual(
      expect.arrayContaining([
        'setoption name Hash value 64',
        'setoption name MultiPV value 2',
        'go depth 16',
      ]),
    );
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });

  test('change nothing when cancelled', async () => {
    showOpening();
    await stockfishSwitch().click();

    await button('Stockfish settings').click();
    await setting('Depth').selectOptions('30');
    await button('Cancel').click();

    expect(store.engineSettings()).toEqual({});
    expect(stockfish.workers).toHaveLength(1);
    expect(stockfish.worker.terminated).toBe(false);
  });
});
