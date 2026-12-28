// Stockfish 19 in a Web Worker: the lite, single-threaded WebAssembly build. The multi-threaded
// builds need SharedArrayBuffer, which Android's WebView doesn't provide, so the engine uses one
// core. The worker starts when a position is first analysed with the app in sight, and runs until
// quit(), which frees its memory. While it runs, a position searched to the end isn't searched
// again, even when reached by another move order (searchKey).
import * as store from './store.js';

// The settings dialog (opening.js) changes these. Depth 20 takes a phone some seconds per position;
// `lines` is how many of the best moves are shown; `memory` is the hash table's size in MB, which
// Stockfish uses on top of about 60 MB of its own (README).
const DEFAULT_SETTINGS = { depth: 20, lines: 3, memory: 32 };
// The settings saved, or else the defaults: read from storage when first needed, and again after
// quit(), which ends the engine (as saving new settings does).
let currentSettings = null;
export const settings = () => (currentSettings ??= store.engineSettings() ?? DEFAULT_SETTINGS);

let worker = null;
let searching = false; // a `go` was sent and its `bestmove` hasn't arrived yet
let pendingFen = null; // the position to search once the engine is free and the app in sight
let searchedFen = null; // the position of the current (or last) search
let cutShort = false; // a `stop` was sent to that search, so it ends before its depth
let found = []; // the lines the search has found, best first
const finished = new Map(); // searchKey → the lines of its search to the end, for these settings
let onUpdate = null; // the callback for the position on show
let reportQueued = false;

// Stockfish answers `isready` once it has loaded. One whose WebAssembly part fails to load says
// nothing and raises no error, so one that hasn't answered after this long has failed.
const READY_TIMEOUT_MS = 10_000;
let readyTimer = null;

// The FEN without its move number: what Stockfish's search depends on. The moves since the last
// capture or pawn move stay, as Stockfish scores a position nearer the fifty-move rule's draw
// differently.
const searchKey = fen => fen.split(' ').slice(0, 5).join(' ');

// Analyses a position, calling onLines(lines) as the search deepens. Each line is { depth, cp or
// mate (from White's side), pv (UCI moves) }; onLines(null) means Stockfish failed.
export function analyse(fen, onLines) {
  const key = searchKey(fen);
  if (finished.has(key)) {
    stop();
    onLines(finished.get(key));
    return;
  }
  onUpdate = onLines;
  // The position being searched isn't searched again; what was found is reported at once. (A
  // search not cut short has no position waiting after it: asking for another one stops it.)
  if (searching && !cutShort && key === searchKey(searchedFen)) {
    report();
    return;
  }
  found = [];
  pendingFen = fen;
  // Out of sight, the position waits for the app to be back. (A search still running then is
  // already being stopped: see the visibilitychange listener.)
  if (document.hidden) return;
  if (!worker) start();
  // A running search is stopped first; its `bestmove` then starts the pending one.
  if (searching) stopSearch();
  else search();
}

// Stops searching, keeping the engine ready for the next position.
export function stop() {
  onUpdate = null;
  pendingFen = null;
  if (searching) stopSearch();
}

// Ends the engine and frees its memory. The next analyse() starts a new one, with the settings of
// that moment.
export function quit() {
  currentSettings = null;
  clearTimeout(readyTimer);
  worker?.terminate();
  worker = null;
  searching = false;
  finished.clear();
  onUpdate = null;
  pendingFen = null;
}

// A search stops while the app is out of sight, and its position is searched again when the app is
// back. One already being stopped, by stop() or for another position, is left to end.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && searching && !cutShort) {
    pendingFen = searchedFen;
    stopSearch();
  } else if (!document.hidden && pendingFen) {
    analyse(pendingFen, onUpdate);
  }
});

function start() {
  const { lines, memory } = settings();
  worker = new Worker('vendor/stockfish/stockfish.js');
  worker.onmessage = event => receive(String(event.data));
  worker.onerror = fail; // its script didn't load, or Stockfish crashed
  readyTimer = setTimeout(fail, READY_TIMEOUT_MS);
  worker.postMessage('uci');
  worker.postMessage(`setoption name Hash value ${memory}`);
  worker.postMessage(`setoption name MultiPV value ${lines}`);
  worker.postMessage('isready');
}

// A failed worker is ended; the next analyse() starts a new one.
function fail() {
  const callback = onUpdate;
  quit();
  callback?.(null);
}

function search() {
  if (!pendingFen || document.hidden) return;
  searchedFen = pendingFen;
  pendingFen = null;
  cutShort = false;
  searching = true;
  worker.postMessage(`position fen ${searchedFen}`);
  worker.postMessage(`go depth ${settings().depth}`);
}

// Reads a line of Stockfish's output (the UCI protocol). A search ends with `bestmove`. Its
// progress comes as `info` lines, of which only those with a score and a principal variation
// (` pv `) are used, unless the score is only a lower or upper bound, to be searched again. Other
// `info` lines report the move being searched, or a position without moves ("score mate 0").
// Lines that arrive once another position is pending, or the search is stopped as the app goes out
// of sight, are left out.
function receive(line) {
  if (line === 'readyok') {
    clearTimeout(readyTimer);
    return;
  }
  if (line.startsWith('bestmove')) {
    searching = false;
    if (!cutShort) finished.set(searchKey(searchedFen), found);
    search();
    return;
  }
  const score = line.match(/^info .* score (cp|mate) (-?\d+)/);
  if (pendingFen || !score || !line.includes(' pv ') || / (lower|upper)bound/.test(line)) return;
  // Stockfish scores from the side to move; the app shows scores from White's side.
  const sign = searchedFen.split(' ')[1] === 'w' ? 1 : -1;
  // Stockfish sends a depth's lines in order, the best first, so `found` has no gaps.
  const rank = Number(line.match(/ multipv (\d+)/)[1]);
  found[rank - 1] = {
    depth: Number(line.match(/ depth (\d+)/)[1]),
    [score[1]]: sign * Number(score[2]),
    pv: line.split(' pv ')[1].split(' '),
  };
  queueReport();
}

// Asks Stockfish to end the search, which it does with a `bestmove`.
function stopSearch() {
  cutShort = true;
  worker.postMessage('stop');
}

// Stockfish sends the lines of a depth one after another; reporting once a frame shows them
// together, with one redraw.
function queueReport() {
  if (reportQueued) return;
  reportQueued = true;
  requestAnimationFrame(() => {
    reportQueued = false;
    report();
  });
}

function report() {
  if (found.length) onUpdate?.(found);
}
