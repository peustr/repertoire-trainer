// Library page: the list of openings, with add, rename and delete.
import { lines, parseRepertoire, repertoire } from './chess.js';
import * as store from './store.js';
import { confirmDialog, go, h, icon, openDialog } from './ui.js';

export function renderLibrary(root) {
  const list = h('ul.library');
  const draw = () => {
    const openings = store.all();
    list.replaceChildren(...openings.map(item));
    if (!openings.length) list.append(h('li.empty', {}, 'No openings yet. Add one from a PGN file.'));
  };
  const item = opening => {
    const tree = repertoire(opening.pgn);
    const missing = leftOut(tree, false);
    return h('li.card', {},
      h('button.open', { onclick: () => go('opening/' + opening.id) },
        h('span.name', {}, h('span.dot.' + opening.colour), opening.name),
        h('span.meta', {}, `${opening.colour === 'white' ? 'White' : 'Black'} · ${plural(lines(tree).length, 'line')}`,
          missing && h('span.warning', {}, missing))),
      h('button.icon-button', { 'aria-label': 'Rename', onclick: () => rename(opening, draw) }, icon('edit')),
      h('button.icon-button', { 'aria-label': 'Delete', onclick: () => remove(opening, draw) }, icon('trash')));
  };
  // A file chosen just before Android restarted the app arrives here once the page has loaded (MainActivity.kt).
  window.appOpenFile = (base64, fileName) => addOpening(draw, new File([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], fileName));
  draw();
  root.append(
    h('header', {}, h('h1', {}, h('span.mark', {}, '♞'), 'Openings')),
    h('div.scroll', {}, list),
    h('footer', {}, h('button.primary', { onclick: () => addOpening(draw) }, 'Add opening')),
  );
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// What the PGN has that the move tree leaves out, in full for the Add dialog or short for the list.
function leftOut(tree, full) {
  const moves = tree.unread.length;
  const games = tree.otherStarts;
  // No line break inside a move: a no-break space after its number, no-break hyphens in "O-O-O".
  const listed = tree.unread.slice(0, 5).map(m => m.replace(/ /g, '\u00a0').replace(/-/g, '\u2011')).join(', ')
    + (moves > 5 ? ` and ${moves - 5} more` : '');
  return [
    moves && (full ? `${plural(moves, 'move')} could not be read: ${listed}. Lines through ${moves === 1 ? 'it stop before it' : 'them stop before them'}.` : plural(moves, 'unreadable move')),
    games && (full ? `${plural(games, 'game')} ${games === 1 ? 'starts' : 'start'} from another position and ${games === 1 ? 'is' : 'are'} left out.` : `${plural(games, 'game')} left out`),
  ].filter(Boolean).join(full ? ' ' : ' · ');
}

// A name field that refuses a blank name with a plain message; call check() after setting its value.
function nameField(value) {
  const input = h('input', { value, placeholder: 'Name', oninput: () => input.check() });
  input.check = () => input.setCustomValidity(input.value.trim() ? '' : 'Enter a name.');
  input.check();
  return input;
}

// Reads a file as UTF-16 when it starts with a byte order mark (as Windows tools may save it), else
// as UTF-8, or as Windows-1252 (older Windows PGN files) when it is not valid UTF-8.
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

function addOpening(done, chosen) {
  const name = nameField('');
  const pgn = h('textarea', { rows: 6, placeholder: '…or paste PGN here', oninput: () => checkPgn() });
  const warning = h('p.warning');
  const error = h('p.error');
  // The note on what can't be read waits for a pause in typing: a long PGN takes a moment to read.
  let pause;
  const checkPgn = () => {
    error.textContent = '';
    clearTimeout(pause);
    pause = setTimeout(() => { warning.textContent = pgn.value.trim() ? leftOut(parseRepertoire(pgn.value), true) : ''; }, 300);
  };
  const load = async picked => {
    pgn.value = await readText(picked);
    name.value = picked.name.replace(/\.[^.]*$/, '');
    name.check();
    checkPgn();
  };
  const file = h('input', {
    type: 'file',
    hidden: true,
    onchange: () => {
      const picked = file.files[0];
      file.value = ''; // so that choosing the same file again reads it again
      if (picked) load(picked);
    },
  });
  const colour = value => h('label.choice', {},
    h('input', { type: 'radio', name: 'colour', value, checked: value === 'white' }),
    h('span', {}, value === 'white' ? 'White' : 'Black'));
  // The file button comes first, so opening the dialog focuses it rather than raising the keyboard.
  const dialog = openDialog(
    h('h2', {}, 'Add opening'),
    h('div.field', {}, h('span.caption', {}, 'PGN'), h('button', { type: 'button', onclick: () => file.click() }, 'Choose PGN file'), file, pgn, warning),
    h('label.field', {}, h('span.caption', {}, 'Name'), name),
    h('div.field', {}, h('span.caption', {}, 'Colour'), h('div.choices', {}, colour('white'), colour('black'))),
    error,
    h('div.actions', {}, h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), h('button.primary', {}, 'Add')),
  );
  if (chosen) load(chosen);
  dialog.querySelector('form').addEventListener('submit', e => {
    if (!repertoire(pgn.value).children.length) {
      e.preventDefault();
      error.textContent = 'No moves found. Choose a PGN file or paste PGN that starts from the initial position.';
      return;
    }
    try {
      store.add({ name: name.value.trim(), colour: dialog.querySelector('input[name=colour]:checked').value, pgn: pgn.value });
      done();
    } catch {
      e.preventDefault();
      error.textContent = 'There is not enough storage space left for this PGN.';
    }
  });
}

function rename(opening, done) {
  const name = nameField(opening.name);
  const error = h('p.error');
  const dialog = openDialog(
    h('h2', {}, 'Rename opening'),
    name,
    error,
    h('div.actions', {}, h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), h('button.primary', {}, 'Save')),
  );
  dialog.querySelector('form').addEventListener('submit', e => {
    try {
      store.update(opening.id, { name: name.value.trim() });
      done();
    } catch {
      e.preventDefault();
      error.textContent = 'There is not enough storage space left to save this.';
    }
  });
  name.select();
}

async function remove(opening, done) {
  if (await confirmDialog(`Delete “${opening.name}”? This can’t be undone.`, 'Delete')) {
    store.remove(opening.id);
    done();
  }
}
