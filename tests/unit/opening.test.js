// opening.js: the opening page, with its board, move list, scratch line and Stockfish (replaced by
// the stand-in of fakeStockfish).
import { beforeEach, describe, expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import * as store from '../../web/js/store.js';
import { pageState } from '../../web/js/ui.js';
import {
  expectPosition,
  isFlipped,
  placement,
  playMove,
  squaresMarked,
  tapSquare,
} from './helpers/board.js';
import { nextFrame } from './helpers/frame.js';
import { freshCopy } from './helpers/modules.js';
import { button, OPENING_ID, openingOf, showPage } from './helpers/pages.js';
import { fakeStockfish, info } from './helpers/stockfish.js';
import { limitStorage, storageUsed } from './helpers/storage.js';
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
const scratchShown = () => document.querySelector('.scratch').checkVisibility();
// The comment as the page shows it.
const comment = () => document.querySelector('.comment').innerText;
// Stockfish's lines as shown: [score, moves, depth] for each.
const engineLines = () =>
  [...document.querySelectorAll('.engine-lines .line')].map(line =>
    [...line.children].map(part => part.textContent),
  );
// A field of Stockfish's settings dialog, by its label.
const setting = name => page.getByRole('combobox', { name });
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

// Opens the opening on 1. e4, whose comment is "King pawn", in a window of the given size, with
// Stockfish on or off and set to show `lines` lines.
async function showInWindow(width, height, engineOn, lines) {
  await page.viewport(width, height);
  onTestFinished(() => page.viewport(390, 844)); // the size vitest.config.js sets
  store.saveEngineSettings({ depth: 20, lines, memory: 32 });
  history.replaceState({ at: [0], engine: engineOn }, '');
  return showOpening();
}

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

  test('lists a variation inside a variation, the moves after it numbered again', () => {
    showOpening('1. e4 e5 (1... c5 2. Nf3 (2. c3 d5) 2... d6) 2. Nf3 *');

    expect(moveList()).toBe('1.e4 e5 (1...c5 2.Nf3 (2.c3 d5) 2...d6) 2.Nf3');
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

  test('starts a new comment at its top, but keeps the scroll of one that stays', async () => {
    const long = sentence => Array(40).fill(sentence).join(' ');
    showOpening(`1. e4 {${long('King pawn.')}} e5 {${long('Symmetry.')}} *`);
    await button('Next move').click();
    const box = document.querySelector('.comment');
    box.scrollTop = box.scrollHeight;
    const scrolled = box.scrollTop;
    expect(scrolled).toBeGreaterThan(0);

    await stockfishSwitch().click(); // shows the same position again
    expect(box.scrollTop).toBe(scrolled);
    await button('Next move').click();

    expect(comment()).toMatch(/^Symmetry\./);
    expect(box.scrollTop).toBe(0);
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
    await button('Next move').click();
    expect(activeMove()).toBe('2.Nf3'); // along the line of the move played
  });

  test('forgets a selected piece when the board shows another position', async () => {
    const { tree, boardEl } = showOpening();
    await tapSquare(boardEl, 'g1');
    await nextFrame();
    expect(squaresMarked(boardEl, 'selected')).toEqual(['g1']);

    await button('Next move').click();
    await nextFrame();
    expect(squaresMarked(boardEl, 'selected')).toEqual([]);
    await tapMove('e5');
    await tapSquare(boardEl, 'h3'); // would play Nh3 if the knight were still selected

    await expectPosition(boardEl, nodeAt(tree, 'e4 e5'));
    expect(scratchMoves()).toEqual([]);
  });

  test('keeps a selected piece while the position stays: Flip, Stockfish, settings', async () => {
    const { boardEl } = showOpening();
    await tapSquare(boardEl, 'g1');

    for (const action of [
      () => button('Flip board').click(),
      () => button('Previous move').click(), // at the start already
      () => stockfishSwitch().click(),
      async () => {
        await button('Stockfish settings').click();
        await setting('Lines').selectOptions('2'); // a change, which ends Stockfish
        await button('Save').click();
      },
    ]) {
      await action();
      await nextFrame();
      expect(squaresMarked(boardEl, 'selected')).toEqual(['g1']);
      expect(squaresMarked(boardEl, 'move-dest')).toEqual(['f3', 'h3']);
    }
  });

  test('gives every move in the list a touch target of 48px each way', () => {
    showOpening();

    for (const move of document.querySelectorAll('.moves button')) {
      const { width, height } = move.getBoundingClientRect();
      expect([move.textContent, width >= 48 && height >= 48]).toEqual([move.textContent, true]);
    }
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

    expect(location.hash).toBe(`#/drill/${OPENING_ID}`);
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

    expect(scratchShown()).toBe(true);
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
    expect(scratchShown()).toBe(false);
    expect(activeMove()).toBe('2.Nf3!');
  });

  // Opens the opening on 1. e4 in a window of the given size, as showInWindow() does, and plays
  // 13 moves of knights going out and back, which aren't in the PGN and take more rows than the
  // scratch line shows. Returns the last one.
  async function exploreInWindow(width, height, engineOn, lines) {
    const { boardEl } = await showInWindow(width, height, engineOn, lines);
    const knightMoves = [
      ['g8', 'f6'],
      ['g1', 'f3'],
      ['f6', 'g8'],
      ['f3', 'g1'],
    ];
    for (let i = 0; i < 13; i++) await playMove(boardEl, ...knightMoves[i % 4]);
    return document.querySelector('.scratch .active');
  }

  // Phones whose windows, without the system bars, leave the panel little room (with 3 lines at
  // 360x728, see the next test but one).
  test.each([
    ['5 Stockfish lines', 360, 728, true, 5],
    ['Stockfish off', 360, 640, false, 3],
  ])('keeps the scratch move on the board in view with %s at %ix%i', async (...args) => {
    const [, width, height, engineOn, lines] = args;
    const active = await exploreInWindow(width, height, engineOn, lines);

    expect(active.textContent).toBe('Nf6');
    expect(isInView(document.querySelector('.scratch'), active)).toBe(true);
    expect(isInView(document.querySelector('.info'), active)).toBe(true);
  });

  test('shows Stockfish’s lines again when the user steps back into the PGN', async () => {
    // Text 30% larger, as with a larger font size in Android's settings, makes the box of
    // Stockfish's lines and the scratch line scroll to keep the scratch move in view.
    const largerText = document.head.appendChild(document.createElement('style'));
    largerText.textContent = '.info > * { zoom: 1.3 }';
    onTestFinished(() => largerText.remove());
    await exploreInWindow(360, 568, true, 3);
    const info = document.querySelector('.info');
    expect(info.scrollTop).toBeGreaterThan(0);

    for (let i = 0; i < 13; i++) await button('Previous move').click();

    expect(activeMove()).toBe('1.e4');
    expect(info.scrollTop).toBe(0);
  });

  test('shrinks the scratch line to fit, rather than hide Stockfish’s lines', async () => {
    const active = await exploreInWindow(360, 728, true, 3);

    const info = document.querySelector('.info');
    expect(isInView(info, document.querySelector('.engine-lines'))).toBe(true);
    expect(isInView(document.querySelector('.scratch'), active)).toBe(true);
    expect(isInView(info, active)).toBe(true);
  });
});

describe('short windows', () => {
  // Whether the first line of the comment shows in its box, and the box in the panel.
  function commentShows() {
    const info = document.querySelector('.info').getBoundingClientRect();
    const box = document.querySelector('.comment').getBoundingClientRect();
    return box.height > 0 && box.top >= info.top && box.top + 32 <= info.bottom;
  }
  const pageScrolls = () => document.querySelector('#app').scrollHeight > innerHeight;
  // Whether a row of moves, 48px, and the move list's padding, 8px, show in the window.
  function rowOfMovesShows() {
    const box = moveListBox().getBoundingClientRect();
    return Math.min(box.bottom, innerHeight) - box.top >= 48 + 8;
  }

  // Phones that leave the page little room once the system bars are off, and split screens.
  test.each([
    ['Stockfish off', 360, 480, false, 3],
    ['3 Stockfish lines', 412, 560, true, 3],
    ['3 Stockfish lines', 360, 568, true, 3],
    ['5 Stockfish lines', 360, 640, true, 5],
  ])('shows the comment and a row of moves with %s at %ix%i', async (...args) => {
    const [, width, height, engineOn, lines] = args;
    await showInWindow(width, height, engineOn, lines);

    expect(commentShows()).toBe(true);
    expect(rowOfMovesShows()).toBe(true);
  });

  test('scrolls the page in a window too short for the smallest board and panel', async () => {
    await showInWindow(412, 430, false, 3);

    expect(pageScrolls()).toBe(true);
    await userEvent.wheel(document.querySelector('#app'), { delta: { y: innerHeight } });
    await nextFrame();
    expect(rowOfMovesShows()).toBe(true);
  });

  test.each([
    [320, 568],
    [360, 568],
  ])('fits the page, with 3 Stockfish lines, in %ix%i', async (width, height) => {
    await showInWindow(width, height, true, 3);

    expect(pageScrolls()).toBe(false);
    expect(commentShows()).toBe(true);
  });
});

describe('reopening', () => {
  test('reopens on the last PGN move shown, Stockfish as it was, while the app runs', async () => {
    const first = showOpening();
    await stockfishSwitch().click();
    await tapMove('e5');
    await playMove(first.boardEl, 'f1', 'c4');
    first.leave();

    history.pushState({ openedInApp: true }, '', `#/opening/${OPENING_ID}`); // from the library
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

  test('scrolls the move list to the move a scratch line starts from', async () => {
    history.replaceState({ at: Array(80).fill(0) }, '');
    const { boardEl } = showOpening(KNIGHT_SHUFFLE);
    moveListBox().scrollTop = 0;

    await playMove(boardEl, 'e2', 'e4');

    expect(scratchMoves()).toEqual(['41.e4']);
    expect(isInView(moveListBox(), document.querySelector('.moves .left-from'))).toBe(true);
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
    expect(pageState().engine).toBe(true);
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
    expect(pageState().engine).toBe(false);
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

  test('keeps its lines when the position is shown again, without searching again', async () => {
    showOpening();
    await stockfishSwitch().click();
    stockfish.say(info(12, { cp: 30, pv: 'e2e4' }));
    await expect.poll(() => engineLines().length).toBe(1);
    const commandsSent = stockfish.worker.received.length;

    await button('Previous move').click(); // at the start already, while Stockfish searches
    expect(engineLines()).toEqual([['+0.3', '1. e4', 'd12']]);
    stockfish.say('bestmove e2e4');
    await button('Previous move').click(); // and once it has finished

    expect(engineLines()).toEqual([['+0.3', '1. e4', 'd12']]);
    expect(stockfish.worker.received).toHaveLength(commandsSent);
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

  test('leave Stockfish running when saved unchanged', async () => {
    showOpening();
    await stockfishSwitch().click();

    await button('Stockfish settings').click();
    await button('Save').click();

    expect(store.engineSettings()).toEqual({});
    expect(stockfish.workers).toHaveLength(1);
    expect(stockfish.worker.terminated).toBe(false);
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

  test('stay open, saying so, when storage is too full to save them', async () => {
    showOpening();
    await stockfishSwitch().click();
    limitStorage(storageUsed());

    await button('Stockfish settings').click();
    await setting('Depth').selectOptions('16');
    await button('Save').click();

    const message = 'There is not enough storage space left to save these settings.';
    await expect.element(page.getByText(message)).toBeVisible();
    expect(store.engineSettings()).toEqual({});
    expect(stockfish.worker.terminated).toBe(false);
  });
});
