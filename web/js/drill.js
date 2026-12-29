// Drill page: runs every line of an opening from move 1. The app plays the opponent's moves and the
// user plays their own from memory.
import {
  boardMove,
  leaves,
  lineIntroduction,
  lineTo,
  moveNumber,
  movedBy,
  movesByPosition,
  playsMove,
  positionKey,
} from './chess.js';
import {
  goBack,
  h,
  makeBoard,
  pageHeader,
  pageState,
  plural,
  savePageState,
  showComment,
} from './ui.js';

const OPPONENT_DELAY_MS = 600; // before the app plays the opponent's move
const NEXT_LINE_DELAY_MS = 1200; // after a line, before the next one starts
const NEXT_LINE_AFTER_COMMENT_MS = 2500; // the same, when the line's last move has a comment

export function renderDrill(root, opening, tree) {
  const lineEnds = leaves(tree); // a line is made from its end when it starts (startLine)
  const repertoireMoves = movesByPosition(tree); // position → squares → SAN of the moves from it

  // A restarted app takes up the line it was on, from move 1, keeping whether a wrong move was
  // played in it, or the summary.
  let lineIndex = pageState().line || 0;
  let linesWithMistakes = pageState().mistakes || 0;
  let madeMistake = Boolean(pageState().madeMistake); // whether a wrong move was played in the line

  const title = h('h1');
  const boardEl = h('div.board');
  // The summary has no board (showSummary).
  let board = lineIndex < lineEnds.length ? makeBoard(boardEl, opening.colour, onMove) : null;
  const boardArea = h('div.board-area', {}, boardEl);
  // A screen reader says what the status says, as it changes (role="status").
  const status = h('div.status', { role: 'status' });
  const comment = h('p.comment');
  const showMoveButton = h('button.show-move', { hidden: true, onclick: showMove }, 'Show move');
  const scrollBox = h('div.scroll', {}, status, showMoveButton, comment);
  root.append(pageHeader(title), boardArea, h('div.panel', {}, scrollBox));

  let line; // the nodes of the line being drilled
  let moveIndex; // the index in `line` of the move to play next
  let node; // the position on the board
  let arrowShown; // whether "Show move" drew the move to play
  let timer; // the pending opponent's move or next line

  const expectedMove = () => line[moveIndex];
  // The move to play, in words, once "Show move" has drawn it.
  const moveShown = () => `Play ${moveNumber(expectedMove().ply)} ${expectedMove().san}.`;

  function startLine() {
    line = lineTo(lineEnds[lineIndex]);
    moveIndex = 0;
    node = tree;
    title.textContent = `Line ${lineIndex + 1} of ${lineEnds.length}`;
    showComment(comment, lineIntroduction(line));
    nextTurn();
  }

  // The app plays the opponent's move after a short pause, or waits for the user's.
  function nextTurn() {
    arrowShown = false;
    showMoveButton.hidden = true;
    if (moveIndex === line.length) return endLine();
    const usersTurn = movedBy(expectedMove()) === opening.colour;
    board.show(node, { movable: usersTurn });
    status.textContent = usersTurn ? 'Your move' : '';
    if (!usersTurn) timer = setTimeout(playExpectedMove, OPPONENT_DELAY_MS);
  }

  // Plays the line's next move, the app's or the user's.
  function playExpectedMove() {
    node = expectedMove();
    moveIndex++;
    // A comment stays up, labelled with its move, until a later move has one.
    if (node.comment) showComment(comment, `${moveNumber(node.ply)} ${node.san}: ${node.comment}`);
    nextTurn();
  }

  // The expected move goes on. Any other move snaps back: another move of the repertoire is
  // pointed out and isn't a mistake; a move outside it is, and flashes red.
  function onMove(from, to) {
    const expected = expectedMove();
    const played = boardMove(node.fen, from, to);
    if (playsMove(expected, played)) return playExpectedMove();
    const san = repertoireMoves.get(positionKey(node.fen))?.get(played.move.join(''));
    if (san) {
      const ask = arrowShown ? moveShown() : 'Play this line’s move.';
      status.textContent = `${san} belongs to another of your lines. ${ask}`;
    } else {
      if (!madeMistake) savePageState({ madeMistake: true });
      madeMistake = true;
      board.flash();
      status.textContent = `Not this move. ${arrowShown ? moveShown() : 'Try again.'}`;
    }
    showMoveButton.hidden = false;
    board.show(node, { movable: true, arrow: arrowShown && expected.move });
  }

  // Draws an arrow for the move to play, and names it; the user still plays it.
  function showMove() {
    arrowShown = true;
    status.textContent = moveShown();
    board.show(node, { movable: true, arrow: expectedMove().move });
  }

  // A finished line is saved as done, so that an app restarted in the pause goes on to the next.
  function endLine() {
    board.show(node);
    if (madeMistake) linesWithMistakes++;
    madeMistake = false;
    lineIndex++;
    savePageState({ line: lineIndex, mistakes: linesWithMistakes, madeMistake: false });
    status.textContent = 'Line complete';
    const delay = node.comment ? NEXT_LINE_AFTER_COMMENT_MS : NEXT_LINE_DELAY_MS;
    timer = setTimeout(lineIndex < lineEnds.length ? startLine : showSummary, delay);
  }

  function showSummary() {
    title.textContent = 'Training complete';
    board?.destroy();
    board = null;
    boardArea.remove();
    // The status becomes the summary, which a screen reader then says: not every screen reader says
    // a new status that comes with its text.
    showMoveButton.remove();
    comment.remove();
    status.className = 'summary';
    status.replaceChildren(
      h('p.big', {}, plural(lineEnds.length, 'line') + ' done'),
      h('p', {}, plural(linesWithMistakes, 'line') + ' with mistakes'),
      h('button.primary', { onclick: goBack }, 'Back to opening'),
    );
  }

  if (lineIndex < lineEnds.length) startLine();
  else showSummary();
  return () => {
    clearTimeout(timer);
    board?.destroy();
  };
}
