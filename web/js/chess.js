// Chess helpers on top of chessops: PGN to one merged move tree, lines, moves and SAN.
import { Chess, castlingSide, normalizeMove } from 'chessops/chess.js';
import { chessgroundDests } from 'chessops/compat.js';
import { makeFen, parseFen } from 'chessops/fen.js';
import { parsePgn, startingPosition } from 'chessops/pgn.js';
import { makeSanAndPlay, parseSan } from 'chessops/san.js';
import { kingCastlesTo, makeSquare, parseSquare, parseUci } from 'chessops/util.js';

export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// The FEN without the move counters, so transpositions compare equal.
export const positionKey = fen => fen.split(' ').slice(0, 4).join(' ');
export const position = fen => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
export const dests = fen => chessgroundDests(position(fen));

// A node is { san, move: [from, to] as chessground squares, fen, ply, comment, glyphs, children, parent }.
export const newNode = (parent, played) => ({ ...played, ply: parent.ply + 1, comment: '', glyphs: [], children: [], parent });

// "Checkmate" or "Stalemate" when the side to move has no legal move, else ''.
export function gameEnd(fen) {
  const pos = position(fen);
  return pos.isCheckmate() ? 'Checkmate' : pos.isStalemate() ? 'Stalemate' : '';
}

// Plays a chessops move on a position (changing it) and describes the result.
function play(pos, move) {
  const side = castlingSide(pos, move);
  const to = side ? kingCastlesTo(pos.turn, side) : move.to;
  const san = makeSanAndPlay(pos, move);
  return { san, move: [makeSquare(move.from), makeSquare(to)], fen: makeFen(pos.toSetup()) };
}

// The move a user made on the board (promoting to a queen), or null if it is illegal.
export function boardMove(fen, from, to) {
  const pos = position(fen);
  const move = { from: parseSquare(from), to: parseSquare(to) };
  if (pos.board.pawn.has(move.from) && (to[1] === '1' || to[1] === '8')) move.promotion = 'queen';
  const legal = normalizeMove(pos, move);
  return pos.isLegal(legal) ? play(pos, legal) : null;
}

// The child of `node` that a board move reaches (also matching under-promotions by square).
export const findChild = (node, played, from, to) =>
  node.children.find(c => c.fen === played.fen) || node.children.find(c => c.move[0] === from && c.move[1] === to);

// Symbols for the PGN's numeric annotation glyphs ($1 is "!"); the rarer ones are not shown.
const GLYPHS = { 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!', 7: '□', 10: '=', 13: '∞', 14: '⩲', 15: '⩱', 16: '±', 17: '∓', 18: '+−', 19: '−+' };

const cleanComment = parts => (parts || []).map(c => c.replace(/\[%[^\]]*\]/g, '').trim()).filter(Boolean).join(' ');

// The start of a word that the PGN reader takes as a move (it ignores what follows, such as "!?").
const MOVE_START = /^P?(?:[NBKRQ]?[a-h]?[1-8]?[-x]?[a-h][1-8]|[pnbrqkPNBRQK]?@[a-h][1-8]|[O0o][-–—][O0o]|Z0)/;
const STRAY = '\uE000';

// The PGN reader misreads a word such as "Sf3" (German for Nf3) as the move in its last two letters,
// and skips one such as "Nf9". Outside comments and headers, each such word becomes a null move,
// which stops its line, with a comment that names the word.
const markStrays = text => text.replace(/(\{[^}]*\}|;.*|^\s*[[%].*)|([^\s(){};]+)/gm, (all, skip, word) => {
  if (skip) return all;
  const [, number = '', move] = word.match(/^(\d+\.+)?(.*)$/);
  return /[a-z]/i.test(move) && /\d/.test(move) && !MOVE_START.test(move) ? `${number} -- {${STRAY}${move}}` : all;
});

// Merges every game of the PGN that starts from the initial position into one tree. The root also
// records what is left out: `unread` lists the moves that are illegal or unreadable (the lines
// through them stop there), and `otherStarts` counts the games that start from another position.
export function parseRepertoire(text) {
  const root = { fen: START, ply: 0, comment: '', children: [], parent: null, unread: [], otherStarts: 0 };
  for (const game of parsePgn(markStrays(text))) {
    const start = startingPosition(game.headers);
    if (start.isErr || positionKey(makeFen(start.value.toSetup())) !== positionKey(START)) {
      root.otherStarts++;
      continue;
    }
    if (!root.comment) root.comment = cleanComment(game.comments);
    addMoves(root, game.moves, root.unread);
  }
  root.unread = [...new Set(root.unread)];
  return root;
}

// Each opening's PGN is read once; the trees are never changed.
const trees = new Map();
export const repertoire = text => trees.get(text) || trees.set(text, parseRepertoire(text)).get(text);

function addMoves(node, pgnNode, unread) {
  if (!pgnNode.children.length) return;
  const pos = position(node.fen);
  for (const child of pgnNode.children) {
    const move = parseSan(pos, child.data.san);
    if (!move) {
      const stray = child.data.comments?.find(c => c.startsWith(STRAY));
      unread.push(`${moveNumber(node.ply + 1, true)} ${stray ? stray.slice(1) : child.data.san}`);
      continue;
    }
    const played = play(pos.clone(), move);
    let next = node.children.find(c => c.fen === played.fen);
    if (!next) node.children.push(next = newNode(node, played));
    const comment = cleanComment([...(child.data.startingComments || []), ...(child.data.comments || [])]);
    if (comment && !next.comment.includes(comment)) next.comment = (next.comment + ' ' + comment).trim();
    for (const glyph of (child.data.nags || []).map(n => GLYPHS[n])) if (glyph && !next.glyphs.includes(glyph)) next.glyphs.push(glyph);
    addMoves(next, child, unread);
  }
}

// Every path from the start to a leaf, in PGN order (main line first, then each variation).
export function lines(root) {
  const out = [];
  const walk = (node, path) => {
    if (!node.children.length && path.length) out.push(path);
    for (const child of node.children) walk(child, [...path, child]);
  };
  walk(root, []);
  return out;
}

// For each position in the tree, the SAN of every repertoire move played from it.
export function movesByPosition(root) {
  const map = new Map();
  const walk = node => {
    const key = positionKey(node.fen);
    for (const child of node.children) {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(child.san);
      walk(child);
    }
  };
  walk(root);
  return map;
}

// The main line that follows a node.
export function mainline(node) {
  const out = [];
  while (node.children.length) out.push(node = node.children[0]);
  return out;
}

export const moveNumber = (ply, force) => (ply % 2 ? `${(ply + 1) / 2}.` : force ? `${ply / 2}...` : '');

// UCI moves (from Stockfish) as numbered SAN, e.g. "12... Nf6 13. Bg5".
export function sanLine(fen, uciMoves) {
  const pos = position(fen);
  const parts = [];
  for (const uci of uciMoves) {
    const move = parseUci(uci);
    if (!move) break;
    const legal = normalizeMove(pos, move);
    if (!pos.isLegal(legal)) break;
    const ply = (pos.fullmoves - 1) * 2 + (pos.turn === 'white' ? 1 : 2);
    const number = moveNumber(ply, !parts.length);
    parts.push((number ? number + ' ' : '') + makeSanAndPlay(pos, legal));
  }
  return parts.join(' ');
}
