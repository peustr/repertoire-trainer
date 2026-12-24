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
import { AFTER_E4, START } from './helpers/positions.js';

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

  test('joins the comments before the first move of every game, each once', () => {
    // As in a Lichess study, where each chapter opens with its introduction.
    const tree = parseRepertoire(
      pgnOf('1. e4 *', '{Chapter one} 1. d4 *', '{Chapter two} 1. c4 *', '{Chapter one} 1. Nf3 *'),
    );

    expect(tree.comment).toBe('Chapter one Chapter two');
  });

  test("joins a move's comments: those of every game, and one that opens a variation", () => {
    const tree = parseRepertoire(
      pgnOf('1. e4 {Best by test} e5 *', '1. e4 {Popular} *', '1. c4 ({Or} 1. d4) *'),
    );

    expect(nodeAt(tree, 'e4').comment).toBe('Best by test Popular');
    expect(nodeAt(tree, 'd4').comment).toBe('Or');
  });

  test('does not repeat a shared comment that the games wrap or space differently', () => {
    // Exporters such as ChessBase wrap a PGN at about 80 characters, so the same comment breaks
    // its lines in different places when the text before it differs; a command can split one too.
    const tree = parseRepertoire(
      pgnOf(
        '1. e4 {Aims at the\ncentre.} e5 {Symmetry [%cal Ge7e5] again} *',
        '1. e4 {Aims at\nthe centre.} e5 {Symmetry again} *',
      ),
    );

    expect(nodeAt(tree, 'e4').comment).toBe('Aims at the centre.');
    expect(nodeAt(tree, 'e4 e5').comment).toBe('Symmetry again');
  });

  test('does not repeat a shared comment when a game adds another of its own', () => {
    // As in two Lichess chapters that share their comments, the second adding one.
    const tree = parseRepertoire(
      pgnOf(
        '{Intro.} 1. e4 {Best by test.} e5 *',
        '{Intro.} {More.} 1. e4 {Best by test.} {Fischer agreed.} c5 *',
      ),
    );

    expect(tree.comment).toBe('Intro. More.');
    expect(nodeAt(tree, 'e4').comment).toBe('Best by test. Fischer agreed.');
  });

  test('keeps two different comments even when one is part of the other', () => {
    const tree = parseRepertoire(pgnOf('1. e4 {The main line} *', '1. e4 {main} *'));

    expect(nodeAt(tree, 'e4').comment).toBe('The main line main');
  });

  test('leaves commands such as arrows, evaluations and clock times out of comments', () => {
    // Lichess writes arrows, highlights, evaluations and clocks; ChessBase also move times and
    // evaluation profiles.
    const tree = parseRepertoire(
      '1. e4 {[%cal Gc4f7][%csl Rf7] Aim at f7 [%eval 0.3,20] [%clk 0:05:00]} ' +
        'e5 {[%emt 0:00:03][%evp 0,14,20]} *',
    );

    expect(nodeAt(tree, 'e4').comment).toBe('Aim at f7');
    expect(nodeAt(tree, 'e4 e5').comment).toBe('');
  });

  test('shows annotation glyphs written as symbols or numbers once each, not unknown ones', () => {
    // $146 (a novelty) and $22 (zugzwang) are among Lichess's glyphs; $200 has no symbol.
    const tree = parseRepertoire(
      pgnOf('1. e4! e5?! 2. Nf3 $14 Nc6 $146 $22 3. Bc4 $200 *', '1. e4 $1 *'),
    );

    expect(nodeAt(tree, 'e4').glyphs).toEqual(['!']);
    expect(nodeAt(tree, 'e4 e5').glyphs).toEqual(['?!']);
    expect(nodeAt(tree, 'e4 e5 Nf3').glyphs).toEqual(['⩲']);
    expect(nodeAt(tree, 'e4 e5 Nf3 Nc6').glyphs).toEqual(['N', '⨀']);
    expect(nodeAt(tree, 'e4 e5 Nf3 Nc6 Bc4').glyphs).toEqual([]);
  });

  test("shows each glyph of Lichess's study editor as its symbol", () => {
    const codes = [1, 2, 3, 4, 5, 6, 7, 10, 13, 14, 15, 16, 17, 18, 19, 22, 32, 36, 40, 44, 132];
    const tree = parseRepertoire(
      `1. e4 ${[...codes, 138, 140, 146].map(c => '$' + c).join(' ')} *`,
    );

    expect(nodeAt(tree, 'e4').glyphs.join(' ')).toBe(
      '! ? !! ?? !? ?! □ = ∞ ⩲ ⩱ ± ∓ +− −+ ⨀ ↑↑ ↑ → =∞ ⇆ ⊕ ∆ N',
    );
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
    const tree = parseRepertoire('1. e4 e5 2. Ke3 Nc6 (2... d6) *');

    expect(tree.illegalMoves).toEqual(['2. Ke3']);
    expect(nextMoves(nodeAt(tree, 'e4 e5'))).toEqual([]);
  });

  test('keeps the variations of an illegal move', () => {
    const tree = parseRepertoire('1. e4 e5 2. Ke3 (2. Nf3 Nc6) (2. Bc4) *');

    expect(nextMoves(nodeAt(tree, 'e4 e5'))).toEqual(['Nf3', 'Bc4']);
    expect(nextMoves(nodeAt(tree, 'e4 e5 Nf3'))).toEqual(['Nc6']);
  });

  test('reports a null move', () => {
    const tree = parseRepertoire('1. d4 -- 2. c4 *');

    expect(tree.illegalMoves).toEqual(['1... --']);
    expect(nextMoves(nodeAt(tree, 'd4'))).toEqual([]);
  });

  test('reports an illegal move that several games play once', () => {
    const tree = parseRepertoire(pgnOf('1. e4 e5 2. Ke3 *', '1. e4 e5 2. Ke3 Nc6 *'));

    expect(tree.illegalMoves).toEqual(['2. Ke3']);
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
    expect(tree.illegalMoves).toEqual([]);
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
    pgnOf('1. e4 e5 (1... c5) *', '1. d4 Ke7 *') +
      '\n[Event "Endgame"]\n[SetUp "1"]\n[FEN "8/8/8/4k3/8/8/8/4K3 w - - 0 1"]\n\n1. Kd1 *',
  );

  expect(summarize(tree)).toEqual({ lineCount: 3, illegalMoveCount: 1, skippedGameCount: 1 });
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

    expect(findChild(tree, played)).toBe(nodeAt(tree, 'e4'));
  });

  test('finds an under-promotion that the board played as a promotion to a queen', () => {
    const beforePromotion = nodeAt(tree, 'h4 g5 hxg5 h5 gxh6 Bg7 hxg7 Nf6');
    const played = boardMove(beforePromotion.fen, 'g7', 'h8');

    expect(played.san).toBe('gxh8=Q+');
    expect(findChild(beforePromotion, played).san).toBe('gxh8=N');
  });

  test('finds nothing for a move that is not in the tree', () => {
    const played = boardMove(START, 'd2', 'd4');

    expect(findChild(tree, played)).toBeUndefined();
  });
});

test('gameEnd tells checkmate and stalemate from positions where the game goes on', () => {
  const foolsMate = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
  const stalemate = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';

  expect(gameEnd(position(foolsMate))).toBe('Checkmate');
  expect(gameEnd(position(stalemate))).toBe('Stalemate');
  expect(gameEnd(position(START))).toBe('');
});
