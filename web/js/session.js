// What the app keeps while it runs, apart from what it saves in storage (store.js): the move tree
// of the opening shown or added last, and `remembered`.
import { lineTo, parseRepertoire } from './chess.js';
import * as store from './store.js';
import { pageState, savePageState } from './ui.js';

// The opening shown or added last, and its move tree, which its opening and drill pages share. An
// opening's PGN doesn't change while it is in the library, so its id tells whether the tree is the
// right one.
let loaded = { id: null, tree: null };

export function tree(id) {
  if (loaded.id !== id) loaded = { id, tree: parseRepertoire(store.pgn(id)) };
  return loaded.tree;
}

// Takes the tree of an opening just added, which the Add dialog has read, in place of the one
// shown last: the opening is likely to be opened next.
export const keepTree = (id, tree) => (loaded = { id, tree });

// `remembered`: whether Stockfish is on, which it stays from one opening to the next, and `at`,
// where each opening was left, to reopen it there: by opening id, the child indices from the start
// to the tree node shown last. It is kept in the session's storage, which a page loaded anew while
// the app runs reads (as Back does from a page that Android restored), and in the page's history
// entry, which comes back after Android restarts the app, without the session's storage. app.js
// saves it into each page's entry as the page opens.
const remembered = () =>
  JSON.parse(sessionStorage.getItem('remembered')) ||
  pageState().remembered || { engine: false, at: {} };

function save(state) {
  sessionStorage.setItem('remembered', JSON.stringify(state));
  savePageState({ remembered: state });
}

export const saveRemembered = () => save(remembered());

export const engineOn = () => remembered().engine;
export const setEngineOn = on => save({ ...remembered(), engine: on });

// The tree node where an opening was left: its start, if it wasn't shown, or if the moves no
// longer fit the tree.
export function leftOn(id, root) {
  let node = root;
  for (const i of remembered().at[id] || []) {
    node = node.children[i];
    if (!node) return root;
  }
  return node;
}

export function setLeftOn(id, node) {
  const state = remembered();
  state.at[id] = lineTo(node).map(n => n.parent.children.indexOf(n));
  save(state);
}

// Forgets a deleted opening: its tree, and where it was left.
export function forget(id) {
  if (loaded.id === id) loaded = { id: null, tree: null };
  const state = remembered();
  delete state.at[id];
  save(state);
}
