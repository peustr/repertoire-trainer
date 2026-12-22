// Library page: the list of openings, with add, rename and delete.
import { parseRepertoire, summarize } from './chess.js';
import * as store from './store.js';
import { confirmDialog, h, icon, openDialog, openPage, plural } from './ui.js';

const COLOUR_NAMES = { white: 'White', black: 'Black' };

// The Add dialog reads a pasted PGN after this pause in typing: a long PGN takes a moment to read.
const READ_DELAY_MS = 300;

export function renderLibrary(root) {
  const list = h('ul.library');
  const showOpenings = () => {
    const openings = store.openings();
    list.replaceChildren(...openings.map(opening => openingCard(opening, showOpenings)));
    if (!openings.length)
      list.append(h('li.empty', {}, 'No openings yet. Add one from a PGN file.'));
  };
  if (store.upgradeFailed) {
    list.append(
      h(
        'li.empty.error',
        {},
        'Your openings are kept, but there isn’t enough free storage to convert them for this ' +
          'version of the app.',
      ),
    );
  } else {
    showOpenings();
  }
  // A file chosen just before Android restarted the app arrives here once the page has loaded
  // (MainActivity.kt).
  window.appOpenFile = (base64, fileName) => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    addOpening(showOpenings, new File([bytes], fileName));
  };
  root.append(
    h('header', {}, h('h1', {}, h('span.mark', {}, '♞'), 'Openings')),
    h('div.scroll', {}, list),
    h(
      'footer',
      {},
      h(
        'button.primary',
        { onclick: () => addOpening(showOpenings), hidden: store.upgradeFailed },
        'Add opening',
      ),
    ),
  );
  return () => {
    delete window.appOpenFile;
  };
}

function openingCard(opening, refresh) {
  const leftOut = leftOutSummary(opening);
  return h(
    'li.card',
    {},
    h(
      'button.open',
      { onclick: () => openPage('opening/' + opening.id) },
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
      { 'aria-label': 'Rename', onclick: () => rename(opening, refresh) },
      icon('edit'),
    ),
    h(
      'button.icon-button',
      { 'aria-label': 'Delete', onclick: () => remove(opening, refresh) },
      icon('trash'),
    ),
  );
}

// What an opening's PGN left out, in short, for its card: "2 unreadable moves · 1 game left out".
function leftOutSummary({ unreadMoveCount, skippedGameCount }) {
  return [
    unreadMoveCount && plural(unreadMoveCount, 'unreadable move'),
    skippedGameCount && `${plural(skippedGameCount, 'game')} left out`,
  ]
    .filter(Boolean)
    .join(' · ');
}

// What a PGN leaves out, in full, for the Add dialog.
function leftOutDetails(tree) {
  const moves = tree.unreadMoves.length;
  const games = tree.skippedGames;
  const sentences = [];
  if (moves) {
    // No line break inside a move: a no-break space after its number, no-break hyphens in "O-O-O".
    const shown = tree.unreadMoves
      .slice(0, 5)
      .map(move => move.replace(/ /g, '\u00a0').replace(/-/g, '\u2011'));
    const more = moves > 5 ? ` and ${moves - 5} more` : '';
    const stop = moves === 1 ? 'it stop before it' : 'them stop before them';
    const list = shown.join(', ') + more;
    sentences.push(`${plural(moves, 'move')} could not be read: ${list}. Lines through ${stop}.`);
  }
  if (games) {
    const verbs =
      games === 1 ? 'starts from another position and is' : 'start from another position and are';
    sentences.push(`${plural(games, 'game')} ${verbs} left out.`);
  }
  return sentences.join(' ');
}

// Saves a change, or shows why it couldn't be saved; a full storage is the one expected reason.
function trySaving(save, error, fullMessage) {
  try {
    save();
    return true;
  } catch (e) {
    error.textContent =
      e.name === 'QuotaExceededError' ? fullMessage : `Could not save: ${e.message}`;
    return false;
  }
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

// The Add dialog, with `chosenFile` loaded if given. Calls done() once the opening is saved.
function addOpening(done, chosenFile) {
  const name = nameField('');
  const pgn = h('textarea', {
    rows: 6,
    placeholder: '…or paste PGN here',
    oninput: () => check(),
  });
  const warning = h('p.warning');
  const error = h('p.error');

  // The PGN is read once per text, for the note on what it leaves out and again to save it.
  let parsed = { text: null, tree: null };
  const readPgn = () => {
    if (parsed.text !== pgn.value) parsed = { text: pgn.value, tree: parseRepertoire(pgn.value) };
    return parsed.tree;
  };
  let readTimer;
  const check = () => {
    error.textContent = '';
    clearTimeout(readTimer);
    readTimer = setTimeout(() => {
      warning.textContent = pgn.value.trim() ? leftOutDetails(readPgn()) : '';
    }, READ_DELAY_MS);
  };

  // The file's name, without its extension, is the opening's name unless the user typed another.
  let fileName = '';
  const load = async file => {
    pgn.value = await readText(file);
    if (!name.value.trim() || name.value === fileName) {
      name.value = fileName = file.name.replace(/\.[^.]*$/, '');
      checkName(name);
    }
    check();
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
    error,
    h(
      'div.actions',
      {},
      h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'),
      h('button.primary', {}, 'Add'),
    ),
  );
  if (chosenFile) load(chosenFile);

  const form = dialog.querySelector('form');
  form.addEventListener('submit', event => {
    const tree = readPgn();
    if (!tree.children.length) {
      event.preventDefault();
      error.textContent =
        'No moves found. Choose a PGN file or paste PGN that starts from the initial position.';
      return;
    }
    const opening = {
      name: name.value.trim(),
      colour: new FormData(form).get('colour'),
      ...summarize(tree),
    };
    const message = 'There is not enough storage space left for this PGN.';
    if (trySaving(() => store.addOpening(opening, pgn.value), error, message)) done();
    else event.preventDefault();
  });
}

function rename(opening, done) {
  const name = nameField(opening.name);
  const error = h('p.error');
  const dialog = openDialog(
    h('h2', {}, 'Rename opening'),
    name,
    error,
    h(
      'div.actions',
      {},
      h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'),
      h('button.primary', {}, 'Save'),
    ),
  );
  dialog.querySelector('form').addEventListener('submit', event => {
    const message = 'There is not enough storage space left to save this.';
    if (trySaving(() => store.renameOpening(opening.id, name.value.trim()), error, message)) done();
    else event.preventDefault();
  });
  name.select();
}

async function remove(opening, done) {
  if (await confirmDialog(`Delete “${opening.name}”? This can’t be undone.`, 'Delete')) {
    store.deleteOpening(opening.id);
    done();
  }
}
