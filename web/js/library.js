// Library page: the list of openings, with add, rename and delete.
import { lines, parseRepertoire } from './chess.js';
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
    const count = lines(parseRepertoire(opening.pgn)).length;
    return h('li.card', {},
      h('button.open', { onclick: () => go('opening/' + opening.id) },
        h('span.name', {}, h('span.dot.' + opening.colour), opening.name),
        h('span.meta', {}, `${opening.colour === 'white' ? 'White' : 'Black'} · ${count} ${count === 1 ? 'line' : 'lines'}`)),
      h('button.icon-button', { 'aria-label': 'Rename', onclick: () => rename(opening, draw) }, icon('edit')),
      h('button.icon-button', { 'aria-label': 'Delete', onclick: () => remove(opening, draw) }, icon('trash')));
  };
  draw();
  root.append(
    h('header', {}, h('h1', {}, h('span.mark', {}, '♞'), 'Openings')),
    h('div.scroll', {}, list),
    h('footer', {}, h('button.primary', { onclick: () => addOpening(draw) }, 'Add opening')),
  );
}

function addOpening(done) {
  const name = h('input', { placeholder: 'Name', required: true, pattern: '.*\\S.*' });
  const pgn = h('textarea', { rows: 6, placeholder: '…or paste PGN here' });
  const error = h('p.error');
  const file = h('input', {
    type: 'file',
    hidden: true,
    onchange: async () => {
      const chosen = file.files[0];
      if (!chosen) return;
      pgn.value = await chosen.text();
      name.value = chosen.name.replace(/\.[^.]*$/, '');
    },
  });
  const colour = value => h('label.choice', {},
    h('input', { type: 'radio', name: 'colour', value, checked: value === 'white' }),
    h('span', {}, value === 'white' ? 'White' : 'Black'));
  const dialog = openDialog(
    h('h2', {}, 'Add opening'),
    h('div.field', {}, h('span.caption', {}, 'PGN'), h('label.button', {}, 'Choose PGN file', file), pgn),
    h('label.field', {}, h('span.caption', {}, 'Name'), name),
    h('div.field', {}, h('span.caption', {}, 'Colour'), h('div.choices', {}, colour('white'), colour('black'))),
    error,
    h('div.actions', {}, h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), h('button.primary', {}, 'Add')),
  );
  dialog.querySelector('form').addEventListener('submit', e => {
    if (!parseRepertoire(pgn.value).children.length) {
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
  const name = h('input', { value: opening.name, required: true, pattern: '.*\\S.*' });
  const dialog = openDialog(
    h('h2', {}, 'Rename opening'),
    name,
    h('div.actions', {}, h('button', { type: 'button', onclick: () => dialog.close() }, 'Cancel'), h('button.primary', {}, 'Save')),
  );
  dialog.querySelector('form').addEventListener('submit', () => {
    store.update(opening.id, { name: name.value.trim() });
    done();
  });
  name.select();
}

async function remove(opening, done) {
  if (await confirmDialog(`Delete “${opening.name}”? This can’t be undone.`, 'Delete')) {
    store.remove(opening.id);
    done();
  }
}
