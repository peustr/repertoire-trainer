// engine.js: Stockfish in a Web Worker, which the tests replace with a stand-in (fakeStockfish)
// that records the commands it gets and answers with lines of Stockfish's output.
import { beforeEach, describe, expect, onTestFinished, test, vi } from 'vitest';
import * as engine from '../../web/js/engine.js';
import * as store from '../../web/js/store.js';
import { nextFrame } from './helpers/frame.js';
import { fakeStockfish, info, setPageHidden } from './helpers/stockfish.js';
import { AFTER_E4, START } from './helpers/positions.js';

const SEARCH_START = [`position fen ${START}`, 'go depth 20'];
const SEARCH_AFTER_E4 = [`position fen ${AFTER_E4}`, 'go depth 20'];
const READY_TIMEOUT_MS = 10_000;

let stockfish;
let seen; // how many of Stockfish's commands newCommands() has returned
// Each test starts an engine of its own, which quit() ends when the test finishes.
beforeEach(() => {
  stockfish = fakeStockfish();
  seen = 0;
  onTestFinished(() => engine.quit());
});

// The commands Stockfish got since the last call.
function newCommands() {
  const commands = stockfish.workers.flatMap(worker => worker.received);
  const since = commands.slice(seen);
  seen = commands.length;
  return since;
}

// Starts analysing a position, returning the lists of lines the page will be given.
function analyse(fen) {
  const updates = [];
  engine.analyse(fen, found => updates.push(found));
  return updates;
}

describe('starting', () => {
  test('starts the lite single-threaded Stockfish with the default settings, then searches', () => {
    analyse(START);

    expect(stockfish.worker.url).toBe('vendor/stockfish/stockfish.js');
    expect(newCommands()).toEqual([
      'uci',
      'setoption name Hash value 32',
      'setoption name MultiPV value 3',
      'isready',
      ...SEARCH_START,
    ]);
  });

  test('uses the saved settings', () => {
    store.saveEngineSettings({ depth: 14, lines: 5, memory: 128 });

    analyse(START);

    expect(engine.settings()).toEqual({ depth: 14, lines: 5, memory: 128 });
    expect(newCommands()).toEqual(
      expect.arrayContaining([
        'setoption name Hash value 128',
        'setoption name MultiPV value 5',
        'go depth 14',
      ]),
    );
  });

  // A Stockfish whose WebAssembly part fails to load says nothing and raises no error.
  test('ends a Stockfish not ready in time, and starts a new one for the next position', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const updates = analyse(START);

    vi.advanceTimersByTime(READY_TIMEOUT_MS - 1);
    expect(updates).toEqual([]);
    vi.advanceTimersByTime(1);

    expect(updates).toEqual([null]);
    expect(stockfish.worker.terminated).toBe(true);
    analyse(START);
    expect(stockfish.workers).toHaveLength(2);
  });

  test('keeps a Stockfish that says it is ready', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const updates = analyse(START);

    stockfish.say('readyok');
    vi.advanceTimersByTime(10 * READY_TIMEOUT_MS);

    expect(updates).toEqual([]);
    expect(stockfish.worker.terminated).toBe(false);
  });

  test("leaves the next Stockfish to its own wait when one is ended before it's ready", () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    analyse(START);
    engine.quit();
    vi.advanceTimersByTime(READY_TIMEOUT_MS / 2);

    const updates = analyse(START);
    stockfish.say('readyok');
    vi.advanceTimersByTime(READY_TIMEOUT_MS);

    expect(updates).toEqual([]);
    expect(stockfish.worker.terminated).toBe(false);
  });
});

describe('reporting', () => {
  test('reports a frame’s lines together, best first, with depth, score and moves', async () => {
    const updates = analyse(START);

    stockfish.say(
      info(8, { multipv: 1, cp: 31, pv: 'e2e4 e7e5' }),
      info(8, { multipv: 2, cp: 25, pv: 'd2d4' }),
    );
    expect(updates).toEqual([]);
    await nextFrame();

    expect(updates).toEqual([
      [
        { depth: 8, cp: 31, pv: ['e2e4', 'e7e5'] },
        { depth: 8, cp: 25, pv: ['d2d4'] },
      ],
    ]);
  });

  test("gives scores from White's side when Black is to move", async () => {
    const updates = analyse(AFTER_E4);

    stockfish.say(
      info(9, { multipv: 1, cp: -28, pv: 'c7c5' }),
      info(9, { multipv: 2, mate: 4, pv: 'f7f6' }),
    );
    await nextFrame();

    expect(updates.at(-1)).toEqual([
      { depth: 9, cp: 28, pv: ['c7c5'] },
      { depth: 9, mate: -4, pv: ['f7f6'] },
    ]);
  });

  test('leaves out what is not a line with an exact score', async () => {
    const updates = analyse(START);

    stockfish.say(
      'readyok',
      'info string NNUE evaluation using nn-1c0000000000.nnue',
      'info depth 12 currmove e2e4 currmovenumber 1',
      'info depth 0 score mate 0',
      info(12, { cp: 40, bound: 'lowerbound', pv: 'e2e4' }),
      info(12, { cp: 10, bound: 'upperbound', pv: 'e2e4' }),
    );
    await nextFrame();
    expect(updates).toEqual([]);

    stockfish.say(info(12, { cp: 30, pv: 'e2e4' }));
    await nextFrame();
    expect(updates).toEqual([[{ depth: 12, cp: 30, pv: ['e2e4'] }]]);
  });
});

describe('moving on', () => {
  test('stops the search for a new position, and never reports the old one for it', async () => {
    const before = analyse(START);
    stockfish.say(info(5, { cp: 30, pv: 'e2e4' }));
    newCommands();

    const after = analyse(AFTER_E4);
    expect(newCommands()).toEqual(['stop']);
    // Stockfish ends a stopped search a few milliseconds later, so a frame can come in between.
    stockfish.say(info(6, { cp: 35, pv: 'd2d4' }));
    await nextFrame();
    stockfish.say('bestmove d2d4 ponder d7d5');
    expect(newCommands()).toEqual(SEARCH_AFTER_E4);
    await nextFrame();
    expect(before).toEqual([]);
    expect(after).toEqual([]);

    stockfish.say(info(1, { cp: -30, pv: 'e7e5' }));
    await nextFrame();
    expect(after).toEqual([[{ depth: 1, cp: 30, pv: ['e7e5'] }]]);
  });

  test('stop() ends the search, reporting no more, and keeps Stockfish for later', async () => {
    const updates = analyse(START);
    newCommands();

    engine.stop();
    expect(newCommands()).toEqual(['stop']);
    stockfish.say(info(7, { cp: 30, pv: 'e2e4' }), 'bestmove e2e4');
    await nextFrame();
    expect(updates).toEqual([]);

    analyse(AFTER_E4);
    expect(stockfish.workers).toHaveLength(1);
    expect(newCommands()).toEqual(SEARCH_AFTER_E4);
  });

  test('stop() also drops a position that waits for the search before it to end', () => {
    analyse(START);
    analyse(AFTER_E4);
    engine.stop();
    newCommands();

    stockfish.say('bestmove e2e4');

    expect(newCommands()).toEqual([]);
  });

  test('quit() ends Stockfish; the next analysis starts one with the settings then', () => {
    analyse(START);

    engine.quit();
    store.saveEngineSettings({ depth: 14, lines: 1, memory: 256 });
    analyse(START);

    const [first, second] = stockfish.workers;
    expect(first.terminated).toBe(true);
    expect(second.received).toEqual([
      'uci',
      'setoption name Hash value 256',
      'setoption name MultiPV value 1',
      'isready',
      `position fen ${START}`,
      'go depth 14',
    ]);
  });

  test('quit() leaves out the lines that arrived in the frame before it', async () => {
    const updates = analyse(START);
    stockfish.say(info(7, { cp: 30, pv: 'e2e4' }));

    engine.quit();
    await nextFrame();

    expect(updates).toEqual([]);
  });

  test('tells the page when Stockfish fails, and starts a new one for the next position', () => {
    const updates = analyse(START);

    stockfish.crash();
    expect(updates).toEqual([null]);
    expect(stockfish.worker.terminated).toBe(true);

    analyse(START);
    expect(stockfish.workers).toHaveLength(2);
  });
});

describe('the same position again', () => {
  test('reports what was found without searching again, during the search or after it', () => {
    analyse(START);
    stockfish.say(info(10, { cp: 25, pv: 'e2e4' }));
    newCommands();

    const during = analyse(START);
    stockfish.say('bestmove e2e4');
    const after = analyse(START);

    expect(newCommands()).toEqual([]);
    const found = [{ depth: 10, cp: 25, pv: ['e2e4'] }];
    expect(during).toEqual([found]);
    expect(after).toEqual([found]);
  });

  test('takes a transposition as the same position, during its search or after', () => {
    // After 1. e4 e5, and after 1. Nf3 Nf6 2. Ng1 Ng8 3. e4 e5: two moves later.
    const OPEN_GAME = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const OPEN_GAME_LATER = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 4';
    analyse(OPEN_GAME);
    stockfish.say(info(10, { cp: 25, pv: 'g1f3' }));
    newCommands();

    const during = analyse(OPEN_GAME_LATER);
    stockfish.say('bestmove g1f3');
    const after = analyse(OPEN_GAME_LATER);

    expect(newCommands()).toEqual([]);
    const found = [{ depth: 10, cp: 25, pv: ['g1f3'] }];
    expect(during).toEqual([found]);
    expect(after).toEqual([found]);
  });

  test('searches a position again nearer the fifty-move rule, during its search or after', () => {
    // A rook up, which wins; and the same with one move left before the fifty-move rule draws
    // the game, which Stockfish scores 0.
    const ROOK_UP = '7k/8/8/8/8/8/4K3/R7 w - - 0 60';
    const ROOK_UP_DRAWN = '7k/8/8/8/8/8/4K3/R7 w - - 99 60';
    analyse(ROOK_UP);
    stockfish.say(info(10, { cp: 558, pv: 'a1a7' }));
    newCommands();

    const during = analyse(ROOK_UP_DRAWN);
    expect(newCommands()).toEqual(['stop']);
    stockfish.say('bestmove a1a7');
    expect(newCommands()).toEqual([`position fen ${ROOK_UP_DRAWN}`, 'go depth 20']);
    stockfish.say(info(20, { cp: 0, pv: 'a1a7' }), 'bestmove a1a7');
    const after = analyse(ROOK_UP);

    expect(newCommands()).toEqual([`position fen ${ROOK_UP}`, 'go depth 20']);
    expect(during).toEqual([]);
    expect(after).toEqual([]);
  });

  test('shows a position searched to the end at once, after others, without a search', async () => {
    analyse(START);
    stockfish.say(info(20, { cp: 25, pv: 'e2e4' }), 'bestmove e2e4');
    analyse(AFTER_E4);
    newCommands();

    const back = analyse(START);

    expect(newCommands()).toEqual(['stop']);
    expect(back).toEqual([[{ depth: 20, cp: 25, pv: ['e2e4'] }]]);
    stockfish.say(info(4, { cp: -30, pv: 'e7e5' }), 'bestmove e7e5');
    await nextFrame();
    expect(newCommands()).toEqual([]);
    expect(back).toHaveLength(1);
  });

  test('searches a position again once Stockfish has been ended: its settings may change', () => {
    analyse(START);
    stockfish.say(info(20, { cp: 25, pv: 'e2e4' }), 'bestmove e2e4');

    engine.quit();
    analyse(START);

    expect(stockfish.workers).toHaveLength(2);
    expect(stockfish.worker.received.slice(-2)).toEqual(SEARCH_START);
  });

  test('searches it again when asked for while its search is being stopped', async () => {
    analyse(START);
    stockfish.say(info(5, { cp: 30, pv: 'e2e4' }));
    analyse(AFTER_E4); // stops the search of the start position

    const again = analyse(START);
    newCommands();
    stockfish.say('bestmove e2e4');

    expect(newCommands()).toEqual(SEARCH_START);
    expect(again).toEqual([]);
    stockfish.say(info(1, { cp: 20, pv: 'd2d4' }));
    await nextFrame();
    expect(again).toEqual([[{ depth: 1, cp: 20, pv: ['d2d4'] }]]);
  });

  test('searches it again when its last search was stopped before the end', () => {
    analyse(START);
    stockfish.say(info(10, { cp: 25, pv: 'e2e4' }));
    engine.stop();
    stockfish.say('bestmove e2e4');
    newCommands();

    analyse(START);

    expect(newCommands()).toEqual(SEARCH_START);
  });
});

describe('while the app is out of sight', () => {
  test('starts nothing for a position asked for while out of sight, until the app is back', () => {
    setPageHidden(true);
    analyse(START);
    expect(stockfish.workers).toHaveLength(0);

    setPageHidden(false);

    expect(newCommands().slice(-2)).toEqual(SEARCH_START);
  });

  test('ends no more searches once Stockfish is ended while out of sight', () => {
    analyse(START);
    setPageHidden(true);
    engine.quit();
    newCommands();

    setPageHidden(false);

    expect(stockfish.workers).toHaveLength(1);
    expect(newCommands()).toEqual([]);
  });

  test('stops searching, and searches the same position again when the app is back', async () => {
    const updates = analyse(START);
    newCommands();

    setPageHidden(true);
    expect(newCommands()).toEqual(['stop']);
    stockfish.say(info(9, { cp: 25, pv: 'e2e4' }), 'bestmove e2e4'); // as it stops: left out
    await nextFrame();
    expect(newCommands()).toEqual([]);

    setPageHidden(false);
    expect(newCommands()).toEqual(SEARCH_START);
    stockfish.say(info(3, { cp: 20, pv: 'e2e4' }));
    await nextFrame();
    expect(updates).toEqual([[{ depth: 3, cp: 20, pv: ['e2e4'] }]]);
  });

  test('searches a position asked for just before the app was hidden once it is back', () => {
    analyse(START);
    analyse(AFTER_E4);
    setPageHidden(true);
    stockfish.say('bestmove e2e4');
    newCommands();

    setPageHidden(false);

    expect(newCommands()).toEqual(SEARCH_AFTER_E4);
  });

  test('sends nothing when the search had already finished', () => {
    analyse(START);
    stockfish.say('bestmove e2e4');
    newCommands();

    setPageHidden(true);
    setPageHidden(false);

    expect(newCommands()).toEqual([]);
  });

  test('leaves alone a search that stop() was ending as the app went out of sight', () => {
    analyse(START);
    engine.stop();
    newCommands();

    setPageHidden(true);
    stockfish.say('bestmove e2e4');
    setPageHidden(false);

    expect(newCommands()).toEqual([]);
  });
});
