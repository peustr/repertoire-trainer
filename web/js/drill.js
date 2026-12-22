// Drill page: runs each line from move 1; the app plays the opponent, the user plays from memory.
import { boardMove, lines, moveNumber, movesByPosition, positionKey, repertoire } from './chess.js';
import * as store from './store.js';
import { back, h, icon, makeBoard, note } from './ui.js';

export function renderDrill(root, id) {
  const opening = store.get(id);
  if (!opening) return location.replace('#/');
  const tree = repertoire(opening.pgn);
  const todo = lines(tree);
  const known = movesByPosition(tree); // position → the repertoire moves played from it
  const isMine = node => (node.ply % 2 === 1) === (opening.colour === 'white');
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  const title = h('h1');
  const boardEl = h('div.board');
  const board = makeBoard(boardEl, opening.colour, onMove);
  const status = h('p.status');
  const comment = h('p.comment');
  const showMove = h('button.show-move', { hidden: true, onclick: () => { arrow = true; board.show(node, true, arrowShape()); } }, 'Show move');
  const panel = h('div.scroll', {}, status, showMove, comment);
  root.append(h('header', {}, h('button.icon-button', { 'aria-label': 'Back', onclick: back }, icon('back')), title), boardEl, panel);

  // A restarted app takes up the line it was on, from move 1.
  let lineIndex = history.state?.line || 0;
  let withMistakes = history.state?.mistakes || 0;
  let line, step, node, mistake, arrow, timer;
  const arrowShape = () => [{ orig: line[step].move[0], dest: line[step].move[1], brush: 'green' }];

  function startLine() {
    line = todo[lineIndex];
    step = 0;
    node = tree;
    mistake = false;
    title.textContent = `Line ${lineIndex + 1} of ${todo.length}`;
    note({ line: lineIndex, mistakes: withMistakes });
    comment.textContent = tree.comment;
    proceed();
  }

  // The app plays the opponent's move after a short pause, or waits for the user's.
  function proceed() {
    arrow = false;
    showMove.hidden = true;
    if (step === line.length) return finishLine();
    const mine = isMine(line[step]);
    board.show(node, mine);
    status.textContent = mine ? 'Your move' : '';
    if (!mine) timer = setTimeout(() => advance(line[step]), 600);
  }

  function advance(next) {
    node = next;
    step++;
    // A comment stays up, labelled with its move, until a later move has one.
    if (node.comment) comment.textContent = `${moveNumber(node.ply, true)} ${node.san}: ${node.comment}`;
    proceed();
  }

  function onMove(from, to) {
    const expected = line[step];
    const played = boardMove(node.fen, from, to);
    if (played && (played.fen === expected.fen || (expected.move[0] === from && expected.move[1] === to))) return advance(expected);
    if (played && known.get(positionKey(node.fen))?.has(played.san)) {
      status.textContent = `${played.san} belongs to another of your lines. Play this line’s move.`;
    } else {
      mistake = true;
      board.flash();
      status.textContent = 'Not this move. Try again.';
    }
    showMove.hidden = false;
    board.show(node, true, arrow ? arrowShape() : []);
  }

  function finishLine() {
    board.show(node, false);
    if (mistake) withMistakes++;
    status.textContent = 'Line complete';
    timer = setTimeout(() => (++lineIndex < todo.length ? startLine() : finish()), node.comment ? 2500 : 1200);
  }

  function finish() {
    note({ line: todo.length, mistakes: withMistakes });
    title.textContent = 'Training complete';
    boardEl.remove();
    panel.replaceChildren(h('div.summary', {},
      h('p.big', {}, plural(todo.length, 'line') + ' done'),
      h('p', {}, plural(withMistakes, 'line') + ' with mistakes'),
      h('button.primary', { onclick: back }, 'Back to opening')));
  }

  if (lineIndex < todo.length) startLine();
  else finish();
  return () => clearTimeout(timer);
}
