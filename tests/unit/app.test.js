// app.js: which page the address shows, the Android back button, and what a page frees when it is
// left. The app starts once, as it does in the WebView, rendering into #app.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import * as store from '../../web/js/store.js';
import { openPage } from '../../web/js/ui.js';
import { playMove } from './helpers/board.js';
import { watchListeners } from './helpers/listeners.js';
import { freshCopy } from './helpers/modules.js';
import { button, openingOf, secondTap, showPage, tap } from './helpers/pages.js';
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
// Switches Stockfish on, unless opening.js remembers it on from another test.
async function switchStockfishOn() {
  const stockfishSwitch = page.getByRole('checkbox', { name: 'Stockfish' });
  if (!stockfishSwitch.element().checked) await stockfishSwitch.click();
  await expect.element(stockfishSwitch).toBeChecked();
}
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

  go('#/');
  expect(shownPage()).toBe('library');
  expect(heading()).toBe('♞Openings');
});

test("replaces an address that names no page and opening with the library's", async () => {
  const id = addItalian();
  history.pushState(null, '', '#/'); // so that the history has no entries after this one
  const entries = history.length;
  // A deleted opening, no such page, a name that every JavaScript object has, a page's name in
  // other letters, no page name, and an opening's address with more after it.
  for (const address of [
    '#/opening/deleted',
    '#/settings',
    `#/constructor/${id}`,
    `#/OPENING/${id}`,
    '#x',
    `#/opening/${id}/extra`,
  ]) {
    go(address);
    // The address is replaced at once and the change announced later, which the test waits for,
    // so that the next address isn't replaced too.
    await new Promise(resolve => addEventListener('hashchange', resolve, { once: true }));

    expect(location.hash).toBe('#/');
    expect(shownPage()).toBe('library');
    expect(history.length).toBe(entries); // Back doesn't lead to the dead address
  }
});

test('lays the app out in Inter, from the vendored font file', async () => {
  const [inter] = await document.fonts.load('16px "Inter Variable"');

  expect(inter.status).toBe('loaded');
  expect(getComputedStyle(document.body).fontFamily).toMatch(/^"Inter Variable"/);
});

test("reads an opening's PGN once for its opening and drill pages", () => {
  const first = addItalian();
  const second = addItalian();
  const getItem = vi.spyOn(Storage.prototype, 'getItem');
  const pgnReads = () => getItem.mock.calls.filter(([key]) => key.startsWith('pgn:')).length;

  go(`#/opening/${first}`);
  go(`#/drill/${first}`);
  go(`#/opening/${first}`);
  expect(pgnReads()).toBe(1);

  go(`#/opening/${second}`);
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
  await switchStockfishOn();
  go(`#/drill/${id}`);
  go('#/');

  expect(listenersOn()).toEqual([]);
  expect(stockfish.worker.terminated).toBe(true);
});

// The second tap lands on the page the first one opened, there on the controls under the card.
test('ignores the second tap of a double tap on the page that its first tap opened', async () => {
  addItalian();
  go('#/');
  await userEvent.click(page.getByText('Italian').last());
  expect(shownPage()).toBe('opening');

  secondTap(button('Next move').element());

  expect(app.querySelector('.moves .active')).toBeNull(); // still at the start
});

// Back's page shows once its navigation is done, which the second tap can come before.
test('ignores the second tap of a double tap on Back, before the page before shows', async () => {
  const id = addItalian();
  openPage('opening', id);
  openPage('drill', id);

  tap(button('Back').element());
  secondTap(button('Back').element()); // still the drill's

  await expect.poll(shownPage).toBe('opening');
  await new Promise(resolve => setTimeout(resolve, 100)); // a second step back would be done by now
  expect(shownPage()).toBe('opening');
});

test('closes a dialog the page left open when the address changes', async () => {
  const id = addItalian();
  go(`#/opening/${id}`);
  await button('Stockfish settings').click();

  go('#/'); // as a desktop browser's Back does, with no back button to close the dialog first

  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
});

// When Android restarts the app on the library, session storage is gone and opening.js starts
// again from the library's history entry (opening.js, remembered).
test('reopens an opening where it was left after a restart on the library', async () => {
  const id = addItalian();
  go(`#/opening/${id}`);
  await button('Next move').click();
  go('#/');

  sessionStorage.clear();
  const { renderOpening } = await freshCopy('opening.js');
  const [opening, tree] = openingOf(ITALIAN_PGN);
  const { root } = showPage('opening', renderOpening, { ...opening, id }, tree);

  expect(root.querySelector('.moves .active').textContent).toBe('1.e4');
});

test('opens the library for a file chosen during an Android restart, from an opening', async () => {
  go(`#/opening/${addItalian()}`); // opened while the file was being read

  expect(window.appOpenFile(btoa(ITALIAN_PGN), 'Italian.pgn')).toBe(true);

  expect(shownPage()).toBe('library');
  expect(location.hash).toBe('#/');
  await expect.element(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Italian');
});

test('the back button closes a dialog, goes back a page, and leaves the app last', async () => {
  const id = addItalian();
  go('#/'); // the library, listing it
  await page.getByText('Italian').click();
  expect(shownPage()).toBe('opening');
  await switchStockfishOn(); // Back works the same with it on

  await button('Stockfish settings').click();
  expect(window.appBack()).toBe(true);
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  expect(shownPage()).toBe('opening');

  openPage('drill', id);
  expect(window.appBack()).toBe(true);
  await expect.poll(shownPage).toBe('opening');
  expect(window.appBack()).toBe(true);
  await expect.poll(shownPage).toBe('library');

  expect(window.appBack()).toBe(false);
});

test("the header's Back goes to a page's parent, even on a page opened by address", async () => {
  const id = addItalian();
  history.pushState(null, '', '#/'); // an entry before the drill's, which Back mustn't go to
  go(`#/drill/${id}`);

  await button('Back').click();

  await expect.poll(shownPage).toBe('opening');
});

test.each(['opening', 'drill'])(
  'gives each button a 48px touch target, and the board the width of a phone: %s page',
  async name => {
    const id = addItalian();
    go(`#/${name}/${id}`);
    if (name === 'opening')
      await switchStockfishOn(); // its eval bar leaves the board less room
    else await playMove(app.querySelector('.board'), 'd2', 'd4'); // wrong: "Show move" shows

    expectTouchTargetsAndBoardWidth();
  },
);

function expectTouchTargetsAndBoardWidth() {
  for (const el of app.querySelectorAll('button:not([hidden])')) {
    const { width, height } = el.getBoundingClientRect();
    expect(Math.min(width, height), el.textContent || el.ariaLabel).toBeGreaterThanOrEqual(48);
  }
  expect(app.querySelector('.board').getBoundingClientRect().width).toBe(innerWidth);
}
