// library.js: the list of openings, and adding, renaming and deleting them.
import { describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderLibrary } from '../../web/js/library.js';
import * as store from '../../web/js/store.js';
import { button, showPage } from './helpers/pages.js';
import { failWrites, limitStorage, storageUsed } from './helpers/storage.js';

const ITALIAN_PGN = '1. e4 e5 2. Nf3 Nc6 3. Bc4 (3. Bb5 a6) *';
const SUMMARY = { lineCount: 1, illegalMoveCount: 0, skippedGameCount: 0 };

const showLibrary = () => showPage('library', renderLibrary);
const cards = () => [...document.querySelectorAll('.card .open')].map(card => card.innerText);
const nameField = () => page.getByRole('textbox', { name: 'Name' });
const pgnField = () => page.getByPlaceholder('…or paste PGN here');
const dialog = () => page.getByRole('dialog');

describe('the list', () => {
  test('shows each opening as added, with its colour, its lines and what its PGN left out', () => {
    store.addOpening(
      { name: 'Sicilian', colour: 'black', lineCount: 1, illegalMoveCount: 2, skippedGameCount: 1 },
      '1. e4 c5 *',
    );
    store.addOpening({ name: 'Italian', colour: 'white', ...SUMMARY, lineCount: 2 }, ITALIAN_PGN);

    showLibrary();

    expect(cards()).toEqual([
      'Sicilian\nBlack · 1 line\n2 illegal moves · 1 game left out',
      'Italian\nWhite · 2 lines',
    ]);
    const dots = [...document.querySelectorAll('.card .dot')].map(dot => dot.classList[1]);
    expect(dots).toEqual(['black', 'white']);
  });

  test('says when there are no openings yet', async () => {
    showLibrary();

    await expect.element(page.getByText('No openings yet. Add one from a PGN file.')).toBeVisible();
  });

  test('opens an opening when its card is tapped', async () => {
    store.addOpening({ name: 'Italian', colour: 'white', ...SUMMARY }, ITALIAN_PGN);
    showLibrary();

    await page.getByText('Italian').click();

    expect(location.hash).toBe(`#/opening/${store.openings()[0].id}`);
  });
});

describe('adding an opening', () => {
  // A PGN file as the file picker gives it.
  const pgnFile = (name, content = ITALIAN_PGN) => new File([content], name);
  const choose = file => userEvent.upload(document.querySelector('input[type=file]'), file);

  test('focuses the file button when the dialog opens, so that no keyboard comes up', async () => {
    showLibrary();

    await button('Add opening').click();

    await expect.element(button('Choose PGN file')).toHaveFocus();
  });

  test('adds pasted PGN under the name given, as White unless Black is chosen', async () => {
    showLibrary();

    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await nameField().fill('  Italian  ');
    await page.getByRole('radio', { name: 'Black' }).click();
    await button('Add').click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(store.openings()).toEqual([
      { id: expect.any(String), name: 'Italian', colour: 'black', ...SUMMARY, lineCount: 2 },
    ]);
    expect(store.pgn(store.openings()[0].id)).toBe(ITALIAN_PGN);
    expect(cards()).toEqual(['Italian\nBlack · 2 lines']);
  });

  test('adds a file chosen in the file picker, named after the file', async () => {
    showLibrary();
    await button('Add opening').click();
    const fileInput = document.querySelector('input[type=file]');
    let pickerOpened = false;
    fileInput.addEventListener('click', () => (pickerOpened = true));

    await button('Choose PGN file').click();
    expect(pickerOpened).toBe(true);
    await choose(pgnFile('Italian.repertoire.pgn'));
    await expect.element(nameField()).toHaveValue('Italian.repertoire');
    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    await button('Add').click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(store.openings()).toEqual([
      {
        id: expect.any(String),
        name: 'Italian.repertoire',
        colour: 'white',
        ...SUMMARY,
        lineCount: 2,
      },
    ]);
  });

  test('keeps a typed name when a file is chosen, but not an earlier file’s name', async () => {
    showLibrary();

    await button('Add opening').click();
    await choose(pgnFile('Italian.pgn'));
    await expect.element(nameField()).toHaveValue('Italian');
    await choose(pgnFile('Sicilian.pgn', '1. e4 c5 *'));
    await expect.element(nameField()).toHaveValue('Sicilian');
    await nameField().fill('My Sicilian');
    await choose(pgnFile('Najdorf.pgn', '1. e4 c5 2. Nf3 d6 *'));
    await expect.element(pgnField()).toHaveValue('1. e4 c5 2. Nf3 d6 *');

    await expect.element(nameField()).toHaveValue('My Sicilian');
  });

  test('refuses a file that is not text, such as a photo picked by mistake', async () => {
    showLibrary();
    await button('Add opening').click();
    // A photo's bytes: a JPEG's first bytes, NUL bytes, and words that happen to read as moves.
    const photo = new File(
      [new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]), ' 1. e4 e5 2. Nf3 ', new Uint8Array(3)],
      'PXL_20241102_181512.jpg',
    );

    await choose(photo);

    await expect.element(page.getByText('This file is not a PGN.')).toBeVisible();
    await expect.element(pgnField()).toHaveValue('');
    await expect.element(nameField()).toHaveValue('');
  });

  test('changes nothing when the file picker is closed without a file', async () => {
    showLibrary();
    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await nameField().fill('Italian');

    await choose([]);

    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    await expect.element(nameField()).toHaveValue('Italian');
    expect(document.querySelector('dialog .error').textContent).toBe('');
  });

  test('says so when the chosen file can’t be read, as a cloud file offline', async () => {
    showLibrary();
    await button('Add opening').click();
    vi.spyOn(Blob.prototype, 'arrayBuffer').mockRejectedValue(
      new DOMException('The file could not be read.', 'NotReadableError'),
    );

    await choose(pgnFile('Offline.pgn'));

    await expect.element(page.getByText('Could not read this file.')).toBeVisible();
    await expect.element(nameField()).toHaveValue('');
  });

  // The PGN `1. Nf3 {Réti} d5 *` as the bytes of a file saved in each text encoding.
  const RETI = '1. Nf3 {Réti} d5 *';
  const codes = [...RETI].map(char => char.charCodeAt(0));
  test.each([
    ['UTF-8', new TextEncoder().encode(RETI)],
    ['UTF-8 with a byte order mark', [0xef, 0xbb, 0xbf, ...new TextEncoder().encode(RETI)]],
    ['UTF-16, little-endian', [0xff, 0xfe, ...codes.flatMap(code => [code & 0xff, code >> 8])]],
    ['UTF-16, big-endian', [0xfe, 0xff, ...codes.flatMap(code => [code >> 8, code & 0xff])]],
    ['Windows-1252', codes], // é is 0xE9, a byte that can't stand alone in UTF-8
  ])('reads a file saved in %s', async (_, bytes) => {
    showLibrary();

    await button('Add opening').click();
    await choose(pgnFile('Reti.pgn', new Uint8Array(bytes)));

    await expect.element(pgnField()).toHaveValue(RETI);
  });

  test('notes what the PGN leaves out when typing pauses, never splitting a move', async () => {
    showLibrary();
    await button('Add opening').click();
    const note = () => document.querySelector('dialog .warning').textContent;
    // Vitest moves fake timers on while a user action runs; typing as an input event doesn't.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const type = text => {
      const field = pgnField().element();
      field.value = text;
      field.dispatchEvent(new Event('input'));
    };

    type('1. e4 e5 2. Ke3');
    vi.advanceTimersByTime(200);
    type('1. e4 e5 2. Ke3 *'); // typing again starts the pause again
    vi.advanceTimersByTime(299);
    expect(note()).toBe('');
    vi.advanceTimersByTime(1);
    expect(note()).toBe('1 illegal move: 2.\u00a0Ke3. Lines through it stop before it.');

    // Eight first moves that are illegal, each in a game of its own.
    const illegal = ['Ke2', 'Ke3', 'Qd3', 'Rh3', 'Bb5', 'O-O-O', 'Kd1', 'Nd2'];
    const endgame = '[SetUp "1"]\n[FEN "8/8/8/4k3/8/8/8/4K3 w - - 0 1"]\n\n1. Kd1 *';
    const games = illegal.map(move => `1. ${move} *`);
    type([...games, endgame, endgame].join('\n\n'));
    vi.advanceTimersByTime(300);
    expect(note()).toBe(
      '8 illegal moves: 1.\u00a0Ke2, 1.\u00a0Ke3, 1.\u00a0Qd3, 1.\u00a0Rh3, ' +
        '1.\u00a0Bb5 and 3 more. Lines through them stop before them. ' +
        '2 games start from another position and are left out.',
    );

    type(`1. e4 *\n\n${endgame}`);
    vi.advanceTimersByTime(300);
    expect(note()).toBe('1 game starts from another position and is left out.');

    type('1. O-O-O *');
    vi.advanceTimersByTime(300);
    expect(note()).toContain('1.\u00a0O\u2011O\u2011O');

    type('');
    vi.advanceTimersByTime(300);
    expect(note()).toBe('');
  });

  test('refuses PGN with no moves from the start position until the PGN changes', async () => {
    showLibrary();
    const message =
      'No moves found. Choose a PGN file or paste PGN that starts from the initial position.';

    await button('Add opening').click();
    await pgnField().fill('These are my notes on the Italian.');
    await nameField().fill('Italian');
    await button('Add').click();
    await expect.element(page.getByText(message)).toBeVisible();
    expect(store.openings()).toEqual([]);

    await pgnField().fill(ITALIAN_PGN);
    await expect.element(page.getByText(message)).not.toBeInTheDocument();
  });

  test('saves nothing and keeps the dialog open when storage is full, saying so', async () => {
    showLibrary();
    limitStorage(storageUsed());

    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await nameField().fill('Italian');
    await button('Add').click();

    await expect
      .element(page.getByText('There is not enough storage space left for this PGN.'))
      .toBeVisible();
    await expect.element(dialog()).toBeVisible();
    expect(store.openings()).toEqual([]);
  });

  test('shows any other error that stops the opening being saved', async () => {
    showLibrary();
    failWrites('pgn:', new Error('The disk is broken.'));

    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await nameField().fill('Italian');
    await button('Add').click();

    await expect.element(page.getByText('Could not save: The disk is broken.')).toBeVisible();
  });

  test('adds nothing when cancelled', async () => {
    showLibrary();

    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await nameField().fill('Italian');
    await button('Cancel').click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(store.openings()).toEqual([]);
  });

  test('opens a file chosen during an Android restart, while the library is shown', async () => {
    showLibrary();

    expect(window.appOpenFile(btoa(ITALIAN_PGN), 'Italian.pgn')).toBe(true); // the page has it
    await expect.element(nameField()).toHaveValue('Italian');
    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
  });

  test('opens a file chosen during an Android restart in place of an open dialog', async () => {
    showLibrary();
    await button('Add opening').click(); // opened again while the file was being read

    window.appOpenFile(btoa(ITALIAN_PGN), 'Italian.pgn');

    expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
    await expect.element(nameField()).toHaveValue('Italian');
  });

  test('says so when a file chosen during an Android restart could not be read', async () => {
    showLibrary();

    window.appOpenFile(null, 'Huge.pgn');

    await expect.element(page.getByText('Could not read this file.')).toBeVisible();
    await expect.element(pgnField()).toHaveValue('');
  });

  test('refuses to add an opening whose name was left empty', async () => {
    showLibrary();

    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await button('Add').click();

    await expect.element(dialog()).toBeVisible();
    expect(nameField().element().validationMessage).toBe('Enter a name.');
    expect(store.openings()).toEqual([]);
  });

  test('scrolls the list to show a new opening below the others', async () => {
    for (let i = 1; i <= 12; i++)
      store.addOpening({ name: `Opening ${i}`, colour: 'white', ...SUMMARY }, ITALIAN_PGN);
    showLibrary();

    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await nameField().fill('Italian');
    await button('Add').click();

    const list = document.querySelector('.scroll').getBoundingClientRect();
    const card = [...document.querySelectorAll('.card')].at(-1).getBoundingClientRect();
    expect(card.top >= list.top && card.bottom <= list.bottom).toBe(true);
  });
});

describe('renaming and deleting', () => {
  const ITALIAN = { name: 'Italian', colour: 'white', ...SUMMARY };

  test('renames an opening, with its old name selected so that typing replaces it', async () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    showLibrary();

    await button('Rename').click();
    await userEvent.keyboard('  Giuoco Piano ');
    await button('Save').click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(store.openings()[0].name).toBe('Giuoco Piano');
    expect(cards()).toEqual(['Giuoco Piano\nWhite · 1 line']);
  });

  test.each([
    ['Add opening', 'Add', () => pgnField().fill(ITALIAN_PGN)],
    ['Rename', 'Save', () => {}],
  ])('the %s dialog refuses a blank name', async (opener, save, fillTheRest) => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    showLibrary();

    await button(opener).click();
    await fillTheRest();
    await nameField().fill('   ');
    await button(save).click();

    await expect.element(dialog()).toBeVisible();
    expect(nameField().element().validationMessage).toBe('Enter a name.');
    expect(store.openings()).toEqual([{ id: expect.any(String), ...ITALIAN }]);
  });

  test('keeps the old name when storage is too full for the new one, saying so', async () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    showLibrary();
    limitStorage(storageUsed());

    await button('Rename').click();
    await nameField().fill('The Italian Game, with 3... Bc5');
    await button('Save').click();

    await expect
      .element(page.getByText('There is not enough storage space left to save this.'))
      .toBeVisible();
    expect(store.openings()[0].name).toBe('Italian');
  });

  test('deletes an opening once the user confirms', async () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    showLibrary();

    await button('Delete').click();
    const question = page.getByText('Delete “Italian”? This can’t be undone.');
    await expect.element(question).toBeVisible();
    await dialog().getByRole('button', { name: 'Delete' }).click();

    await expect.element(page.getByText('No openings yet. Add one from a PGN file.')).toBeVisible();
    expect(store.openings()).toEqual([]);
  });

  test('wraps a long name without spaces in the question before deleting', async () => {
    const name = 'lichess_study_repertoire_by_somebody_2024.01.01';
    store.addOpening({ ...ITALIAN, name }, ITALIAN_PGN);
    showLibrary();

    await button('Delete').click();

    const question = document.querySelector('dialog p');
    expect(question.textContent).toContain(name);
    expect(question.scrollWidth).toBeLessThanOrEqual(question.clientWidth);
    const box = document.querySelector('dialog');
    expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth);
  });

  test('keeps the old name when renaming is cancelled', async () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    showLibrary();

    await button('Rename').click();
    await nameField().fill('Giuoco Piano');
    await button('Cancel').click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(store.openings()[0].name).toBe('Italian');
  });

  test('keeps an opening when the user cancels its deletion', async () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    showLibrary();

    await button('Delete').click();
    await button('Cancel').click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(store.openings()).toHaveLength(1);
    expect(cards()).toEqual(['Italian\nWhite · 1 line']);
  });
});
