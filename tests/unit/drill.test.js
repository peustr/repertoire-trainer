// drill.js: the drill, in which the app plays the opponent's moves and the user plays from memory.
// Fake timers stand in for the app's pauses: before its moves, and between lines. While a user
// action (a tap) runs, Vitest moves fake timers on by 50 ms every 50 ms, so a pause that a move of
// the user's starts can end up to that much early. The exact length of each pause is checked where
// the app starts it on its own; after a move of the user's, the tests wait the whole pause.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { renderDrill } from '../../web/js/drill.js';
import { expectArrows, expectPosition, isFlipped, playMove } from './helpers/board.js';
import { watchListeners } from './helpers/listeners.js';
import {
  button,
  doubleText,
  OPENING_ID,
  openingOf,
  setWindowSize,
  showPage,
} from './helpers/pages.js';
import { nodeAt, pgnOf } from './helpers/tree.js';

const OPPONENT_DELAY_MS = 600;
const NEXT_LINE_DELAY_MS = 1200;
const NEXT_LINE_AFTER_COMMENT_MS = 2500;

// Its lines: 1. e4 e5 2. Nf3 Nc6, then 1. e4 c5 2. Nf3.
const OPEN_GAMES = '{Ideas} 1. e4 e5 (1... c5 2. Nf3) 2. Nf3 {Develops} Nc6 *';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

function showDrill(pgn, colour = 'white') {
  const [opening, tree] = openingOf(pgn, colour);
  return { tree, ...showPage('drill', renderDrill, opening, tree) };
}

// White's h-pawn reaches g7, ready to promote, as the user and the app play it.
const TO_PROMOTION = '1. h4 g5 2. hxg5 h5 3. gxh6 Bg7 4. hxg7 Nf6';
async function playToPromotion(boardEl) {
  for (const [from, to] of [
    ['h2', 'h4'],
    ['h4', 'g5'],
    ['g5', 'h6'],
    ['h6', 'g7'],
  ]) {
    await playMove(boardEl, from, to);
    waitFor(OPPONENT_DELAY_MS);
  }
}

const text = selector => document.querySelector(selector)?.textContent;
const title = () => text('h1');
const status = () => text('.status');
const comment = () => text('.comment');
const showMoveOffered = () => document.querySelector('.show-move').checkVisibility();
const waitFor = ms => vi.advanceTimersByTime(ms);

describe('running the lines', () => {
  test('runs each line from move 1 in PGN order, the app answering the user’s moves', async () => {
    const { tree, boardEl } = showDrill(OPEN_GAMES);
    expect(title()).toBe('Line 1 of 2');
    expect(status()).toBe('Your move');
    expect(isFlipped(boardEl)).toBe(false);

    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS);
    await expectPosition(boardEl, nodeAt(tree, 'e4 e5'));
    expect(status()).toBe('Your move');
    await playMove(boardEl, 'g1', 'f3');
    waitFor(OPPONENT_DELAY_MS);
    await expectPosition(boardEl, nodeAt(tree, 'e4 e5 Nf3 Nc6'));
    expect(status()).toBe('Line complete');

    waitFor(NEXT_LINE_DELAY_MS);
    expect(title()).toBe('Line 2 of 2');
    await expectPosition(boardEl, tree);
    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS);
    await expectPosition(boardEl, nodeAt(tree, 'e4 c5'));
    await playMove(boardEl, 'g1', 'f3');
    expect(status()).toBe('Line complete'); // the line ends on the user's move
  });

  test("shows Black's side for a Black opening, and plays White's first move", async () => {
    const { tree, boardEl } = showDrill(OPEN_GAMES, 'black');
    expect(isFlipped(boardEl)).toBe(true);
    expect(status()).toBe('');

    waitFor(OPPONENT_DELAY_MS);

    await expectPosition(boardEl, nodeAt(tree, 'e4'));
    expect(status()).toBe('Your move');
    await playMove(boardEl, 'e7', 'e5');
    waitFor(OPPONENT_DELAY_MS);
    await expectPosition(boardEl, nodeAt(tree, 'e4 e5 Nf3'));
  });

  test("pauses before the app's moves and between lines, longer after a comment", async () => {
    // As Black, whose lines here end on the app's moves, so that the app starts every pause.
    const { tree, boardEl } = showDrill(pgnOf('1. e4 *', '1. d4 {Queen pawn} *'), 'black');

    waitFor(OPPONENT_DELAY_MS - 1);
    await expectPosition(boardEl, tree);
    waitFor(1);
    await expectPosition(boardEl, nodeAt(tree, 'e4'));
    expect(status()).toBe('Line complete');
    waitFor(NEXT_LINE_DELAY_MS - 1);
    expect(title()).toBe('Line 1 of 2');
    waitFor(1);
    expect(title()).toBe('Line 2 of 2');

    waitFor(OPPONENT_DELAY_MS);
    expect(comment()).toBe('1. d4: Queen pawn');
    waitFor(NEXT_LINE_AFTER_COMMENT_MS - 1);
    expect(title()).toBe('Line 2 of 2');
    waitFor(1);
    expect(title()).toBe('Training complete');
  });

  test('shows the opening comment, then each move’s comment until the next one', async () => {
    const { boardEl } = showDrill('{Ideas} 1. e4 e5 {Symmetry} 2. Nf3 Nc6 3. Bc4 {Develops} *');
    expect(comment()).toBe('Ideas');

    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS);
    expect(comment()).toBe('1... e5: Symmetry');
    await playMove(boardEl, 'g1', 'f3');
    waitFor(OPPONENT_DELAY_MS);
    expect(comment()).toBe('1... e5: Symmetry');
    await playMove(boardEl, 'f1', 'c4');
    expect(comment()).toBe('3. Bc4: Develops');
  });

  test('starts each line with the introductions of the games it comes from', () => {
    // As Black, whose lines here are only the app's moves: 1. e4 and 1. c4 from the first game,
    // and 1. d4, which two games play.
    showDrill(
      pgnOf('{King pawn} 1. e4 (1. c4) *', '{Queen pawn} 1. d4 *', '{Also queen pawn} 1. d4 *'),
      'black',
    );
    const lineStarts = [];
    for (let line = 0; line < 3; line++) {
      lineStarts.push(comment());
      waitFor(OPPONENT_DELAY_MS + NEXT_LINE_DELAY_MS);
    }

    expect(lineStarts).toEqual(['King pawn', 'King pawn', 'Queen pawn\nAlso queen pawn']);
  });

  test('clears the last line’s comment for a line without an introduction', async () => {
    // Its lines: 1. e4 e5, ending on a comment, then 1. d4 d5.
    const { boardEl } = showDrill(pgnOf('1. e4 e5 {Open game} *', '1. d4 d5 *'));
    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS);
    expect(comment()).toBe('1... e5: Open game');

    waitFor(NEXT_LINE_AFTER_COMMENT_MS);

    expect(title()).toBe('Line 2 of 2');
    expect(comment()).toBe('');
  });

  test('shows each new comment from its first line, however far the last one was', async () => {
    const long = sentence => Array(40).fill(sentence).join(' ');
    const { boardEl } = showDrill(`{${long('Ideas.')}} 1. e4 e5 {${long('Symmetry.')}} *`);
    const box = document.querySelector('.comment');
    box.scrollTop = box.scrollHeight;
    expect(box.scrollTop).toBeGreaterThan(0);

    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS);

    expect(comment()).toMatch(/^1\.\.\. e5: Symmetry\./);
    expect(box.scrollTop).toBe(0);
  });

  test("accepts an under-promotion played as the board's promotion to a queen", async () => {
    const { tree, boardEl } = showDrill(`${TO_PROMOTION} 5. gxh8=N *`);
    await playToPromotion(boardEl);

    await playMove(boardEl, 'g7', 'h8');

    expect(status()).toBe('Line complete');
    await expectPosition(boardEl, nodeAt(tree, 'h4 g5 hxg5 h5 gxh6 Bg7 hxg7 Nf6 gxh8=N'));
  });
});

describe('moves that are not the line’s', () => {
  test('a wrong move snaps back with a red flash, and "Show move" is offered', async () => {
    const { tree, boardEl } = showDrill(OPEN_GAMES);

    await playMove(boardEl, 'd2', 'd4');

    await expectPosition(boardEl, tree);
    expect(boardEl.classList.contains('wrong')).toBe(true);
    expect(status()).toBe('Not this move. Try again.');
    expect(showMoveOffered()).toBe(true);
    await playMove(boardEl, 'e2', 'e4');
    expect(showMoveOffered()).toBe(false);
  });

  test('takes a move from the same square, or to the same one, as wrong', async () => {
    const { tree, boardEl } = showDrill(OPEN_GAMES);
    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS); // 1... e5; the line goes on with 2. Nf3

    for (const [from, to] of [
      ['g1', 'h3'],
      ['f2', 'f3'],
    ]) {
      await playMove(boardEl, from, to);
      expect(status()).toBe('Not this move. Try again.');
      await expectPosition(boardEl, nodeAt(tree, 'e4 e5'));
    }
  });

  test('"Show move" draws and names the move, through wrong tries, till it is played', async () => {
    const { boardEl } = showDrill(OPEN_GAMES);
    await playMove(boardEl, 'd2', 'd4');

    await button('Show move').click();
    await expectArrows(boardEl, ['e2e4']);
    expect(status()).toBe('Play 1. e4.');
    await playMove(boardEl, 'c2', 'c4');
    await expectArrows(boardEl, ['e2e4']);
    expect(status()).toBe('Not this move. Play 1. e4.');
    await playMove(boardEl, 'e2', 'e4');

    await expectArrows(boardEl, []);
    expect(status()).toBe('');
  });

  test('tells a screen reader of each change of the status', async () => {
    const { boardEl } = showDrill(OPEN_GAMES);
    const statusRegion = page.getByRole('status');
    await expect.element(statusRegion).toHaveTextContent('Your move');

    await playMove(boardEl, 'd2', 'd4');

    await expect.element(statusRegion).toHaveTextContent('Not this move. Try again.');
  });

  test('draws the move only when asked, again at each turn', async () => {
    const { boardEl } = showDrill(OPEN_GAMES);
    await playMove(boardEl, 'd2', 'd4');
    await button('Show move').click();
    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS);

    await playMove(boardEl, 'b1', 'c3');

    expect(status()).toBe('Not this move. Try again.');
    await expectArrows(boardEl, []);
  });

  test("doesn't let the user move during the pause after a line", async () => {
    const { tree, boardEl } = showDrill(OPEN_GAMES);
    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS);
    await playMove(boardEl, 'g1', 'f3');
    waitFor(OPPONENT_DELAY_MS);
    expect(status()).toBe('Line complete');

    await playMove(boardEl, 'f1', 'c4');

    await expectPosition(boardEl, nodeAt(tree, 'e4 e5 Nf3 Nc6'));
  });

  test("clears the last message while the app's move is coming", async () => {
    const { boardEl } = showDrill(OPEN_GAMES);
    await playMove(boardEl, 'd2', 'd4');
    expect(status()).toBe('Not this move. Try again.');

    await playMove(boardEl, 'e2', 'e4');

    expect(status()).toBe('');
  });

  test("doesn't let the user move during the pause before the app's move", async () => {
    const { tree, boardEl } = showDrill(OPEN_GAMES);
    await playMove(boardEl, 'e2', 'e4');

    // The opponent's move: one the board would take if it let the side to move play.
    await playMove(boardEl, 'e7', 'e5');

    await expectPosition(boardEl, nodeAt(tree, 'e4'));
    waitFor(OPPONENT_DELAY_MS);
    await expectPosition(boardEl, nodeAt(tree, 'e4 e5'));
  });

  test.each([
    ['the same moves', '1. e4 e5 2. Nf3 (2. Bc4) Nc6 *', ['e2e4', 'e7e5'], ['f1', 'c4'], 'Bc4'],
    [
      'other moves',
      pgnOf('1. d4 Nf6 2. c4 e6 3. Nc3 *', '1. c4 e6 2. d4 Nf6 3. Nf3 *'),
      ['d2d4', 'g8f6', 'c2c4', 'e7e6'],
      ['g1', 'f3'],
      'Nf3',
    ],
  ])(
    'points out a move of another line that reaches the position by %s, without a mistake',
    async (_, pgn, before, [from, to], san) => {
      const { boardEl } = showDrill(pgn);
      for (const [i, move] of before.entries()) {
        if (i % 2) waitFor(OPPONENT_DELAY_MS);
        else await playMove(boardEl, move.slice(0, 2), move.slice(2));
      }

      await playMove(boardEl, from, to);

      expect(status()).toBe(`${san} belongs to another of your lines. Play this line’s move.`);
      expect(boardEl.classList.contains('wrong')).toBe(false);
      expect(showMoveOffered()).toBe(true);
    },
  );

  test("points out another line's under-promotion played on the board as a queen", async () => {
    // Its lines: 5. gxh8=Q, then 5. g8=N.
    const { boardEl } = showDrill(`${TO_PROMOTION} 5. gxh8=Q (5. g8=N) *`);
    await playToPromotion(boardEl);

    await playMove(boardEl, 'g7', 'g8');

    expect(status()).toBe('g8=N belongs to another of your lines. Play this line’s move.');
    expect(boardEl.classList.contains('wrong')).toBe(false);
  });

  test('flashes only for a wrong move, not for a move of another line after it', async () => {
    // Its lines: 1. e4 e5, then 1. d4 d5.
    const { boardEl } = showDrill(pgnOf('1. e4 e5 *', '1. d4 d5 *'));
    await playMove(boardEl, 'a2', 'a3');
    expect(boardEl.classList.contains('wrong')).toBe(true);
    // The flash ends with its animation (0.6s), which a busy machine may take longer to run.
    await expect.poll(() => boardEl.classList.contains('wrong'), { timeout: 3000 }).toBe(false);

    await playMove(boardEl, 'd2', 'd4');

    expect(status()).toBe('d4 belongs to another of your lines. Play this line’s move.');
    expect(boardEl.classList.contains('wrong')).toBe(false);
  });

  test('"Show move" draws and names the move after a move of another line too', async () => {
    const { boardEl } = showDrill(pgnOf('1. e4 e5 *', '1. d4 d5 *'));
    await playMove(boardEl, 'd2', 'd4');

    await button('Show move').click();

    await expectArrows(boardEl, ['e2e4']);
    expect(status()).toBe('Play 1. e4.');
    await playMove(boardEl, 'd2', 'd4');
    expect(status()).toBe('d4 belongs to another of your lines. Play 1. e4.');
  });

  test('counts no mistake for a line whose only other try was a move of another line', async () => {
    // Its lines: 1. e4 e5, then 1. d4 d5.
    const { boardEl } = showDrill(pgnOf('1. e4 e5 *', '1. d4 d5 *'));

    await playMove(boardEl, 'd2', 'd4');
    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS + NEXT_LINE_DELAY_MS);
    await playMove(boardEl, 'd2', 'd4');
    waitFor(OPPONENT_DELAY_MS + NEXT_LINE_DELAY_MS);

    expect(text('.summary')).toContain('0 lines with mistakes');
  });
});

describe('short windows', () => {
  test("keeps the summary's title whole at the largest font size on a small phone", async () => {
    await setWindowSize(320, 640);
    doubleText('h1', 18);
    showDrill('1. e4 *', 'black');

    waitFor(OPPONENT_DELAY_MS + NEXT_LINE_DELAY_MS);

    expect(title()).toBe('Training complete');
    const heading = document.querySelector('h1');
    expect(heading.scrollWidth).toBeLessThanOrEqual(heading.clientWidth);
    expect(heading.scrollHeight).toBeLessThanOrEqual(heading.clientHeight); // not cut short
  });

  // Plays another line's move in a drill whose introduction is a comment of two lines.
  async function playAnotherLinesMove() {
    const intro = '{Develop quickly, castle early and fight for the centre with pawns.}';
    const { boardEl } = showDrill(`${intro} 1. e4 e5 2. Nf3 (2. Bc4) *`);
    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS);
    await playMove(boardEl, 'f1', 'c4');
    expect(status()).toBe('Bc4 belongs to another of your lines. Play this line’s move.');
  }

  test('keeps the message, "Show move" and the comment in view, in a short window', async () => {
    await setWindowSize(360, 568);
    await playAnotherLinesMove();

    const panel = document.querySelector('.panel .scroll').getBoundingClientRect();
    for (const shown of document.querySelectorAll('.status, .show-move, .comment')) {
      const box = shown.getBoundingClientRect();
      expect(box.top >= panel.top && box.bottom <= panel.bottom, shown.className).toBe(true);
    }
  });

  test('shows "Show move" and the comment at the largest font size on a small phone', async () => {
    await setWindowSize(360, 640);
    // Android's largest font size doubles the text (style.css counts the panel's room in lh).
    for (const [selector, size] of [
      ['body', 15],
      ['h1', 18],
      ['.status', 17],
      ['.comment', 14],
      ['button', 15],
    ]) {
      doubleText(selector, size);
    }
    await playAnotherLinesMove();

    const message = document.querySelector('.status').getBoundingClientRect();
    expect(message.height).toBeGreaterThan(3 * 2 * 17 * 1.5); // four lines, where it took two
    expect(document.querySelector('.show-move').getBoundingClientRect().bottom).toBeLessThanOrEqual(
      innerHeight,
    );
    const comment = document.querySelector('.comment');
    const firstLineBottom = comment.getBoundingClientRect().top + 9 + 2 * 14 * 1.6;
    expect(firstLineBottom).toBeLessThanOrEqual(innerHeight);
  });
});

describe('the end of the drill', () => {
  // Plays lines of OPEN_GAMES, one for each count in `wrongTries`: that many wrong tries, then the
  // line's moves.
  async function playOpenGames(boardEl, wrongTries) {
    for (const wrongMoves of wrongTries) {
      for (let i = 0; i < wrongMoves; i++) await playMove(boardEl, 'a2', 'a3');
      await playMove(boardEl, 'e2', 'e4');
      waitFor(OPPONENT_DELAY_MS);
      await playMove(boardEl, 'g1', 'f3');
      waitFor(OPPONENT_DELAY_MS + NEXT_LINE_DELAY_MS);
    }
  }

  test('sums up lines done and lines with mistakes, then goes back to the opening', async () => {
    history.replaceState(null, '', `#/drill/${OPENING_ID}`);
    const listenersOn = watchListeners([
      [window, 'window'],
      [document, 'document'],
    ]);
    const { boardEl } = showDrill(OPEN_GAMES);
    expect(listenersOn()).not.toEqual([]); // the board's, which follow drags and resizes

    await playOpenGames(boardEl, [2, 0]);

    expect(title()).toBe('Training complete');
    expect(text('.summary').replace(/(done|mistakes)/g, '$1 ')).toBe(
      '2 lines done 1 line with mistakes Back to opening',
    );
    expect(document.querySelector('.board')).toBeNull();
    expect(listenersOn()).toEqual([]); // the board is gone with its listeners
    await button('Back to opening').click();
    expect(location.hash).toBe(`#/opening/${OPENING_ID}`);
  });

  // Android restarting the app: the page is left, and shown again with its history entry.
  const restart = (drill, pgn = OPEN_GAMES) => {
    drill.leave();
    return showDrill(pgn);
  };

  test('takes up its line after a restart, from move 1, with the mistakes before', async () => {
    const drill = showDrill(OPEN_GAMES);
    await playOpenGames(drill.boardEl, [1]);
    await playMove(drill.boardEl, 'e2', 'e4');

    const { tree, boardEl } = restart(drill);
    expect(title()).toBe('Line 2 of 2');
    await expectPosition(boardEl, tree);
    await playOpenGames(boardEl, [0]);

    expect(text('.summary')).toContain('1 line with mistakes');
  });

  test('keeps a mistake made before a restart in the line it takes up', async () => {
    const drill = showDrill(OPEN_GAMES);
    await playMove(drill.boardEl, 'a2', 'a3');

    const { boardEl } = restart(drill);
    expect(title()).toBe('Line 1 of 2');
    await playOpenGames(boardEl, [0, 0]);

    expect(text('.summary')).toContain('1 line with mistakes');
  });

  test('counts a line with mistakes before and after a restart once', async () => {
    const drill = showDrill(OPEN_GAMES);
    await playMove(drill.boardEl, 'a2', 'a3');

    const { boardEl } = restart(drill);
    await playOpenGames(boardEl, [1, 0]);

    expect(text('.summary')).toContain('1 line with mistakes');
  });

  test('counts no mistake for another repertoire move played before a restart', async () => {
    const twoStarts = '1. e4 (1. d4 d5) 1... e5 *';
    const drill = showDrill(twoStarts);
    await playMove(drill.boardEl, 'd2', 'd4'); // in the second line, not the first
    expect(status()).toBe('d4 belongs to another of your lines. Play this line’s move.');

    const { boardEl } = restart(drill, twoStarts);
    await playMove(boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS + NEXT_LINE_DELAY_MS);
    await playMove(boardEl, 'd2', 'd4');
    waitFor(OPPONENT_DELAY_MS + NEXT_LINE_DELAY_MS);

    expect(text('.summary')).toContain('0 lines with mistakes');
  });

  test('goes on to the next line when the app restarts in the pause after a line', async () => {
    const drill = showDrill(OPEN_GAMES);
    await playMove(drill.boardEl, 'a2', 'a3');
    await playMove(drill.boardEl, 'e2', 'e4');
    waitFor(OPPONENT_DELAY_MS);
    await playMove(drill.boardEl, 'g1', 'f3');
    waitFor(OPPONENT_DELAY_MS);
    expect(status()).toBe('Line complete');

    const { boardEl } = restart(drill);
    expect(title()).toBe('Line 2 of 2');
    await playOpenGames(boardEl, [0]);

    expect(text('.summary')).toContain('1 line with mistakes');
  });

  test('shows the summary again when the app restarts after the drill', async () => {
    const drill = showDrill(OPEN_GAMES);
    await playOpenGames(drill.boardEl, [0, 1]);

    restart(drill);

    expect(title()).toBe('Training complete');
    expect(text('.summary').replace(/(done|mistakes)/g, '$1 ')).toBe(
      '2 lines done 1 line with mistakes Back to opening',
    );
  });

  // In the status that a screen reader follows (role="status"), which stays: not every screen
  // reader says a new one that comes with its text.
  test('tells a screen reader how the drill went', async () => {
    const drill = showDrill(OPEN_GAMES);
    const statusRegion = document.querySelector('[role=status]');

    await playOpenGames(drill.boardEl, [0, 1]);

    expect(page.getByRole('status').element()).toBe(statusRegion);
    expect(statusRegion.textContent).toContain('2 lines done1 line with mistakes');
  });

  test("stops the app's next move when the drill is left", () => {
    const { leave } = showDrill(OPEN_GAMES, 'black');
    expect(vi.getTimerCount()).toBe(1);

    leave();

    expect(vi.getTimerCount()).toBe(0);
  });
});
