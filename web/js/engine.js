// Stockfish 19 in a Web Worker: the lite, single-threaded WebAssembly build. The multi-threaded
// builds need SharedArrayBuffer, which Android's WebView doesn't provide, so the engine uses one
// core. The worker starts when a position is first analysed and runs until quit(), which frees its
// memory.
import * as store from './store.js';

// The settings dialog (opening.js) changes these. Depth 20 takes a phone some seconds per position;
// `lines` is how many of the best moves are shown; `memory` is the hash table's size in MB.
export const DEFAULT_SETTINGS = { depth: 20, lines: 3, memory: 32 };
export const settings = () => ({ ...DEFAULT_SETTINGS, ...store.engineSettings() });

let worker = null;
let searching = false; // a `go` was sent and its `bestmove` hasn't arrived yet
let waitingFen = null; // the position to search once the engine is free
let searchedFen = null; // the position of the current (or last) search
let found = []; // the lines the search has found, best first
let onUpdate = null; // the callback of the analyse() call on show
let pausedFen = null; // the position whose search stopped when the app went out of sight
let reportQueued = false;

// Analyses a position, calling onUpdate(lines) as the search deepens. Each line is { depth, cp or
// mate (from White's side), pv (UCI moves) }; onUpdate(null) means Stockfish failed.
export function analyse(fen, callback) {
  if (!worker) start();
  onUpdate = callback;
  waitingFen = fen;
  pausedFen = null;
  found = [];
  // A running search is stopped first; its `bestmove` then starts the waiting one.
  if (searching) worker.postMessage('stop');
  else search();
}

// Stops searching, keeping the engine ready for the next position.
export function stop() {
  onUpdate = null;
  waitingFen = null;
  pausedFen = null;
  if (searching) worker.postMessage('stop');
}

// Ends the engine and frees its memory. The next analyse() starts a new one, with the settings of
// that moment.
export function quit() {
  worker?.terminate();
  worker = null;
  searching = false;
  onUpdate = null;
  waitingFen = null;
  pausedFen = null;
}

// A search stops while the app is out of sight, and goes on when it's back. One that stop() is
// already ending is left to end.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && searching && onUpdate) {
    pausedFen = waitingFen || searchedFen;
    waitingFen = null;
    worker.postMessage('stop');
  } else if (!document.hidden && pausedFen) {
    analyse(pausedFen, onUpdate);
  }
});

function start() {
  const { lines, memory } = settings();
  worker = new Worker('vendor/stockfish/stockfish-19-lite-single.js');
  worker.onmessage = event => receive(String(event.data));
  // A worker that fails (it couldn't load, or ran out of memory) is ended; the next analyse()
  // starts a new one.
  worker.onerror = () => {
    const callback = onUpdate;
    quit();
    callback?.(null);
  };
  worker.postMessage('uci');
  worker.postMessage(`setoption name Hash value ${memory}`);
  worker.postMessage(`setoption name MultiPV value ${lines}`);
  worker.postMessage('isready');
}

function search() {
  if (!waitingFen) return;
  searchedFen = waitingFen;
  waitingFen = null;
  found = [];
  searching = true;
  worker.postMessage(`position fen ${searchedFen}`);
  worker.postMessage(`go depth ${settings().depth}`);
}

// Reads a line of Stockfish's output (the UCI protocol). A search ends with `bestmove`. Its
// progress comes as `info` lines, of which only those with a score and a principal variation
// (` pv `) are used, unless the score is only a lower or upper bound, to be searched again. Other
// `info` lines report the move being searched, or a position without moves ("score mate 0").
// Lines that arrive after a new position was asked for are left out.
function receive(line) {
  if (line.startsWith('bestmove')) {
    searching = false;
    search();
    return;
  }
  const score = line.match(/^info .* score (cp|mate) (-?\d+)/);
  if (waitingFen || !score || !line.includes(' pv ') || / (lower|upper)bound/.test(line)) return;
  // Stockfish scores from the side to move; the app shows scores from White's side.
  const sign = searchedFen.split(' ')[1] === 'w' ? 1 : -1;
  const rank = Number(line.match(/ multipv (\d+)/)[1]);
  found[rank - 1] = {
    depth: Number(line.match(/ depth (\d+)/)[1]),
    [score[1]]: sign * Number(score[2]),
    pv: line.split(' pv ')[1].split(' '),
  };
  queueReport();
}

// Stockfish sends the lines of a depth one after another; reporting once a frame shows them
// together, with one redraw.
function queueReport() {
  if (reportQueued) return;
  reportQueued = true;
  requestAnimationFrame(() => {
    reportQueued = false;
    if (found.length) onUpdate?.(found.filter(Boolean));
  });
}
