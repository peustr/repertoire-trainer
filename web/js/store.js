// Everything the app saves, in localStorage:
//   "openings"   the list of openings, in the order they were added:
//                [{ id, name, colour, lineCount, unreadMoveCount, skippedGameCount }], where the
//                counts summarise the PGN for the library (chess.js, summarize)
//   "pgn:<id>"   an opening's PGN, as it was added
//   "engine"     Stockfish's settings, if they were changed: { depth, lines, memory } (engine.js)
// A write throws a DOMException named QuotaExceededError when storage is full.
import { parseRepertoire, summarize } from './chess.js';

const read = key => JSON.parse(localStorage.getItem(key));
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const pgnKey = id => 'pgn:' + id;

export const openings = () => read('openings') ?? [];
export const opening = id => openings().find(o => o.id === id);
export const pgn = id => localStorage.getItem(pgnKey(id));

// Adds an opening ({ name, colour } and its summary) with its PGN. The id is the time it was added,
// moved on a millisecond at a time while another opening has it.
export function addOpening(opening, pgnText) {
  const list = openings();
  let time = Date.now();
  while (list.some(o => o.id === time.toString(36))) time++;
  const id = time.toString(36);
  localStorage.setItem(pgnKey(id), pgnText);
  try {
    write('openings', [...list, { id, ...opening }]);
  } catch (error) {
    localStorage.removeItem(pgnKey(id));
    throw error;
  }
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

export const engineSettings = () => read('engine') ?? {};
export const saveEngineSettings = settings => write('engine', settings);

// The first versions of the app kept each PGN inside the "openings" list, without a summary. This
// moves the PGNs to keys of their own. The old list is removed first, so the move needs barely more
// room than before. If storage is still too full, everything is put back as it was, and the library
// says so (upgradeFailed); any other error is a bug, thrown once the old list is back.
export let upgradeFailed = false;

function upgrade() {
  const old = localStorage.getItem('openings');
  const list = JSON.parse(old) ?? [];
  if (!list.some(o => 'pgn' in o)) return;
  const upgraded = list.map(({ pgn, ...o }) => ({ ...o, ...summarize(parseRepertoire(pgn)) }));
  localStorage.removeItem('openings');
  try {
    for (const { id, pgn } of list) localStorage.setItem(pgnKey(id), pgn);
    write('openings', upgraded);
  } catch (error) {
    for (const { id } of list) localStorage.removeItem(pgnKey(id));
    localStorage.setItem('openings', old);
    if (error.name !== 'QuotaExceededError') throw error;
    upgradeFailed = true;
  }
}

upgrade();
