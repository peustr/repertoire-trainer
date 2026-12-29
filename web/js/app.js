// Hash router for the three pages: #/ is the library, #/opening/<id> an opening and #/drill/<id>
// its drill. Each page renders into #app and returns a function that frees what it holds.
import { renderDrill } from './drill.js';
import { renderLibrary } from './library.js';
import { renderOpening } from './opening.js';
import * as session from './session.js';
import * as store from './store.js';
import { addressedPage, askGestureZones, goBack, pageAddress } from './ui.js';

const pages = { opening: renderOpening, drill: renderDrill };
const app = document.getElementById('app');
let cleanup = null;
let loading = true; // until the first page shows: the page has just loaded

function route() {
  // A dialog belongs to the page that opened it. (Android's back button closes a dialog before it
  // leaves a page; a desktop browser's Back doesn't.)
  document.querySelector('dialog[open]')?.close();
  cleanup?.();
  cleanup = null;
  app.replaceChildren();
  session.saveRemembered();
  // Any address other than the library's, or a page of an opening in the library, as pageAddress()
  // writes them, is replaced with the library's. (Object.hasOwn leaves out names such as
  // "constructor", which every object has.)
  const { page, id } = addressedPage();
  const opening = page && Object.hasOwn(pages, page) && store.opening(id);
  if (location.hash !== pageAddress(page, id) || (page && !opening)) {
    location.replace(pageAddress());
    return;
  }
  if (!page) {
    show('library', renderLibrary, loading);
    return;
  }
  show(page, pages[page], opening, session.tree(id));
}

// Renders a page into #app, whose class is the page's name, which the styles lay out. The page
// starts at its top: in a window too short for it #app scrolls (style.css), and would otherwise
// keep the last page's offset.
function show(page, render, ...args) {
  app.className = page;
  cleanup = render(app, ...args);
  app.scrollTop = 0;
  loading = false;
}

// Android's back button (MainActivity.kt): closes a dialog or goes back a page. Returns false on
// the library, where back leaves the app.
window.appBack = () => {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) dialog.close();
  else if (!app.classList.contains('library')) goBack();
  else return false;
  return true;
};

askGestureZones(); // before the first page lays its board out
addEventListener('hashchange', route);
route();
