// Everything the app saves, in localStorage:
//   "openings"   the list of openings, in the order they were added:
//                [{ id, name, colour, lineCount, illegalMoveCount, skippedGameCount }], where the
//                counts summarise the PGN for the library (chess.js, summarize), as it was read
//                when the opening was added
//   "pgn:<id>"   an opening's PGN, as it was added
//   "engine"     Stockfish's settings, if they were changed: { depth, lines, memory } (engine.js)
// A write throws a DOMException named QuotaExceededError when storage is full.

const read = key => JSON.parse(localStorage.getItem(key));
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const pgnKey = id => 'pgn:' + id;

export const openings = () => read('openings') ?? [];
export const opening = id => openings().find(o => o.id === id);
export const pgn = id => localStorage.getItem(pgnKey(id));

// Adds an opening with its PGN: `entry` is the opening's { name, colour } and its summary. Returns
// its id: the time it was added, moved on a millisecond at a time while another opening has it.
export function addOpening(entry, pgnText) {
  const list = openings();
  let time = Date.now();
  while (list.some(o => o.id === time.toString(36))) time++;
  const id = time.toString(36);
  localStorage.setItem(pgnKey(id), pgnText);
  try {
    write('openings', [...list, { id, ...entry }]);
  } catch (error) {
    localStorage.removeItem(pgnKey(id));
    throw error;
  }
  return id;
}

export function renameOpening(id, name) {
  write(
    'openings',
    openings().map(o => (o.id === id ? { ...o, name } : o)),
  );
}

export function deleteOpening(id) {
  write(
    'openings',
    openings().filter(o => o.id !== id),
  );
  localStorage.removeItem(pgnKey(id));
}

export const engineSettings = () => read('engine'); // null until saved
export const saveEngineSettings = settings => write('engine', settings);
