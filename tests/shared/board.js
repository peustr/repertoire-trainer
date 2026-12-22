// Reading a chessground board as the user sees it, for the unit tests, which run in the page, and
// the integration tests, which hand these functions to Playwright to run in the page. So each
// function takes the board's element and uses nothing from outside itself. Chessground keeps the
// square of each piece and highlighted square in a `cgKey` property of its element.

// The pieces on the board as a FEN's first field ("rnbqkbnr/pppppppp/8/…"). A captured piece that
// is fading out, and the copy of a piece being dragged, are not on the board.
export function placement(boardEl) {
  const files = 'abcdefgh';
  const letters = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
  const rows = Array.from({ length: 8 }, () => Array(8).fill(''));
  for (const piece of boardEl.querySelectorAll('piece:not(.fading):not(.ghost)')) {
    const [colour, role] = piece.className.split(' ');
    const [file, rank] = piece.cgKey;
    const letter = letters[role];
    rows[8 - rank][files.indexOf(file)] = colour === 'white' ? letter.toUpperCase() : letter;
  }
  return rows
    .map(row =>
      row
        .map(letter => letter || '1')
        .join('')
        .replace(/1+/g, ones => ones.length),
    )
    .join('/');
}

// The arrows drawn on the board, as moves such as "g1f3". An arrow's cgHash attribute lists its
// size, its squares and its colour.
export function arrows(boardEl) {
  return [...boardEl.querySelectorAll('svg.cg-shapes g[cgHash]')].map(arrow =>
    arrow
      .getAttribute('cgHash')
      .split(',')
      .filter(part => /^[a-h][1-8]$/.test(part))
      .join(''),
  );
}

// The centre of a square in pixels from the board's top left corner, which is a8 when the board
// shows White's side and h1 when it shows Black's.
export function squareCentre(boardEl, square) {
  const size = boardEl.querySelector('cg-board').getBoundingClientRect().width / 8;
  const file = 'abcdefgh'.indexOf(square[0]);
  const rank = Number(square[1]) - 1;
  const flipped = boardEl.classList.contains('orientation-black');
  const [column, row] = flipped ? [7 - file, rank] : [file, 7 - rank];
  return { x: (column + 0.5) * size, y: (row + 0.5) * size };
}
