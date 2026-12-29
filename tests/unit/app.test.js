// app.js: which page the address shows, the Android back button, and what a page frees when it is
// left. The app starts once, as it does in the WebView, rendering into #app.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderOpening } from '../../web/js/opening.js';
import * as store from '../../web/js/store.js';
import { openPage } from '../../web/js/ui.js';
import { playMove } from './helpers/board.js';
import { nextFrame } from './helpers/frame.js';
import { countResizes, watchListeners } from './helpers/listeners.js';
import { freshCopy } from './helpers/modules.js';
import { failWrites } from './helpers/storage.js';
import { button, openingOf, secondTap, setWindowSize, showPage, tap } from './helpers/pages.js';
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

// Adds an opening in the library's Add dialog, as the user does, returning its id.
async function addInDialog(name, pgn) {
  await button('Add opening').click();
  await page.getByPlaceholder('…or paste PGN here').fill(pgn);
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await button('Add').click();
  return store.openings().at(-1).id;
}

// The times an opening's PGN is read from storage, from now on.
function countPgnReads() {
  const getItem = vi.spyOn(Storage.prototype, 'getItem');
  return () => getItem.mock.calls.filter(([key]) => key.startsWith('pgn:')).length;
}

const heading = () => app.querySelector('h1').textContent;
async function switchStockfishOn() {
  const stockfishSwitch = page.getByRole('checkbox', { name: 'Stockfish' });
  await stockfishSwitch.click();
  await expect.element(stockfishSwitch).toBeChecked();
}
const shownPage = () => app.classList[0]; // app.js names the page in #app's first class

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
  const pgnReads = countPgnReads();

  go(`#/opening/${first}`);
  go(`#/drill/${first}`);
  go(`#/opening/${first}`);
  expect(pgnReads()).toBe(1);

  go(`#/opening/${second}`);
  expect(pgnReads()).toBe(2);
});

// The Add dialog reads the PGN as it adds the opening.
test('shows an opening just added, and its drill, without reading its PGN again', async () => {
  go('#/');
  const id = await addInDialog('Italian', ITALIAN_PGN);
  const pgnReads = countPgnReads();

  go(`#/opening/${id}`);
  go(`#/drill/${id}`);

  expect(heading()).toBe('Line 1 of 2');
  expect(pgnReads()).toBe(0);
});

test('reads an opening shown before anew once another is added', async () => {
  const italian = addItalian();
  go(`#/opening/${italian}`);
  go('#/');
  const gambit = await addInDialog('Queen’s Gambit', '1. d4 d5 2. c4 *');
  const pgnReads = countPgnReads();

  go(`#/opening/${gambit}`);
  expect(pgnReads()).toBe(0);
  go(`#/opening/${italian}`);

  expect(app.querySelector('.moves').textContent).toBe('1.e4e52.Nf3Nc63.Bc43.Bb5');
  expect(pgnReads()).toBe(1);
});

test('keeps the move tree it has when adding an opening fails', async () => {
  const italian = addItalian();
  go(`#/opening/${italian}`);
  go('#/');
  failWrites('pgn:', new DOMException('The quota has been exceeded.', 'QuotaExceededError'));
  await addInDialog('Queen’s Gambit', '1. d4 d5 2. c4 *');
  await button('Cancel').click();
  const pgnReads = countPgnReads();

  go(`#/opening/${italian}`);

  expect(store.openings()).toHaveLength(1);
  expect(pgnReads()).toBe(0);
});

test('removes the listeners a page added, and ends Stockfish, when the page is left', async () => {
  const id = addItalian();
  const listenersOn = watchListeners([
    [window, 'window'],
    [document, 'document'],
    [document.body, 'body'],
    [document.fonts, 'fonts'],
  ]);
  const resizes = countResizes();

  go(`#/opening/${id}`);
  expect(listenersOn()).not.toEqual([]); // the board's, which follow drags and resizes
  await switchStockfishOn();
  await nextFrame();
  await nextFrame(); // the page's resize observers have been told its sizes
  expect(resizes.notified).not.toBe(0);
  go(`#/drill/${id}`);
  go('#/');
  resizes.notified = 0;
  await nextFrame();
  await nextFrame(); // a resize observer still observing is told of the elements that went

  expect(listenersOn()).toEqual([]);
  expect(resizes.notified).toBe(0);
  expect(stockfish.worker.terminated).toBe(true);
});

// In a window too short for a page, which then scrolls, as in split screen.
test('shows a new page from its top, wherever the last one was scrolled to', async () => {
  const id = addItalian();
  await setWindowSize(320, 309);
  go(`#/opening/${id}`);
  await nextFrame();
  app.scrollTop = app.scrollHeight;
  expect(app.scrollTop).toBeGreaterThan(0);

  go(`#/drill/${id}`);
  await nextFrame();

  expect(app.scrollTop).toBe(0);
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

// After Android restarts the app, the page loads anew in the history entry it was in, as it was.
test('opens the Add dialog again as it was, on a page loaded anew by a restart', async () => {
  await button('Add opening').click();
  await page.getByPlaceholder('…or paste PGN here').fill(ITALIAN_PGN);
  await new Promise(resolve => setTimeout(resolve, 200)); // the dialog keeps what it has
  const entry = history.state;
  await button('Cancel').click(); // which the modules of a page loaded anew don't know of

  history.replaceState(entry, '');
  await freshCopy('app.js');

  await expect.element(page.getByPlaceholder('…or paste PGN here')).toHaveValue(ITALIAN_PGN);
});

// A desktop browser's Back and Forward, or an address typed, leave the library with the Add dialog
// open, which closes it (route()), and can come back to the library's history entry.
test('leaves closed and empty an Add dialog that was open when the library was left', async () => {
  const id = addItalian();
  await button('Add opening').click();
  await page.getByPlaceholder('…or paste PGN here').fill(ITALIAN_PGN);
  await new Promise(resolve => setTimeout(resolve, 200)); // the dialog keeps what it has

  history.pushState(null, '', `#/opening/${id}`);
  dispatchEvent(new HashChangeEvent('hashchange'));
  await nextFrame(); // the dialog's close event
  history.back();

  await expect.poll(shownPage).toBe('library');
  expect(document.querySelector('dialog')).toBe(null);
  await button('Add opening').click();
  await expect.element(page.getByPlaceholder('…or paste PGN here')).toHaveValue('');
});

test('shows an opening added with the id of a deleted one, from its own start', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 28)); // ids are the time of adding
  go('#/');
  const id = await addInDialog('Italian', ITALIAN_PGN);
  go(`#/opening/${id}`);
  await button('Next move').click(); // which the session remembers
  go('#/');
  await button('Delete').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  store.addOpening({ name: 'Queen’s Gambit', colour: 'white', ...SUMMARY }, '1. d4 d5 2. c4 *');
  expect(store.openings().at(-1).id).toBe(id);

  go(`#/opening/${id}`);

  expect(heading()).toBe('Queen’s Gambit');
  expect(app.querySelector('.moves').textContent).toBe('1.d4d52.c4');
  expect(app.querySelector('.moves .active')).toBeNull();
});

// When Android restarts the app on the library, session storage is gone and what was remembered
// comes from the library's history entry (session.js).
test('reopens an opening where it was left after a restart on the library', async () => {
  const id = addItalian();
  go(`#/opening/${id}`);
  await button('Next move').click();
  go('#/');

  sessionStorage.clear();
  const [opening, tree] = openingOf(ITALIAN_PGN);
  const { root } = showPage('opening', renderOpening, { ...opening, id }, tree);

  expect(root.querySelector('.moves .active').textContent).toBe('1.e4');
});

test('opens the library for a file chosen during an Android restart, from an opening', async () => {
  go(`#/opening/${addItalian()}`); // opened just before the activity tells of the file

  window.appFileComing();

  expect(shownPage()).toBe('library');
  expect(location.hash).toBe('#/');
  expect(window.appOpenFile({ name: 'Italian.pgn', base64: btoa(ITALIAN_PGN) })).toBe(true);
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
