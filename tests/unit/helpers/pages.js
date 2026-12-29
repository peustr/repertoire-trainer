// Showing a page of the app (library, opening or drill) as app.js does: in #app, with the page's
// name as its class, which the styles lay out.
import { onTestFinished } from 'vitest';
import { page, server } from 'vitest/browser';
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
  { id: OPENING_ID, name: 'Italian', colour },
  parseRepertoire(pgn),
];

// Gives the window a size for the rest of the test, then the size vitest.config.js sets.
export async function setWindowSize(width, height) {
  await page.viewport(width, height);
  const { viewport } = server.config.browser;
  onTestFinished(() => page.viewport(viewport.width, viewport.height));
}

// Scales the text of the elements `selector` matches, `size` px, by `scale`, as Android's font size
// does; its largest doubles it. (On Android the page's em lengths stay as they are:
// MainActivityTest checks the page there.)
export const scaleText = (selector, size, scale) => {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = `${selector} { font-size: ${scale * size}px !important }`;
  onTestFinished(() => style.remove());
};

export const doubleText = (selector, size) => scaleText(selector, size, 2);

export const button = name => page.getByRole('button', { name, exact: true });

// A tap, as the click it makes at once: its detail counts the taps of a double tap.
export const tap = (element, detail = 1) =>
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
export const secondTap = element => tap(element, 2);
