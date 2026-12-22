// Building PGN and finding nodes of a move tree (chess.js) the way a test describes them.

// A PGN file with one game per movetext, each with the header that separates games.
export const pgnOf = (...movetexts) =>
  movetexts.map((moves, i) => `[Event "Game ${i + 1}"]\n\n${moves}\n`).join('\n');

// The node reached by playing `moves` ("e4 e5 Nf3", in SAN) from `node`, or undefined.
export function nodeAt(node, moves) {
  for (const san of moves.split(' ').filter(Boolean)) {
    node = node?.children.find(child => child.san === san);
  }
  return node;
}

// The SAN of the moves played after a node, main line first.
export const nextMoves = node => node.children.map(child => child.san);

// A line (a list of nodes) as its moves in SAN, such as "e4 e5 Nf3".
export const movesOf = line => line.map(node => node.san).join(' ');
