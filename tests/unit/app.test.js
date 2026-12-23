// app.js: which page the address shows, the Android back button, and what a page frees when it is
// left. The app starts once, as it does in the WebView, rendering into #app.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import * as store from '../../web/js/store.js';
import { openPage } from '../../web/js/ui.js';
import { watchListeners } from './helpers/listeners.js';
import { button } from './helpers/pages.js';
import { fakeStockfish } from './helpers/stockfish.js';

const app = document.createElement('main');
app.id = 'app';
document.body.append(app);
await import('../../web/js/app.js');

const ITALIAN_PGN = '1. e4 e5 2. Nf3 Nc6 3. Bc4 (3. Bb5) *';
const SUMMARY = { lineCount: 2, illegalMoveCount: 0, skippedGameCount: 0 };

// Shows the page at an address, as when the WebView loads it.
function go(hash) {
  history.replaceState(null, '', hash);
  dispatchEvent(new HashChangeEvent('hashchange'));
}

function addItalian() {
  store.addOpening({ name: 'Italian', colour: 'white', ...SUMMARY }, ITALIAN_PGN);
  return store.openings().at(-1).id;
}

const heading = () => app.querySelector('h1').textContent;
const shownPage = () => app.classList[0]; // app.js names the page in #app's first class

// Stockfish stays on from one opening to the next while the app runs, as it may from test to test.
let stockfish;
beforeEach(() => {
  stockfish = fakeStockfish();
  document.body.append(app); // each test ends with the page taken off
  go('#/');
});
// Leaving the last page shown frees it while the test's stand-ins are still in place.
afterEach(() => go('#/'));

test('shows the page in the address: the library, an opening or its drill', () => {
  const id = addItalian();

  go(`#/opening/${id}`);
  expect(shownPage()).toBe('opening');
  expect(heading()).toBe('Italian');

  go(`#/drill/${id}`);
  expect(shownPage()).toBe('drill');
  expect(heading()).toBe('Line 1 of 2');

  go('#/settings');
  expect(shownPage()).toBe('library');
  expect(heading()).toBe('♞Openings');
});

test('goes to the library from the address of a deleted opening', () => {
  go('#/opening/deleted');

  expect(location.hash).toBe('#/');
  expect(shownPage()).toBe('library');
});

test("reads an opening's PGN once for its opening and drill pages", () => {
  const italian = addItalian();
  const sicilian = addItalian();
  const getItem = vi.spyOn(Storage.prototype, 'getItem');
  const pgnReads = () => getItem.mock.calls.filter(([key]) => key.startsWith('pgn:')).length;

  go(`#/opening/${italian}`);
  go(`#/drill/${italian}`);
  go(`#/opening/${italian}`);
  expect(pgnReads()).toBe(1);

  go(`#/opening/${sicilian}`);
  expect(pgnReads()).toBe(2);
});

test('removes the listeners a page added, and ends Stockfish, when the page is left', async () => {
  const id = addItalian();
  const listenersOn = watchListeners([
    [window, 'window'],
    [document, 'document'],
    [document.body, 'body'],
  ]);

  go(`#/opening/${id}`);
  expect(listenersOn()).not.toEqual([]); // the board's, which follow drags and resizes
  await page.getByRole('checkbox', { name: 'Stockfish' }).click();
  go(`#/drill/${id}`);
  go('#/');

  expect(listenersOn()).toEqual([]);
  expect(stockfish.worker.terminated).toBe(true);
});

test('closes a dialog the page left open when the address changes', async () => {
  const id = addItalian();
  go(`#/opening/${id}`);
  await button('Stockfish settings').click();

  go('#/'); // as a desktop browser's Back does, with no back button to close the dialog first

  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
});

test('the back button closes a dialog, goes back a page, and leaves the app last', async () => {
  const id = addItalian();
  go('#/'); // the library, listing it
  await page.getByText('Italian').click();
  expect(shownPage()).toBe('opening');

  await button('Stockfish settings').click();
  expect(window.appBack()).toBe(true);
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  expect(shownPage()).toBe('opening');

  openPage(`drill/${id}`);
  expect(window.appBack()).toBe(true);
  await expect.poll(shownPage).toBe('opening');
  expect(window.appBack()).toBe(true);
  await expect.poll(shownPage).toBe('library');

  expect(window.appBack()).toBe(false);
});
