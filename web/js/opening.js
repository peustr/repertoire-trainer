// Opening page: the board, the move list with variations, comments, moves played to explore (a
// scratch line when they aren't in the PGN), and Stockfish.
import { browseLine, gameEnd, moveNumber, movedBy, position, sanLine } from './chess.js';
import * as engine from './engine.js';
import * as session from './session.js';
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

const SHOWN_PV_MOVES = 10; // of each Stockfish line, counting each side's move (plies)
// The move list nests a variation's box in the box of the line it leaves, this many deep; one
// nested deeper is written in brackets in the deepest box. Chromium's renderer ends when it lays
// out boxes nested a few hundred deep.
const NESTED_VARIATIONS = 8;

export function renderOpening(root, opening, tree) {
  // It reopens where it was left (session.js), Stockfish on or off as it was.
  const line = browseLine(tree, session.leftOn(opening.id, tree));
  let engineOn = session.engineOn();

  const boardEl = h('div.board');
  const board = makeBoard(boardEl, opening.colour, (from, to) => {
    line.play(from, to);
    update();
  });
  if (pageState().flipped) board.flip(); // the flip is kept for this visit only
  const evalFill = h('div.eval-fill');
  const evalBar = h('div.eval', {}, evalFill);
  const engineToggle = h('input', {
    type: 'checkbox',
    checked: engineOn,
    onchange: () => {
      engineOn = engineToggle.checked;
      session.setEngineOn(engineOn);
      if (!engineOn) engine.quit();
      update();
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
      line.show(node);
      update();
    });
    moveButtons.set(node, button);
    return button;
  };
  // The move list: the main line, each variation after the move it replaces, in a box of its own
  // (NESTED_VARIATIONS). A Black move shows its number when it starts a variation or comes right
  // after one. It keeps a list of what is still to add, the next last, rather than calling itself
  // for each variation, so that variations nested any deep have room. An entry adds the moves
  // after `node` along its main line, or a `variation` and the moves after it, into `box`; or
  // `text` to it.
  const toAdd = [{ node: tree, box: moveList, depth: 0 }];
  while (toAdd.length) {
    const { node, variation, text, box, depth, withNumber } = toAdd.pop();
    if (text) {
      box.append(text);
    } else if (variation) {
      const nested = depth < NESTED_VARIATIONS;
      const variationBox = nested ? box.appendChild(h('span.variation')) : box;
      if (!nested) {
        box.append('(');
        toAdd.push({ text: ')', box });
      }
      variationBox.append(treeMoveButton(variation, true));
      toAdd.push({ node: variation, box: variationBox, depth: depth + 1 });
    } else {
      let last = node;
      let numbered = withNumber;
      while (last.children.length) {
        const [main, ...variations] = last.children;
        box.append(treeMoveButton(main, numbered));
        if (variations.length) {
          toAdd.push({ node: main, box, depth, withNumber: true });
          for (const v of variations.reverse()) toAdd.push({ variation: v, box, depth });
          break;
        }
        numbered = false;
        last = main;
      }
    }
  }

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
      h('button', { 'aria-label': 'Previous move', onclick: () => step(-1) }, icon('back')),
      h('button', { 'aria-label': 'Next move', onclick: () => step(1) }, icon('next')),
      h('button.primary', { onclick: () => openPage('drill', opening.id) }, 'Train'),
    ),
    h('div.panel', {}, h('div.info', {}, engineLines, comment, scratchBox), moveListBox),
  );

  function step(delta) {
    line.step(delta);
    update();
  }

  function flip() {
    board.flip();
    savePageState({ flipped: board.orientation() !== opening.colour });
  }

  // Shows the node on show in the line: on the board, to Stockfish, in the move lists and in what
  // the session remembers. Stockfish's lines, the comment and the scratch line come first, so that
  // the move list is scrolled once they have taken their room above it.
  let shownNode; // the node update() showed last
  function update() {
    const node = line.node;
    let treeNode = node; // the node itself, or in a scratch line the PGN move it leaves from
    while (treeNode.scratch) treeNode = treeNode.parent;
    board.show(node, { movable: true });
    showComment(comment, node.comment);
    makeRoomForEngine();
    analyse(node);
    showScratchLine(node);
    markTreeMove(node, treeNode);
    keepMovesInView();
    // On the shortest screens the page itself scrolls, to a scratch move the board has moved to.
    // Switching Stockfish on or saving its settings leaves it where it is, as the finger is on the
    // header.
    if (node !== shownNode)
      scratchBox.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    remember(treeNode);
    shownNode = node;
  }

  // Lists the scratch moves of the line, if any, marking the one on the board. The list is made
  // anew only when the line's scratch moves change: a scratch move tapped stays the same button,
  // which keeps the focus, as a button of the move list does (for TalkBack, or a keyboard).
  let scratchButtons = new Map(); // each scratch move listed, and its button
  function showScratchLine(node) {
    const scratchMoves = line.scratchMoves();
    if (
      scratchMoves.length !== scratchButtons.size ||
      !scratchMoves.every(n => scratchButtons.has(n))
    ) {
      scratchButtons = new Map(
        scratchMoves.map((n, i) => [
          n,
          moveButton(n, i === 0, () => {
            line.show(n);
            update();
          }),
        ]),
      );
      scratchBox.replaceChildren();
      if (scratchMoves.length) {
        scratchBox.append(h('span.caption', {}, 'Not in the PGN'), ...scratchButtons.values());
      }
    }
    for (const [n, button] of scratchButtons) button.classList.toggle('active', n === node);
  }

  // Marks the node on the board in the move list; in a scratch line, outlines instead the move
  // of the PGN where the line leaves it.
  let markedButton = null; // the move list's button marked last: none at the start position
  function markTreeMove(node, treeNode) {
    markedButton?.classList.remove('active', 'left-from');
    markedButton = moveButtons.get(treeNode) ?? null;
    markedButton?.classList.add(node === treeNode ? 'active' : 'left-from');
  }

  // Keeps in view, each in its box, which scrolls, the move on the board in the scratch line (on
  // the move of the PGN that the line leaves, its first move, as the caption takes a row of its
  // own at a large font size) and the move marked in the move list. It does so after update();
  // when the move list's box changes size, as the window does (the scratch line's box keeps its
  // size: the board's gives way); when the move list in it does, as the moves wrap anew; and when
  // a font arrives, the app's in place of the one shown until then: the moves wrap anew in it,
  // which can take the marked move to another row though neither box changes size.
  function keepMovesInView() {
    keepInView(
      scratchBox,
      scratchBox.querySelector('.active') || scratchBox.querySelector('button'),
    );
    keepInView(moveListBox, markedButton);
  }
  const resizes = new ResizeObserver(keepMovesInView);
  for (const el of [moveListBox, moveList]) resizes.observe(el);
  document.fonts.addEventListener('loadingdone', keepMovesInView);

  // Remembers the tree node to reopen the opening on, when it changes.
  let rememberedNode = null;
  function remember(treeNode) {
    if (treeNode === rememberedNode) return;
    rememberedNode = treeNode;
    session.setLeftOn(opening.id, treeNode);
  }

  // Shows the eval bar while Stockfish is on, and makes room for its lines (style.css): a row for
  // each line from the start, so that their box doesn't grow as they arrive.
  function makeRoomForEngine() {
    evalBar.hidden = !engineOn;
    root.classList.toggle('engine', engineOn);
    root.style.setProperty('--rows', engine.settings().lines);
  }

  function analyse(node) {
    if (!engineOn) {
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
    resizes.disconnect();
    document.fonts.removeEventListener('loadingdone', keepMovesInView);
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
