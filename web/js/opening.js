// Opening page: the board, the move list with variations, comments, moves played to explore (a
// scratch line when they aren't in the PGN), and Stockfish.
import {
  boardMove,
  findChild,
  gameEnd,
  mainline,
  moveNumber,
  movedBy,
  newNode,
  position,
  sanLine,
} from './chess.js';
import * as engine from './engine.js';
import * as store from './store.js';
import {
  h,
  icon,
  makeBoard,
  openDialog,
  openPage,
  pageHeader,
  pageState,
  savePageState,
  showComment,
  trySaving,
} from './ui.js';

// While the app runs, Stockfish stays on or off from one opening to the next, and each opening
// reopens where it was left: `at` keeps, by opening id, the child indices from the start to the
// last tree node shown. saveRemembered() keeps this in the session's storage, which a page loaded
// anew while the app runs reads (as Back does from a page that Android restored), and in the
// page's history entry, which comes back after Android restarts the app. The opening page saves it
// as it changes, and app.js as each page opens.
const remembered = JSON.parse(sessionStorage.getItem('remembered')) ||
  pageState().remembered || { engine: false, at: {} };

export function saveRemembered() {
  sessionStorage.setItem('remembered', JSON.stringify(remembered));
  savePageState({ remembered });
}

const SHOWN_PV_MOVES = 10; // of each Stockfish line, counting each side's move (plies)

export function renderOpening(root, opening, tree) {
  // `line` is the line on show, from the start position to its end; a scratch line (moves that
  // aren't in the PGN) ends it. `cursor` is the index of the node on the board.
  let line = [];
  let cursor = 0;
  const followLineThrough = node => {
    const before = [];
    for (let n = node; n; n = n.parent) before.unshift(n);
    line = [...before, ...mainline(node)];
    cursor = before.length - 1;
  };

  let start = tree;
  for (const i of remembered.at[opening.id] || []) start = start.children[i];
  followLineThrough(start);

  const boardEl = h('div.board');
  const board = makeBoard(boardEl, opening.colour, onMove);
  if (pageState().flipped) board.flip(); // the flip is kept for this visit only
  const evalFill = h('div.eval-fill');
  const evalBar = h('div.eval', {}, evalFill);
  const engineToggle = h('input', {
    type: 'checkbox',
    checked: remembered.engine,
    onchange: () => {
      remembered.engine = engineToggle.checked;
      if (!remembered.engine) engine.quit();
      update(); // which saves `remembered`
    },
  });
  const engineLines = h('div.engine-lines');
  const comment = h('p.comment');
  const scratchBox = h('div.scratch');
  const moveList = h('div.moves');
  const moveListBox = h('div.scroll', {}, moveList);

  // Each tree node's button in the move list, to mark the one on the board.
  const moveButtons = new Map();
  const moveButton = (node, withNumber, onclick) =>
    h(
      movedBy(node) === opening.colour ? 'button.move.mine' : 'button.move',
      { onclick },
      (withNumber || movedBy(node) === 'white') && h('span.num', {}, moveNumber(node.ply)),
      node.san,
      node.glyphs.length > 0 && h('span.glyphs', {}, node.glyphs.join('')),
    );
  const treeMoveButton = (node, withNumber) => {
    const button = moveButton(node, withNumber, () => {
      followLineThrough(node);
      update();
    });
    moveButtons.set(node, button);
    return button;
  };
  // The moves after `node` along its main line, each variation after the move it replaces. A
  // Black move shows its number when it starts a variation or comes right after one.
  const renderMoves = (node, withNumber) => {
    const buttons = [];
    while (node.children.length) {
      const [main, ...variations] = node.children;
      buttons.push(treeMoveButton(main, withNumber));
      for (const variation of variations) {
        buttons.push(
          h('span.variation', {}, treeMoveButton(variation, true), renderMoves(variation, false)),
        );
      }
      withNumber = variations.length > 0;
      node = main;
    }
    return buttons;
  };
  moveList.append(...renderMoves(tree, false));

  root.append(
    pageHeader(
      h('h1', {}, opening.name),
      h(
        'div.header-controls', // which move to a second row together (style.css)
        {},
        h('label.switch', {}, 'Stockfish', engineToggle),
        h(
          'button.icon-button',
          { 'aria-label': 'Stockfish settings', onclick: openEngineSettings },
          icon('settings'),
        ),
      ),
    ),
    h('div.board-area', {}, boardEl, evalBar),
    h(
      'div.controls',
      {},
      h('button', { 'aria-label': 'Flip board', onclick: flip }, icon('flip')),
      h('button', { 'aria-label': 'Previous move', onclick: () => moveCursor(-1) }, icon('back')),
      h('button', { 'aria-label': 'Next move', onclick: () => moveCursor(1) }, icon('next')),
      h('button.primary', { onclick: () => openPage('drill', opening.id) }, 'Train'),
    ),
    h('div.panel', {}, h('div.info', {}, engineLines, comment, scratchBox), moveListBox),
  );

  function moveCursor(delta) {
    cursor = Math.max(0, Math.min(line.length - 1, cursor + delta));
    update();
  }

  function flip() {
    board.flip();
    savePageState({ flipped: board.orientation() !== opening.colour });
  }

  // A move on the board follows the PGN where it can, into the tree; after a step back in a
  // scratch line, its next move played again keeps the line. Any other move starts a scratch line,
  // or continues one from the board's position, dropping what came after.
  function onMove(from, to) {
    const node = line[cursor];
    const played = boardMove(node.fen, from, to);
    let next = findChild(node, played);
    if (!next && line[cursor + 1]?.fen === played.fen) next = line[cursor + 1];
    if (!next) next = { ...newNode(node, played), scratch: true };
    if (line[cursor + 1] !== next) {
      line = [...line.slice(0, cursor + 1), next, ...(next.scratch ? [] : mainline(next))];
    }
    cursor++;
    update();
  }

  // Shows the node at the cursor: on the board, to Stockfish, in the move lists and in the saved
  // state. Stockfish's lines, the comment and the scratch line come first, so that the move list
  // is scrolled once they have taken their room above it.
  let shownNode; // the node update() showed last
  function update() {
    const node = line[cursor];
    let treeNode = node; // the node itself, or in a scratch line the PGN move it leaves from
    while (treeNode.scratch) treeNode = treeNode.parent;
    board.show(node, { movable: true });
    showComment(comment, node.comment);
    makeRoomForEngine();
    analyse(node);
    showScratchLine(node, node !== shownNode);
    markTreeMove(node, treeNode);
    remember(treeNode);
    shownNode = node;
  }

  // Lists the scratch moves of the line, if any, marking the one on the board and keeping it in
  // view in its box, which scrolls; and, if the board has `moved` to it, in the window.
  function showScratchLine(node, moved) {
    const scratchMoves = line.filter(n => n.scratch);
    scratchBox.replaceChildren();
    if (scratchMoves.length) {
      const buttons = scratchMoves.map((n, i) => {
        const button = moveButton(n, i === 0, () => {
          cursor = line.indexOf(n);
          update();
        });
        button.classList.toggle('active', n === node);
        return button;
      });
      scratchBox.append(h('span.caption', {}, 'Not in the PGN'), ...buttons);
    }
    const active = scratchBox.querySelector('.active');
    // On the move of the PGN that the line leaves, its first move, as the caption takes a row of
    // its own at a large font size.
    keepInView(scratchBox, active || scratchBox.querySelector('button'));
    // On the shortest screens the page itself scrolls. Switching Stockfish on or saving its
    // settings leaves it where it is, as the finger is on the header.
    if (moved) active?.scrollIntoView({ block: 'nearest' });
  }

  // Marks the node on the board in the move list; in a scratch line, outlines instead the move
  // of the PGN where the line leaves it, and keeps that one in view.
  function markTreeMove(node, treeNode) {
    for (const el of moveList.querySelectorAll('.active, .left-from')) {
      el.classList.remove('active', 'left-from');
    }
    moveButtons.get(node)?.classList.add('active');
    if (treeNode !== node) moveButtons.get(treeNode)?.classList.add('left-from');
    keepInView(moveListBox, moveButtons.get(treeNode));
  }

  // Keeps the tree node to reopen the opening on, and saves it with the rest of `remembered`,
  // Stockfish's state.
  function remember(treeNode) {
    const indices = [];
    for (let n = treeNode; n.parent; n = n.parent) indices.unshift(n.parent.children.indexOf(n));
    remembered.at[opening.id] = indices;
    saveRemembered();
  }

  // Shows the eval bar while Stockfish is on, and makes room for its lines (style.css): a row for
  // each line from the start, so that their box doesn't grow as they arrive.
  function makeRoomForEngine() {
    evalBar.hidden = !remembered.engine;
    root.classList.toggle('engine', remembered.engine);
    root.style.setProperty('--rows', engine.settings().lines);
  }

  function analyse(node) {
    if (!remembered.engine) {
      engineLines.replaceChildren();
      return;
    }
    const pos = position(node.fen);
    const end = gameEnd(pos);
    engineLines.replaceChildren(h('p.muted', {}, end || 'Analysing…'));
    if (end) {
      engine.stop();
      evalFill.style.width = end === 'Stalemate' ? '50%' : pos.turn === 'white' ? '0%' : '100%';
      return;
    }
    engine.analyse(node.fen, found => {
      if (!found) {
        engineLines.replaceChildren(h('p.muted', {}, 'Stockfish could not start.'));
        evalBar.hidden = true; // rather than show the last position's score
        return;
      }
      evalFill.style.width = whiteShare(found[0]) + '%';
      const rows = found.map(engineLine =>
        h(
          'div.line',
          {},
          h('span.score', {}, score(engineLine)),
          h('span.pv', {}, sanLine(node.fen, engineLine.pv.slice(0, SHOWN_PV_MOVES))),
          h('span.depth', {}, 'd' + engineLine.depth),
        ),
      );
      engineLines.replaceChildren(...rows);
    });
  }

  // Saving changed settings ends the running engine, so the next analysis starts one with the new
  // settings.
  function openEngineSettings() {
    const current = engine.settings();
    const choice = (label, name, values, unit = '') => {
      const options = values.map(value =>
        h('option', { value, selected: value === current[name] }, value + unit),
      );
      return h('label.field', {}, h('span.caption', {}, label), h('select', { name }, options));
    };
    const errorBox = h('p.error');
    const dialog = openDialog(
      h('h2', {}, 'Stockfish settings'),
      choice('Depth', 'depth', [12, 14, 16, 18, 20, 22, 24, 26, 28, 30]),
      choice('Lines', 'lines', [1, 2, 3, 4, 5]),
      choice('Memory', 'memory', [16, 32, 64, 128, 256], ' MB'),
      errorBox,
      h(
        'div.actions',
        {},
        h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'),
        h('button.primary', {}, 'Save'),
      ),
    );
    const form = dialog.querySelector('form');
    form.addEventListener('submit', event => {
      const values = new FormData(form);
      const settings = {
        depth: Number(values.get('depth')),
        lines: Number(values.get('lines')),
        memory: Number(values.get('memory')),
      };
      if (Object.keys(settings).every(name => settings[name] === current[name])) return;
      const message = 'There is not enough storage space left to save these settings.';
      if (!trySaving(() => store.saveEngineSettings(settings), errorBox, message)) {
        event.preventDefault();
        return;
      }
      engine.quit();
      update();
    });
  }

  update();
  return () => {
    engine.quit();
    board.destroy();
  };
}

// Scrolls a box (and nothing around it) to show one of its children, centring it if it was out
// of view.
function keepInView(box, el) {
  if (!el) return;
  const outer = box.getBoundingClientRect();
  const inner = el.getBoundingClientRect();
  if (inner.top < outer.top || inner.bottom > outer.bottom) {
    box.scrollTop += inner.top - outer.top - (outer.height - inner.height) / 2;
  }
}

// A score in pawns ("+0.3", "0.0", never "-0.0"), or as mate in N ("#-2" when Black mates). A
// half rounds away from zero, so that the same advantage reads the same for either side.
function score(engineLine) {
  if (engineLine.mate !== undefined) return '#' + engineLine.mate;
  const pawns = (Math.sign(engineLine.cp) * Math.round(Math.abs(engineLine.cp) / 10)) / 10;
  return (pawns > 0 ? '+' : '') + pawns.toFixed(1);
}

// How much of the eval bar is White's: White's winning chances by Lichess's formula, which maps
// centipawns, taken as at most 1000 either way, to a share from 0 to 100 (lichess-org/lila,
// ui/lib/src/ceval/winningChances.ts). A mate fills the bar for the side that mates, where
// Lichess leaves a sliver.
const WINNING_CHANCES_SLOPE = 0.00368208;
function whiteShare(engineLine) {
  if (engineLine.mate !== undefined) return engineLine.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, engineLine.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-WINNING_CHANCES_SLOPE * cp)) - 1);
}
