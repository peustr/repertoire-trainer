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
//   comment   the PGN's comments on the move, joined (see joinComments)
//   glyphs    its annotation symbols, such as ['!?', '±']: at most one rating of the move and one
//             of the position, and any observations, in that order, as Lichess's study editor
//             allows and shows them
//   children  the moves played next, the main line first
//   parent    the node before
//   order     how many nodes the PGN added before it: the nodes of each game come after those of
//             the games before, and in a game they come in the order of its lines as written
//             (see addMoves)
// A leaf also has an `introduction`, which the drill shows at the start of its line: the comments
// before the first move of each game whose moves end on the way to the leaf, joined in the order
// the games end along the line (the shortest first). A game's moves end where each of its
// lines ends, or before a move that can't be played.
// The root is the start position, with no san, move or glyphs; its comment joins the comments
// before the first move of each game. It also records what the tree leaves out: `illegalMoves`
// lists the moves it can't play (illegal ones, and null moves), each once for the position it's
// played in, and `skippedGames` counts the games that start from another position.
// The opening page makes nodes for the moves of a scratch line, marked `scratch`, which no node's
// children hold.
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
// promotes to a queen. A king moved two squares or onto its rook castles (play reads both).
export function boardMove(fen, from, to) {
  const pos = position(fen);
  const move = { from: parseSquare(from), to: parseSquare(to) };
  if (pos.board.pawn.has(move.from) && (to[1] === '1' || to[1] === '8')) move.promotion = 'queen';
  return play(pos, move);
}

// Whether a board move (see boardMove) plays a node's move: it moves between the same squares. From
// one position, that is the same move but for a promotion's piece, so that the board's promotion to
// a queen plays an under-promotion too.
export const playsMove = (node, played) =>
  node.move[0] === played.move[0] && node.move[1] === played.move[1];

// The child of `node` that a board move plays; one that reaches the same position comes first.
export const findChild = (node, played) =>
  node.children.find(child => child.fen === played.fen) ||
  node.children.find(child => playsMove(child, played));

// Symbols for the PGN's numeric annotation glyphs ($1 is "!"): the ones Lichess's study editor
// offers (lichess-org/scalachess, format/pgn/Glyph.scala). Other glyphs aren't shown. $1 to $7 and
// $22 (zugzwang) rate the move, and $10 to $19 the position; the others are observations.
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
  // What the games read so far add up to: how many nodes they added; the moves that can't be
  // played, by position and move; each node's comments; and the introductions of the games whose
  // moves end at a node. Comments and introductions are sets (see collect).
  const merge = {
    nodeCount: 0,
    illegalMoves: new Map(),
    comments: new Map(),
    introductions: new Map(),
  };
  const initial = Chess.default();
  for (const game of parsePgn(text)) {
    const start = startingPosition(game.headers);
    if (start.isErr || !equalsIgnoreMoves(start.value, initial)) {
      root.skippedGames++;
      continue;
    }
    root.comment = joinComments(collect(merge.comments, root, game.comments));
    addMoves(root, initial, game.moves.children, game.comments, merge);
  }
  root.illegalMoves = [...merge.illegalMoves.values()];
  // The introductions recorded at the root, of games without moves or whose first move can't be
  // played, belong to no line: they show only in the root's comment.
  for (const child of root.children) introduceLines(child, new Set(), merge.introductions);
  return root;
}

// Adds a game's moves from a tree node, merging moves that are already there, in the order of the
// game's lines as written: the main moves on from the node first, then each variation that leaves
// them, where it starts. `moves` are the chessops PGN nodes of the moves played from the tree
// node, the main one first; `pos` is the tree node's position, which stays as it is; and
// `gameComments` are the comments before the game's first move, its introduction.
function addMoves(node, pos, moves, gameComments, merge) {
  const variations = []; // [tree node, position, the variation's first move]
  let [last, lastPos] = [node, pos]; // the last move added, and its position
  let next = moves;
  while (next.length) {
    const [main, ...others] = next;
    for (const first of others) variations.push([last, lastPos, first]);
    const added = addMove(last, lastPos, main, merge);
    if (!added) break; // the moves end before a move that can't be played
    [last, lastPos] = added;
    next = main.children;
  }
  // The game's introduction goes to the node where its moves end; introduceLines then gives it to
  // each leaf below.
  collect(merge.introductions, last, gameComments);
  for (const [from, fromPos, first] of variations) {
    addMoves(from, fromPos, [first], gameComments, merge);
  }
}

// Plays a chessops PGN node's move from a tree node at `pos`, merging it with the same move there,
// and returns the move's tree node and position; or, for a move that can't be played, records it
// in merge.illegalMoves and returns nothing.
function addMove(node, pos, pgnNode, merge) {
  const { san } = pgnNode.data;
  const move = parseSan(pos, san);
  if (!move) {
    const key = `${positionKey(node.fen)} ${san}`; // once in each position
    merge.illegalMoves.set(key, `${moveNumber(node.ply + 1)} ${san}`);
    return null;
  }
  const after = pos.clone();
  const played = play(after, move);
  let next = node.children.find(existing => existing.fen === played.fen);
  if (!next) {
    next = { ...newNode(node, played), order: merge.nodeCount++ };
    node.children.push(next);
  }
  const comments = [...(pgnNode.data.startingComments || []), ...(pgnNode.data.comments || [])];
  next.comment = joinComments(collect(merge.comments, next, comments));
  const codes = next.glyphs.map(symbol => GLYPH_CODES[symbol]);
  for (const code of pgnNode.data.nags || []) {
    // The first game's glyph stands.
    if (GLYPHS[code] && !codes.some(kept => sameKind(kept, code))) codes.push(code);
  }
  next.glyphs = codes.sort((a, b) => glyphRank(a) - glyphRank(b)).map(code => GLYPHS[code]);
  return [next, after];
}

// Each glyph's code, by its symbol, as nodes keep the symbols.
const GLYPH_CODES = Object.fromEntries(Object.entries(GLYPHS).map(([code, sym]) => [sym, +code]));
const ratesMove = code => code <= 7 || code === 22; // see GLYPHS
const assessesPosition = code => code >= 10 && code <= 19;
// Whether two glyphs say something about the same, of which a move keeps one: both rate the move,
// both assess the position, or they're the same observation.
const sameKind = (a, b) =>
  (ratesMove(a) && ratesMove(b)) || (assessesPosition(a) && assessesPosition(b)) || a === b;
// The order Lichess shows a move's glyphs in: its rating, the position's, then the observations,
// as written (the sort is stable).
const glyphRank = code => (ratesMove(code) ? 0 : assessesPosition(code) ? 1 : 2);

// Gives each leaf at or below `node` its introduction (see newNode). `above` holds those of the
// games whose moves end before `node`; `introductions` maps a node to those that end there.
function introduceLines(node, above, introductions) {
  const here = new Set([...above, ...(introductions.get(node) || [])]);
  if (!node.children.length) node.introduction = joinComments(here);
  for (const child of node.children) introduceLines(child, here, introductions);
}

// A PGN comment as shown: without commands, such as Lichess's arrows ("[%cal Gc4f7]") and clock
// times, and with each run of spaces and line breaks made one space, so that a comment that two
// games wrap differently reads the same.
const commentText = comment =>
  comment
    .replace(/\[%[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Adds comments, as shown, to the set that `sets` (a map from a node to a set) has for a node, and
// returns that set: a comment that several games share is in it once.
function collect(sets, node, comments) {
  const set = sets.get(node) || new Set();
  for (const comment of comments || []) {
    const text = commentText(comment);
    if (text) set.add(text);
  }
  sets.set(node, set);
  return set;
}

// Comments of different games, or several of one game, each on a line of its own.
const joinComments = comments => [...comments].join('\n');

// Every path from the start to a leaf, in the order of the PGN: each where the game that adds its
// last move comes, and in a game as written, the main line first, then each variation where it
// starts (see `order` at newNode).
export function lines(root) {
  const found = [];
  const walk = (node, path) => {
    if (!node.children.length && path.length) found.push(path);
    for (const child of node.children) walk(child, [...path, child]);
  };
  walk(root, []);
  return found.sort((a, b) => a.at(-1).order - b.at(-1).order);
}

// What the library shows of an opening: how many lines it has and what its PGN left out.
export const summarize = tree => ({
  lineCount: lines(tree).length,
  illegalMoveCount: tree.illegalMoves.length,
  skippedGameCount: tree.skippedGames,
});

// For each position in the tree, the repertoire moves played from it: each one's SAN, by its
// squares ("g7g8"), which is how a board move finds it (see playsMove).
export function movesByPosition(root) {
  const moves = new Map();
  const walk = node => {
    const key = positionKey(node.fen);
    for (const child of node.children) {
      if (!moves.has(key)) moves.set(key, new Map());
      moves.get(key).set(child.move.join(''), child.san);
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
