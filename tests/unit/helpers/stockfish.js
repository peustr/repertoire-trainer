// A stand-in for Stockfish's Web Worker (engine.js): it records the commands the app sends, and a
// test answers with lines of Stockfish's output, in the UCI protocol.
import { onTestFinished, vi } from 'vitest';

export function fakeStockfish() {
  const workers = [];
  class FakeWorker {
    constructor(url) {
      this.url = url;
      this.received = [];
      this.terminated = false;
      workers.push(this);
    }
    postMessage(command) {
      this.received.push(command);
    }
    terminate() {
      this.terminated = true;
    }
  }
  vi.stubGlobal('Worker', FakeWorker);
  return {
    workers,
    // The worker started last.
    get worker() {
      return workers.at(-1);
    },
    // Sends lines of output to the app.
    say(...lines) {
      for (const line of lines) this.worker.onmessage({ data: line });
    },
    // Fails, as a worker does when it can't load or runs out of memory.
    crash() {
      this.worker.onerror(new ErrorEvent('error'));
    },
  };
}

// An `info` line of a search as Stockfish 19 writes it, such as
// info(12, { multipv: 2, cp: 30, pv: 'e2e4 e7e5' }). `bound` makes its score a lower or upper
// bound.
export const info = (depth, { multipv = 1, cp, mate, bound = '', pv }) =>
  `info depth ${depth} seldepth ${depth + 4} multipv ${multipv} ` +
  `score ${mate === undefined ? `cp ${cp}` : `mate ${mate}`}${bound && ` ${bound}`} ` +
  `nodes 52000 nps 400000 hashfull 0 time 130 pv ${pv}`;

// Makes the page look hidden or shown, as when the user leaves the app and comes back.
export function setPageHidden(hidden) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  onTestFinished(() => delete document.hidden);
  document.dispatchEvent(new Event('visibilitychange'));
}
