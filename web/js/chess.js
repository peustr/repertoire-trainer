// Chess on top of chessops: the PGN merged into one move tree, its lines, and moves as SAN and FEN.
import { Chess, castlingSide, normalizeMove } from 'chessops/chess.js';
import { chessgroundDests } from 'chessops/compat.js';
import { makeFen, parseFen } from 'chessops/fen.js';
import { parsePgn, startingPosition } from 'chessops/pgn.js';
import { makeSanAndPlay, parseSan } from 'chessops/san.js';
import { kingCastlesTo, makeSquare, parseSquare, parseUci } from 'chessops/util.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// A node of the move tree is a move and the position it leads to:
//   san       the move in SAN, such as "Nf3"
//   move      [from, to] as chessground squares, such as ['g1', 'f3']; castling is the king's move
//   fen       the position after the move
//   ply       how many moves lead to it: 1 is White's first move, 2 Black's
//   comment   the PGN's comments on the move, joined
//   glyphs    its annotation symbols, such as '!?'
//   children  the moves played next, the main line first
//   parent    the node before
// The root is the start position, with no san, move or glyphs; its comment is the PGN's opening
// comment. It also records what the tree leaves out: `unreadMoves` lists the moves that are illegal
// or unreadable, and `skippedGames` counts the games that start from another position.
export const newNode = (parent, played) => ({
  ...played,
  ply: parent.ply + 1,
  comment: '',
  glyphs: [],
  children: [],
  parent,
});

// The FEN without the move counters, so that transpositions compare equal.
export const positionKey = fen => fen.split(' ').slice(0, 4).join(' ');

export const position = fen => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();

// The legal moves of a position, as chessground wants them: a map from square to squares.
export const moveDestinations = pos => chessgroundDests(pos);

// "Checkmate" or "Stalemate" when the side to move has no legal move, else ''.
export function gameEnd(pos) {
  if (pos.isCheckmate()) return 'Checkmate';
  return pos.isStalemate() ? 'Stalemate' : '';
}

export const movedBy = node => (node.ply % 2 === 1 ? 'white' : 'black');

// "5." for White's fifth move, "5..." for Black's.
export const moveNumber = ply => (ply % 2 === 1 ? `${(ply + 1) / 2}.` : `${ply / 2}...`);

// Plays a chessops move on a position (changing it) and describes it as a node does.
function play(pos, move) {
  const side = castlingSide(pos, move);
  const to = side ? kingCastlesTo(pos.turn, side) : move.to;
  const san = makeSanAndPlay(pos, move);
  return { san, move: [makeSquare(move.from), makeSquare(to)], fen: makeFen(pos.toSetup()) };
}

// The move a user made on the board, which offers only legal moves (moveDestinations). A pawn
// promotes to a queen; a king moved onto its rook castles.
export function boardMove(fen, from, to) {
  const pos = position(fen);
  const move = { from: parseSquare(from), to: parseSquare(to) };
  if (pos.board.pawn.has(move.from) && (to[1] === '1' || to[1] === '8')) move.promotion = 'queen';
  return play(pos, normalizeMove(pos, move));
}

// The child of `node` that a board move reaches. Matching the squares as well finds an
// under-promotion, which the board plays as a queen promotion.
export const findChild = (node, played, from, to) =>
  node.children.find(child => child.fen === played.fen) ||
  node.children.find(child => child.move[0] === from && child.move[1] === to);

// Symbols for the PGN's numeric annotation glyphs ($1 is "!"); the rarer ones aren't shown.
const GLYPHS = {
  1: '!',
  2: '?',
  3: '!!',
  4: '??',
  5: '!?',
  6: '?!',
  7: '□',
  10: '=',
  13: '∞',
  14: '⩲',
  15: '⩱',
  16: '±',
  17: '∓',
  18: '+−',
  19: '−+',
};

// Joins comments, leaving out commands such as Lichess's arrows ("[%cal Gc4f7]") and clock times.
const cleanComment = parts =>
  (parts || [])
    .map(part => part.replace(/\[%[^\]]*\]/g, '').trim())
    .filter(Boolean)
    .join(' ');

// How a word that the PGN reader takes as a move starts (it ignores what follows, such as "!?").
// It leaves out a P before a move, such as "Pf3": Dutch writes a knight as P, and the reader would
// take the word as a pawn move.
const MOVE_START =
  /^(?:[NBKRQ]?[a-h]?[1-8]?[-x]?[a-h][1-8]|[pnbrqkPNBRQK]?@[a-h][1-8]|[O0o][-–—][O0o]|Z0)/;

// Starts the comment that markUnreadableWords() adds: a private-use character, so that it can't be
// confused with a comment in the PGN.
const UNREADABLE = '\uE000';

// The PGN reader takes the last square in a word as the move, so it misreads "Sf3" (German for
// Nf3) as a pawn move to f3, and it skips a word such as "Nf9". To report such words instead, each
// word with a letter and a digit that doesn't start like a move becomes a null move, which stops
// its line, with a comment that names the word: "5. Sf3 Nc6" becomes "5. -- {\uE000Sf3} Nc6".
// The first group of the pattern matches what is left alone: comments in braces, comments from
// ";" to the end of the line, and header ("[") and escape ("%") lines. The second group matches
// a word.
const markUnreadableWords = text =>
  text.replace(/(\{[^}]*\}|;.*|^\s*[[%].*)|([^\s(){};]+)/gm, (all, leftAlone, word) => {
    if (leftAlone) return all;
    const [, number = '', move] = word.match(/^(\d+\.+)?(.*)$/);
    const unreadable = /[a-z]/i.test(move) && /\d/.test(move) && !MOVE_START.test(move);
    return unreadable ? `${number} -- {${UNREADABLE}${move}}` : all;
  });

// Merges every game of the PGN that starts from the initial position into one tree (see newNode).
export function parseRepertoire(text) {
  const root = {
    fen: START,
    ply: 0,
    comment: '',
    children: [],
    parent: null,
    unreadMoves: [],
    skippedGames: 0,
  };
  // Each node's comments so far, so that a comment that several games share is added once.
  const commentsOf = new Map();
  for (const game of parsePgn(markUnreadableWords(text))) {
    const start = startingPosition(game.headers);
    if (start.isErr || positionKey(makeFen(start.value.toSetup())) !== positionKey(START)) {
      root.skippedGames++;
      continue;
    }
    if (!root.comment) root.comment = cleanComment(game.comments);
    addMoves(root, game.moves, root.unreadMoves, commentsOf);
  }
  root.unreadMoves = [...new Set(root.unreadMoves)];
  return root;
}

// Adds the moves after a chessops PGN node to a tree node, merging moves that are already there.
function addMoves(node, pgnNode, unreadMoves, commentsOf) {
  if (!pgnNode.children.length) return;
  const pos = position(node.fen);
  for (const child of pgnNode.children) {
    const move = parseSan(pos, child.data.san);
    if (!move) {
      const word = child.data.comments?.find(comment => comment.startsWith(UNREADABLE));
      unreadMoves.push(`${moveNumber(node.ply + 1)} ${word ? word.slice(1) : child.data.san}`);
      continue;
    }
    const played = play(pos.clone(), move);
    let next = node.children.find(existing => existing.fen === played.fen);
    if (!next) node.children.push((next = newNode(node, played)));
    const comments = [...(child.data.startingComments || []), ...(child.data.comments || [])];
    const comment = cleanComment(comments);
    const added = commentsOf.get(next) || new Set();
    if (comment && !added.has(comment)) {
      commentsOf.set(next, added.add(comment));
      next.comment = [...added].join(' ');
    }
    for (const nag of child.data.nags || []) {
      const glyph = GLYPHS[nag];
      if (glyph && !next.glyphs.includes(glyph)) next.glyphs.push(glyph);
    }
    addMoves(next, child, unreadMoves, commentsOf);
  }
}

// Every path from the start to a leaf, in PGN order (main line first, then each variation).
export function lines(root) {
  const found = [];
  const walk = (node, path) => {
    if (!node.children.length && path.length) found.push(path);
    for (const child of node.children) walk(child, [...path, child]);
  };
  walk(root, []);
  return found;
}

// What the library shows of an opening: how many lines it has and what its PGN left out.
export const summarize = tree => ({
  lineCount: lines(tree).length,
  unreadMoveCount: tree.unreadMoves.length,
  skippedGameCount: tree.skippedGames,
});

// For each position in the tree, the SAN of every repertoire move played from it.
export function movesByPosition(root) {
  const moves = new Map();
  const walk = node => {
    const key = positionKey(node.fen);
    for (const child of node.children) {
      if (!moves.has(key)) moves.set(key, new Set());
      moves.get(key).add(child.san);
      walk(child);
    }
  };
  walk(root);
  return moves;
}

// The main line that follows a node.
export function mainline(node) {
  const nodes = [];
  while (node.children.length) nodes.push((node = node.children[0]));
  return nodes;
}

// UCI moves (from Stockfish) as numbered SAN, such as "12... Nf6 13. Bg5".
export function sanLine(fen, uciMoves) {
  const pos = position(fen);
  const parts = [];
  for (const uci of uciMoves) {
    const move = parseUci(uci);
    if (!move) break;
    const legal = normalizeMove(pos, move);
    if (!pos.isLegal(legal)) break;
    if (pos.turn === 'white' || !parts.length) {
      const ply = (pos.fullmoves - 1) * 2 + (pos.turn === 'white' ? 1 : 2);
      parts.push(moveNumber(ply));
    }
    parts.push(makeSanAndPlay(pos, legal));
  }
  return parts.join(' ');
}
