// Drill page: runs every line of an opening from move 1. The app plays the opponent's moves and the
// user plays their own from memory.
import { boardMove, lines, moveNumber, movedBy, movesByPosition, positionKey } from './chess.js';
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
  const drillLines = lines(tree);
  const repertoireMoves = movesByPosition(tree); // position → the SAN of the moves played from it

  const title = h('h1');
  const boardEl = h('div.board');
  const board = makeBoard(boardEl, opening.colour, onMove);
  const boardArea = h('div.board-area', {}, boardEl);
  const status = h('p.status');
  const comment = h('p.comment');
  const showMoveButton = h('button.show-move', { hidden: true, onclick: showMove }, 'Show move');
  const panel = h('div.scroll', {}, status, showMoveButton, comment);
  root.append(pageHeader(title), boardArea, h('div.panel', {}, panel));

  // A restarted app takes up the line it was on, from move 1.
  let lineIndex = pageState().line || 0;
  let linesWithMistakes = pageState().mistakes || 0;
  let line; // the nodes of the line being drilled
  let moveIndex; // the index in `line` of the move to play next
  let node; // the position on the board
  let madeMistake; // whether a wrong move was played in this line
  let arrowShown; // whether "Show move" drew the move to play
  let timer; // the pending opponent's move or next line

  const expectedMove = () => line[moveIndex];

  function startLine() {
    line = drillLines[lineIndex];
    moveIndex = 0;
    node = tree;
    madeMistake = false;
    title.textContent = `Line ${lineIndex + 1} of ${drillLines.length}`;
    savePageState({ line: lineIndex, mistakes: linesWithMistakes });
    showComment(comment, line.at(-1).introduction); // of the games the line comes from (chess.js)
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
    if (!usersTurn) timer = setTimeout(() => playMove(expectedMove()), OPPONENT_DELAY_MS);
  }

  function playMove(next) {
    node = next;
    moveIndex++;
    // A comment stays up, labelled with its move, until a later move has one.
    if (node.comment) showComment(comment, `${moveNumber(node.ply)} ${node.san}: ${node.comment}`);
    nextTurn();
  }

  // The expected move goes on. Another move of the repertoire is pointed out and isn't a mistake;
  // any other move is, and snaps back with a red flash.
  function onMove(from, to) {
    const expected = expectedMove();
    const played = boardMove(node.fen, from, to);
    const sameSquares = expected.move[0] === from && expected.move[1] === to; // an under-promotion
    if (played.fen === expected.fen || sameSquares) return playMove(expected);
    if (repertoireMoves.get(positionKey(node.fen))?.has(played.san)) {
      const san = played.san;
      status.textContent = `${san} belongs to another of your lines. Play this line’s move.`;
    } else {
      madeMistake = true;
      board.flash();
      status.textContent = 'Not this move. Try again.';
    }
    showMoveButton.hidden = false;
    board.show(node, { movable: true, arrow: arrowShown && expectedMove().move });
  }

  // Draws an arrow for the move to play; the user still plays it.
  function showMove() {
    arrowShown = true;
    board.show(node, { movable: true, arrow: expectedMove().move });
  }

  function endLine() {
    board.show(node);
    if (madeMistake) linesWithMistakes++;
    status.textContent = 'Line complete';
    const delay = node.comment ? NEXT_LINE_AFTER_COMMENT_MS : NEXT_LINE_DELAY_MS;
    timer = setTimeout(() => {
      lineIndex++;
      if (lineIndex < drillLines.length) startLine();
      else showSummary();
    }, delay);
  }

  function showSummary() {
    savePageState({ line: drillLines.length, mistakes: linesWithMistakes });
    title.textContent = 'Training complete';
    boardArea.remove();
    panel.replaceChildren(
      h(
        'div.summary',
        {},
        h('p.big', {}, plural(drillLines.length, 'line') + ' done'),
        h('p', {}, plural(linesWithMistakes, 'line') + ' with mistakes'),
        h('button.primary', { onclick: goBack }, 'Back to opening'),
      ),
    );
  }

  if (lineIndex < drillLines.length) startLine();
  else showSummary();
  return () => {
    clearTimeout(timer);
    board.destroy();
  };
}
