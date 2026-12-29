// Library page: the list of openings, with add, rename and delete.
import { parseRepertoire, summarize } from './chess.js';
import * as session from './session.js';
import * as store from './store.js';
import {
  confirmDialog,
  h,
  icon,
  openDialog,
  openPage,
  pageState,
  plural,
  savePageState,
  trySaving,
} from './ui.js';

const COLOUR_NAMES = { white: 'White', black: 'Black' };

// The Add dialog notes what its PGN leaves out once the text has stopped changing for this long,
// so that a long PGN, which takes a moment to read, isn't read again at each key typed.
const READ_DELAY_MS = 300;

// The largest file the Add dialog takes. Storage holds about 5 million characters in all (README),
// and a PGN takes about a byte per character, so a larger one couldn't be added. It is refused
// before it is read, as reading a video picked by mistake could use up the app's memory.
// (MainActivity.kt has the same limit.)
const MAX_FILE_BYTES = 5 * 1024 * 1024;

// How long the Add dialog's contents must stay unchanged before it keeps them (showAddDialog).
const KEEP_DELAY_MS = 100;

// The most text, PGN and name together, that the Add dialog keeps across an Android restart
// (showAddDialog). Android keeps the page's state only up to 100 KB (MainActivity.kt), where the
// text takes two bytes a character if it has a character beyond Latin-1. That leaves room for the
// rest of the state, which grows with the openings shown (session.js, remembered).
const MAX_KEPT_TEXT = 10_000;

// A file chosen just before Android restarted the app, or ended the page's process, comes from
// MainActivity.kt once the page has loaded, in two steps, as the activity can take a while to read
// it. appFileComing() says that the activity is reading it. It opens the library, if another page
// shows, and the Add dialog, which says it is reading the file, as for a file chosen there: the
// one open, as one restored with the page, or a new one in place of any other dialog. Then
// appOpenFile() gives the file as { name, base64 }: its bytes in base64. Or, as { name, error },
// why the activity didn't hand it over: 'tooLarge', for a file larger than the dialog takes, or
// 'unreadable'. Returning true tells the activity that the page has had it. If the dialog drops
// the file first, as it does when something comes after it (pgnReader), it tells the activity to
// drop it too (android.dropPickedFile()), so that the next restart doesn't bring it back.
let openAddDialog = null; // set while the library shows; returns the Add dialog, opening it
let addDialog = null; // the Add dialog while it is open, and until its close event comes
let fileComing = null; // gives the dialog the file the activity is reading, once it has it
window.appFileComing = () => {
  if (!openAddDialog) openPage(); // the library's address
  if (!addDialog?.isOpen()) document.querySelector('dialog[open]')?.close();
  const read = new Promise(resolve => (fileComing = resolve));
  openAddDialog().load(read, () => {
    fileComing = null; // the activity won't give it: a dialog waiting for it would stay in memory
    window.android?.dropPickedFile();
  });
};
window.appOpenFile = ({ name, base64, error }) => {
  if (error) fileComing?.({ error: error === 'tooLarge' ? TOO_LARGE : UNREADABLE });
  else fileComing?.(readPgnFile(new File([bytesOf(base64)], name)));
  fileComing = null;
  return true;
};

// The bytes that base64 gives, put straight into an array of bytes: Uint8Array.from() would first
// make a list of numbers, of many times the file's size.
function bytesOf(base64) {
  const text = atob(base64); // a character for each byte
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

// pageLoaded: whether the page has just loaded, as when Android restarted the app (app.js).
export function renderLibrary(root, pageLoaded) {
  const list = h('ul.openings');
  const scroller = h('div.scroll', {}, list);
  // The list's place is kept in the library's history entry, for coming back from an opening and
  // for a restart: when scrolling ends, and on opening an opening, in case it hasn't yet.
  scroller.addEventListener('scrollend', () => savePageState({ scrolled: scroller.scrollTop }));
  const open = opening => {
    savePageState({ scrolled: scroller.scrollTop });
    openPage('opening', opening.id);
  };
  const showOpenings = () => {
    const openings = store.openings();
    list.replaceChildren(...openings.map(opening => openingCard(opening, open, showOpenings)));
    if (!openings.length)
      list.append(h('li.empty', {}, 'No openings yet. Add one from a PGN file.'));
  };
  showOpenings();
  // A new opening is the list's last, which is scrolled into view.
  const showAdded = () => {
    showOpenings();
    list.lastElementChild.scrollIntoView({ block: 'nearest' });
  };
  openAddDialog = () => (addDialog?.isOpen() ? addDialog : showAddDialog(showAdded));
  root.append(
    h('header', {}, h('h1', {}, h('span.mark', {}, '♞'), 'Openings')),
    scroller,
    h('footer', {}, h('button.primary', { onclick: openAddDialog }, 'Add opening')),
  );
  scroller.scrollTop = pageState().scrolled || 0;
  // An Add dialog kept in the library's history entry was open when Android restarted the app, and
  // opens again. On the library shown again while the page runs, it was open when the user left
  // the library in a desktop browser, which closed it (app.js), and is let go.
  const draft = pageState().addDraft;
  if (draft) {
    if (pageLoaded) showAddDialog(showAdded, draft);
    else savePageState({ addDraft: undefined });
  }
  return () => {
    openAddDialog = null;
    addDialog = null;
  };
}

function openingCard(opening, open, refresh) {
  const leftOut = leftOutSummary(opening);
  return h(
    'li.card',
    {},
    h(
      'button.open',
      { onclick: () => open(opening) },
      h('span.name', {}, h('span.dot.' + opening.colour), opening.name),
      h(
        'span.meta',
        {},
        `${COLOUR_NAMES[opening.colour]} · ${plural(opening.lineCount, 'line')}`,
        leftOut && h('span.warning', {}, leftOut),
      ),
    ),
    h(
      'button.icon-button',
      { 'aria-label': 'Rename', onclick: () => showRenameDialog(opening, refresh) },
      icon('edit'),
    ),
    h(
      'button.icon-button',
      { 'aria-label': 'Delete', onclick: () => showDeleteDialog(opening, refresh) },
      icon('trash'),
    ),
  );
}

// What an opening's PGN left out, in short, for its card: "2 illegal moves · 1 game left out".
function leftOutSummary({ illegalMoveCount, skippedGameCount }) {
  return [
    illegalMoveCount && plural(illegalMoveCount, 'illegal move'),
    skippedGameCount && `${plural(skippedGameCount, 'game')} left out`,
  ]
    .filter(Boolean)
    .join(' · ');
}

// What a PGN leaves out, in full, for the Add dialog.
function leftOutDetails(tree) {
  const moveCount = tree.illegalMoves.length;
  const gameCount = tree.skippedGames;
  const sentences = [];
  if (moveCount) {
    // No line break inside a move: a no-break space after its number, no-break hyphens in "O-O-O".
    const shown = tree.illegalMoves
      .slice(0, 5)
      .map(move => move.replace(/ /g, '\u00a0').replace(/-/g, '\u2011'));
    const list = shown.join(', ') + (moveCount > 5 ? ` and ${moveCount - 5} more` : '');
    sentences.push(
      moveCount === 1
        ? `1 illegal move: ${list}. Lines through it stop before it.`
        : `${moveCount} illegal moves: ${list}. Lines through them stop before them.`,
    );
  }
  if (gameCount) {
    sentences.push(
      gameCount === 1
        ? '1 game starts from another position and is left out.'
        : `${gameCount} games start from another position and are left out.`,
    );
  }
  return sentences.join(' ');
}

// A blank name is refused with a plain message instead of the browser's own.
const checkName = input => input.setCustomValidity(input.value.trim() ? '' : 'Enter a name.');

function nameField(value) {
  const input = h('input', { value, placeholder: 'Name', oninput: () => checkName(input) });
  checkName(input);
  return input;
}

// Reads a file as UTF-16 when it starts with a byte order mark (as Windows tools may save it), else
// as UTF-8, or as Windows-1252 (older Windows PGN files) when it isn't valid UTF-8.
async function readText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const UNREADABLE = 'Could not read this file.';
const TOO_LARGE = 'This file is too large to be a PGN of openings.';
const UNREADABLE_PGN = 'Could not read this PGN.';

// A chosen file's name and text, or the message that says why it can't be added.
async function readPgnFile(file) {
  const { name } = file;
  if (file.size > MAX_FILE_BYTES) return { error: TOO_LARGE };
  let text;
  try {
    text = await readText(file);
  } catch {
    return { error: UNREADABLE }; // such as a cloud file, while offline
  }
  // A file that isn't text, such as a photo picked by mistake, has NUL characters; a PGN has none.
  if (text.includes('\0')) return { error: 'This file is not a PGN.' };
  return { name, text };
}

// fn, called once the calls to the returned function pause for `ms`; its cancel() drops a call that
// is waiting.
function afterPause(fn, ms) {
  let timer;
  const call = () => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
  call.cancel = () => clearTimeout(timer);
  return call;
}

// Reads the Add dialog's PGN: from the files chosen, and from its text into a move tree.
// - readFile(fileRead, onDrop) takes a promise of a file's { name, text } or { error }, and gives
//   that once the file is read, or null if something came after it: a file from the cloud can take
//   a while to read, and meanwhile the user may choose another, write the PGN themselves or close
//   the dialog, and only the last of these counts. dropFile() drops a file still being read,
//   calling its onDrop(), if it has one.
// - readTree(text) reads a text's move tree once, so that the note on what it leaves out and the
//   saving share the reading. The tree is null if the reader fails, which no PGN is known to make
//   it do.
function pgnReader() {
  let lastFile = 0;
  let lastOnDrop = null; // the onDrop() of the file being read
  const dropFile = () => {
    lastFile++;
    lastOnDrop?.();
    lastOnDrop = null;
  };
  let parsed = { text: null, tree: null };
  return {
    async readFile(fileRead, onDrop = null) {
      dropFile();
      lastOnDrop = onDrop;
      const thisFile = lastFile;
      const read = await fileRead;
      if (thisFile !== lastFile) return null;
      lastOnDrop = null;
      return read;
    },
    dropFile,
    readTree(text) {
      if (parsed.text !== text) {
        parsed = { text, tree: null };
        try {
          parsed.tree = parseRepertoire(text);
        } catch (error) {
          console.error(error);
        }
      }
      return parsed.tree;
    },
  };
}

// The Add dialog. Calls done() once the opening is saved. Returns what a file chosen across a
// restart needs (appFileComing): load(fileRead, onDrop), as for a file chosen in the dialog
// (pgnReader), and isOpen(). While it is open, what it has is kept in the library's history entry,
// which survives Android restarting the app, and it opens with that again, as `draft`
// (renderLibrary).
function showAddDialog(done, draft = null) {
  const reader = pgnReader();
  // Until the last file chosen is read, the dialog says so and can't add.
  const reading = h('p.muted', { hidden: true }, 'Reading the file…');
  const addButton = h('button.primary', {}, 'Add');
  const showReading = on => {
    reading.hidden = !on;
    addButton.disabled = on; // a form whose default button is disabled isn't submitted
  };
  const name = nameField(draft?.name ?? '');
  const pgn = h(
    'textarea',
    {
      rows: 6,
      placeholder: '…or paste PGN here',
      oninput: () => {
        reader.dropFile();
        showReading(false);
        pgnChanged();
      },
    },
    draft?.pgn,
  );
  const warning = h('p.warning');
  const errorBox = h('p.error');

  const showWarning = afterPause(() => {
    const tree = pgn.value.trim() ? reader.readTree(pgn.value) : null;
    warning.textContent = tree ? leftOutDetails(tree) : '';
    if (pgn.value.trim() && !tree) showError(UNREADABLE_PGN);
  }, READ_DELAY_MS);
  const pgnChanged = () => {
    errorBox.textContent = '';
    showWarning();
  };

  // The file's name, without its extension, is the opening's name unless the user typed another:
  // nameFromFile is the name last taken from a file.
  let nameFromFile = draft?.nameFromFile ?? '';
  const showError = message => (errorBox.textContent = message);
  const load = async (fileRead, onDrop) => {
    showReading(true);
    const read = await reader.readFile(fileRead, onDrop);
    if (!read) return; // another file was chosen, PGN written or the dialog closed meanwhile
    showReading(false);
    if (read.error) {
      showError(read.error);
      return;
    }
    pgn.value = read.text;
    if (!name.value.trim() || name.value === nameFromFile) {
      name.value = nameFromFile = read.name.replace(/\.[^.]*$/, '');
      checkName(name);
    }
    pgnChanged();
    keepDraft();
  };
  const fileInput = h('input', {
    type: 'file',
    hidden: true,
    onchange: () => {
      const file = fileInput.files[0];
      fileInput.value = ''; // so that choosing the same file again reads it again
      if (file) load(readPgnFile(file));
    },
  });
  const colourChoice = colour =>
    h(
      'label.choice',
      {},
      h('input', {
        type: 'radio',
        name: 'colour',
        value: colour,
        checked: colour === (draft?.colour ?? 'white'),
      }),
      h('span', {}, COLOUR_NAMES[colour]),
    );

  // The file button comes first, so opening the dialog focuses it rather than raising the keyboard.
  const dialog = openDialog(
    h('h2', {}, 'Add opening'),
    h(
      'div.field',
      {},
      h('span.caption', {}, 'PGN'),
      h('button', { type: 'button', onclick: () => fileInput.click() }, 'Choose PGN file'),
      fileInput,
      reading,
      pgn,
      warning,
    ),
    h('label.field', {}, h('span.caption', {}, 'Name'), name),
    h(
      'div.field',
      {},
      h('span.caption', {}, 'Colour'),
      h('div.choices', {}, colourChoice('white'), colourChoice('black')),
    ),
    errorBox,
    h(
      'div.actions',
      {},
      h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'),
      addButton,
    ),
  );
  const form = dialog.querySelector('form');
  const thisDialog = { load, isOpen: () => dialog.open };
  // Text too long to keep across a restart keeps nothing (MAX_KEPT_TEXT). What the dialog has is
  // kept once changes pause (KEEP_DELAY_MS), and at once for a file: Chromium ignores a page's
  // changes to its history past 200 in 10 seconds, as a key held down would make. Once the library
  // is left, which takes the dialog with it, the history entry is another page's, and nothing is.
  const keepDraft = () => {
    if (addDialog !== thisDialog) return;
    const kept = { pgn: pgn.value, name: name.value, nameFromFile };
    kept.colour = new FormData(form).get('colour');
    const fits = pgn.value.length + name.value.length <= MAX_KEPT_TEXT;
    savePageState({ addDraft: fits ? kept : undefined });
  };
  const keepDraftSoon = afterPause(keepDraft, KEEP_DELAY_MS);
  form.addEventListener('input', keepDraftSoon);
  // The close event comes a moment after the dialog closes, when a new Add dialog may have opened
  // (appFileComing), whose page state is its own.
  dialog.addEventListener('close', () => {
    reader.dropFile(); // a file still being read
    showWarning.cancel();
    if (addDialog !== thisDialog) return;
    addDialog = null; // and a change still waiting to be kept is dropped (keepDraft)
    savePageState({ addDraft: undefined });
  });
  if (draft?.pgn.trim()) showWarning();
  // The dialog closes once the opening is saved, and not otherwise: its PGN stays to change.
  form.addEventListener('submit', event => {
    event.preventDefault();
    const tree = reader.readTree(pgn.value);
    if (!tree) return showError(UNREADABLE_PGN);
    if (!tree.children.length) {
      return showError(
        'No moves found. Choose a PGN file or paste PGN that starts from the initial position.',
      );
    }
    const entry = {
      name: name.value.trim(),
      colour: new FormData(form).get('colour'),
      ...summarize(tree),
    };
    const message = 'There is not enough storage space left for this PGN.';
    let id;
    if (trySaving(() => (id = store.addOpening(entry, pgn.value)), errorBox, message)) {
      session.keepTree(id, tree);
      dialog.close();
      done();
    }
  });
  addDialog = thisDialog;
  // What a closed Add dialog kept, if its close event hasn't come yet, isn't this one's.
  if (!draft) savePageState({ addDraft: undefined });
  return thisDialog;
}

function showRenameDialog(opening, done) {
  const name = nameField(opening.name);
  const errorBox = h('p.error');
  name.addEventListener('input', () => (errorBox.textContent = ''));
  const dialog = openDialog(
    h('h2', {}, 'Rename opening'),
    h('label.field', {}, h('span.caption', {}, 'Name'), name),
    errorBox,
    h(
      'div.actions',
      {},
      h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'),
      h('button.primary', {}, 'Save'),
    ),
  );
  dialog.querySelector('form').addEventListener('submit', event => {
    const message = 'There is not enough storage space left to save this.';
    const rename = () => store.renameOpening(opening.id, name.value.trim());
    if (trySaving(rename, errorBox, message)) done();
    else event.preventDefault();
  });
  name.select();
}

async function showDeleteDialog(opening, done) {
  if (await confirmDialog(`Delete “${opening.name}”? This can’t be undone.`, 'Delete')) {
    store.deleteOpening(opening.id); // frees room, so it can't run out of it as a save can
    session.forget(opening.id);
    done();
  }
}
