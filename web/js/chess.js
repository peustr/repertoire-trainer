// Chess on top of chessops: the PGN merged into one move tree, its lines, the line the opening page
// goes along, and moves as SAN and FEN.
import { Chess, castlingSide, equalsIgnoreMoves, normalizeMove } from 'chessops/chess.js';
import { chessgroundDests } from 'chessops/compat.js';
import { INITIAL_FEN, makeFen, parseFen } from 'chessops/fen.js';
import { PgnParser, defaultHeaders, startingPosition } from 'chessops/pgn.js';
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
//             (see addGame)
// A node where a game's moves end (where each of its lines ends, or before a move that can't be
// played) also has `introductions`: those of the games that end there, each the comments before a
// game's first move, as shown, in a list that all the game's line ends share, as do games with the
// same introduction. A line's introduction joins those along it, each comment once
// (lineIntroduction).
// The root is the start position, with no san, move or glyphs; its comment joins the comments
// before the first move of each game. It also records what the tree leaves out: `illegalMoves`
// lists the moves it can't play (illegal ones, and null moves), each once for the position it's
// played in, and `skippedGames` counts the games that start from another position.
// browseLine makes nodes for the moves of a scratch line, marked `scratch`, which no node's
// children hold.
const newNode = (parent, played) => ({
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
const findChild = (node, played) =>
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
  // played, by position and move; the comments of each node that has some, as sets (see
  // collect); the introductions of the games whose moves end at a node, as a set of lists; and
  // each introduction's list, by its text.
  const merge = {
    nodeCount: 0,
    illegalMoves: new Map(),
    comments: new Map(),
    introductions: new Map(),
    introductionLists: new Map(),
  };
  const initial = Chess.default();
  // The games come one at a time, so that each game's PGN tree can go once it is merged. Games of
  // any size are read (NaN: no budget, as in chessops' parsePgn), so chessops reports no error.
  const parser = new PgnParser(
    game => {
      const start = startingPosition(game.headers);
      if (start.isErr || !equalsIgnoreMoves(start.value, initial)) {
        root.skippedGames++;
        return;
      }
      const introduction = shownComments(game.comments);
      collect(merge.comments, root, introduction);
      // Games with the same introduction share one list of it.
      const key = introduction.join('\n');
      if (!merge.introductionLists.has(key)) merge.introductionLists.set(key, introduction);
      addGame(root, initial, game.moves.children, merge.introductionLists.get(key), merge);
    },
    defaultHeaders,
    NaN,
  );
  parser.parse(text);
  root.illegalMoves = [...merge.illegalMoves.values()];
  for (const [node, comments] of merge.comments) node.comment = joinComments(comments);
  // The introductions at the root, of games without moves or whose first move can't be played,
  // belong to no line: they show only in the root's comment.
  merge.introductions.delete(root);
  for (const [node, introductions] of merge.introductions) node.introductions = [...introductions];
  return root;
}

// Adds a game's moves from a tree node, merging moves that are already there, in the order of the
// game's lines as written: the main moves on from the node first, then each variation that leaves
// them, where it starts, with the variations inside it before the next. `moves` are the chessops
// PGN nodes of the moves played from the tree node, the main one first; `pos` is the tree node's
// position, which stays as it is; and `introduction` lists the comments before the game's first
// move, as shown. Its list of lines to add, rather than a call for each variation, takes
// variations nested any number deep.
function addGame(node, pos, moves, introduction, merge) {
  const toAdd = [[node, pos, moves]]; // [tree node, position, PGN moves], the next one last
  while (toAdd.length) {
    let [last, lastPos, next] = toAdd.pop(); // the last move added, and its position
    const variations = [];
    while (next.length) {
      const [main, ...others] = next;
      for (const first of others) variations.push([last, lastPos, [first]]);
      const added = addMove(last, lastPos, main, merge);
      if (!added) break; // the moves end before a move that can't be played
      [last, lastPos] = added;
      next = main.children;
    }
    if (introduction.length) {
      // the moves end at `last`: it keeps the game's list, not a copy for each line
      if (!merge.introductions.has(last)) merge.introductions.set(last, new Set());
      merge.introductions.get(last).add(introduction);
    }
    for (let i = variations.length - 1; i >= 0; i--) toAdd.push(variations[i]);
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
  collect(merge.comments, next, [
    ...shownComments(pgnNode.data.startingComments),
    ...shownComments(pgnNode.data.comments),
  ]);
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

// A PGN comment as shown: without commands, such as Lichess's arrows ("[%cal Gc4f7]") and clock
// times, and with each run of spaces and line breaks made one space, so that a comment that two
// games wrap differently reads the same.
const commentText = comment =>
  comment
    .replace(/\[%[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// PGN comments as shown, leaving out those that show nothing.
const shownComments = comments => (comments || []).map(commentText).filter(Boolean);

// Adds comments as shown to the set that `sets` (a map from a node to a set) has for a node, which
// gets one with its first comment: a comment that several games share is in it once.
function collect(sets, node, texts) {
  for (const text of texts) {
    if (!sets.has(node)) sets.set(node, new Set());
    sets.get(node).add(text);
  }
}

// Comments of different games, or several of one game, each on a line of its own.
const joinComments = comments => [...comments].join('\n');

// The leaves of a tree, each the end of a line from the start, in the order of the PGN: each where
// the game that adds it comes, and in a game as written, the main line first, then each variation
// where it starts (see `order` at newNode). Like the other walks of a tree here, it keeps a list
// of the nodes still to visit, rather than calling itself for each move, so that a line of any
// length has room.
export function leaves(root) {
  const found = [];
  const toVisit = [...root.children];
  while (toVisit.length) {
    const node = toVisit.pop();
    if (node.children.length) toVisit.push(...node.children);
    else found.push(node);
  }
  return found.sort((a, b) => a.order - b.order);
}

// The line from the start to a node: its moves, the first move first.
export function lineTo(node) {
  const line = [];
  for (let n = node; n.parent; n = n.parent) line.push(n);
  return line.reverse();
}

// What the drill shows at the start of a line: the introductions of the games whose moves end
// along it (see newNode), in the order they end, the shortest game first, each once.
export function lineIntroduction(line) {
  const introductions = new Set();
  for (const node of line) {
    for (const introduction of node.introductions || []) {
      for (const text of introduction) introductions.add(text);
    }
  }
  return joinComments(introductions);
}

// What the library shows of an opening: how many lines it has and what its PGN left out.
export const summarize = tree => ({
  lineCount: leaves(tree).length,
  illegalMoveCount: tree.illegalMoves.length,
  skippedGameCount: tree.skippedGames,
});

// For each position in the tree, the repertoire moves played from it: each one's SAN, by its
// squares ("g7g8"), which is how a board move finds it (see playsMove).
export function movesByPosition(root) {
  const moves = new Map();
  const toVisit = [root];
  while (toVisit.length) {
    const node = toVisit.pop();
    const key = positionKey(node.fen);
    for (const child of node.children) {
      if (!moves.has(key)) moves.set(key, new Map());
      moves.get(key).set(child.move.join(''), child.san);
      toVisit.push(child);
    }
  }
  return moves;
}

// The main line that follows a node.
function mainline(node) {
  const nodes = [];
  while (node.children.length) nodes.push((node = node.children[0]));
  return nodes;
}

// The line the opening page goes along, from the start position (the tree's root) to the end of
// the main line through the node on show, or to the end of a scratch line: moves played that
// aren't in the PGN (marked `scratch`, see newNode). It starts on the tree node `start`.
export function browseLine(root, start) {
  let nodes; // the line
  let at; // the index of the node on show
  const line = {
    get node() {
      return nodes[at];
    },
    scratchMoves: () => nodes.filter(node => node.scratch),
    // Shows a move of the scratch line, or a node of the tree on the line through it.
    show(node) {
      if (node.scratch) {
        at = nodes.indexOf(node);
        return;
      }
      const before = lineTo(node);
      nodes = [root, ...before, ...mainline(node)];
      at = before.length;
    },
    // Shows the node `delta` moves on, or back, as far as the line goes.
    step(delta) {
      at = Math.max(0, Math.min(nodes.length - 1, at + delta));
    },
    // Plays a move on the board (see boardMove) and shows it. It follows the PGN where it can, into
    // the tree; after a step back in a scratch line, the line's next move played again keeps the
    // line. Any other move starts a scratch line, or continues one from the node on show, dropping
    // what came after.
    play(from, to) {
      const node = nodes[at];
      const played = boardMove(node.fen, from, to);
      let next = findChild(node, played);
      if (!next && nodes[at + 1]?.fen === played.fen) next = nodes[at + 1];
      if (!next) next = { ...newNode(node, played), scratch: true };
      if (nodes[at + 1] !== next) {
        nodes = [...nodes.slice(0, at + 1), next, ...(next.scratch ? [] : mainline(next))];
      }
      at++;
    },
  };
  line.show(start);
  return line;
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
