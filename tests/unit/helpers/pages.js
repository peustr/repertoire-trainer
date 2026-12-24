// Showing a page of the app (library, opening or drill) as app.js does: in #app, with the page's
// name as its class, which the styles lay out.
import { onTestFinished } from 'vitest';
import { page } from 'vitest/browser';
import { parseRepertoire } from '../../../web/js/chess.js';

// Renders a page into a new #app. When the test finishes, or when the returned leave() is called
// first, the page frees what it holds and is taken off. `render` is a page's render function.
export function showPage(name, render, ...args) {
  const root = document.createElement('main');
  root.id = 'app';
  root.className = name;
  document.body.append(root);
  let left = false;
  const cleanup = render(root, ...args);
  const leave = () => {
    if (left) return;
    left = true;
    cleanup();
    root.remove();
  };
  onTestFinished(leave);
  return { root, boardEl: root.querySelector('.board'), leave };
}

// The id of the opening that openingOf() makes, which the page's addresses name.
export const OPENING_ID = 'op1';

// An opening as store.js lists it, with the move tree of its PGN.
export const openingOf = (pgn, colour = 'white') => [
  { id: OPENING_ID, name: 'Test opening', colour },
  parseRepertoire(pgn),
];

export const button = name => page.getByRole('button', { name, exact: true });
