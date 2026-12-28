// ui.js: dialogs, moving between pages and the board.
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import {
  confirmDialog,
  goBack,
  h,
  makeBoard,
  openDialog,
  openPage,
  pageState,
  savePageState,
} from '../../web/js/ui.js';
import {
  arrows,
  placement,
  placementOf,
  playMove,
  squaresMarked,
  tapSquare,
} from './helpers/board.js';
import { contrast, over, rgbOf } from './helpers/colours.js';
import { nextFrame } from './helpers/frame.js';
import { countResizes } from './helpers/listeners.js';
import { freshCopy } from './helpers/modules.js';
import { doubleText, secondTap, setWindowSize, tap } from './helpers/pages.js';
import { START } from './helpers/positions.js';

// 1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#
const SCHOLARS_MATE = 'r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4';

describe('dialogs', () => {
  test('openDialog: a modal that a button closes with its value, then is removed', async () => {
    const dialog = openDialog(h('p', {}, 'Ready?'), h('button', { value: 'yes' }, 'Yes'));
    expect(dialog.matches(':modal')).toBe(true);

    await userEvent.click(page.getByRole('button', { name: 'Yes' }));

    expect(dialog.returnValue).toBe('yes');
    await expect.poll(() => dialog.isConnected).toBe(false);
  });

  // Android's long press selects a word, as a double click does.
  test('selects no text in a dialog outside its fields', async () => {
    confirmDialog('Delete “Italian”? This can’t be undone.', 'Delete');

    await userEvent.dblClick(page.getByText('Delete “Italian”? This can’t be undone.'));

    expect(getSelection().toString()).toBe('');
  });

  test('confirmDialog fits its buttons at the largest font size on a small phone', async () => {
    await setWindowSize(320, 568);
    doubleText('dialog button', 15);

    const confirmed = confirmDialog('Delete "Italian"?', 'Delete');

    const dialog = document.querySelector('dialog');
    const { paddingLeft, paddingRight } = getComputedStyle(dialog);
    const box = dialog.getBoundingClientRect();
    for (const answer of dialog.querySelectorAll('button')) {
      const { left, right } = answer.getBoundingClientRect();
      expect(left).toBeGreaterThanOrEqual(box.left + parseFloat(paddingLeft));
      expect(right).toBeLessThanOrEqual(box.right - parseFloat(paddingRight));
    }
    await userEvent.click(page.getByRole('button', { name: 'Cancel' }));
    expect(await confirmed).toBe(false);
  });

  test.each([
    [
      'true when the user confirms',
      () => page.getByRole('button', { name: 'Delete' }).click(),
      true,
    ],
    [
      'false when the user cancels',
      () => page.getByRole('button', { name: 'Cancel' }).click(),
      false,
    ],
    ['false when the user presses Escape', () => userEvent.keyboard('{Escape}'), false],
  ])('confirmDialog resolves to %s', async (_, answer, confirmed) => {
    const answered = confirmDialog('Delete “Italian”?', 'Delete');
    await expect.element(page.getByText('Delete “Italian”?')).toBeVisible();

    await answer();

    await expect(answered).resolves.toBe(confirmed);
  });
});

describe('double taps', () => {
  // A button under the dialogs that counts its taps.
  const buttonUnder = () => {
    const tapped = vi.fn();
    document.body.append(h('button', { onclick: tapped }, 'Under'));
    return tapped;
  };

  // Android counts the taps of a quick burst up to three.
  test('ignores the second and third taps of a triple tap that closed a dialog', async () => {
    const tapped = buttonUnder();
    openDialog(h('button', { value: 'ok' }, 'OK'));

    await userEvent.click(page.getByRole('button', { name: 'OK' }));
    await expect.poll(() => document.querySelector('dialog')).toBeNull();
    secondTap(page.getByRole('button', { name: 'Under' }).element());
    tap(page.getByRole('button', { name: 'Under' }).element(), 3);

    expect(tapped).not.toHaveBeenCalled();
  });

  test('lets a double tap through when no dialog opened or closed', async () => {
    const tapped = buttonUnder();

    await userEvent.click(page.getByRole('button', { name: 'Under' }));
    secondTap(page.getByRole('button', { name: 'Under' }).element());

    expect(tapped).toHaveBeenCalledTimes(2);
  });

  // After Android restores the app, Back loads the page before it anew, and the second tap of a
  // double tap on Back reaches that page.
  test('ignores the second tap of a double tap on a page loaded anew', async () => {
    const tapped = buttonUnder();
    await userEvent.click(page.getByRole('button', { name: 'Under' }));

    await freshCopy('ui.js'); // as the new page loads it
    secondTap(page.getByRole('button', { name: 'Under' }).element());

    expect(tapped).toHaveBeenCalledTimes(1);
  });
});

describe('moving between pages', () => {
  test('goBack returns to the page that opened this one', async () => {
    history.replaceState(null, '', '#/');
    const shown = [];
    const showPage = () => shown.push(location.hash);
    addEventListener('hashchange', showPage);

    openPage('opening', 'a1');
    openPage('drill', 'a1');
    goBack();
    await expect.poll(() => location.hash).toBe('#/opening/a1');
    goBack();
    await expect.poll(() => location.hash).toBe('#/');

    removeEventListener('hashchange', showPage);
    expect(shown).toEqual(['#/opening/a1', '#/drill/a1', '#/opening/a1', '#/']);
  });

  test('goBack from a page reached by its address goes to its parent, adding none', async () => {
    history.pushState(null, '', '#/drill/a1'); // with no entries after it
    const entries = history.length;
    // Each address change is announced later, which the test waits for, so that a later test
    // doesn't see it.
    const changed = () =>
      new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));

    goBack();
    await changed();
    expect(location.hash).toBe('#/opening/a1');
    goBack();
    await changed();
    expect(location.hash).toBe('#/');

    expect(history.length).toBe(entries);
  });

  test('each page keeps its own saved state in its history entry', async () => {
    history.replaceState(null, '', '#/opening/a1');
    expect(pageState()).toEqual({});
    savePageState({ flipped: true });
    savePageState({ remembered: { engine: true, at: {} } });

    openPage('drill', 'a1');
    savePageState({ line: 3 });
    expect(pageState()).toEqual({ openedInApp: true, line: 3 });
    goBack();

    await expect.poll(() => location.hash).toBe('#/opening/a1');
    expect(pageState()).toEqual({ flipped: true, remembered: { engine: true, at: {} } });
  });
});

describe('the board', () => {
  function boardOnPage(width = 320, orientation = 'white') {
    const el = h('div.board', { style: `width: ${width}px` });
    document.body.append(el);
    const onMove = vi.fn();
    const board = makeBoard(el, orientation, onMove);
    return { el, board, onMove };
  }

  // The box of an element's text, which a coordinate's element (a whole row or column of the
  // board) is larger than.
  function textBox(el) {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect();
  }

  test.each([
    [280, 'white'],
    [360, 'white'],
    [520, 'white'],
    [280, 'black'],
  ])('draws each coordinate inside its square on a %ipx board from %s’s side', async (...args) => {
    const [width, orientation] = args;
    const { el } = boardOnPage(width, orientation);
    await nextFrame(); // chessground sizes the board in the frame after it makes it
    const board = el.querySelector('cg-board').getBoundingClientRect();
    const size = board.width / 8;
    const flipped = orientation === 'black';
    // The square's edges: its row from the top and its column from the left, as the board shows.
    const expectInside = (box, row, column) => {
      expect(box.top).toBeGreaterThanOrEqual(board.top + row * size);
      expect(box.bottom).toBeLessThanOrEqual(board.top + (row + 1) * size);
      expect(box.left).toBeGreaterThanOrEqual(board.left + column * size);
      expect(box.right).toBeLessThanOrEqual(board.left + (column + 1) * size);
    };

    // A rank's number is on the file at the board's left edge, a file's letter on the rank at its
    // bottom edge.
    for (const coord of el.querySelectorAll('coords.ranks coord')) {
      const rank = Number(coord.textContent);
      expectInside(textBox(coord), flipped ? rank - 1 : 8 - rank, 0);
    }
    for (const coord of el.querySelectorAll('coords.files coord')) {
      const file = 'abcdefgh'.indexOf(coord.textContent);
      expectInside(textBox(coord), 7, flipped ? 7 - file : file);
    }
  });

  test('does no more on a resize after the board is flipped, however often', async () => {
    const resizes = countResizes(); // chessground follows the board's size with a ResizeObserver
    const { el, board } = boardOnPage(320);
    await nextFrame();
    for (let i = 0; i < 20; i++) board.flip();
    await nextFrame();

    resizes.notified = 0;
    el.style.width = '300px';
    await nextFrame();
    await nextFrame();

    expect(resizes.notified).toBe(1);
  });

  test("shows a node's position, marking its move and a king in check", async () => {
    const { el, board } = boardOnPage();

    board.show({ fen: SCHOLARS_MATE, move: ['h5', 'f7'] });

    await expect.poll(() => placement(el)).toBe(placementOf(SCHOLARS_MATE));
    expect(squaresMarked(el, 'last-move')).toEqual(['f7', 'h5']);
    expect(squaresMarked(el, 'check')).toEqual(['e8']);
  });

  test('draws squares and marks that show: pieces, the last move in flame, the dots', async () => {
    const { el, board } = boardOnPage();
    board.show({ fen: SCHOLARS_MATE, move: ['h5', 'f7'] });
    board.show({ fen: START }, { movable: true });
    await tapSquare(el, 'e2'); // dots on e3, a dark square, and e4, a light one
    const flame = h('span', { style: 'color: var(--flame)' });
    document.body.append(flame);
    const colourOf = selector => getComputedStyle(el.querySelector(selector));

    const squares = colourOf('cg-board').backgroundImage.match(/(rgb|color)\([^)]*\)/g);
    const [dark, light] = new Set(squares); // the dark square's colour comes first
    // Black pieces stand out on dark squares (WCAG's 3:1 for graphics).
    expect(contrast(dark, 'rgb(0, 0, 0)')).toBeGreaterThanOrEqual(3);
    expect(contrast(dark, light)).toBeGreaterThanOrEqual(1.5);
    const dot = colourOf('square.move-dest').backgroundImage.match(/(rgb|color)\([^)]*\)/)[0];
    expect(contrast(over(dot, dark), dark)).toBeGreaterThanOrEqual(2);
    expect(contrast(over(dot, light), light)).toBeGreaterThanOrEqual(2.5);
    board.show({ fen: SCHOLARS_MATE, move: ['h5', 'f7'] });
    const lastMove = rgbOf(colourOf('square.last-move').backgroundColor);
    rgbOf(getComputedStyle(flame).color).forEach((c, i) => expect(lastMove[i]).toBeCloseTo(c, 2));
  });

  test('lets the side to move play, and only when the position is shown movable', async () => {
    const { el, board, onMove } = boardOnPage();
    const playedMoves = () => onMove.mock.calls.map(([from, to]) => from + to);

    board.show({ fen: START });
    await playMove(el, 'e2', 'e4');
    expect(playedMoves()).toEqual([]);

    board.show({ fen: START }, { movable: true });
    await playMove(el, 'e7', 'e5');
    expect(playedMoves()).toEqual([]);
    await playMove(el, 'e2', 'e4');
    expect(playedMoves()).toEqual(['e2e4']);
  });

  // As when another app takes the screen with a finger on the board (integration tests: a drag).
  test('lets go of the piece a touch picked when Android cuts the touch short', async () => {
    const { el, board } = boardOnPage();
    board.show({ fen: START }, { movable: true });
    await tapSquare(el, 'e2');
    expect(squaresMarked(el, 'selected')).toEqual(['e2']);

    el.dispatchEvent(new TouchEvent('touchcancel', { bubbles: true }));
    await nextFrame();

    expect(squaresMarked(el, 'selected')).toEqual([]);
  });

  test('draws the arrow it is given, until it shows the next position', async () => {
    const { el, board } = boardOnPage();

    board.show({ fen: START }, { arrow: ['g1', 'f3'] });
    await expect.poll(() => arrows(el)).toEqual(['g1f3']);

    board.show({ fen: START });
    await expect.poll(() => arrows(el)).toEqual([]);
  });

  test('draws its arrow in flame, the colour of the other highlights', async () => {
    const { el, board } = boardOnPage();

    board.show({ fen: START }, { arrow: ['g1', 'f3'] });

    const flame = getComputedStyle(document.documentElement).getPropertyValue('--flame');
    await expect
      .poll(() => el.querySelector('svg.cg-shapes line')?.getAttribute('stroke'))
      .toBe(flame);
  });

  test('restarts the red flash when it flashes again before the last flash ends', async () => {
    const { el, board } = boardOnPage();
    const flashTime = () => el.getAnimations({ subtree: true })[0]?.currentTime;

    board.flash();
    await new Promise(resolve => setTimeout(resolve, 300));
    const firstFlashTime = flashTime();
    board.flash();

    expect(firstFlashTime).toBeGreaterThanOrEqual(250);
    expect(flashTime()).toBeLessThan(50);
  });
});
