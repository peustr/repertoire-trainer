// Opening page: board, move list with variations, comments, free exploration and Stockfish.
import { boardMove, findChild, gameEnd, mainline, moveNumber, newNode, repertoire, sanLine } from './chess.js';
import * as engine from './engine.js';
import * as store from './store.js';
import { back, go, h, icon, makeBoard, note } from './ui.js';

let engineOn = false;
const lastViewed = new Map(); // opening id → child indices from the start to the last tree node shown

export function renderOpening(root, id) {
  const opening = store.get(id);
  if (!opening) return location.replace('#/');
  const tree = repertoire(opening.pgn);

  // `path` is the line on show, from the start position; scratch moves (not in the PGN) end it.
  let path = [];
  let index = 0;
  const jumpTo = node => {
    const before = [];
    for (let n = node; n; n = n.parent) before.unshift(n);
    path = [...before, ...mainline(node)];
    index = before.length - 1;
  };
  // A restarted app finds the position, Stockfish and the flip in the page's history entry.
  const saved = history.state || {};
  if (saved.engine !== undefined) engineOn = saved.engine;
  let start = tree;
  for (const i of saved.at || lastViewed.get(id) || []) start = start.children[i] || start;
  jumpTo(start);

  const boardEl = h('div.board');
  const board = makeBoard(boardEl, opening.colour, onMove);
  if (saved.flipped) board.cg.toggleOrientation();
  const evalFill = h('div.eval-fill');
  const evalBar = h('div.eval', { hidden: true }, evalFill);
  const comment = h('p.comment');
  const toggle = h('input', { type: 'checkbox', checked: engineOn, onchange: () => { engineOn = toggle.checked; update(); } });
  const engineLines = h('div.engine-lines');
  const scratch = h('div.scratch');
  const moves = h('div.moves');
  const list = h('div.scroll', {}, moves);
  const step = delta => { index = Math.max(0, Math.min(path.length - 1, index + delta)); update(); };

  const moveEls = new Map();
  const moveButton = (node, forceNumber, onclick) => {
    const number = moveNumber(node.ply, forceNumber);
    const mine = (node.ply % 2 === 1) === (opening.colour === 'white');
    return h(mine ? 'button.move.mine' : 'button.move', { onclick },
      number && h('span.num', {}, number), node.san, node.glyphs.length > 0 && h('span.glyphs', {}, node.glyphs.join('')));
  };
  const treeMove = (node, forceNumber) => {
    const el = moveButton(node, forceNumber, () => { jumpTo(node); update(); });
    moveEls.set(node, el);
    return el;
  };
  // The moves after `node` along its main line, each variation after the move it replaces.
  const renderMoves = (node, forceNumber) => {
    const out = [];
    while (node.children.length) {
      const [main, ...variations] = node.children;
      out.push(treeMove(main, forceNumber));
      for (const v of variations) out.push(h('span.variation', {}, treeMove(v, true), renderMoves(v, false)));
      forceNumber = variations.length > 0;
      node = main;
    }
    return out;
  };
  moves.append(...renderMoves(tree, false));

  root.append(
    h('header', {},
      h('button.icon-button', { 'aria-label': 'Back', onclick: back }, icon('back')),
      h('h1', {}, opening.name),
      h('label.switch', {}, 'Stockfish', toggle)),
    boardEl, evalBar,
    h('div.controls', {},
      h('button', { 'aria-label': 'Flip board', onclick: flip }, icon('flip')),
      h('button', { 'aria-label': 'Previous move', onclick: () => step(-1) }, icon('back')),
      h('button', { 'aria-label': 'Next move', onclick: () => step(1) }, icon('next')),
      h('button.primary', { onclick: () => go('drill/' + id) }, 'Train')),
    h('div.info', {}, engineLines, comment, scratch),
    list,
  );

  function flip() {
    board.cg.toggleOrientation();
    note({ flipped: board.cg.state.orientation !== opening.colour });
  }

  function onMove(from, to) {
    const node = path[index];
    const played = boardMove(node.fen, from, to);
    if (!played) return update();
    const next = findChild(node, played, from, to)
      || (path[index + 1]?.fen === played.fen ? path[index + 1] : { ...newNode(node, played), scratch: true });
    if (path[index + 1] !== next) path = [...path.slice(0, index + 1), next, ...(next.scratch ? [] : mainline(next))];
    index++;
    update();
  }

  function update() {
    const node = path[index];
    board.show(node, true);
    comment.textContent = node.comment;
    // In a scratch line, the PGN move it leaves from is outlined.
    let anchor = node;
    while (anchor.scratch) anchor = anchor.parent;
    for (const el of moves.querySelectorAll('.active, .left-from')) el.classList.remove('active', 'left-from');
    moveEls.get(node)?.classList.add('active');
    if (anchor !== node) moveEls.get(anchor)?.classList.add('left-from');
    const scratchMoves = path.filter(n => n.scratch);
    scratch.replaceChildren(...(scratchMoves.length ? [h('span.caption', {}, 'Not in the PGN'), ...scratchMoves.map((n, i) => {
      const el = moveButton(n, i === 0, () => { index = path.indexOf(n); update(); });
      el.classList.toggle('active', n === node);
      return el;
    })] : []));
    const indices = [];
    for (let n = anchor; n.parent; n = n.parent) indices.unshift(n.parent.children.indexOf(n));
    lastViewed.set(id, indices);
    note({ at: indices, engine: engineOn });

    const end = gameEnd(node.fen);
    evalBar.hidden = !engineOn;
    root.classList.toggle('engine', engineOn); // keeps room for the eval bar and lines (style.css)
    engineLines.replaceChildren(...(engineOn ? [h('p.muted', {}, end || 'Analysing…')] : []));
    keepInView(list, moveEls.get(anchor));
    keepInView(scratch, scratch.querySelector('.active'));
    if (end) evalFill.style.width = end === 'Stalemate' ? '50%' : node.fen.includes(' w ') ? '0%' : '100%';
    if (!engineOn || end) return engine.stop();
    engine.analyse(node.fen, found => {
      if (!found) return engineLines.replaceChildren(h('p.muted', {}, 'Stockfish could not start.'));
      evalFill.style.width = whiteShare(found[0]) + '%';
      engineLines.replaceChildren(...found.map(line => h('div.line', {},
        h('span.score', {}, score(line)),
        h('span.pv', {}, sanLine(node.fen, line.pv.slice(0, 10))),
        h('span.depth', {}, 'd' + line.depth))));
    });
  }

  update();
  return () => engine.stop();
}

// Scrolls a box (and nothing around it) to show one of its children, centring it if it was out of view.
function keepInView(box, el) {
  if (!el) return;
  const outer = box.getBoundingClientRect();
  const inner = el.getBoundingClientRect();
  if (inner.top < outer.top || inner.bottom > outer.bottom) box.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
}

// A score in pawns ("+0.3", "0.0", never "-0.0") or as mate in N ("#-2" when Black mates).
function score(line) {
  if (line.mate !== undefined) return '#' + line.mate;
  const pawns = Math.round(line.cp / 10) / 10;
  return (pawns > 0 ? '+' : '') + pawns.toFixed(1);
}

// How much of the eval bar is White's, from the winning chances of a score.
const whiteShare = line => (line.mate !== undefined ? (line.mate > 0 ? 100 : 0) : 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * line.cp)) - 1));
