// Hash router for the three pages: #/ is the library, #/opening/<id> an opening and #/drill/<id>
// its drill. Each page renders into #app and returns a function that frees what it holds.
import { parseRepertoire } from './chess.js';
import { renderDrill } from './drill.js';
import { renderLibrary } from './library.js';
import { renderOpening } from './opening.js';
import * as store from './store.js';
import { goBack } from './ui.js';

const pages = { opening: renderOpening, drill: renderDrill };
const app = document.getElementById('app');
let cleanup = null;

// The last opening's move tree, which its opening and drill pages share. An opening's PGN never
// changes, so its id is enough to tell whether the tree is still the right one.
let loaded = { id: null, tree: null };

function route() {
  // A dialog belongs to the page that opened it. (Android's back button closes a dialog before it
  // leaves a page; a desktop browser's Back doesn't.)
  document.querySelector('dialog[open]')?.close();
  cleanup?.();
  cleanup = null;
  app.replaceChildren();
  const [page, id] = location.hash.slice(2).split('/');
  if (!pages[page]) {
    app.className = 'library';
    cleanup = renderLibrary(app);
    return;
  }
  const opening = store.opening(id);
  if (!opening) {
    location.replace('#/'); // a deleted opening's address
    return;
  }
  if (loaded.id !== id) loaded = { id, tree: parseRepertoire(store.pgn(id)) };
  app.className = page;
  cleanup = pages[page](app, opening, loaded.tree);
}

// Android's back button (MainActivity.kt): closes a dialog or goes back a page. Returns false on
// the library, where back leaves the app.
window.appBack = () => {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) dialog.close();
  else if (app.className !== 'library') goBack();
  else return false;
  return true;
};

addEventListener('hashchange', route);
route();
