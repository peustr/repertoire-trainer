// opening.js: the opening page, with its board, move list, scratch line and Stockfish (replaced by
// the stand-in of fakeStockfish).
import { beforeEach, describe, expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import * as engine from '../../web/js/engine.js';
import { renderOpening } from '../../web/js/opening.js';
import * as store from '../../web/js/store.js';
import { askGestureZones, pageState } from '../../web/js/ui.js';
import {
  expectPosition,
  isFlipped,
  placement,
  playMove,
  squaresMarked,
  tapSquare,
} from './helpers/board.js';
import { nextFrame } from './helpers/frame.js';
import {
  button,
  doubleText,
  OPENING_ID,
  openingOf,
  scaleText,
  setWindowSize,
  showPage,
  tap,
} from './helpers/pages.js';
import { START } from './helpers/positions.js';
import { fakeStockfish, info } from './helpers/stockfish.js';
import { limitStorage, storageUsed } from './helpers/storage.js';
import { nodeAt, pgnOf } from './helpers/tree.js';

// Its lines: 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5; 1. e4 c5 2. Nf3; 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6.
const ITALIAN =
  '{Main ideas} 1. e4 {King pawn} e5 (1... c5 {Sicilian} 2. Nf3) 2. Nf3! Nc6 3. Bc4 (3. Bb5 a6) ' +
  '3... Bc5 *';

let stockfish;
// Every test uses the same engine.js, which each test starts with ended, whatever the test before
// left.
beforeEach(() => {
  stockfish = fakeStockfish();
  engine.quit();
});

// Restarts the app as Android may: the page's history entry is kept, and the session's storage
// goes with the WebView, which the activity makes anew.
const restart = () => sessionStorage.clear();

// Restarts the app with a history entry saved with Stockfish on or off, the opening left at `at`
// (the child indices from the start) and the board flipped or not.
function restartWith({ at = [], engine = false, flipped = false }) {
  history.replaceState({ remembered: { engine, at: { [OPENING_ID]: at } }, flipped }, '');
  restart();
}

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
// A CSS colour, such as "var(--flame)", as getComputedStyle gives colours.
function colourOf(value) {
  const probe = document.createElement('span');
  probe.style.color = value;
  document.querySelector('#app').append(probe);
  const colour = getComputedStyle(probe).color;
  probe.remove();
  return colour;
}

// Scales every text size of the page, as Android's font size does; its largest doubles them.
function scaleAllText(scale) {
  for (const [selector, size] of [
    ['body', 15],
    ['h1', 18],
    ['.switch', 13.5],
    ['button', 15],
    ['.moves', 15],
    ['.variation', 14],
    ['.caption', 11.5],
    ['.comment', 14],
    ['.engine-lines', 13],
    ['.depth', 12],
  ]) {
    scaleText(selector, size, scale);
  }
}

// Opens the opening on 1. e4, whose comment is "King pawn" in ITALIAN, in a window of the given
// size, with Stockfish on or off and set to show `lines` lines.
async function showInWindow(width, height, engineOn, lines, pgn = ITALIAN) {
  await setWindowSize(width, height);
  store.saveEngineSettings({ depth: 20, lines, memory: 64 });
  restartWith({ at: [0], engine: engineOn });
  return showOpening(pgn);
}

// Opens the opening on 1. e4 in a window of the given size, as showInWindow() does, and plays 13
// moves of knights going out and back, which aren't in the PGN and take more rows than the scratch
// line shows. Returns the last one.
async function exploreInWindow(width, height, engineOn, lines, pgn = ITALIAN) {
  const { boardEl } = await showInWindow(width, height, engineOn, lines, pgn);
  const knightMoves = [
    ['g8', 'f6'],
    ['g1', 'f3'],
    ['f6', 'g8'],
    ['f3', 'g1'],
  ];
  for (let i = 0; i < 13; i++) await playMove(boardEl, ...knightMoves[i % 4]);
  return document.querySelector('.scratch .active');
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
    // The user's moves bold and in ink, the opponent's dimmed.
    const mine = getComputedStyle(document.querySelector('.move.mine'));
    const theirs = getComputedStyle(document.querySelector('.move:not(.mine)'));
    expect(Number(mine.fontWeight)).toBeGreaterThan(Number(theirs.fontWeight));
    expect(mine.color).toBe(colourOf('var(--ink)'));
    expect(theirs.color).toBe(colourOf('var(--muted)'));
    // Each variation on lines of its own, and annotations in flame, apart from the move.
    const variation = document.querySelector('.variation');
    const box = el => el.getBoundingClientRect();
    expect(box(variation).top).toBeGreaterThanOrEqual(box(variation.previousElementSibling).bottom);
    expect(box(variation.nextElementSibling).top).toBeGreaterThanOrEqual(box(variation).bottom);
    expect(getComputedStyle(document.querySelector('.glyphs')).color).toBe(
      colourOf('var(--flame)'),
    );
  });

  test('marks the move on the board, in flame', async () => {
    showOpening();

    await button('Next move').click();

    expect(getComputedStyle(document.querySelector('.active')).backgroundColor).toBe(
      colourOf('var(--flame)'),
    );
  });

  test("shows a Black opening from Black's side, marking Black's moves as the user's", async () => {
    const first = showOpening(ITALIAN, 'black');
    expect(isFlipped(first.boardEl)).toBe(true);
    expect(textOf('.move.mine')).toEqual(['e5', '1...c5', 'Nc6', 'a6', '3...Bc5']);

    await button('Flip board').click(); // to White's side, kept in the page's saved state
    first.leave();
    const { boardEl } = showOpening(ITALIAN, 'black');

    expect(isFlipped(boardEl)).toBe(false);
  });

  test('lists a variation inside a variation, the moves after it numbered again', () => {
    showOpening('1. e4 e5 (1... c5 2. Nf3 (2. c3 d5) 2... d6) 2. Nf3 *');

    expect(moveList()).toBe('1.e4 e5 (1...c5 2.Nf3 (2.c3 d5) 2...d6) 2.Nf3');
  });

  // A call for each variation runs out of stack by 6,500 deep.
  test('lists variations nested 10,000 deep, in boxes 8 deep and in brackets deeper', () => {
    const variation = '(2. Nh4 Ng8 3. Nf3 Nf6 4. Ng1 ';
    const nested = `1. Nf3 Nf6 2. Ng1 ${variation.repeat(10000)}${')'.repeat(10000)} *`;
    const boxes = [];
    showOpening(nested);
    for (let box = document.querySelector('.moves'); (box = box.querySelector('.variation'));)
      boxes.push(box);
    const deepest = boxes.at(-1);
    const deepestMove = [...deepest.querySelectorAll('button')].at(-1);

    expect(boxes).toHaveLength(8);
    expect(deepest.textContent.startsWith('16.Nh4Ng817.Nf3Nf618.Ng1(18.Nh4Ng8')).toBe(true);
    expect(deepest.textContent.match(/\(/g)).toHaveLength(10000 - 8);
    expect(deepest.textContent.match(/\)/g)).toHaveLength(10000 - 8);
    tap(deepestMove); // not userEvent.click, which takes a minute to find one button of 50,000
    expect(deepestMove.classList).toContain('active');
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
    await button('Previous move').click();
    expect(activeMove()).toBe('3.Bc4');
  });

  test('marks the last move on the board, and none at the start', async () => {
    const { boardEl } = showOpening();
    await button('Next move').click();
    expect(squaresMarked(boardEl, 'last-move')).toEqual(['e2', 'e4']);

    await button('Previous move').click();

    expect(squaresMarked(boardEl, 'last-move')).toEqual([]);
  });

  test('hides the comment box on a move without a comment, and on a scratch move', async () => {
    const { boardEl } = showOpening();
    const commentShown = () => document.querySelector('.comment').checkVisibility();

    await tapMove('e5');
    expect(commentShown()).toBe(false);
    await tapMove('1.e4');
    expect(commentShown()).toBe(true);
    await playMove(boardEl, 'd7', 'd5');
    expect(commentShown()).toBe(false);
  });

  test("shows each game's comment on a move on a line of its own", async () => {
    showOpening(pgnOf('1. e4 {Best by test} *', '1. e4 {Popular} *'));

    await button('Next move').click();

    expect(comment()).toBe('Best by test\nPopular');
  });

  test('wraps a long link in a comment inside its box on a small phone', async () => {
    await setWindowSize(360, 780);
    showOpening('1. e4 {Explained in https://lichess.org/study/9bJfGq2W/xY3kLm8PqR7sT2uV#14} *');

    await button('Next move').click();

    const box = document.querySelector('.comment');
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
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
    const outline = selector => getComputedStyle(document.querySelector(selector)).boxShadow;
    expect(outline('.moves .left-from')).not.toBe(outline('.moves .move:not(.left-from)'));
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

  test('keeps the focus on a scratch move tapped, as on a move of the move list', async () => {
    await exploreBishopsOpening();
    const bishop = document.querySelector('.scratch button');

    await userEvent.click(bishop);

    expect(activeMove()).toBe('2.Bc4');
    expect(document.activeElement).toBe(bishop);
  });

  test('drops the scratch line when a move of the PGN is tapped', async () => {
    await exploreBishopsOpening();

    await tapMove('2.Nf3!');

    expect(scratchMoves()).toEqual([]);
    expect(scratchShown()).toBe(false);
    expect(activeMove()).toBe('2.Nf3!');
  });

  test('drops the scratch line when the move it starts from is tapped', async () => {
    await exploreBishopsOpening();

    await tapMove('e5');

    expect(scratchMoves()).toEqual([]);
    expect(activeMove()).toBe('e5');
  });

  test("numbers a scratch line that starts with Black's move", async () => {
    const { boardEl } = showOpening();
    await tapMove('2.Nf3!');

    await playMove(boardEl, 'a7', 'a6');

    expect(scratchMoves()).toEqual(['2...a6']);
  });

  test('castles queenside when the king moves two squares or onto its rook', async () => {
    for (const to of ['c1', 'a1']) {
      const { boardEl, leave } = showOpening('1. d4 d5 2. Nc3 Nc6 3. Bf4 Bf5 4. Qd2 Qd7 *');
      for (let i = 0; i < 8; i++) await button('Next move').click();

      await playMove(boardEl, 'e1', to);

      expect(scratchMoves()).toEqual(['5.O-O-O']);
      await expect
        .poll(() => placement(boardEl))
        .toBe('r3kbnr/pppqpppp/2n5/3p1b2/3P1B2/2N5/PPPQPPPP/2KR1BNR');
      leave();
    }
  });

  // Phones whose windows, without the system bars, leave the panel little room. The scratch line
  // shrinks to fit, rather than hide Stockfish's lines.
  test.each([
    ['5 Stockfish lines', 360, 728, true, 5],
    ['Stockfish off', 360, 640, false, 3],
  ])('keeps the scratch move on the board in view with %s at %ix%i', async (...args) => {
    const [, width, height, engineOn, lines] = args;
    const active = await exploreInWindow(width, height, engineOn, lines);

    expect(active.textContent).toBe('Nf6');
    const info = document.querySelector('.info');
    expect(isInView(document.querySelector('.scratch'), active)).toBe(true);
    expect(isInView(info, active)).toBe(true);
    if (engineOn) expect(isInView(info, document.querySelector('.engine-lines'))).toBe(true);
  });
});

// Chessground tells the page of a move a millisecond after it is made. `action` runs in the tap
// that makes the move, after chessground has taken it, so that it comes in between.
async function playMoveThen(boardEl, from, to, action) {
  await tapSquare(boardEl, from);
  boardEl.addEventListener('mousedown', action, { once: true });
  await tapSquare(boardEl, to);
  await new Promise(resolve => setTimeout(resolve, 10));
}

describe('a move chessground reports late', () => {
  test('is dropped if another position was shown in the meantime', async () => {
    const { boardEl } = showOpening('1. e4 e5 *');

    await playMoveThen(boardEl, 'e2', 'e4', () => button('Next move').element().click());

    expect(activeMove()).toBe('1.e4');
    expect(scratchMoves()).toEqual([]);
  });

  // Two of the tree's positions can be the same, reached by moves in another order: here, after
  // 2...d5 in each game, which go on differently.
  test('is dropped if the same position, reached another way, was shown meanwhile', async () => {
    const { boardEl } = showOpening('1. Nf3 Nf6 2. d4 d5 3. c4 *\n\n1. d4 Nf6 2. Nf3 d5 3. e3 *');
    const [firstD5, secondD5] = [...document.querySelectorAll('button.move')].filter(
      el => el.textContent === 'd5',
    );
    await userEvent.click(firstD5);

    await playMoveThen(boardEl, 'c2', 'c4', () => secondD5.click());

    expect(document.querySelector('.active')).toBe(secondD5);
    expect(scratchMoves()).toEqual([]);
  });

  test('is dropped if the page was left in the meantime', async () => {
    const { boardEl, leave } = showOpening('1. e4 e5 *');
    await stockfishSwitch().click();
    expect(stockfish.workers).toHaveLength(1);

    await playMoveThen(boardEl, 'e2', 'e4', leave);

    expect(stockfish.workers).toHaveLength(1); // Stockfish isn't started again for the move
    expect(stockfish.worker.terminated).toBe(true);
  });
});

describe('the back gesture', () => {
  // MainActivity tells the page how far Android's back gesture reaches in from each side of the
  // window (appGestureZones()). The page is at most 520px wide, in the middle: on a wider screen
  // the zones reach less of the board, or none of it.
  test.each([412, 560, 800])(
    "keeps the board clear of the back gesture's zones, narrowed only by their reach, %ipx wide",
    async width => {
      await setWindowSize(width, 915);
      const { boardEl } = showOpening();
      const widthWithoutZones = boardEl.getBoundingClientRect().width;

      window.appGestureZones(30, 30);
      onTestFinished(() => window.appGestureZones(0, 0));

      const box = boardEl.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(30);
      expect(box.right).toBeLessThanOrEqual(innerWidth - 30);
      expect(box.width).toBeCloseTo(Math.min(widthWithoutZones, innerWidth - 60), 0);
      expect(box.width).toBeCloseTo(box.height, 0);
    },
  );

  // As the page starts, it asks the activity, through the object the activity adds to it.
  test('lays the board out clear of the zones that the activity gives as the page starts', () => {
    window.android = { gestureZones: () => '[30, 20]' };
    onTestFinished(() => {
      delete window.android;
      window.appGestureZones(0, 0);
    });

    askGestureZones();
    const { boardEl } = showOpening();

    const box = boardEl.getBoundingClientRect();
    expect(box.left).toBeGreaterThanOrEqual(30);
    expect(box.right).toBeLessThanOrEqual(innerWidth - 20);
  });

  test('gives the board the whole width in a desktop browser, which has no such zones', () => {
    askGestureZones();
    const { boardEl } = showOpening();

    const box = boardEl.getBoundingClientRect();
    expect(box.left).toBeCloseTo(0, 0);
    expect(box.right).toBeCloseTo(innerWidth, 0);
  });
});

describe('short windows', () => {
  test("shows a kept scratch line's moves on the PGN move, at the largest font size", async () => {
    scaleAllText(2);
    await exploreInWindow(360, 780, true, 3, `1. e4 {${'A plan to remember. '.repeat(12)}} e5 *`);

    for (let i = 0; i < 13; i++) await button('Previous move').click();

    const scratch = document.querySelector('.scratch');
    expect(isInView(scratch, scratch.querySelector('button'))).toBe(true);
  });

  // Where even the smallest board and panel don't fit, the page scrolls.
  test.each([
    [320, 568],
    [412, 560],
  ])(
    'keeps the scratch move on the board in the window, which scrolls, at %ix%i',
    async (...size) => {
      await exploreInWindow(...size, true, 5);

      await button('Previous move').click();
      await button('Next move').click();

      const active = document.querySelector('.scratch .active');
      expect(active.textContent).toBe('Nf6');
      const { top, bottom } = active.getBoundingClientRect();
      expect(top).toBeGreaterThanOrEqual(0);
      expect(bottom).toBeLessThanOrEqual(innerHeight);
    },
  );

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
    if (engineOn) {
      const info = document.querySelector('.info').getBoundingClientRect();
      const linesBox = document.querySelector('.engine-lines').getBoundingClientRect();
      expect(linesBox.top >= info.top && linesBox.bottom <= info.bottom).toBe(true);
    }
  });

  // A scratch line kept while the board is back on the commented PGN move it starts from. The
  // smallest panel has room for a line of the comment and a row of the scratch line, so a longer
  // comment gives up its other lines, which its box scrolls to; once the board has the window's
  // width, the panel grows, and a longer comment shows whole.
  const twoLines = 'King pawn: it opens lines for the queen and the king’s bishop';
  test.each([
    ['a one-line comment', 360, 568, 'King pawn', true],
    ['a two-line comment', 360, 568, twoLines, false],
    ['a two-line comment', 360, 780, twoLines, true],
  ])('keeps a scratch line in view with %s and 3 Stockfish lines at %ix%i', async (...args) => {
    const [, width, height, text, wholeComment] = args;
    const { boardEl } = await showInWindow(width, height, true, 3, `1. e4 {${text}} e5 *`);
    await playMove(boardEl, 'a7', 'a6');
    await playMove(boardEl, 'a2', 'a3');
    await button('Previous move').click();
    await button('Previous move').click();

    expect(activeMove()).toBe('1.e4');
    expect(scratchMoves()).toEqual(['1...a6', '2.a3']);
    const info = document.querySelector('.info');
    for (const box of info.children) expect(isInView(info, box), box.className).toBe(true);
    expect(info.getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight);
    const comment = document.querySelector('.comment');
    expect(comment.scrollHeight <= comment.clientHeight).toBe(wholeComment);
  });

  // Stockfish's lines take room from the scratch line, but the page stays where it is, as the
  // finger is on the switch.
  test('leaves the page where it is when Stockfish is switched on', async () => {
    await exploreInWindow(320, 568, false, 5);
    const app = document.querySelector('#app');
    const scrolled = app.scrollTop;

    await stockfishSwitch().click();
    await nextFrame();

    expect(app.scrollTop).toBe(scrolled);
  });

  test('scrolls the page in a window too short for the smallest board and panel', async () => {
    const { boardEl } = await showInWindow(412, 430, false, 3);

    expect(boardEl.getBoundingClientRect().width).toBeCloseTo(240, 0); // the smallest board
    expect(pageScrolls()).toBe(true);
    await userEvent.wheel(document.querySelector('#app'), { delta: { y: innerHeight } });
    await nextFrame();
    expect(rowOfMovesShows()).toBe(true);
  });

  test('keeps a long scratch line to two rows, in a tall window, scrolling the rest', async () => {
    await exploreInWindow(390, 1200, false, 3);

    const scratch = document.querySelector('.scratch');
    expect(scratch.scrollHeight).toBeGreaterThan(scratch.clientHeight);
    expect(scratch.getBoundingClientRect().height).toBeLessThanOrEqual(102); // two rows
  });

  // The smallest windows that the smallest board and panel fit, with 3 Stockfish lines; and windows
  // they fit at Android's largest font size, which doubles the text while the boxes' paddings and
  // the rows of moves, 48px, stay as they are.
  test.each([
    [3, 320, 612, false],
    [3, 360, 612, false],
    [3, 360, 740, true],
    [5, 412, 850, true],
  ])('fits the page, with %i Stockfish lines, in %ix%i; largest font size: %s', async (...args) => {
    const [lines, width, height, largestFont] = args;
    if (largestFont) scaleAllText(2);
    await showInWindow(width, height, true, lines);

    expect(pageScrolls()).toBe(false);
    expect(commentShows()).toBe(true);
    expect(rowOfMovesShows()).toBe(true);
    const info = document.querySelector('.info');
    expect(isInView(info, document.querySelector('.engine-lines'))).toBe(true);
  });
});

describe('the header', () => {
  const header = () => document.querySelector('header');
  const title = () => document.querySelector('h1');

  // The font size of Android's settings scales all text: 130% and 200% are among its sizes. Here
  // the font sizes are set instead, which in a browser scales em too, as Android doesn't
  // (style.css); the activity tests check the page at Android's largest size (MainActivityTest.kt).
  test.each([
    [1.3, 320],
    [2, 390],
  ])('keeps the name on one line at %sx the font size, %spx wide', async (scale, width) => {
    const largerText = document.head.appendChild(document.createElement('style'));
    // Every text of the header grows: its own (15px), the title's (18px) and the switch's (13.5px).
    largerText.textContent = [
      `header { font-size: ${15 * scale}px }`,
      `h1 { font-size: ${18 * scale}px }`,
      `.switch { font-size: ${13.5 * scale}px }`,
    ].join('\n');
    onTestFinished(() => largerText.remove());
    await showInWindow(width, 844, false, 3);

    // "Italian" takes one line: the controls move to a second row rather than leave it too little
    // room, in which it would be broken over two lines.
    const lineHeight = parseFloat(getComputedStyle(title()).lineHeight);
    expect(title().getBoundingClientRect().height).toBeLessThan(1.5 * lineHeight);
    expect(title().scrollWidth).toBeLessThanOrEqual(title().clientWidth);
    for (const control of header().querySelectorAll('button, .switch'))
      expect(control.getBoundingClientRect().right).toBeLessThanOrEqual(width);
  });

  test.each([
    ['Italian Game', 320, 'whole'],
    ['Sicilian Defence: Najdorf Variation, English Attack', 360, 'cut short'],
  ])('shows "%s" beside the controls %ipx wide, on two lines at most: %s', async (...example) => {
    const [name, width, shown] = example;
    await setWindowSize(width, 640);
    const [opening, tree] = openingOf(ITALIAN);
    showPage('opening', renderOpening, { ...opening, name }, tree);

    expect(header().getBoundingClientRect().height).toBeLessThan(60);
    const switchTop = document.querySelector('.switch').getBoundingClientRect().top;
    expect(switchTop).toBeLessThan(title().getBoundingClientRect().bottom);
    expect(title().scrollHeight > title().clientHeight ? 'cut short' : 'whole').toBe(shown);
  });
});

describe('the controls under the board', () => {
  // At Android's largest font size, 200%, in a window 280px wide.
  test('fit a narrow window at the largest font size, each a 48px touch target', async () => {
    await setWindowSize(280, 700);
    scaleAllText(2);
    showOpening();

    const app = document.querySelector('#app');
    expect(app.scrollWidth).toBe(app.clientWidth); // the page doesn't scroll sideways
    for (const control of document.querySelectorAll('.controls button')) {
      expect(control.scrollWidth).toBeLessThanOrEqual(control.clientWidth);
      expect(control.getBoundingClientRect().width).toBeGreaterThanOrEqual(48);
    }
  });
});

describe('reopening', () => {
  test('reopens on the last PGN move shown, Stockfish as it was, while the app runs', async () => {
    const first = showOpening();
    await stockfishSwitch().click();
    await tapMove('e5');
    await playMove(first.boardEl, 'f1', 'c4'); // a scratch line, which isn't kept
    first.leave();

    history.pushState({ openedInApp: true }, '', `#/opening/${OPENING_ID}`); // from the library
    const { tree, boardEl } = showOpening();

    expect(activeMove()).toBe('e5');
    expect(scratchMoves()).toEqual([]);
    await expectPosition(boardEl, nodeAt(tree, 'e4 e5'));
    await expect.element(stockfishSwitch()).toBeChecked();
    expect(stockfish.worker.received).toContain(`position fen ${nodeAt(tree, 'e4 e5').fen}`);
  });

  // After Android restores the app's pages, Back loads the page anew on the library's entry,
  // which holds what was remembered when the library last showed.
  test('reopens where it was left, Stockfish as it was, on Back from a restored page', async () => {
    const first = showOpening();
    await stockfishSwitch().click();
    await tapMove('3.Bc4');
    first.leave();

    history.replaceState({ remembered: { engine: false, at: {} } }, '');
    showOpening();

    expect(activeMove()).toBe('3.Bc4');
    await expect.element(stockfishSwitch()).toBeChecked();
  });

  test('reopens on the last move shown, Stockfish as it was, after Android restarts', async () => {
    const first = showOpening();
    await stockfishSwitch().click();
    await tapMove('3.Bc4');
    first.leave();

    restart();
    const { tree } = showOpening();

    expect(activeMove()).toBe('3.Bc4');
    await expect.element(stockfishSwitch()).toBeChecked();
    expect(stockfish.worker.received).toContain(
      `position fen ${nodeAt(tree, 'e4 e5 Nf3 Nc6 Bc4').fen}`,
    );
  });

  test('reopens at the start when the moves it was left on are not in its tree', async () => {
    restartWith({ at: [0, 5] });

    const { boardEl } = showOpening();

    expect(activeMove()).toBeUndefined();
    await expectPosition(boardEl, { fen: START });
  });

  test('takes the position, Stockfish and flip from a restarted app’s saved state', async () => {
    restartWith({ at: [0, 0, 0], engine: true, flipped: true });

    const { tree, boardEl } = showOpening();

    expect(activeMove()).toBe('2.Nf3!');
    await expectPosition(boardEl, nodeAt(tree, 'e4 e5 Nf3'));
    expect(isFlipped(boardEl)).toBe(true);
    expect(stockfish.worker.received).toContain(`position fen ${nodeAt(tree, 'e4 e5 Nf3').fen}`);
  });

  // In a window too short for the page, which then scrolls too.
  test('scrolls the move list, and nothing else, to show the move on the board', async () => {
    await setWindowSize(412, 430);
    restartWith({ at: Array(80).fill(0) });

    showOpening(KNIGHT_SHUFFLE);

    expect(moveListBox().scrollTop).toBeGreaterThan(0);
    expect(isInView(moveListBox(), document.querySelector('.moves .active'))).toBe(true);
    expect(document.querySelector('#app').scrollHeight).toBeGreaterThan(innerHeight);
    expect(document.querySelector('#app').scrollTop).toBe(0);
    expect(document.scrollingElement.scrollTop).toBe(0);
  });

  test('reopens each opening at its own last move', async () => {
    // Opens an opening of that id from the library, in a history entry of its own.
    const reopen = id => {
      history.pushState({ openedInApp: true }, '', `#/opening/${id}`);
      const [opening, tree] = openingOf(ITALIAN);
      return showPage('opening', renderOpening, { ...opening, id }, tree);
    };
    const first = reopen('first');
    await tapMove('e5');
    first.leave();
    const second = reopen('second');
    await tapMove('3.Bc4');
    second.leave();

    reopen('first');
    expect(activeMove()).toBe('e5');
  });

  test('leaves the move list where it is while the move on the board is in view', async () => {
    showOpening(KNIGHT_SHUFFLE);
    moveListBox().scrollTop = 3 * 48; // the user scrolled down three rows
    const box = moveListBox().getBoundingClientRect();
    const firstShown = [...document.querySelectorAll('button.move')].find(
      move => move.getBoundingClientRect().top >= box.top,
    );
    await userEvent.click(firstShown);
    const scrolled = moveListBox().scrollTop;
    const active = () => document.querySelector('.moves .active');
    const row = active().getBoundingClientRect().top;

    while (active().getBoundingClientRect().top === row) await button('Next move').click();

    expect(isInView(moveListBox(), active())).toBe(true);
    expect(moveListBox().scrollTop).toBe(scrolled);
  });

  test('scrolls the move list up to the move on the board', async () => {
    showOpening(KNIGHT_SHUFFLE);
    await button('Next move').click();
    moveListBox().scrollTop = moveListBox().scrollHeight; // the user scrolled down

    await button('Next move').click();

    expect(isInView(moveListBox(), document.querySelector('.moves .active'))).toBe(true);
  });

  test('keeps the move on the board in view as the window changes size', async () => {
    await setWindowSize(412, 915);
    restartWith({ at: Array(80).fill(0) });
    showOpening(KNIGHT_SHUFFLE);

    await setWindowSize(360, 640);
    await nextFrame();
    await nextFrame(); // the frame after the page is laid out anew

    expect(isInView(moveListBox(), document.querySelector('.moves .active'))).toBe(true);
  });

  test("keeps the move on the board in view as only the window's height changes", async () => {
    await setWindowSize(412, 915);
    restartWith({ at: Array(80).fill(0) });
    showOpening(KNIGHT_SHUFFLE);
    await nextFrame();
    await nextFrame(); // the page has laid itself out

    await setWindowSize(412, 560);
    await nextFrame();
    await nextFrame(); // the frame after the page is laid out anew

    expect(isInView(moveListBox(), document.querySelector('.moves .active'))).toBe(true);
  });

  // As when the app's font arrives in place of the one shown until then.
  test('keeps the move on the board in view as the moves wrap anew', async () => {
    restartWith({ at: Array(80).fill(0) });
    showOpening(KNIGHT_SHUFFLE);
    await nextFrame();
    await nextFrame(); // the page has laid itself out

    doubleText('.moves', 15);
    await nextFrame();
    await nextFrame(); // the frame after the page is laid out anew

    expect(isInView(moveListBox(), document.querySelector('.moves .active'))).toBe(true);
  });

  // Until the app's font arrives, another shows (font-display: swap): here a narrower copy of it,
  // for the moves up to the marked one, which then fits on the row of the move before it. In the
  // font that arrives it starts the next row, and the move list keeps its height: neither box that
  // the page observes changes size.
  test('keeps the move on the board in view as the moves wrap anew in a new font', async () => {
    await setWindowSize(400, 812);
    const url = '/web/vendor/inter-latin-wght-normal.woff2';
    const shownFirst = new FontFace('Shown first', `url(${url}?first)`, { sizeAdjust: '94%' });
    const arriving = new FontFace('Arriving', `url(${url}?arriving)`);
    const style = document.head.appendChild(document.createElement('style'));
    style.textContent = ".move:not(.active ~ .move) { font-family: 'Arriving', 'Shown first' }";
    onTestFinished(() => {
      style.remove();
      document.fonts.delete(shownFirst);
      document.fonts.delete(arriving);
    });
    document.fonts.add(shownFirst);
    await shownFirst.load();
    restartWith({ at: Array(39).fill(0) }); // at 20.Nh2
    showOpening(
      '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O ' +
        '9. h3 Nb8 10. d4 Nbd7 11. Nbd2 Bb7 12. Bc2 Re8 13. Nf1 Bf8 14. Ng3 g6 15. a4 c5 ' +
        '16. d5 c4 17. Be3 Qc7 18. Qd2 Nc5 19. Bh6 Be7 20. Nh2 Nfd7 21. Ng4 *',
    );
    await nextFrame();
    await nextFrame(); // the page has laid itself out
    const marked = document.querySelector('.moves .active');
    const listHeight = document.querySelector('.moves').offsetHeight;
    expect(isInView(moveListBox(), marked)).toBe(true);

    document.fonts.add(arriving);
    await arriving.load();
    await nextFrame();

    expect(document.querySelector('.moves').offsetHeight).toBe(listHeight);
    expect(isInView(moveListBox(), marked)).toBe(true);
  });

  test('scrolls the move list to the move a scratch line starts from', async () => {
    restartWith({ at: Array(80).fill(0) });
    const { boardEl } = showOpening(KNIGHT_SHUFFLE);
    moveListBox().scrollTop = 0;

    await playMove(boardEl, 'e2', 'e4');

    expect(scratchMoves()).toEqual(['41.e4']);
    expect(isInView(moveListBox(), document.querySelector('.moves .left-from'))).toBe(true);
  });
});

// The first text `san` of a Stockfish line, as a range of the page.
function rangeOf(lineEl, san) {
  const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT);
  let text;
  while ((text = walker.nextNode()) && !text.data.includes(san));
  const range = document.createRange();
  range.setStart(text, text.data.indexOf(san));
  range.setEnd(text, text.data.indexOf(san) + san.length);
  return range;
}

// The width of a text in an element's font.
function textWidth(el, text) {
  const context = document.createElement('canvas').getContext('2d');
  context.font = getComputedStyle(el).font;
  return context.measureText(text).width;
}

// Where an element's text is drawn, from a screenshot: the x of each of its columns with a pixel
// much lighter than the dark page (style.css).
async function inkColumns(el) {
  const box = el.getBoundingClientRect();
  const image = new Image();
  const shot = await page.screenshot({ element: el, base64: true, save: false });
  image.src = `data:image/png;base64,${shot}`;
  await image.decode();
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  const columns = [];
  for (let x = 0; x < image.width; x++) {
    for (let y = 0; y < image.height; y++) {
      if (data[(y * image.width + x) * 4] > 100) {
        columns.push(box.left + (x * box.width) / image.width);
        break;
      }
    }
  }
  return columns;
}

// How the text `san` of a Stockfish line shows: 'whole', 'cut' by a box around it (counting the
// ellipsis that a box with its text cut short draws at its end), or 'none' of it, as out of the
// sight of any such box.
function howShown(lineEl, san) {
  const range = rangeOf(lineEl, san);
  const shown = range.getBoundingClientRect();
  let how = 'whole';
  const outside = lineEl.parentElement;
  for (let box = range.startContainer.parentElement; box !== outside; box = box.parentElement) {
    const style = getComputedStyle(box);
    if (style.overflowX === 'visible') continue;
    const sight = box.getBoundingClientRect();
    if (shown.bottom <= sight.top || shown.top >= sight.bottom || shown.left >= sight.right) {
      return 'none';
    }
    const cutShort = box.scrollWidth > box.clientWidth && style.textOverflow === 'ellipsis';
    const ellipsis = cutShort ? textWidth(box, '…') : 0;
    const end = sight.right - parseFloat(style.paddingRight) - ellipsis;
    if (shown.left < sight.left || shown.right > end) how = 'cut';
  }
  return how;
}
const shownWhole = (lineEl, san) => howShown(lineEl, san) === 'whole';

describe('Stockfish', () => {
  // The start position's best line by Stockfish, twelve moves long.
  const BEST_LINE = 'e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d4 e5d4 c3d4 c5b4';
  // Lines from the Ruy Lopez below: three from Black's 10th move (10... Nbd7 11. Nbd2 Bb7 12. Bc2
  // Re8, 10... Bb7 11. Nbd2 Re8 12. Bc2 Bf8, and 10... a5 11. Nbd2 Bb7 12. Bc2 Re8), and one from
  // White's 11th (11. Nbd2 Bb7 12. Bc2 Re8 13. Nf1).
  const BLACKS_10TH = 'b8d7 b1d2 c8b7 b3c2 f8e8';
  const BLACKS_BISHOP = 'c8b7 b1d2 f8e8 b3c2 e7f8';
  const BLACKS_PAWN = 'a6a5 b1d2 c8b7 b3c2 f8e8';
  const WHITES_11TH = 'b1d2 c8b7 b3c2 f8e8 d2f1';

  const RUY_LOPEZ =
    '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O ' +
    '9. h3 Nb8 10. d4 Nbd7 *';

  test("shows a line's first move whole at the largest font size on a narrow screen", async () => {
    await setWindowSize(320, 640);
    scaleAllText(2);
    restartWith({ at: Array(19).fill(0), engine: true });
    showOpening(RUY_LOPEZ);

    stockfish.say(info(12, { cp: 20, pv: BLACKS_10TH }));

    await expect.poll(engineLines).toHaveLength(1);
    const line = document.querySelector('.engine-lines .line');
    expect(shownWhole(line, 'Re8')).toBe(false); // the row is too narrow for the whole line
    expect(shownWhole(line, 'Nbd7')).toBe(true);
  });

  // A part of a move number reads as another number: "1…" for "10...". The number goes only when
  // it doesn't fit beside the first move. A part of the " …" that ends the later moves reads as a
  // full stop, and "…" without the space as a move cut short ("e5…"): they go when it doesn't fit.
  // A later move's number shows only with its move: "12. …" reads as a move cut short.
  test.each([
    { width: 335, scale: 1, ply: 19, pv: BLACKS_10TH, number: '10...', first: 'Nbd7' },
    { width: 320, scale: 2, ply: 0, pv: BEST_LINE, number: '1.', first: 'e4' },
    { width: 412, scale: 1.15, ply: 0, pv: BEST_LINE, number: '1.', first: 'e4' },
    { width: 393, scale: 1.5, ply: 19, pv: BLACKS_10TH, number: '10...', first: 'Nbd7' },
    { width: 412, scale: 1.8, ply: 19, pv: BLACKS_10TH, number: '10...', first: 'Nbd7' },
    { width: 360, scale: 2, ply: 19, pv: BLACKS_10TH, number: '10...', first: 'Nbd7' },
    { width: 320, scale: 2, ply: 19, pv: BLACKS_10TH, number: '10...', first: 'Nbd7' },
    { width: 320, scale: 2, ply: 19, pv: BLACKS_BISHOP, number: '10...', first: 'Bb7' },
    { width: 286, scale: 2, ply: 19, pv: BLACKS_PAWN, number: '10...', first: 'a5' },
    { width: 393, scale: 2, ply: 20, pv: WHITES_11TH, number: '11.', first: 'Nbd2' },
  ])(
    'shows the move number and the "…" whole or not at all: $first, $width px wide, text ×$scale',
    async ({ width, scale, ply, pv, number, first }) => {
      await setWindowSize(width, 800);
      scaleAllText(scale);
      restartWith({ at: Array(ply).fill(0), engine: true });
      showOpening(RUY_LOPEZ);

      stockfish.say(info(12, { cp: 20, pv }));

      await expect.poll(engineLines).toHaveLength(1);
      const line = document.querySelector('.engine-lines .line');
      expect(howShown(line, first)).toBe('whole');
      const shown = howShown(line, number);
      expect(shown).not.toBe('cut');
      const box = text => rangeOf(line, text).getBoundingClientRect();
      if (shown === 'whole') {
        expect(box(number).top).toBeCloseTo(box(first).top, 0); // on the first move's row
        expect(box(number).right).toBeLessThanOrEqual(box(first).left);
      } else {
        const room = line.querySelector('.pv').getBoundingClientRect().width;
        expect(box(`${number} `).width + box(first).width).toBeGreaterThan(room);
      }
      const rest = line.querySelector('.pv-rest');
      if (rest.getBoundingClientRect().top < box(first).bottom) {
        expect(rest.getBoundingClientRect().width).toBeGreaterThanOrEqual(textWidth(rest, ' …'));
        // Past the later moves shown whole, the row draws only the "…": no part of a move.
        const end = rest.getBoundingClientRect().right - textWidth(rest, '…');
        const shownTo = Math.max(
          rest.getBoundingClientRect().left,
          ...[...rest.children]
            .map(move => move.getBoundingClientRect().right)
            .filter(x => x <= end),
        );
        const drawn = await inkColumns(line.querySelector('.pv-moves'));
        const ellipsis = drawn.filter(x => x > shownTo);
        const ellipsisStart = Math.min(...ellipsis);
        expect(Math.max(...ellipsis) - ellipsisStart).toBeLessThanOrEqual(textWidth(rest, '…'));
        // and a space before it: the gap is a space wider than the gap between two letters
        const moveEnd = Math.max(...drawn.filter(x => x < ellipsisStart));
        expect(ellipsisStart - moveEnd).toBeGreaterThanOrEqual(textWidth(rest, ' '));
        const drawnIn = san => {
          const { left, right } = rangeOf(line, san).getBoundingClientRect();
          return drawn.some(x => x >= left && x <= right && x < ellipsisStart);
        };
        for (const [, laterNumber, move] of rest.textContent.matchAll(/(\d+\.) (\S+)/g)) {
          expect(drawnIn(laterNumber)).toBe(drawnIn(move));
        }
      }
    },
  );

  // A promotion, as long a move as there is, as the first move of Stockfish's line at the largest
  // font size.
  async function showPromotionLine(width) {
    await setWindowSize(width, 800);
    scaleAllText(2);
    restartWith({ at: Array(8).fill(0), engine: true });
    showOpening('1. e4 d5 2. exd5 e5 3. dxe6 Nf6 4. e7 Nc6 *');
    stockfish.say(info(12, { cp: 900, pv: 'e7d8q e8d8 b1c3' })); // White's, to move
    await expect.poll(engineLines).toHaveLength(1);
    return document.querySelector('.engine-lines .line');
  }

  // It nearly fills the row of the narrowest phone, once the move number goes with its space.
  test('shows a long first move whole on the narrowest phone', async () => {
    const line = await showPromotionLine(320);

    expect(howShown(line, '5.')).toBe('none');
    expect(howShown(line, 'exd8=Q+')).toBe('whole');
  });

  // A narrower window cuts it. Its start shows, which tells the move.
  test("shows the start of a first move too long for a line's row", async () => {
    const line = await showPromotionLine(300);

    expect(howShown(line, 'exd8=Q+')).toBe('cut');
    const start = rangeOf(line, 'exd8=Q+').getBoundingClientRect().left;
    expect(start).toBeGreaterThanOrEqual(line.querySelector('.pv').getBoundingClientRect().left);
  });

  test('fits each line in its row at the largest font size', async () => {
    scaleAllText(2);
    showOpening();
    await stockfishSwitch().click();

    stockfish.say(
      info(12, { multipv: 1, cp: 30, pv: BEST_LINE }),
      info(12, { multipv: 2, cp: 22, pv: 'd2d4' }),
      info(12, { multipv: 3, cp: 20, pv: 'g1f3' }),
    );

    await expect.poll(engineLines).toHaveLength(3);
    for (const line of document.querySelectorAll('.engine-lines .line')) {
      expect(line.scrollHeight).toBeLessThanOrEqual(line.clientHeight);
    }
  });

  test('shows its lines and the eval bar while on, and ends when turned off', async () => {
    showOpening();
    expect(evalBar().hidden).toBe(true);

    await stockfishSwitch().click();
    expect(engineMessage()).toBe('Analysing…');
    expect(evalBar().hidden).toBe(false);
    expect(pageState().remembered.engine).toBe(true);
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
    expect(pageState().remembered.engine).toBe(false);
  });

  test('cuts a line too long for the page short, keeping its depth in view', async () => {
    showOpening();
    await stockfishSwitch().click();

    stockfish.say(info(12, { multipv: 1, cp: 30, pv: BEST_LINE }));
    await expect.poll(() => engineLines().length).toBe(1);

    const box = document.querySelector('.engine-lines').getBoundingClientRect();
    const line = document.querySelector('.engine-lines .line');
    expect(line.querySelector('.depth').getBoundingClientRect().right).toBeLessThanOrEqual(
      box.right,
    );
    expect(shownWhole(line, '1.')).toBe(true); // the later moves give way first
    expect(shownWhole(line, 'e4')).toBe(true);
    const space = rangeOf(line, 'e4').getBoundingClientRect().left;
    expect(space - rangeOf(line, '1.').getBoundingClientRect().right).toBeGreaterThan(2);
    expect(shownWhole(line, 'exd4')).toBe(false);
    // The moves cut short end in "…": the text that isn't drawn can't be measured, so the styles
    // that cut it are checked.
    const cutMoves = line.querySelector('.pv-rest');
    expect(cutMoves.scrollWidth).toBeGreaterThan(cutMoves.clientWidth);
    expect(getComputedStyle(cutMoves)).toMatchObject({
      overflowX: 'hidden',
      textOverflow: 'ellipsis',
    });
  });

  // Stockfish's lines take as much room as the settings ask for from the moment it is on, so that
  // the move list stays where it is, the move on the board in view.
  test.each([1, 3, 5])('keeps the move list in place as %i lines arrive', async lines => {
    store.saveEngineSettings({ depth: 20, lines, memory: 64 });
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
    store.saveEngineSettings({ depth: 20, lines: 5, memory: 64 });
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
    restartWith({ engine: true });
    showOpening();

    stockfish.say(info(10, { ...score, pv: 'e2e4' }));

    await expect.poll(() => engineLines()[0]?.[0]).toBe(shown);
  });

  test('fills the eval bar for the side that mates', async () => {
    restartWith({ engine: true });
    showOpening();

    stockfish.say(info(20, { mate: 5, pv: 'e2e4' }));
    await expect.poll(whiteShareOfBar).toBe(100);
    stockfish.say(info(21, { mate: -5, pv: 'e2e4' }));
    await expect.poll(whiteShareOfBar).toBe(0);
  });

  test('fills the eval bar no further for a score above 10 pawns, as Lichess does', async () => {
    restartWith({ engine: true });
    showOpening();

    stockfish.say(info(20, { cp: 1500, pv: 'e2e4' }));

    await expect.poll(whiteShareOfBar).toBeCloseTo(97.54, 1); // as for 1000 centipawns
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
    restartWith({ at: Array(plies - 1).fill(0), engine: true }); // the move before
    showOpening(pgn);

    await button('Next move').click();

    expect(engineMessage()).toBe(message);
    expect(whiteShareOfBar()).toBe(bar);
    expect(stockfish.worker.received.at(-1)).toBe('stop');
    stockfish.say('bestmove (none)');
    expect(stockfish.worker.received.at(-1)).toBe('stop');
  });

  // The eval bar's score as shown, or null while it shows none (keeping its room).
  const shownScore = () => {
    expect(evalBar().getBoundingClientRect().height).toBeGreaterThan(0);
    return evalBar().checkVisibility({ visibilityProperty: true }) ? whiteShareOfBar() : null;
  };
  const FOOLS_MATE = '1. f3 e5 2. g4 Qh4# *';

  test('shows no score on the eval bar until Stockfish scores the new position', async () => {
    restartWith({ at: Array(4).fill(0), engine: true });
    showOpening(FOOLS_MATE);
    expect(shownScore()).toBe(0);

    await button('Previous move').click();

    expect(engineMessage()).toBe('Analysing…');
    expect(shownScore()).toBe(null);
    stockfish.say(info(12, { cp: 1500, pv: 'd8h4' })); // Black's, to move
    await expect.poll(shownScore).toBeCloseTo(2.46, 1);
  });

  // The eval bar's score as the bar draws it, which slides from one score to the next.
  const drawnScore = () =>
    (100 * document.querySelector('.eval-fill').getBoundingClientRect().width) /
    evalBar().getBoundingClientRect().width;

  test("draws a new position's first score at once on the eval bar", async () => {
    restartWith({ at: Array(3).fill(0), engine: true });
    showOpening(FOOLS_MATE);
    stockfish.say(info(12, { cp: 1500, pv: 'd8h4' }), 'bestmove d8h4'); // Black's, to move
    await expect.poll(drawnScore).toBeCloseTo(2.46, 0);

    await button('Previous move').click();
    stockfish.say(info(12, { cp: 30, pv: 'g2g4' })); // White's

    await expect.poll(shownScore).toBeGreaterThan(50);
    expect(drawnScore()).toBeCloseTo(whiteShareOfBar(), 0);
  });

  test('draws the score of a game ended at once on the eval bar', async () => {
    restartWith({ at: Array(6).fill(0), engine: true });
    showOpening('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# *');
    stockfish.say(info(12, { cp: -300, pv: 'h5f7' }), 'bestmove h5f7'); // White's, to move
    await expect.poll(drawnScore).toBeLessThan(30);

    await button('Next move').click();

    expect(engineMessage()).toBe('Checkmate');
    expect(drawnScore()).toBeCloseTo(100, 0);
  });

  test('shows a score Stockfish found before at once', async () => {
    restartWith({ at: Array(3).fill(0), engine: true });
    showOpening(FOOLS_MATE);
    stockfish.say(info(12, { cp: 1500, pv: 'd8h4' }), 'bestmove d8h4');
    await button('Previous move').click();
    expect(shownScore()).toBe(null);

    await button('Next move').click();

    expect(shownScore()).toBeCloseTo(2.46, 1);
  });

  test('reopens on checkmate without starting Stockfish, the bar full for the winner', async () => {
    restartWith({ at: Array(7).fill(0), engine: true });

    showOpening('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# *');

    expect(engineMessage()).toBe('Checkmate');
    expect(whiteShareOfBar()).toBe(100);
    expect(stockfish.workers).toEqual([]);
  });

  test('says when Stockfish could not start, hiding the eval bar it left', async () => {
    showOpening();
    await stockfishSwitch().click();
    stockfish.say(info(12, { cp: 300, pv: 'e2e4' }));
    await expect.poll(shownScore).not.toBe(null);

    stockfish.crash();

    expect(engineMessage()).toBe('Stockfish could not start.');
    await expect.element(document.querySelector('.eval')).not.toBeVisible();
  });

  test('ends Stockfish when the page is left', async () => {
    const { leave } = showOpening();
    await stockfishSwitch().click();

    leave();

    expect(stockfish.worker.terminated).toBe(true);
  });
});

describe('Stockfish settings', () => {
  test('offer depths of 12 to 30 in steps of 2, 1 to 5 lines, and 16 to 256 MB', async () => {
    showOpening();

    await button('Stockfish settings').click();

    const choices = name => [...setting(name).element().options].map(option => option.text);
    expect(choices('Depth')).toEqual(['12', '14', '16', '18', '20', '22', '24', '26', '28', '30']);
    expect(choices('Lines')).toEqual(['1', '2', '3', '4', '5']);
    expect(choices('Memory')).toEqual(['16 MB', '32 MB', '64 MB', '128 MB', '256 MB']);
  });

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
    await setting('Memory').selectOptions('128 MB');
    await button('Save').click();

    expect(store.engineSettings()).toEqual({ depth: 16, lines: 2, memory: 128 });
    expect(before.terminated).toBe(true);
    expect(stockfish.worker.received).toEqual(
      expect.arrayContaining([
        'setoption name Hash value 128',
        'setoption name MultiPV value 2',
        'go depth 16',
      ]),
    );
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });

  test.each([
    ['Lines', '2', { lines: 2 }, 'setoption name MultiPV value 2'],
    ['Memory', '16 MB', { memory: 16 }, 'setoption name Hash value 16'],
  ])('restart Stockfish when only %s is changed', async (name, choice, saved, command) => {
    showOpening();
    await stockfishSwitch().click();
    const before = stockfish.worker;

    await button('Stockfish settings').click();
    await setting(name).selectOptions(choice);
    await button('Save').click();

    expect(store.engineSettings()).toEqual({ depth: 20, lines: 3, memory: 32, ...saved });
    expect(before.terminated).toBe(true);
    expect(stockfish.worker.received).toContain(command);
  });

  test('leave Stockfish running when saved unchanged', async () => {
    showOpening();
    await stockfishSwitch().click();

    await button('Stockfish settings').click();
    await button('Save').click();

    expect(store.engineSettings()).toBeNull();
    expect(stockfish.workers).toHaveLength(1);
    expect(stockfish.worker.terminated).toBe(false);
  });

  test('change nothing when cancelled', async () => {
    showOpening();
    await stockfishSwitch().click();

    await button('Stockfish settings').click();
    await setting('Depth').selectOptions('30');
    await button('Cancel').click();

    expect(store.engineSettings()).toBeNull();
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
    expect(store.engineSettings()).toBeNull();
    expect(stockfish.worker.terminated).toBe(false);
  });
});
