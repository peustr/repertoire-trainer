// Stockfish (lite, single-threaded WASM) in a Web Worker, reporting its top 3 lines.
const DEPTH = 22;
let worker = null;
let searching = false; // a `go` was sent and its `bestmove` has not arrived yet
let next = null; // the position to search once the engine is free
let current = null;
let lines = [];
let listener = null;
let resume = null; // the position whose search stopped when the app went out of sight

// Calls onUpdate(lines) as the search deepens; each line is { depth, cp | mate (White's view), pv }.
export function analyse(fen, onUpdate) {
  if (!worker) start();
  listener = onUpdate;
  next = fen;
  if (searching) worker.postMessage('stop');
  else search();
}

export function stop() {
  listener = null;
  next = null;
  resume = null;
  if (searching) worker.postMessage('stop');
}

// A search stops while the app is out of sight, and starts again when it is back.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && searching) {
    resume = next || current;
    next = null;
    worker.postMessage('stop');
  } else if (!document.hidden && resume) {
    const fen = resume;
    resume = null;
    analyse(fen, listener);
  }
});

function start() {
  worker = new Worker('vendor/stockfish/stockfish-19-lite-single.js');
  worker.onmessage = e => receive(String(e.data));
  // A worker that fails is dropped, so the next position starts a new one.
  worker.onerror = () => {
    worker.terminate();
    worker = null;
    searching = false;
    listener?.(null);
  };
  for (const cmd of ['uci', 'setoption name MultiPV value 3', 'isready']) worker.postMessage(cmd);
}

function search() {
  if (!next) return;
  current = next;
  next = null;
  lines = [];
  searching = true;
  worker.postMessage('position fen ' + current);
  worker.postMessage('go depth ' + DEPTH);
}

function receive(line) {
  if (line.startsWith('bestmove')) {
    searching = false;
    search();
    return;
  }
  if (next || !line.startsWith('info') || !line.includes(' pv ') || / (lower|upper)bound/.test(line)) return;
  const score = line.match(/ score (cp|mate) (-?\d+)/);
  if (!score) return;
  const sign = current.split(' ')[1] === 'w' ? 1 : -1;
  const index = Number(line.match(/ multipv (\d+)/)?.[1] || 1) - 1;
  lines[index] = {
    depth: Number(line.match(/ depth (\d+)/)[1]),
    [score[1]]: sign * Number(score[2]),
    pv: line.split(' pv ')[1].split(' '),
  };
  listener?.(lines.filter(Boolean));
}
