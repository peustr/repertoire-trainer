// DOM helpers shared by the pages: elements, icons, dialogs, the page header, navigation, the
// board and how far Android's back gesture reaches over it.
import { Chessground } from 'chessground';
import { moveDestinations, position } from './chess.js';

// h('button.primary', { onclick }, 'Text', child) builds an element: a tag with classes, then its
// attributes (event handlers for on…, true for an empty attribute), then its children.
export function h(tag, attributes, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(' ');
  for (const [key, value] of Object.entries(attributes || {})) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (value === true) el.setAttribute(key, '');
    else if (value != null && value !== false) el.setAttribute(key, value);
  }
  el.append(...children.flat().filter(child => child != null && child !== false));
  return el;
}

// Line icons on a 24-pixel grid, as SVG paths.
const ICONS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  flip: 'M7 20V4M3 8l4-4 4 4M17 4v16M13 16l4 4 4-4',
  edit: 'M4 20h4L19 9l-4-4L4 16v4z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  settings:
    'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1' +
    'M13 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0' +
    'M15 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
};

export function icon(name) {
  const span = h('span.icon');
  span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
  return span;
}

export const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// The second tap of a double tap lands on whatever the first one showed or uncovered: the Delete
// button of the question it opened, the card under the dialog it closed, or the controls of the
// page it opened. So a click that continues a double or triple tap (its detail counts the taps, up
// to three on Android) is ignored when a dialog opened or closed, or the page changed, since the
// tap's first click. A page loaded anew has changed too: after Android restores the app, Back loads
// the page before it anew.
let shownAnew = true;
document.addEventListener(
  'click',
  event => {
    if (shownAnew && event.detail > 1) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return; // a triple tap's third click lands on the same new screen
    }
    shownAnew = false;
  },
  true,
);
addEventListener('hashchange', () => {
  shownAnew = true;
});

// Shows a modal dialog around a form; a button's value becomes the dialog's returnValue. The
// browser doesn't keep or restore what its fields hold (autocomplete): the Add dialog keeps that
// itself (library.js), and the browser's copy, which it puts back without an input event, could
// be another.
export function openDialog(...children) {
  const dialog = h('dialog', {}, h('form', { method: 'dialog', autocomplete: 'off' }, ...children));
  dialog.addEventListener('close', () => {
    dialog.remove();
    shownAnew = true;
  });
  document.body.append(dialog);
  dialog.showModal();
  shownAnew = true;
  return dialog;
}

// Saves a change, or shows in `messageBox` why it couldn't be saved: `fullMessage` for a full
// storage, the one expected reason. Returns whether it was saved.
export function trySaving(save, messageBox, fullMessage) {
  try {
    save();
    return true;
  } catch (e) {
    messageBox.textContent =
      e.name === 'QuotaExceededError' ? fullMessage : `Could not save: ${e.message}`;
    return false;
  }
}

// Resolves to true if the user confirms.
export function confirmDialog(text, confirmLabel) {
  return new Promise(resolve => {
    const dialog = openDialog(
      h('p', {}, text),
      h(
        'div.actions',
        {},
        h('button', { value: 'cancel' }, 'Cancel'),
        h('button.danger', { value: 'confirm' }, confirmLabel),
      ),
    );
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'));
  });
}

// The header of the opening and drill pages: a back button, the title, and controls on the right.
export const pageHeader = (title, ...controls) =>
  h(
    'header',
    {},
    h('button.icon-button', { 'aria-label': 'Back', onclick: goBack }, icon('back')),
    title,
    ...controls,
  );

// Shows a comment in its box (which scrolls, style.css) from the first line. The same comment again
// keeps where the user scrolled it.
export function showComment(box, text) {
  if (box.textContent === text) return;
  box.textContent = text;
  box.scrollTop = 0;
}

// A page's address: #/ for the library, #/opening/<id> for an opening and #/drill/<id> for its
// drill.
export const pageAddress = (page, id) => (page ? `#/${page}/${id}` : '#/');

// The page and opening id that the current address names.
export function addressedPage() {
  const [page, id] = location.hash.slice(2).split('/');
  return { page, id };
}

// A page opened with openPage() is marked, so that goBack() returns from it to the page before.
// A page reached another way (an address typed in a desktop browser) goes back to its parent: a
// drill to its opening, an opening to the library.
export function openPage(page, id) {
  history.pushState({ openedInApp: true }, '', pageAddress(page, id));
  dispatchEvent(new HashChangeEvent('hashchange'));
}

export function goBack() {
  shownAnew = true; // the page changes only once history.back() or the load is done
  const { page, id } = addressedPage();
  if (history.state?.openedInApp) history.back();
  else location.replace(page === 'drill' ? pageAddress('opening', id) : pageAddress());
}

// A page keeps its progress in its history entry, which survives Android restarting the app
// (MainActivity.kt saves the WebView's history).
export const pageState = () => history.state || {};
export const savePageState = changes => history.replaceState({ ...history.state, ...changes }, '');

const MOVE_ANIMATION_MS = 250;

// How far Android's back gesture reaches in from each side, which the board keeps clear of
// (style.css). MainActivity calls appGestureZones() when that changes. The page asks it as it
// starts (askGestureZones(), app.js), as the activity can't tell a page that hasn't started: one
// restored after a restart, or on Back to a page Android restored, which loads anew.
window.appGestureZones = (left, right) => {
  const style = document.documentElement.style;
  style.setProperty('--gesture-left', `${left}px`);
  style.setProperty('--gesture-right', `${right}px`);
};
export function askGestureZones() {
  const zones = window.android?.gestureZones(); // MainActivity's; a desktop browser has none
  if (zones) window.appGestureZones(...JSON.parse(zones));
}

// A chessground board that calls onMove(from, to) when the user moves a piece.
export function makeBoard(el, orientation, onMove) {
  const cg = Chessground(el, {
    orientation,
    animation: { duration: MOVE_ANIMATION_MS },
    movable: { free: false, showDests: true },
    premovable: { enabled: false },
    // The user can't draw; the app's arrow (see show) is flame, as the other highlights are.
    drawable: {
      enabled: false,
      brushes: {
        flame: {
          key: 'flame',
          color: getComputedStyle(document.documentElement).getPropertyValue('--flame'),
          opacity: 1,
          lineWidth: 10,
        },
      },
    },
  });
  // A late font can wrap the header and move the board without resizing it. Chessground caches
  // its bounds until a resize or scroll, so clear them before it locates the pressed square.
  const refreshBounds = () => cg.state.dom.bounds.clear();
  el.addEventListener('touchstart', refreshBounds, true);
  el.addEventListener('mousedown', refreshBounds, true);
  // The class of a flash (see flash) stays only while it shows.
  el.addEventListener('animationend', () => el.classList.remove('wrong'));
  // A touch that Android cuts short, as when another app takes the screen, ends a drag as letting
  // go off the board does. Chessground listens only for the touch's end, and would go on drawing
  // the piece under a finger that has gone.
  el.addEventListener('touchcancel', () => cg.cancelMove());
  let shownNode = null;
  let destroyed = false;
  return {
    // Puts a tree node's position on the board. If `movable`, the side to move can play; `arrow`
    // is a [from, to] move to draw. A new position lets go of a piece selected by a tap, which
    // chessground would keep selected, with its moves, in the new position.
    show(node, { movable = false, arrow = null } = {}) {
      const pos = position(node.fen);
      if (node.fen !== shownNode?.fen) cg.selectSquare(null);
      shownNode = node;
      // Chessground tells of a move a millisecond after it, when the page may have shown another
      // node or been left: the move is passed on only if neither happened. Another node can hold
      // the same position, reached by moves in another order, and go on differently.
      const after = (from, to) => {
        if (!destroyed && shownNode === node) onMove(from, to);
      };
      cg.set({
        fen: node.fen,
        turnColor: pos.turn,
        check: pos.isCheck(),
        lastMove: node.move,
        movable: {
          color: movable ? pos.turn : undefined,
          dests: movable ? moveDestinations(pos) : new Map(),
          events: { after },
        },
      });
      cg.setAutoShapes(arrow ? [{ orig: arrow[0], dest: arrow[1], brush: 'flame' }] : []);
    },

    // Turns the board round. Chessground lets go of a selected piece, which is selected again.
    flip() {
      const selected = cg.state.selected;
      cg.toggleOrientation();
      if (selected) cg.selectSquare(selected);
    },

    // The colour at the bottom of the board.
    orientation: () => cg.state.orientation,

    // Flashes the board red (style.css, .wrong). Reading offsetWidth between taking the class off
    // and putting it back makes the browser lay the board out in between, so the animation starts
    // again even when the last one is still running.
    flash() {
      el.classList.remove('wrong');
      void el.offsetWidth;
      el.classList.add('wrong');
    },

    // Removes the listeners chessground puts on the document and window. A drag still going on is
    // ended first, as chessground's destroy() leaves it drawing the piece at every frame.
    destroy() {
      destroyed = true;
      cg.cancelMove();
      cg.destroy();
    },
  };
}
