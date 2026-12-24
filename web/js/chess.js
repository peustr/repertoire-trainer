// Chess on top of chessops: the PGN merged into one move tree, its lines, and moves as SAN and FEN.
import { Chess, castlingSide, equalsIgnoreMoves, normalizeMove } from 'chessops/chess.js';
import { chessgroundDests } from 'chessops/compat.js';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen.js';
import { parsePgn, startingPosition } from 'chessops/pgn.js';
import { makeSanAndPlay, parseSan } from 'chessops/san.js';
import { kingCastlesTo, makeSquare, parseSquare, parseUci } from 'chessops/util.js';

// A node of the move tree is a move and the position it leads to:
//   san       the move in SAN, such as "Nf3"
//   move      [from, to] as chessground squares, such as ['g1', 'f3']; castling is the king's move
//   fen       the position after the move
//   ply       how many moves lead to it: 1 is White's first move, 2 Black's
//   comment   the PGN's comments on the move, joined
//   glyphs    its annotation symbols, such as '!?'
//   children  the moves played next, the main line first
//   parent    the node before
// A leaf also has an `introduction`, which the drill shows at the start of its line: the comments
// before the first move of each game whose moves end on the way to the leaf, joined. A game's moves
// end where it has no more, or before a move that can't be played.
// The root is the start position, with no san, move or glyphs; its comment joins the comments
// before the first move of each game. It also records what the tree leaves out: `illegalMoves`
// lists the moves it can't play (illegal ones, and null moves), and `skippedGames` counts the
// games that start from another position.
// The opening page adds the moves of a scratch line as nodes marked `scratch`.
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

// Whether a board move (see boardMove) plays a node's move: it reaches the same position, or it
// moves between the same squares, as the board's promotion to a queen does for an under-promotion.
export const playsMove = (node, played) =>
  node.fen === played.fen || (node.move[0] === played.move[0] && node.move[1] === played.move[1]);

// The child of `node` that a board move plays; one that reaches the same position comes first.
export const findChild = (node, played) =>
  node.children.find(child => child.fen === played.fen) ||
  node.children.find(child => playsMove(child, played));

// Symbols for the PGN's numeric annotation glyphs ($1 is "!"): the ones Lichess's study editor
// offers (lichess-org/scalachess, format/pgn/Glyph.scala). Other glyphs aren't shown.
const GLYPHS = {
  1: '!', // good move
  2: '?', // mistake
  3: '!!', // brilliant move
  4: '??', // blunder
  5: '!?', // interesting move
  6: '?!', // dubious move
  7: '□', // only move
  10: '=', // equal position
  13: '∞', // unclear position
  14: '⩲', // White is slightly better
  15: '⩱', // Black is slightly better
  16: '±', // White is better
  17: '∓', // Black is better
  18: '+−', // White is winning
  19: '−+', // Black is winning
  22: '⨀', // zugzwang
  32: '↑↑', // development
  36: '↑', // initiative
  40: '→', // attack
  44: '=∞', // with compensation
  132: '⇆', // counterplay
  138: '⊕', // time trouble
  140: '∆', // with the idea
  146: 'N', // novelty
};

// Merges every game of the PGN that starts from the initial position into one tree (see newNode).
export function parseRepertoire(text) {
  const root = {
    fen: INITIAL_FEN,
    ply: 0,
    comment: '',
    children: [],
    parent: null,
    skippedGames: 0,
  };
  // What the games read so far add up to (see addComments): the moves that can't be played, each
  // node's comments, and the introductions of the games whose moves end at a node.
  const merge = { illegalMoves: new Set(), comments: new Map(), introductions: new Map() };
  const initial = Chess.default();
  for (const game of parsePgn(text)) {
    const start = startingPosition(game.headers);
    if (start.isErr || !equalsIgnoreMoves(start.value, initial)) {
      root.skippedGames++;
      continue;
    }
    root.comment = addComments(merge.comments, root, game.comments);
    addMoves(root, initial, game.moves, game.comments, merge);
  }
  root.illegalMoves = [...merge.illegalMoves];
  // A game without moves adds only its introduction, to the root's comment.
  for (const child of root.children) introduceLines(child, new Set(), merge.introductions);
  return root;
}

// Adds the moves after a chessops PGN node to a tree node, merging moves that are already there.
// `pos` is the tree node's position, which stays as it is; `introduction` is the comments before
// the game's first move.
function addMoves(node, pos, pgnNode, introduction, merge) {
  let movesEnd = !pgnNode.children.length;
  for (const child of pgnNode.children) {
    const move = parseSan(pos, child.data.san);
    if (!move) {
      merge.illegalMoves.add(`${moveNumber(node.ply + 1)} ${child.data.san}`);
      movesEnd = true; // the game's moves stop before this one
      continue;
    }
    const after = pos.clone();
    const played = play(after, move);
    let next = node.children.find(existing => existing.fen === played.fen);
    if (!next) node.children.push((next = newNode(node, played)));
    const comments = [...(child.data.startingComments || []), ...(child.data.comments || [])];
    next.comment = addComments(merge.comments, next, comments);
    for (const nag of child.data.nags || []) {
      const glyph = GLYPHS[nag];
      if (glyph && !next.glyphs.includes(glyph)) next.glyphs.push(glyph);
    }
    addMoves(next, after, child, introduction, merge);
  }
  if (movesEnd) addComments(merge.introductions, node, introduction);
}

// Gives each leaf at or below `node` its introduction (see newNode). `above` holds those of the
// games whose moves end before `node`; `introductions` maps a node to those that end there.
function introduceLines(node, above, introductions) {
  const here = new Set([...above, ...(introductions.get(node) || [])]);
  if (!node.children.length) node.introduction = [...here].join(' ');
  for (const child of node.children) introduceLines(child, here, introductions);
}

// Adds comments to those that `added` (a map from a node to a set) has for a node, and returns
// them all, joined. Commands in comments, such as Lichess's arrows ("[%cal Gc4f7]") and clock
// times, are left out, and each run of spaces and line breaks becomes one space, so that a comment
// that two games wrap differently is one comment. A comment that `added` has already is left out.
function addComments(added, node, comments) {
  const all = added.get(node) || new Set();
  for (const comment of comments || []) {
    const text = comment
      .replace(/\[%[^\]]*\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (text) all.add(text);
  }
  added.set(node, all);
  return [...all].join(' ');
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
  illegalMoveCount: tree.illegalMoves.length,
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
