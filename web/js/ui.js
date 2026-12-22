// DOM helpers shared by the pages: elements, icons, dialogs, the board and navigation.
import { Chessground } from 'chessground';
import { dests, position } from './chess.js';

// h('button.primary', { onclick }, 'Text', child) builds an element.
export function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(' ');
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'value') el.value = value;
    else if (value === true) el.setAttribute(key, '');
    else if (value != null && value !== false) el.setAttribute(key, value);
  }
  el.append(...children.flat().filter(c => c != null && c !== false));
  return el;
}

const ICONS = {
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  flip: 'M7 20V4M3 8l4-4 4 4M17 4v16M13 16l4 4 4-4',
  edit: 'M4 20h4L19 9l-4-4L4 16v4z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
};

export function icon(name) {
  const span = h('span.icon');
  span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
  return span;
}

// Shows a modal dialog; the form's buttons decide what happens.
export function openDialog(...children) {
  const dialog = h('dialog', {}, h('form', { method: 'dialog' }, ...children));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export function confirmDialog(text, okLabel) {
  return new Promise(resolve => {
    const dialog = openDialog(
      h('p', {}, text),
      h('div.actions', {}, h('button', { value: 'cancel' }, 'Cancel'), h('button.danger', { value: 'ok' }, okLabel)),
    );
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'));
  });
}

// Pages opened with go() are marked, so back() returns to them; a page reached another way (a typed
// address) goes back to its parent instead: a drill to its opening, an opening to the library.
export function go(path) {
  history.pushState({ fromApp: true }, '', '#/' + path);
  dispatchEvent(new HashChangeEvent('hashchange'));
}
// Notes a page's progress in its history entry, which the app keeps when Android restarts it.
export const note = data => history.replaceState({ ...history.state, ...data }, '');

export function back() {
  const [page, id] = location.hash.slice(2).split('/');
  if (history.state?.fromApp) history.back();
  else location.replace(page === 'drill' ? '#/opening/' + id : '#/');
}

// A chessground board. show(node, movable, shapes) puts a tree node's position on it.
export function makeBoard(el, orientation, onMove) {
  const cg = Chessground(el, {
    orientation,
    animation: { duration: 250 },
    movable: { free: false, showDests: true, events: { after: onMove } },
    premovable: { enabled: false },
    drawable: { enabled: false },
  });
  return {
    cg,
    show(node, movable, shapes = []) {
      const pos = position(node.fen);
      cg.set({
        fen: node.fen,
        turnColor: pos.turn,
        check: pos.isCheck(),
        lastMove: node.move,
        movable: { color: movable ? pos.turn : undefined, dests: movable ? dests(node.fen) : new Map() },
      });
      cg.setAutoShapes(shapes);
    },
    flash() {
      el.classList.remove('wrong');
      void el.offsetWidth;
      el.classList.add('wrong');
    },
  };
}
