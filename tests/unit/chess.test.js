// chess.js: reading a PGN into one move tree, its lines, the line the opening page goes along, and
// moves on the board and from Stockfish.
import { describe, expect, test } from 'vitest';
import {
  boardMove,
  browseLine,
  gameEnd,
  leaves,
  lineIntroduction,
  lineTo,
  moveDestinations,
  movesByPosition,
  parseRepertoire,
  position,
  positionKey,
  sanLine,
  summarize,
} from '../../web/js/chess.js';
import { linesOf, movesOf, nextMoves, nodeAt, pgnOf } from './helpers/tree.js';
import { AFTER_E4, START } from './helpers/positions.js';
// Repertoires of two games each, in the forms Lichess, chess.com and ChessBase export them.
import CHESSBASE_PGN from '../fixtures/chessbase.pgn?raw';
import CHESS_COM_PGN from '../fixtures/chess-com.pgn?raw';
import LICHESS_STUDY_PGN from '../fixtures/lichess-study.pgn?raw';

// The JavaScript heap in use, once its garbage is collected (gc: see vitest.config.js).
function heapUsed() {
  gc();
  return performance.memory.usedJSHeapSize;
}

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

  test('joins the comments before the first move of every game, each once on a line', () => {
    // As in a Lichess study, where each chapter opens with its introduction.
    const tree = parseRepertoire(
      pgnOf('1. e4 *', '{Chapter one} 1. d4 *', '{Chapter two} 1. c4 *', '{Chapter one} 1. Nf3 *'),
    );

    expect(tree.comment).toBe('Chapter one\nChapter two');
  });

  test("joins a move's comments, each game's on a line, and one that opens a variation", () => {
    const tree = parseRepertoire(
      pgnOf('1. e4 {Best by test} e5 *', '1. e4 {Popular} *', '1. c4 ({Or} 1. d4) *'),
    );

    expect(nodeAt(tree, 'e4').comment).toBe('Best by test\nPopular');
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

    expect(tree.comment).toBe('Intro.\nMore.');
    expect(nodeAt(tree, 'e4').comment).toBe('Best by test.\nFischer agreed.');
  });

  test('keeps two different comments even when one is part of the other', () => {
    const tree = parseRepertoire(pgnOf('1. e4 {The main line} *', '1. e4 {main} *'));

    expect(nodeAt(tree, 'e4').comment).toBe('The main line\nmain');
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
    // A chess.com game, with a clock time after every move, adds nothing to another's comments.
    const merged = parseRepertoire(pgnOf('1. e4 {[%clk 0:05:00]} *', '1. e4 {Best by test.} *'));
    expect(nodeAt(merged, 'e4').comment).toBe('Best by test.');
  });

  test('leaves out a command broken over two lines, keeping the words around it apart', () => {
    // ChessBase wraps its long evaluation profiles over lines.
    const tree = parseRepertoire('1. e4 {Aim[%cal Gc4f7]at f7 [%evp 0,14,20,\n18,25]} *');

    expect(nodeAt(tree, 'e4').comment).toBe('Aim at f7');
  });

  test("puts the comment before a variation's first move ahead of the one after it", () => {
    const tree = parseRepertoire('1. e4 ({Or} 1. d4 {Queen pawn}) *');

    expect(nodeAt(tree, 'd4').comment).toBe('Or\nQueen pawn');
  });

  test('gives each line the introductions of the games whose moves it goes through', () => {
    const introductionOf = (pgn, moves) =>
      lineIntroduction(lineTo(nodeAt(parseRepertoire(pgn), moves)));

    // As in a Lichess study whose first chapter sets out the moves the later ones go on from.
    const study = pgnOf('{Overview} 1. e4 e5 2. Nf3 *', '{Main line} 1. e4 e5 2. Nf3 Nc6 *');
    expect(introductionOf(study, 'e4 e5 Nf3 Nc6')).toBe('Overview\nMain line');
    // A game stops before an illegal move (2. Ke3), so its moves end at 1... e5.
    const cutShort = pgnOf('{Cut short} 1. e4 e5 2. Ke3 *', '{Goes on} 1. e4 e5 2. Nf3 *');
    expect(introductionOf(cutShort, 'e4 e5 Nf3')).toBe('Cut short\nGoes on');
    // A game without moves, such as a study's introduction chapter, is in no line.
    const chapters = pgnOf('{About this study} *', '{First chapter} 1. e4 *');
    expect(introductionOf(chapters, 'e4')).toBe('First chapter');
    // Nor is a game in a line that leaves it partway.
    const branches = pgnOf('{Open Games} 1. e4 e5 *', '{Sicilian} 1. e4 c5 *');
    expect(introductionOf(branches, 'e4 e5')).toBe('Open Games');
    expect(introductionOf(branches, 'e4 c5')).toBe('Sicilian');
    // A comment that the games' introductions share shows once.
    const titled = pgnOf(
      '{Study} {Overview} 1. e4 *',
      '{Study} {Open Games} 1. e4 e5 *',
      '{Study} {Sicilian} 1. e4 c5 *',
    );
    expect(introductionOf(titled, 'e4 e5')).toBe('Study\nOverview\nOpen Games');
    expect(introductionOf(titled, 'e4 c5')).toBe('Study\nOverview\nSicilian');
  });

  test('keeps an introduction that many lines share once, not once for each line', () => {
    // A Lichess study whose first chapter, an overview of 65 KB, sets out 1. e4, which each of the
    // 1,000 chapters after it goes on from in three moves of its own, under a title of its own.
    const legalMoves = fen =>
      [...moveDestinations(position(fen))].flatMap(([from, tos]) =>
        tos.map(to => boardMove(fen, from, to)),
      );
    const chapters = [];
    for (const reply of legalMoves(AFTER_E4))
      for (const second of legalMoves(reply.fen))
        for (const answer of legalMoves(second.fen))
          chapters.push(
            `{Chapter ${chapters.length + 1}} 1. e4 ${reply.san} 2. ${second.san} ${answer.san} *`,
          );
    const study = pgnOf(`{${'An overview. '.repeat(5000)}} 1. e4 *`, ...chapters.slice(0, 1000));

    const before = heapUsed();
    const tree = parseRepertoire(study);
    const grown = heapUsed() - before;

    const [first, last] = [leaves(tree)[0], leaves(tree).at(-1)];
    expect(lineIntroduction(lineTo(first))).toBe(
      `${'An overview. '.repeat(5000).trim()}\nChapter 1`,
    );
    expect(lineIntroduction(lineTo(last))).toMatch(/\nChapter 1000$/);
    // Kept for each line, the overview would take 1,000 times its 65 KB.
    expect(grown).toBeLessThan(8 * 1024 * 1024);
  });

  test('reads a PGN of 5 MB without holding all its games at once', () => {
    // One game again and again, as in a file of games that share their moves: read one at a time,
    // each game's PGN tree can go once it is merged; held all at once, they take about 170 MB.
    const game = '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 *\n\n';
    const pgn = game.repeat(Math.ceil((5 * 2 ** 20) / game.length));
    const before = heapUsed();

    const tree = parseRepertoire(pgn);
    const grown = performance.memory.usedJSHeapSize - before; // before the garbage is collected

    expect(summarize(tree).lineCount).toBe(1);
    expect(grown).toBeLessThan(40 * 2 ** 20);
  }, 60_000); // with coverage measured, as npm test does, reading 5 MB takes about 20 s

  test('keeps the introduction of a game with many lines once, not once for each line', () => {
    // 2,000 comments before the first move introduce each of the game's 2,001 lines: the main line,
    // and the one-move variation 1. Nc3 (and so on) at each 1. Nf3.
    const notes = Array.from({ length: 2000 }, (_, i) => `Note ${i}`);
    const comments = notes.map(note => `{${note}}`).join(' ');
    const pgn = `${comments} ${'Nf3 (Nc3) Nf6 Ng1 Ng8 '.repeat(2000)}*`;

    const before = heapUsed();
    const tree = parseRepertoire(pgn);
    const grown = heapUsed() - before;

    expect(lineIntroduction(lineTo(leaves(tree)[0]))).toBe(notes.join('\n'));
    expect(lineIntroduction(lineTo(leaves(tree).at(-1)))).toBe(notes.join('\n'));
    // Kept for each line, the comments would take 2,001 times their room.
    expect(grown).toBeLessThan(8 * 2 ** 20);
  });

  test('keeps an introduction that many games repeat once', () => {
    // Made by join, rather than repeat, the text is in one piece: reading it makes no copy of it.
    const pgn = Array(50_000).fill('{An introduction} 1. e4 e5 *').join('\n\n');

    const before = heapUsed();
    const tree = parseRepertoire(pgn);
    const grown = heapUsed() - before;

    expect(lineIntroduction(lineTo(leaves(tree)[0]))).toBe('An introduction');
    // A list of it for each game takes about 5 MB.
    expect(grown).toBeLessThan(2 * 2 ** 20);
  });

  test('reads a game of 8,000 moves, which its one line follows to the end', () => {
    const tree = parseRepertoire(`${'Nf3 Nf6 Ng1 Ng8 '.repeat(2000)}*`);

    expect(summarize(tree).lineCount).toBe(1);
    expect(lineTo(leaves(tree)[0])).toHaveLength(8000);
    expect(movesByPosition(tree).get(positionKey(START)).get('g1f3')).toBe('Nf3');
  });

  test('reads variations nested 10,000 deep, each a line of its own', () => {
    // Each variation plays 2. Nh4 for 2. Ng1, the move before it, and goes on to a 2. Ng1 of its
    // own, which the next one replaces. (A call for each variation runs out of stack by 5,000.)
    const variation = '(2. Nh4 Ng8 3. Nf3 Nf6 4. Ng1 ';
    const tree = parseRepertoire(
      `1. Nf3 Nf6 2. Ng1 ${variation.repeat(10000)}${')'.repeat(10000)} *`,
    );

    expect(summarize(tree).lineCount).toBe(10001);
  });

  test('reads a repertoire kept as one game, however many moves it has', () => {
    // 601 lines and 12,000 moves: the main line, and a variation of 16 moves at each 1. Nf3.
    const variation = `(${'Nc3 Nc6 Nb1 Nb8 '.repeat(4)})`;
    const tree = parseRepertoire(`${`Nf3 ${variation} Nf6 Ng1 Ng8 `.repeat(600)}*`);

    expect(summarize(tree)).toMatchObject({ lineCount: 601, illegalMoveCount: 0 });
  });

  test('shows annotation glyphs written as symbols or numbers once each, not unknown ones', () => {
    // $146 (a novelty) and $22 (zugzwang) are among Lichess's glyphs; $200 has no symbol.
    // The second game rates 1. e4 and marks 2... Nc6 as a novelty too.
    const tree = parseRepertoire(
      pgnOf('1. e4! e5?! 2. Nf3 $14 Nc6 $146 $22 3. Bc4 $200 *', '1. e4 $1 e5 2. Nf3 Nc6 $146 *'),
    );

    expect(nodeAt(tree, 'e4').glyphs).toEqual(['!']);
    expect(nodeAt(tree, 'e4 e5').glyphs).toEqual(['?!']);
    expect(nodeAt(tree, 'e4 e5 Nf3').glyphs).toEqual(['⩲']);
    expect(nodeAt(tree, 'e4 e5 Nf3 Nc6').glyphs).toEqual(['⨀', 'N']);
    expect(nodeAt(tree, 'e4 e5 Nf3 Nc6 Bc4').glyphs).toEqual([]);
  });

  test("orders a move's glyphs as Lichess does: its rating, the position's, observations", () => {
    const tree = parseRepertoire(pgnOf('1. e4 $146 $14 e5 *', '1. e4 $1 e5 $146 $32 *'));

    expect(nodeAt(tree, 'e4').glyphs).toEqual(['!', '⩲', 'N']);
    expect(nodeAt(tree, 'e4 e5').glyphs).toEqual(['N', '↑↑']); // observations as written
  });

  test("shows each glyph of Lichess's study editor as its symbol", () => {
    const codes = [1, 2, 3, 4, 5, 6, 7, 10, 13, 14, 15, 16, 17, 18, 19, 22, 32, 36, 40, 44, 132];
    const symbols = [...codes, 138, 140, 146].map(
      code => nodeAt(parseRepertoire(`1. e4 $${code} *`), 'e4').glyphs[0],
    );

    expect(symbols.join(' ')).toBe('! ? !! ?? !? ?! □ = ∞ ⩲ ⩱ ± ∓ +− −+ ⨀ ↑↑ ↑ → =∞ ⇆ ⊕ ∆ N');
  });

  test("keeps the first game's move and position assessments of a move", () => {
    // The second game rates 2. Nf3 differently; its novelty ($146) is an observation, kept too.
    // Zugzwang ($22) rates the move, as in Lichess's study editor.
    const tree = parseRepertoire(
      pgnOf('1. e4 e5 2. Nf3 $1 $14 *', '1. e4 e5 2. Nf3 $2 $16 $146 *', '1. e4 e5 2. Nf3 $22 *'),
    );

    expect(nodeAt(tree, 'e4 e5 Nf3').glyphs).toEqual(['!', '⩲', 'N']);
    // The only move (□) rates the move too.
    expect(nodeAt(parseRepertoire('1. e4 $7 $1 *'), 'e4').glyphs).toEqual(['□']);
  });

  test("reads castling written with letters or zeros as one move, recorded as the king's", () => {
    const opening = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5';
    const tree = parseRepertoire(pgnOf(`${opening} 4. O-O *`, `${opening} 4. 0-0 Nf6 *`));

    const castled = nodeAt(tree, 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O');
    expect(castled.move).toEqual(['e1', 'g1']);
    expect(nextMoves(castled)).toEqual(['Nf6']);
  });

  test("records queenside castling as the king's move to the c-file", () => {
    const tree = parseRepertoire('1. d4 d5 2. Nc3 Nc6 3. Bf4 Bf5 4. Qd2 Qd7 5. O-O-O O-O-O *');

    const white = nodeAt(tree, 'd4 d5 Nc3 Nc6 Bf4 Bf5 Qd2 Qd7 O-O-O');
    expect(white.move).toEqual(['e1', 'c1']);
    expect(nextMoves(white)).toEqual(['O-O-O']);
    expect(white.children[0].move).toEqual(['e8', 'c8']);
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

  test('reports an illegal move that several games play once, even after other move orders', () => {
    const tree = parseRepertoire(
      pgnOf(
        '1. e4 e5 2. Ke3 *',
        '1. e4 e5 2. Ke3 Nc6 *',
        '1. Nf3 d5 2. d4 Nf6 3. Ke3 *',
        '1. d4 d5 2. Nf3 Nf6 3. Ke3 *', // the same position, with another count of quiet moves
      ),
    );

    expect(tree.illegalMoves).toEqual(['2. Ke3', '3. Ke3']);
  });

  test('reports each of two illegal moves that read the same, in different positions', () => {
    const tree = parseRepertoire(pgnOf('1. e4 e5 2. Ke3 *', '1. d4 d5 2. Ke3 *', '1. c4 -- *'));

    expect(tree.illegalMoves).toEqual(['2. Ke3', '2. Ke3', '1... --']);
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

  // What a repertoire gives the drill and the opening page: its lines, the introduction of each,
  // and the comments and symbols of some of its moves.
  function expectRepertoire(pgn, { lines, introductions, moves }) {
    const tree = parseRepertoire(pgn);
    expect(linesOf(tree).map(movesOf)).toEqual(lines);
    expect(linesOf(tree).map(lineIntroduction)).toEqual(introductions);
    for (const [path, { comment = '', glyphs = [] }] of Object.entries(moves)) {
      expect(nodeAt(tree, path)).toMatchObject({ comment, glyphs });
    }
    expect(summarize(tree)).toMatchObject({ illegalMoveCount: 0, skippedGameCount: 0 });
  }

  const GIUOCO = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3';
  const TWO_KNIGHTS = 'e4 e5 Nf3 Nc6 Bc4 Nf6';

  test('reads a study as Lichess exports it: chapters, commands in comments, glyphs', () => {
    expectRepertoire(LICHESS_STUDY_PGN, {
      lines: [
        `${GIUOCO} Nf6 d4 exd4 e5 d5 Bb5 Ne4 cxd4 Bb6`,
        `${GIUOCO} d6 d4 exd4 cxd4 Bb6`,
        `${TWO_KNIGHTS} d3 Be7 O-O O-O Re1 d6 a4`,
        `${TWO_KNIGHTS} d3 Bc5 c3 d6 O-O O-O`,
      ],
      introductions: [
        'White builds a big centre with c3 and d4.',
        'White builds a big centre with c3 and d4.',
        'The quiet way.',
        'The quiet way.',
      ],
      moves: {
        'e4 e5 Nf3 Nc6 Bc4 Bc5': {}, // its comment is only an arrow command
        [`${GIUOCO} Nf6 d4 exd4 e5`]: { comment: 'The sharpest try.', glyphs: ['!'] },
        [`${GIUOCO} Nf6 d4 exd4 e5 d5`]: { glyphs: ['!?'] },
        [`${GIUOCO} d6 d4 exd4 cxd4 Bb6`]: { comment: 'Black keeps the bishop.' },
        [`${TWO_KNIGHTS} d3`]: { glyphs: ['⩲'] },
      },
    });
  });

  test('reads games as chess.com exports them: full headers, a clock time after every move', () => {
    expectRepertoire(CHESS_COM_PGN, {
      lines: [
        `${GIUOCO} Nf6 d4 exd4`,
        `${TWO_KNIGHTS} Ng5 d5 exd5 Na5 Bb5+ c6`,
        `${TWO_KNIGHTS} Ng5 d5 exd5 Nxd5 Nxf7 Kxf7 Qf3+`,
      ],
      introductions: ['', '', ''],
      moves: {
        [GIUOCO]: {}, // its clock time is broken over two lines
        [`${GIUOCO} Nf6 d4 exd4`]: {},
        [`${TWO_KNIGHTS} Ng5`]: { comment: 'The Fried Liver try.' },
        [`${TWO_KNIGHTS} Ng5 d5 exd5 Nxd5`]: { glyphs: ['?'] },
      },
    });
  });

  test('reads games as ChessBase exports them: CRLF, no space after move numbers', () => {
    expect(CHESSBASE_PGN).toContain('\r\n');
    expectRepertoire(CHESSBASE_PGN, {
      lines: [
        `${GIUOCO} Nf6 d4 exd4 e5 d5 Bb5 Ne4 cxd4 Bb6`,
        `${GIUOCO} d6 d4 exd4 cxd4 Bb6`,
        `${TWO_KNIGHTS} d3 Be7 O-O O-O Re1 d6 a4`,
      ],
      introductions: ['White aims for d4.', 'White aims for d4.', ''],
      moves: {
        // The games wrap their shared comment at different places.
        'e4 e5 Nf3 Nc6 Bc4': { comment: 'The bishop aims at f7.' },
        [`${GIUOCO} d6`]: { comment: 'Also good is' },
        [`${GIUOCO} Nf6 d4 exd4 e5`]: { glyphs: ['!'] },
        [`${GIUOCO} Nf6 d4 exd4 e5 d5`]: { glyphs: ['!?'] },
        [`${GIUOCO} Nf6 d4 exd4 e5 d5 Bb5 Ne4 cxd4 Bb6`]: { glyphs: ['⩲'] },
      },
    });
  });

  test('finds no moves, and reports nothing, in text that is not PGN', () => {
    const tree = parseRepertoire('Hello there, this is not a chess game.');

    expect(tree.children).toEqual([]);
    expect(tree.illegalMoves).toEqual([]);
    expect(tree.skippedGames).toBe(0);
  });
});

describe('leaves and lineTo', () => {
  test('lists the lines as written: the main line, then each variation where it starts', () => {
    const tree = parseRepertoire('1. e4 e5 (1... c5 2. Nf3 (2. c3)) 2. Nf3 (2. Bc4) Nc6 *');

    expect(linesOf(tree).map(movesOf)).toEqual([
      'e4 e5 Nf3 Nc6',
      'e4 c5 Nf3',
      'e4 c5 c3',
      'e4 e5 Bc4',
    ]);
  });

  test('lists the lines in the order of the games that add their last moves', () => {
    // In the tree, the second game's variation and the third game sit under the first game's 1. e4.
    const tree = parseRepertoire(
      pgnOf('1. e4 e5 (1... e6) *', '1. d4 (1. e4 c5) d5 *', '1. e4 c6 *'),
    );

    expect(linesOf(tree).map(movesOf)).toEqual(['e4 e5', 'e4 e6', 'd4 d5', 'e4 c5', 'e4 c6']);
  });

  test('finds no line in a tree without moves', () => {
    expect(leaves(parseRepertoire(''))).toEqual([]);
  });
});

test('summarize counts the lines and what the PGN left out', () => {
  const tree = parseRepertoire(
    pgnOf('1. e4 e5 (1... c5) *', '1. d4 Ke7 *') +
      '\n[Event "Endgame"]\n[SetUp "1"]\n[FEN "8/8/8/4k3/8/8/8/4K3 w - - 0 1"]\n\n1. Kd1 *',
  );

  expect(summarize(tree)).toEqual({ lineCount: 3, illegalMoveCount: 1, skippedGameCount: 1 });
});

test("movesByPosition gathers each position's moves by their squares, across move orders", () => {
  const tree = parseRepertoire(pgnOf('1. d4 Nf6 2. c4 e6 3. Nc3 *', '1. c4 e6 2. d4 Nf6 3. Nf3 *'));

  const moves = movesByPosition(tree);

  expect(moves.get(positionKey(tree.fen))).toEqual(
    new Map([
      ['d2d4', 'd4'],
      ['c2c4', 'c4'],
    ]),
  );
  const transposed = positionKey(nodeAt(tree, 'd4 Nf6 c4 e6').fen);
  expect(moves.get(transposed)).toEqual(
    new Map([
      ['b1c3', 'Nc3'],
      ['g1f3', 'Nf3'],
    ]),
  );
});

test('positionKey treats positions that differ only in their move counters as the same', () => {
  const back = nodeAt(parseRepertoire('1. Nf3 Nf6 2. Ng1 Ng8 *'), 'Nf3 Nf6 Ng1 Ng8');

  expect(back.fen).not.toBe(START);
  expect(positionKey(back.fen)).toBe(positionKey(START));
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

// The line the opening page goes along. opening.test.js tests the scratch lines, through the page.
describe('browseLine', () => {
  const tree = parseRepertoire(
    pgnOf(
      '1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *',
      '1. h4 g5 2. hxg5 h5 3. gxh6 Bg7 4. hxg7 Nf6 5. gxh8=N *',
    ),
  );
  // The moves of the line from where it is to its end, stepping along it.
  const movesOn = line => {
    const moves = [];
    for (let node = line.node; ;) {
      line.step(1);
      if (line.node === node) return moves.join(' ');
      node = line.node;
      moves.push(node.san);
    }
  };

  test('goes from the start position through the node it starts on, along its main line', () => {
    const line = browseLine(tree, nodeAt(tree, 'e4 c5'));

    expect(line.node).toBe(nodeAt(tree, 'e4 c5'));
    line.step(-5);
    expect(line.node).toBe(tree);
    expect(movesOn(line)).toBe('e4 c5 Nf3');
  });

  test('shows a node of the tree on the line through it', () => {
    const line = browseLine(tree, nodeAt(tree, 'e4 c5'));

    line.show(nodeAt(tree, 'e4'));

    expect(line.node).toBe(nodeAt(tree, 'e4'));
    expect(movesOn(line)).toBe('e5 Nf3');
  });

  test('plays a move of the PGN into the tree, along its main line', () => {
    const line = browseLine(tree, tree);

    line.play('e2', 'e4');

    expect(line.node).toBe(nodeAt(tree, 'e4'));
    expect(line.scratchMoves()).toEqual([]);
    expect(movesOn(line)).toBe('e5 Nf3');
  });

  test('plays an under-promotion of the PGN, which the board plays as a queen’s', () => {
    const line = browseLine(tree, nodeAt(tree, 'h4 g5 hxg5 h5 gxh6 Bg7 hxg7 Nf6'));

    line.play('g7', 'h8');

    expect(line.node.san).toBe('gxh8=N');
  });

  test('plays the promotion to a queen, not an under-promotion the PGN gives first', () => {
    const moves = '1. h4 g5 2. hxg5 h5 3. gxh6 Bg7 4. hxg7 Nf6 5.';
    const promotions = parseRepertoire(pgnOf(`${moves} gxh8=N *`, `${moves} gxh8=Q+ *`));
    const line = browseLine(promotions, nodeAt(promotions, 'h4 g5 hxg5 h5 gxh6 Bg7 hxg7 Nf6'));

    line.play('g7', 'h8');

    expect(line.node.san).toBe('gxh8=Q+');
  });

  test('ends the line with a scratch move for a move that is not in the PGN', () => {
    const line = browseLine(tree, nodeAt(tree, 'e4 e5'));

    line.play('d2', 'd4');

    expect(line.node).toMatchObject({ san: 'd4', scratch: true, parent: nodeAt(tree, 'e4 e5') });
    expect(line.scratchMoves()).toEqual([line.node]);
    expect(movesOn(line)).toBe('');
  });
});

test('gameEnd tells checkmate and stalemate from positions where the game goes on', () => {
  const foolsMate = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
  const stalemate = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';

  expect(gameEnd(position(foolsMate))).toBe('Checkmate');
  expect(gameEnd(position(stalemate))).toBe('Stalemate');
  expect(gameEnd(position(START))).toBe('');
});
