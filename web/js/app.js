// Hash router for the three pages. Android's back button calls appBack().
import { renderDrill } from './drill.js';
import { renderLibrary } from './library.js';
import { renderOpening } from './opening.js';
import { back } from './ui.js';

const pages = { opening: renderOpening, drill: renderDrill };
const app = document.getElementById('app');
let cleanup = null;

// #/ is the library, #/opening/<id> an opening, #/drill/<id> a drill.
function route() {
  cleanup?.();
  const [page, ...args] = location.hash.slice(2).split('/').map(decodeURIComponent);
  app.replaceChildren();
  app.className = pages[page] ? page : 'library';
  cleanup = (pages[page] || renderLibrary)(app, ...args) || null;
}

// Closes an open dialog or goes back a page. Returns false on the library, so the app exits.
window.appBack = () => {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) dialog.close();
  else if (app.className !== 'library') back();
  else return false;
  return true;
};

addEventListener('hashchange', route);
route();
