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

// A file chosen just before Android restarted the app, or ended the page's process, arrives from
// MainActivity.kt once the page has loaded, as { name, base64 }: its bytes in base64. Or, as
// { name, error }, why the activity didn't hand it over: 'tooLarge', for a file larger than the
// dialog takes, or 'unreadable'. It opens the library, if another page shows (the user may have
// opened an opening while the file was read), and the Add dialog with the file, in place of any
// dialog open. Returning true tells the activity that the page has the file.
let openAddDialog = null; // set while the library shows
window.appOpenFile = ({ name, base64, error }) => {
  if (!openAddDialog) openPage(); // the library's address
  document.querySelector('dialog[open]')?.close();
  const dialog = openAddDialog();
  if (error) dialog.showError(error === 'tooLarge' ? TOO_LARGE : UNREADABLE);
  else dialog.load(new File([bytesOf(base64)], name));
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

export function renderLibrary(root) {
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
  openAddDialog = () => showAddDialog(showAdded);
  root.append(
    h('header', {}, h('h1', {}, h('span.mark', {}, '♞'), 'Openings')),
    scroller,
    h('footer', {}, h('button.primary', { onclick: openAddDialog }, 'Add opening')),
  );
  scroller.scrollTop = pageState().scrolled || 0;
  return () => {
    openAddDialog = null;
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

// A chosen file's text, or the message that says why it can't be added.
async function readPgnFile(file) {
  if (file.size > MAX_FILE_BYTES) return { error: TOO_LARGE };
  let text;
  try {
    text = await readText(file);
  } catch {
    return { error: UNREADABLE }; // such as a cloud file, while offline
  }
  // A file that isn't text, such as a photo picked by mistake, has NUL characters; a PGN has none.
  if (text.includes('\0')) return { error: 'This file is not a PGN.' };
  return { text };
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

// The Add dialog. Calls done() once the opening is saved. Returns what a file chosen across a
// restart needs: load(file), and showError(message) for one that the activity didn't hand over.
function showAddDialog(done) {
  // A file from the cloud can take a while to read, and meanwhile the user may choose another or
  // write the PGN themselves: only the last of these is shown. Until the last file chosen is read,
  // the dialog says so and can't add.
  let lastLoad = 0;
  const reading = h('p.muted', { hidden: true }, 'Reading the file…');
  const addButton = h('button.primary', {}, 'Add');
  const showReading = on => {
    reading.hidden = !on;
    addButton.disabled = on; // a form whose default button is disabled isn't submitted
  };
  const name = nameField('');
  const pgn = h('textarea', {
    rows: 6,
    placeholder: '…or paste PGN here',
    oninput: () => {
      lastLoad++; // drops a file still being read
      showReading(false);
      pgnChanged();
    },
  });
  const warning = h('p.warning');
  const errorBox = h('p.error');

  // The PGN is read once per text: the note on what it leaves out and the saving share the reading.
  // The tree is null if the reader fails, which no PGN is known to make it do.
  let parsed = { text: null, tree: null };
  const readPgn = () => {
    if (parsed.text !== pgn.value) {
      parsed = { text: pgn.value, tree: null };
      try {
        parsed.tree = parseRepertoire(pgn.value);
      } catch (error) {
        console.error(error);
      }
    }
    return parsed.tree;
  };
  const showWarning = afterPause(() => {
    const tree = pgn.value.trim() ? readPgn() : null;
    warning.textContent = tree ? leftOutDetails(tree) : '';
    if (pgn.value.trim() && !tree) showError(UNREADABLE_PGN);
  }, READ_DELAY_MS);
  const pgnChanged = () => {
    errorBox.textContent = '';
    showWarning();
  };

  // The file's name, without its extension, is the opening's name unless the user typed another:
  // nameFromFile is the name last taken from a file.
  let nameFromFile = '';
  const showError = message => (errorBox.textContent = message);
  const load = async file => {
    const thisLoad = ++lastLoad;
    showReading(true);
    const { text, error } = await readPgnFile(file);
    // Another file was chosen, PGN written or the dialog closed meanwhile.
    if (thisLoad !== lastLoad) return;
    showReading(false);
    if (error) {
      showError(error);
      return;
    }
    pgn.value = text;
    if (!name.value.trim() || name.value === nameFromFile) {
      name.value = nameFromFile = file.name.replace(/\.[^.]*$/, '');
      checkName(name);
    }
    pgnChanged();
  };
  const fileInput = h('input', {
    type: 'file',
    hidden: true,
    onchange: () => {
      const file = fileInput.files[0];
      fileInput.value = ''; // so that choosing the same file again reads it again
      if (file) load(file);
    },
  });
  const colourChoice = colour =>
    h(
      'label.choice',
      {},
      h('input', { type: 'radio', name: 'colour', value: colour, checked: colour === 'white' }),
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
  dialog.addEventListener('close', () => {
    lastLoad++; // a file still being read is dropped
    showWarning.cancel();
  });

  const form = dialog.querySelector('form');
  // The dialog closes once the opening is saved, and not otherwise: its PGN stays to change.
  form.addEventListener('submit', event => {
    event.preventDefault();
    const tree = readPgn();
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
    if (trySaving(() => store.addOpening(entry, pgn.value), errorBox, message)) {
      dialog.close();
      done();
    }
  });
  return { load, showError };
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
