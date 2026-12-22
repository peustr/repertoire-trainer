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
import { arrows, placement, placementOf, playMove, squaresMarked } from './helpers/board.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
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

describe('moving between pages', () => {
  test('goBack returns to the page that opened this one', async () => {
    history.replaceState(null, '', '#/');
    const shown = [];
    const showPage = () => shown.push(location.hash);
    addEventListener('hashchange', showPage);

    openPage('opening/a1');
    openPage('drill/a1');
    goBack();
    await expect.poll(() => location.hash).toBe('#/opening/a1');
    goBack();
    await expect.poll(() => location.hash).toBe('#/');

    removeEventListener('hashchange', showPage);
    expect(shown).toEqual(['#/opening/a1', '#/drill/a1', '#/opening/a1', '#/']);
  });

  test('goBack from a page reached by its address goes to its parent, adding no history', () => {
    history.replaceState(null, '', '#/drill/a1');
    const entries = history.length;

    goBack();
    expect(location.hash).toBe('#/opening/a1');
    goBack();
    expect(location.hash).toBe('#/');

    expect(history.length).toBe(entries);
  });

  test('each page keeps its own saved state in its history entry', async () => {
    history.replaceState(null, '', '#/opening/a1');
    expect(pageState()).toEqual({});
    savePageState({ at: [0, 1] });
    savePageState({ engine: true });

    openPage('drill/a1');
    savePageState({ line: 3 });
    expect(pageState()).toEqual({ openedInApp: true, line: 3 });
    goBack();

    await expect.poll(() => location.hash).toBe('#/opening/a1');
    expect(pageState()).toEqual({ at: [0, 1], engine: true });
  });
});

describe('the board', () => {
  function boardOnPage() {
    const el = h('div.board', { style: 'width: 320px' });
    document.body.append(el);
    const onMove = vi.fn();
    const board = makeBoard(el, 'white', onMove);
    return { el, board, onMove };
  }

  test("shows a node's position, marking its move and a king in check", async () => {
    const { el, board } = boardOnPage();

    board.show({ fen: SCHOLARS_MATE, move: ['h5', 'f7'] });

    await expect.poll(() => placement(el)).toBe(placementOf(SCHOLARS_MATE));
    expect(squaresMarked(el, 'last-move')).toEqual(['f7', 'h5']);
    expect(squaresMarked(el, 'check')).toEqual(['e8']);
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

  test('draws the arrow it is given, until it shows the next position', async () => {
    const { el, board } = boardOnPage();

    board.show({ fen: START }, { arrow: ['g1', 'f3'] });
    await expect.poll(() => arrows(el)).toEqual(['g1f3']);

    board.show({ fen: START });
    await expect.poll(() => arrows(el)).toEqual([]);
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
