// chess.js: reading a PGN into one move tree, its lines, and moves on the board and from
// Stockfish.
import { describe, expect, test } from 'vitest';
import {
  boardMove,
  findChild,
  gameEnd,
  lines,
  mainline,
  movesByPosition,
  parseRepertoire,
  position,
  positionKey,
  sanLine,
  summarize,
} from '../../web/js/chess.js';
import { movesOf, nextMoves, nodeAt, pgnOf } from './helpers/tree.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
// After 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5: White can castle.
const ITALIAN = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';

// The rows of a FEN's piece placement, from the eighth rank down.
const ranks = fen => fen.split(' ')[0].split('/');

describe('parseRepertoire', () => {
  test('merges the games of a PGN into one tree, sharing the moves they have in common', () => {
    const tree = parseRepertoire(pgnOf('1. e4 e5 2. Nf3 *', '1. e4 e5 2. Bc4 *', '1. d4 *'));

    expect(nextMoves(tree)).toEqual(['e4', 'd4']);
    expect(nextMoves(nodeAt(tree, 'e4'))).toEqual(['e5']);
    expect(nextMoves(nodeAt(tree, 'e4 e5'))).toEqual(['Nf3', 'Bc4']);
  });

  test('turns variations into moves after the main move, in the order of the PGN', () => {
    const tree = parseRepertoire('1. e4 e5 (1... c5) (1... e6 2. d4) 2. Nf3 *');

    expect(nextMoves(nodeAt(tree, 'e4'))).toEqual(['e5', 'c5', 'e6']);
    expect(nextMoves(nodeAt(tree, 'e4 e6'))).toEqual(['d4']);
  });

  test('takes the comment before the first move of the first game that has one', () => {
    const tree = parseRepertoire(pgnOf('1. e4 *', '{Welcome} 1. d4 *', '{Ignored} 1. c4 *'));

    expect(tree.comment).toBe('Welcome');
  });

  test("joins a move's comments: those of every game, and one that opens a variation", () => {
    const tree = parseRepertoire(
      pgnOf('1. e4 {Best by test} e5 *', '1. e4 {Popular} *', '1. c4 ({Or} 1. d4) *'),
    );

    expect(nodeAt(tree, 'e4').comment).toBe('Best by test Popular');
    expect(nodeAt(tree, 'd4').comment).toBe('Or');
  });

  test('does not repeat a comment that several games share', () => {
    const tree = parseRepertoire(pgnOf('1. e4 {Popular} *', '1. e4 {Popular} e5 *'));

    expect(nodeAt(tree, 'e4').comment).toBe('Popular');
  });

  test('keeps two different comments even when one is part of the other', () => {
    const tree = parseRepertoire(pgnOf('1. e4 {The main line} *', '1. e4 {main} *'));

    expect(nodeAt(tree, 'e4').comment).toBe('The main line main');
  });

  test('leaves commands such as Lichess arrows and clock times out of comments', () => {
    const tree = parseRepertoire(
      '1. e4 {[%cal Gc4f7] Aim at f7 [%clk 0:05:00]} e5 {[%clk 0:04:59]} *',
    );

    expect(nodeAt(tree, 'e4').comment).toBe('Aim at f7');
    expect(nodeAt(tree, 'e4 e5').comment).toBe('');
  });

  test('shows annotation glyphs written as symbols or numbers once each, not rare ones', () => {
    const tree = parseRepertoire(pgnOf('1. e4! e5?! 2. Nf3 $14 Nc6 $200 *', '1. e4 $1 *'));

    expect(nodeAt(tree, 'e4').glyphs).toEqual(['!']);
    expect(nodeAt(tree, 'e4 e5').glyphs).toEqual(['?!']);
    expect(nodeAt(tree, 'e4 e5 Nf3').glyphs).toEqual(['⩲']);
    expect(nodeAt(tree, 'e4 e5 Nf3 Nc6').glyphs).toEqual([]);
  });

  test("reads castling written with letters or zeros as one move, recorded as the king's", () => {
    const opening = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5';
    const tree = parseRepertoire(pgnOf(`${opening} 4. O-O *`, `${opening} 4. 0-0 Nf6 *`));

    const castled = nodeAt(tree, 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O');
    expect(castled.move).toEqual(['e1', 'g1']);
    expect(nextMoves(castled)).toEqual(['Nf6']);
  });

  test('reads an en passant capture and a promotion to a knight', () => {
    const tree = parseRepertoire('1. h4 g5 2. hxg5 h5 3. gxh6 Bg7 4. hxg7 Nf6 5. gxh8=N *');

    const enPassant = nodeAt(tree, 'h4 g5 hxg5 h5 gxh6');
    expect(ranks(enPassant.fen)[3]).toBe('8'); // the pawn on h5 is gone
    const promotion = nodeAt(tree, 'h4 g5 hxg5 h5 gxh6 Bg7 hxg7 Nf6 gxh8=N');
    expect(promotion.move).toEqual(['g7', 'h8']);
    expect(ranks(promotion.fen)[0]).toBe('rnbqk2N');
  });

  test('reports an illegal move with its number, and stops its line before it', () => {
    const tree = parseRepertoire('1. e4 e5 2. Ke3 Nc6 *');

    expect(tree.unreadMoves).toEqual(['2. Ke3']);
    expect(nextMoves(nodeAt(tree, 'e4 e5'))).toEqual([]);
  });

  test('reports non-moves, such as foreign piece letters, instead of misreading them', () => {
    // German writes a knight as S, and Dutch as P, which English can also write before a pawn move.
    const tree = parseRepertoire(
      pgnOf('1. e4 e5 2. Sf3 Sc6 *', '1. d4 Nf9 *', '1. c4 e5 2. Pf3 *'),
    );

    expect(tree.unreadMoves).toEqual(['2. Sf3', '1... Nf9', '2. Pf3']);
    expect(nextMoves(nodeAt(tree, 'e4 e5'))).toEqual([]);
    expect(nextMoves(nodeAt(tree, 'd4'))).toEqual([]);
    expect(nextMoves(nodeAt(tree, 'c4 e5'))).toEqual([]);
  });

  test('reports a null move', () => {
    const tree = parseRepertoire('1. d4 -- 2. c4 *');

    expect(tree.unreadMoves).toEqual(['1... --']);
    expect(nextMoves(nodeAt(tree, 'd4'))).toEqual([]);
  });

  test('leaves words in headers, comments and escaped lines alone', () => {
    const tree = parseRepertoire(
      '[Event "Rd2 open"]\n% Sf3 escaped\n\n1. e4 {Sf3 is German} e5 ; Lb5 later\n2. Nf3 *',
    );

    expect(tree.unreadMoves).toEqual([]);
    expect(lines(tree).map(movesOf)).toEqual(['e4 e5 Nf3']);
    expect(nodeAt(tree, 'e4').comment).toBe('Sf3 is German');
  });

  test('reports a move that several games cannot read once', () => {
    const tree = parseRepertoire(pgnOf('1. e4 e5 2. Sf3 *', '1. e4 e5 2. Sf3 Nc6 *'));

    expect(tree.unreadMoves).toEqual(['2. Sf3']);
  });

  test('leaves out and counts games that start from another position', () => {
    const tree = parseRepertoire(
      [
        '[Event "Endgame"]\n[SetUp "1"]\n[FEN "8/8/8/4k3/8/8/8/4K3 w - - 0 1"]\n\n1. Kd1 *',
        `[Event "From the start"]\n[SetUp "1"]\n[FEN "${START}"]\n\n1. c4 *`,
        '[Event "Broken"]\n[SetUp "1"]\n[FEN "not a position"]\n\n1. d4 *',
      ].join('\n\n'),
    );

    expect(tree.skippedGames).toBe(2);
    expect(nextMoves(tree)).toEqual(['c4']);
  });

  test('reads a PGN with Windows line endings', () => {
    const tree = parseRepertoire('1. e4 e5\r\n2. Nf3 *\r\n');

    expect(lines(tree).map(movesOf)).toEqual(['e4 e5 Nf3']);
  });

  test('finds no moves, and reports nothing, in text that is not PGN', () => {
    const tree = parseRepertoire('Hello there, this is not a chess game.');

    expect(tree.children).toEqual([]);
    expect(tree.unreadMoves).toEqual([]);
    expect(tree.skippedGames).toBe(0);
  });
});

describe('lines', () => {
  test('lists each path from the start to a leaf: the main line, then each variation', () => {
    const tree = parseRepertoire('1. e4 e5 (1... c5 2. Nf3 (2. c3)) 2. Nf3 *');

    expect(lines(tree).map(movesOf)).toEqual(['e4 e5 Nf3', 'e4 c5 Nf3', 'e4 c5 c3']);
  });

  test('finds no line in a tree without moves', () => {
    expect(lines(parseRepertoire(''))).toEqual([]);
  });
});

test('summarize counts the lines and what the PGN left out', () => {
  const tree = parseRepertoire(
    pgnOf('1. e4 e5 (1... c5) *', '1. d4 Sf6 *') +
      '\n[Event "Endgame"]\n[SetUp "1"]\n[FEN "8/8/8/4k3/8/8/8/4K3 w - - 0 1"]\n\n1. Kd1 *',
  );

  expect(summarize(tree)).toEqual({ lineCount: 3, unreadMoveCount: 1, skippedGameCount: 1 });
});

test('movesByPosition gathers the moves played from each position, across move orders', () => {
  const tree = parseRepertoire(pgnOf('1. d4 Nf6 2. c4 e6 3. Nc3 *', '1. c4 e6 2. d4 Nf6 3. Nf3 *'));

  const moves = movesByPosition(tree);

  expect(moves.get(positionKey(tree.fen))).toEqual(new Set(['d4', 'c4']));
  const transposed = positionKey(nodeAt(tree, 'd4 Nf6 c4 e6').fen);
  expect(moves.get(transposed)).toEqual(new Set(['Nc3', 'Nf3']));
});

test('positionKey treats positions that differ only in their move counters as the same', () => {
  const back = nodeAt(parseRepertoire('1. Nf3 Nf6 2. Ng1 Ng8 *'), 'Nf3 Nf6 Ng1 Ng8');

  expect(back.fen).not.toBe(START);
  expect(positionKey(back.fen)).toBe(positionKey(START));
});

test('mainline follows the first move from a node to the end of its line', () => {
  const tree = parseRepertoire('1. e4 e5 (1... c5 2. Nf3) 2. Nf3 Nc6 *');

  expect(movesOf(mainline(tree))).toBe('e4 e5 Nf3 Nc6');
  expect(movesOf(mainline(nodeAt(tree, 'e4 c5')))).toBe('Nf3');
});

describe('sanLine', () => {
  test("numbers Stockfish's moves, starting with Black's when Black is to move", () => {
    expect(sanLine(AFTER_E4, ['c7c5', 'g1f3', 'd7d6'])).toBe('1... c5 2. Nf3 d6');
  });

  test('writes castling, promotions and checks as SAN', () => {
    expect(sanLine(ITALIAN, ['e1g1', 'g8f6'])).toBe('4. O-O Nf6');
    expect(sanLine('7k/P7/8/8/8/8/8/K7 w - - 0 1', ['a7a8q'])).toBe('1. a8=Q+');
  });

  test('stops at the first move that is not legal or not a move', () => {
    expect(sanLine(START, ['e2e4', 'e2e4'])).toBe('1. e4');
    expect(sanLine(START, ['e2e4', 'junk', 'e7e5'])).toBe('1. e4');
  });
});

describe('boardMove', () => {
  test('describes a move as the tree does: SAN, squares and the position after it', () => {
    const played = boardMove(START, 'e2', 'e4');

    expect(played.san).toBe('e4');
    expect(played.move).toEqual(['e2', 'e4']);
    expect(positionKey(played.fen)).toBe(positionKey(AFTER_E4));
  });

  test('promotes a pawn to a queen', () => {
    expect(boardMove('8/P6k/8/8/8/8/8/K7 w - - 0 1', 'a7', 'a8').san).toBe('a8=Q');
  });

  test('does not promote a piece other than a pawn that reaches the last rank', () => {
    expect(boardMove('4k3/8/8/8/8/8/8/R3K3 w Q - 0 1', 'a1', 'a8').san).toBe('Ra8+');
  });

  test("castles when the king moves two squares or onto its rook, as the king's move", () => {
    for (const to of ['g1', 'h1']) {
      const played = boardMove(ITALIAN, 'e1', to);

      expect(played.san).toBe('O-O');
      expect(played.move).toEqual(['e1', 'g1']);
    }
  });
});

describe('findChild', () => {
  const tree = parseRepertoire(
    pgnOf('1. e4 e5 *', '1. h4 g5 2. hxg5 h5 3. gxh6 Bg7 4. hxg7 Nf6 5. gxh8=N *'),
  );

  test('finds the move in the tree that a board move reaches', () => {
    const played = boardMove(START, 'e2', 'e4');

    expect(findChild(tree, played, 'e2', 'e4')).toBe(nodeAt(tree, 'e4'));
  });

  test('finds an under-promotion that the board played as a promotion to a queen', () => {
    const beforePromotion = nodeAt(tree, 'h4 g5 hxg5 h5 gxh6 Bg7 hxg7 Nf6');
    const played = boardMove(beforePromotion.fen, 'g7', 'h8');

    expect(played.san).toBe('gxh8=Q+');
    expect(findChild(beforePromotion, played, 'g7', 'h8').san).toBe('gxh8=N');
  });

  test('finds nothing for a move that is not in the tree', () => {
    const played = boardMove(START, 'd2', 'd4');

    expect(findChild(tree, played, 'd2', 'd4')).toBeUndefined();
  });
});

test('gameEnd tells checkmate and stalemate from positions where the game goes on', () => {
  const foolsMate = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
  const stalemate = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';

  expect(gameEnd(position(foolsMate))).toBe('Checkmate');
  expect(gameEnd(position(stalemate))).toBe('Stalemate');
  expect(gameEnd(position(START))).toBe('');
});
