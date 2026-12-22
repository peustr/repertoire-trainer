// Openings live in localStorage as { id, name, colour, pgn }; the PGN is parsed when needed.
const KEY = 'openings';

export const all = () => JSON.parse(localStorage.getItem(KEY) || '[]');
export const get = id => all().find(o => o.id === id);
const save = list => localStorage.setItem(KEY, JSON.stringify(list));

export function add(opening) {
  save([...all(), { id: Date.now().toString(36), ...opening }]);
}

export function update(id, changes) {
  save(all().map(o => (o.id === id ? { ...o, ...changes } : o)));
}

export function remove(id) {
  save(all().filter(o => o.id !== id));
}
