// library.js: the list of openings, and adding, renaming and deleting them.
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { renderLibrary } from '../../web/js/library.js';
import * as store from '../../web/js/store.js';
import { contrast } from './helpers/colours.js';
import { button, doubleText, secondTap, setWindowSize, showPage, tap } from './helpers/pages.js';
import { failWrites, limitStorage, storageUsed } from './helpers/storage.js';

const ITALIAN_PGN = '1. e4 e5 2. Nf3 Nc6 3. Bc4 (3. Bb5 a6) *';

// The PGN reader, which fails while `readingFails.on` is true. No PGN is known that it fails on.
const readingFails = vi.hoisted(() => ({ on: false }));
vi.mock('../../web/js/chess.js', async importOriginal => {
  const chess = await importOriginal();
  const parseRepertoire = text => {
    if (readingFails.on) throw new RangeError('Maximum call stack size exceeded');
    return chess.parseRepertoire(text);
  };
  return { ...chess, parseRepertoire };
});
const SUMMARY = { lineCount: 2, illegalMoveCount: 0, skippedGameCount: 0 };

const showLibrary = () => showPage('library', renderLibrary);
// Adds openings named "Opening 1" to "Opening <count>".
const addOpenings = count => {
  for (let i = 1; i <= count; i++)
    store.addOpening({ name: `Opening ${i}`, colour: 'white', ...SUMMARY }, ITALIAN_PGN);
};
const cards = () => [...document.querySelectorAll('.card .open')].map(card => card.innerText);
const nameField = () => page.getByRole('textbox', { name: 'Name' });
const pgnField = () => page.getByPlaceholder('…or paste PGN here');
const dialog = () => page.getByRole('dialog');

// Gathers the tasks of over 50 ms from now on, during which the page can't respond (but not those
// of the frames around the test's, Vitest's own); the function it returns stops and gives them.
function watchLongTasks() {
  const longTasks = [];
  const observer = new PerformanceObserver(list =>
    longTasks.push(...list.getEntries().filter(task => task.name === 'self')),
  );
  observer.observe({ type: 'longtask' });
  return () => {
    observer.disconnect();
    return longTasks;
  };
}

describe('the list', () => {
  // The openings are saved as store.js documents, as an update finds them.
  test('shows each opening saved, with colour, lines and what its PGN left out', async () => {
    const sicilian = { id: 'a1', name: 'Sicilian', colour: 'black', lineCount: 1 };
    const italian = { id: 'a2', name: 'Italian', colour: 'white', lineCount: 2 };
    localStorage.setItem(
      'openings',
      JSON.stringify([
        { ...sicilian, illegalMoveCount: 2, skippedGameCount: 1 },
        { ...italian, illegalMoveCount: 0, skippedGameCount: 0 },
      ]),
    );

    showLibrary();

    expect(cards()).toEqual([
      'Sicilian\nBlack · 1 line\n2 illegal moves · 1 game left out',
      'Italian\nWhite · 2 lines',
    ]);
    // White's dot has the colour of the text, Black's is dark.
    const [blackDot, whiteDot] = [...document.querySelectorAll('.dot')].map(
      dot => getComputedStyle(dot).backgroundColor,
    );
    expect(whiteDot).toBe(getComputedStyle(document.body).color);
    expect(contrast(whiteDot, blackDot)).toBeGreaterThan(10);
    await expect.element(page.getByText('No openings yet')).not.toBeInTheDocument();
  });

  test("shows each opening's name whole, the tails of g, j, p, q and y included", async () => {
    store.addOpening({ name: 'gjpqy Najdorf', colour: 'black', ...SUMMARY }, ITALIAN_PGN);
    showLibrary();

    const name = document.querySelector('.name');
    const text = document.createRange();
    text.selectNode(name.lastChild); // its text, after the colour dot
    expect(text.getBoundingClientRect().height).toBeLessThanOrEqual(name.clientHeight);
  });

  test('shows a name too long for one line whole, on two lines, on a small phone', async () => {
    await setWindowSize(360, 640);
    const name = 'Sicilian Defence: Najdorf Variation';
    store.addOpening({ name, colour: 'white', ...SUMMARY }, ITALIAN_PGN);
    showLibrary();

    const nameBox = document.querySelector('.name');
    expect(nameBox.scrollWidth).toBeLessThanOrEqual(nameBox.clientWidth);
    expect(nameBox.scrollHeight).toBeLessThanOrEqual(nameBox.clientHeight);
    expect(nameBox.textContent).toBe(name);
    // The card's buttons stay on the screen beside it.
    for (const cardButton of document.querySelectorAll('.card button')) {
      expect(cardButton.getBoundingClientRect().right).toBeLessThanOrEqual(innerWidth);
    }
  });

  test('cuts a name longer than two lines short, on a small phone', async () => {
    await setWindowSize(360, 640);
    const name =
      'Sicilian Defence: Najdorf Variation, English Attack, 6. Be3 e5 7. Nb3 Be6 8. f3 h5';
    store.addOpening({ name, colour: 'white', ...SUMMARY }, ITALIAN_PGN);
    showLibrary();

    const nameBox = document.querySelector('.name');
    const lineHeight = parseFloat(getComputedStyle(nameBox).lineHeight);
    expect(nameBox.clientHeight).toBeCloseTo(2 * lineHeight, 0);
    expect(nameBox.scrollHeight).toBeGreaterThan(nameBox.clientHeight); // the rest is cut off
  });

  // Names without spaces, as downloaded files often have: an opening is named after its file.
  test.each([
    ['Queens_Gambit_Declined_Exchange_Variation_Study', 412, 915],
    ['chess_com_games_2026-12-20', 360, 640],
  ])('starts a long name without spaces beside its colour dot: %s', async (name, width, height) => {
    await setWindowSize(width, height);
    store.addOpening({ name, colour: 'white', ...SUMMARY }, ITALIAN_PGN);
    showLibrary();

    const nameBox = document.querySelector('.name');
    const firstLetter = document.createRange();
    firstLetter.setStart(nameBox.lastChild, 0);
    firstLetter.setEnd(nameBox.lastChild, 1);
    const letter = firstLetter.getBoundingClientRect();
    const dot = nameBox.querySelector('.dot').getBoundingClientRect();
    expect(letter.top).toBeLessThan(dot.bottom);
    expect(letter.bottom).toBeGreaterThan(dot.top);
  });

  test('grows the colour dot with the name, at a larger font size', async () => {
    store.addOpening({ name: 'Italian', colour: 'white', ...SUMMARY }, ITALIAN_PGN);
    showLibrary();
    const dotSize = () => document.querySelector('.dot').getBoundingClientRect().height;
    expect(dotSize()).toBeCloseTo(11, 0);

    doubleText('.name', 16);

    expect(dotSize()).toBeCloseTo(22, 0);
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

  test('keeps its place in the list when the user comes back from an opening', async () => {
    addOpenings(25);
    const library = showLibrary();
    const list = document.querySelector('.scroll');
    list.scrollTop = list.scrollHeight;
    const place = list.scrollTop;
    // Opened straight away, before the browser has said that scrolling ended (scrollend).
    const cards = [...document.querySelectorAll('button.open')];
    cards.find(card => card.textContent.includes('Opening 24')).click();
    library.leave(); // as app.js takes the library off to show the opening
    const back = new Promise(resolve => addEventListener('popstate', resolve, { once: true }));
    history.back();
    await back;

    showLibrary();

    expect(place).toBeGreaterThan(0);
    expect(document.querySelector('.scroll').scrollTop).toBe(place);
  });

  test('keeps its place in the list when Android restarts the app', async () => {
    addOpenings(25);
    const library = showLibrary();
    const list = document.querySelector('.scroll');
    const scrolled = new Promise(resolve => list.addEventListener('scrollend', resolve));
    list.scrollTop = 300;
    await scrolled;
    library.leave();

    showLibrary(); // the restarted page, in the same history entry

    expect(document.querySelector('.scroll').scrollTop).toBe(300);
  });
});

describe('adding an opening', () => {
  // A PGN file as the file picker gives it.
  const pgnFile = (name, content = ITALIAN_PGN) => new File([content], name);
  const choose = file => userEvent.upload(document.querySelector('input[type=file]'), file);
  // A file chosen as the file picker's change event gives it (userEvent.upload sends a copy). The
  // input then has its own, empty list of files again.
  const chooseAsGiven = file => {
    const fileInput = document.querySelector('input[type=file]');
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    fileInput.dispatchEvent(new Event('change'));
    delete fileInput.files;
  };
  // PGN pasted, as it reaches the page. (Filling the field as typing does is too slow for a long
  // PGN, and with fake timers, typing as an input event moves no time on.)
  const paste = text => {
    const field = pgnField().element();
    field.value = text;
    field.dispatchEvent(new Event('input'));
  };
  // library.js reads a file with arrayBuffer() (readText). The tests below that hold a file's
  // reading back, make it fail, or tell whether it happened, do so through it: reading files
  // another way needs them changed to match.
  const fileReads = () => vi.spyOn(Blob.prototype, 'arrayBuffer');
  const readsFail = () =>
    fileReads().mockRejectedValue(
      new DOMException('The file could not be read.', 'NotReadableError'),
    );
  // A file from the cloud, read slowly: its reading ends when finishReading() is called.
  async function cloudFile(name, content) {
    const file = pgnFile(name, content);
    const bytes = await file.arrayBuffer();
    let finish;
    file.arrayBuffer = () => new Promise(resolve => (finish = () => resolve(bytes)));
    const finishReading = async () => {
      finish();
      await new Promise(resolve => setTimeout(resolve)); // the reading ends
    };
    return { file, finishReading };
  }

  test('shows the file chosen last, also when one chosen before is still being read', async () => {
    showLibrary();
    await button('Add opening').click();
    const { file, finishReading } = await cloudFile('Italian.pgn');
    chooseAsGiven(file);
    chooseAsGiven(pgnFile('Sicilian.pgn', '1. e4 c5 *'));
    await expect.element(nameField()).toHaveValue('Sicilian');

    await finishReading();

    expect(nameField().element().value).toBe('Sicilian');
    expect(pgnField().element().value).toBe('1. e4 c5 *');
  });

  test('keeps the PGN the user pasted while a chosen file was still being read', async () => {
    showLibrary();
    await button('Add opening').click();
    const { file, finishReading } = await cloudFile('Italian.pgn');
    chooseAsGiven(file);
    await pgnField().fill('1. d4 d5 2. c4 *');
    await nameField().fill('QGD');

    await finishReading();

    expect(pgnField().element().value).toBe('1. d4 d5 2. c4 *');
    expect(nameField().element().value).toBe('QGD');
  });

  test('adds the PGN the user pasted while a chosen file was still being read', async () => {
    showLibrary();
    await button('Add opening').click();
    const { file, finishReading } = await cloudFile('Italian.pgn');
    chooseAsGiven(file);
    await pgnField().fill('1. d4 d5 2. c4 *');
    await nameField().fill('QGD');
    await button('Add').click();

    await finishReading();

    expect(store.openings()).toEqual([
      expect.objectContaining({ name: 'QGD', colour: 'white', lineCount: 1 }),
    ]);
    expect(store.pgn(store.openings()[0].id)).toBe('1. d4 d5 2. c4 *');
  });

  test('waits for a file still being read before it can add, keeping the last one', async () => {
    showLibrary();
    await button('Add opening').click();
    await choose(pgnFile('Italian.pgn'));
    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    const { file, finishReading } = await cloudFile('Queens Gambit.pgn', '1. d4 d5 2. c4 *');
    chooseAsGiven(file);

    await expect.element(page.getByText('Reading the file…')).toBeVisible();
    await expect.element(button('Add')).toBeDisabled();
    await nameField().click();
    await userEvent.keyboard('{Enter}'); // which submits a form whose Add button isn't disabled
    expect(store.openings()).toEqual([]);

    await finishReading();
    await expect.element(page.getByText('Reading the file…')).not.toBeVisible();
    await button('Add').click();

    expect(store.openings()).toEqual([expect.objectContaining({ name: 'Queens Gambit' })]);
    expect(store.pgn(store.openings()[0].id)).toBe('1. d4 d5 2. c4 *');
  });

  test('waits for the file chosen last, though one chosen before it is read first', async () => {
    showLibrary();
    await button('Add opening').click();
    const italian = await cloudFile('Italian.pgn');
    const sicilian = await cloudFile('Sicilian.pgn', '1. e4 c5 *');
    chooseAsGiven(italian.file);
    chooseAsGiven(sicilian.file);

    await italian.finishReading();
    await expect.element(button('Add')).toBeDisabled();
    expect(pgnField().element().value).toBe('');

    await sicilian.finishReading();
    await expect.element(button('Add')).toBeEnabled();
    expect(pgnField().element().value).toBe('1. e4 c5 *');
  });

  test('still shows a file being read when the picker is opened again and closed', async () => {
    showLibrary();
    await button('Add opening').click();
    const { file, finishReading } = await cloudFile('Italian.pgn');
    chooseAsGiven(file);

    await choose([]);
    await finishReading();

    expect(nameField().element().value).toBe('Italian');
    expect(pgnField().element().value).toBe(ITALIAN_PGN);
  });

  test('leaves the page responsive when cancelled while a file is still being read', async () => {
    showLibrary();
    await button('Add opening').click();
    const { file, finishReading } = await cloudFile('Many.pgn', `${ITALIAN_PGN}\n\n`.repeat(5000));
    chooseAsGiven(file);
    await button('Cancel').click();
    const longTasks = watchLongTasks();

    await finishReading();
    await new Promise(resolve => setTimeout(resolve, 600)); // past the wait before a PGN is read

    expect(longTasks()).toEqual([]);
  });

  test('leaves the page responsive when cancelled right after a paste', async () => {
    showLibrary();
    await button('Add opening').click();
    paste(`${ITALIAN_PGN}\n\n`.repeat(5000));

    await button('Cancel').click();
    const longTasks = watchLongTasks();
    await new Promise(resolve => setTimeout(resolve, 600)); // past the wait before a PGN is read

    expect(longTasks()).toEqual([]);
  });

  test("fits the file button's text in it at the largest font size on a small phone", async () => {
    await setWindowSize(320, 568);
    showLibrary();
    await button('Add opening').click();

    doubleText('dialog button', 15);

    const fileButton = button('Choose PGN file').element();
    const text = document.createRange();
    text.selectNodeContents(fileButton);
    const padding = parseFloat(getComputedStyle(fileButton).paddingLeft);
    expect(text.getBoundingClientRect().width).toBeLessThanOrEqual(
      fileButton.clientWidth - 2 * padding,
    );
  });

  test('focuses the file button when the dialog opens, so that no keyboard comes up', async () => {
    showLibrary();

    await button('Add opening').click();

    await expect.element(button('Choose PGN file')).toHaveFocus();
    expect(document.querySelector('dialog .error').textContent).toBe(''); // no message yet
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
      { id: expect.any(String), name: 'Italian', colour: 'black', ...SUMMARY },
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

  // The largest file the Add dialog takes (library.js). MainActivity.kt has the same limit, which
  // MainActivityTest.kt checks against the same 5 MB: the two tests keep the two limits equal.
  const MAX_FILE_BYTES = 5 * 1024 * 1024;

  test('refuses a file too large for a PGN, such as a video, without reading it', async () => {
    showLibrary();
    await button('Add opening').click();
    const read = fileReads();

    await choose(new File([new Uint8Array(MAX_FILE_BYTES + 1).fill(0x20)], 'VID_0001.mp4'));

    await expect
      .element(page.getByText('This file is too large to be a PGN of openings.'))
      .toBeVisible();
    expect(read).not.toHaveBeenCalled();
    await expect.element(nameField()).toHaveValue('');
  });

  test('adds the PGN it shows, after refusing a file chosen next', async () => {
    showLibrary();
    await button('Add opening').click();
    await choose(pgnFile('Italian.pgn'));
    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);

    await choose(new File([new Uint8Array(MAX_FILE_BYTES + 1)], 'VID_0001.mp4'));
    await expect
      .element(page.getByText('This file is too large to be a PGN of openings.'))
      .toBeVisible();

    await expect.element(page.getByText('Reading the file…')).not.toBeVisible();
    await button('Add').click();
    expect(store.openings()).toEqual([expect.objectContaining({ name: 'Italian' })]);
  });

  test('reads a file of the largest size it takes', async () => {
    showLibrary();
    await button('Add opening').click();

    await choose(new File([ITALIAN_PGN.padEnd(MAX_FILE_BYTES)], 'Italian.pgn'));

    await expect.element(nameField()).toHaveValue('Italian');
    expect(document.querySelector('dialog .error').textContent).toBe('');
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
    readsFail();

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
    // Vitest moves fake timers on while a user action runs; a paste doesn't.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const type = paste;

    type('1. e4 e5 2. Ke3');
    vi.advanceTimersByTime(200);
    type('1. e4 e5 2. Ke3 *'); // typing again starts the pause again
    vi.advanceTimersByTime(299);
    expect(note()).toBe('');
    vi.advanceTimersByTime(1);
    expect(note()).toBe('1 illegal move: 2.\u00a0Ke3. Lines through it stop before it.');

    // First moves that are illegal, each in a game of its own: five are listed, then a count.
    const illegal = ['Ke2', 'Ke3', 'Qd3', 'Rh3', 'Bb5', 'O-O-O', 'Kd1', 'Nd2'];
    const games = illegal.map(move => `1. ${move} *`);
    const firstFive = '1.\u00a0Ke2, 1.\u00a0Ke3, 1.\u00a0Qd3, 1.\u00a0Rh3, 1.\u00a0Bb5';
    type(games.slice(0, 5).join('\n\n'));
    vi.advanceTimersByTime(300);
    expect(note()).toBe(`5 illegal moves: ${firstFive}. Lines through them stop before them.`);
    type(games.slice(0, 6).join('\n\n'));
    vi.advanceTimersByTime(300);
    expect(note()).toBe(
      `6 illegal moves: ${firstFive} and 1 more. Lines through them stop before them.`,
    );

    const endgame = '[SetUp "1"]\n[FEN "8/8/8/4k3/8/8/8/4K3 w - - 0 1"]\n\n1. Kd1 *';
    type([...games, endgame, endgame].join('\n\n'));
    vi.advanceTimersByTime(300);
    expect(note()).toBe(
      `8 illegal moves: ${firstFive} and 3 more. Lines through them stop before them. ` +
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
    expect(document.querySelector('dialog .error').textContent).toBe('');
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

  // A game of 12,000 moves: a line far deeper than a call for each of its moves takes (chess.js).
  const LONG_GAME = `${'Nf3 Nf6 Ng1 Ng8 '.repeat(3000)}*`;
  // Past the pause after which the dialog notes what a PGN leaves out (library.js).
  const pastTheNote = () => new Promise(resolve => setTimeout(resolve, 400));

  test.each([
    ['at once', () => {}],
    ['once its note is read', pastTheNote],
  ])('adds a game of 12,000 moves, Add pressed %s', async (_, wait) => {
    showLibrary();
    await button('Add opening').click();
    await nameField().fill('Knights');
    paste(LONG_GAME);
    await wait();
    await button('Add').click();

    await expect.element(dialog()).not.toBeInTheDocument();
    expect(cards()).toEqual(['Knights\nWhite · 1 line']);
  });

  const failsToRead = () => {
    readingFails.on = true;
    onTestFinished(() => (readingFails.on = false));
  };

  test('says it could not read a PGN that the reader fails on, once typing pauses', async () => {
    failsToRead();
    showLibrary();
    await button('Add opening').click();
    paste(ITALIAN_PGN);
    await pastTheNote();

    expect(document.querySelector('dialog .error').textContent).toBe('Could not read this PGN.');
  });

  test('keeps the dialog, with its PGN and name, if reading fails on Add, saying so', async () => {
    failsToRead();
    showLibrary();
    await button('Add opening').click();
    await nameField().fill('Italian');
    paste(ITALIAN_PGN);

    button('Add').element().click(); // at once: before the pause after which the PGN is read
    expect(document.querySelector('dialog .error').textContent).toBe('Could not read this PGN.');
    expect(dialog().element().open).toBe(true);
    expect(pgnField().element().value).toBe(ITALIAN_PGN);
    expect(nameField().element().value).toBe('Italian');
    expect(store.openings()).toEqual([]);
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

  // A file chosen in the picker while Android restarted the app, or ended the page's process,
  // which MainActivity.kt hands to the page loaded anew: it says first that it is reading it, then
  // gives it, as { name, base64 } or { name, error }.
  const fileFromActivity = file => {
    window.appFileComing();
    return window.appOpenFile(file);
  };

  test('opens a file chosen during an Android restart, while the library is shown', async () => {
    showLibrary();
    // As UTF-8, with é in two bytes.
    const bytes = String.fromCharCode(...new TextEncoder().encode(RETI));

    expect(fileFromActivity({ name: 'Reti.pgn', base64: btoa(bytes) })).toBe(true);
    // Android can discard its copy as soon as the call returns, even if the page restarts now.
    expect(history.state.addDraft).toMatchObject({ name: 'Reti', pgn: RETI });
    await expect.element(nameField()).toHaveValue('Reti');
    await expect.element(pgnField()).toHaveValue(RETI);
  });

  test('opens a file chosen during an Android restart in place of another dialog', async () => {
    addOpenings(1);
    showLibrary();
    await button('Rename').click(); // opened just before the activity tells of the file

    fileFromActivity({ name: 'Italian.pgn', base64: btoa(ITALIAN_PGN) });

    expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
    await expect.element(nameField()).toHaveValue('Italian');
    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
  });

  // A pause after the last change in the dialog, which then keeps what it has (library.js).
  const changesKept = () => new Promise(resolve => setTimeout(resolve, 200));
  // Android restarting the app, a moment after the last change in the dialog: the page goes,
  // without its dialog closing, and the page loaded anew shows the library in the same history
  // entry.
  const restart = async library => {
    await changesKept();
    library.leave();
    document.querySelector('dialog')?.remove();
    return showPage('library', renderLibrary, true);
  };
  const colourChosen = () => document.querySelector('input[name=colour]:checked').value;

  test('opens the Add dialog anew after it was closed', async () => {
    showLibrary();
    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await changesKept();
    await button('Cancel').click();

    await button('Add opening').click();

    await expect.element(dialog()).toBeVisible();
    await expect.element(pgnField()).toHaveValue('');
  });

  test('keeps the Add dialog as it was when Android restarts the app', async () => {
    const library = showLibrary();
    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await nameField().fill('Practice');
    await page.getByRole('radio', { name: 'Black' }).click();

    await restart(library);

    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    await expect.element(nameField()).toHaveValue('Practice');
    expect(colourChosen()).toBe('black');
    await button('Add').click();
    expect(store.openings()).toMatchObject([{ name: 'Practice', colour: 'black' }]);
  });

  // The name typed, then a button pressed: a moment after, or at once, while the name still waits
  // to be kept, as when the keyboard sends the word being typed as the button is tapped. A change
  // still waiting to be kept is dropped.
  const typeNameThenPress = {
    'a moment after': async pressed => {
      await nameField().fill('Practice');
      await changesKept();
      await button(pressed).click();
    },
    'right after': pressed => {
      const name = nameField().element();
      name.value = 'Practice';
      name.dispatchEvent(new Event('input', { bubbles: true }));
      button(pressed).element().click();
    },
  };
  test.each([
    { pressed: 'Cancel', when: 'a moment after', openings: [] },
    { pressed: 'Cancel', when: 'right after', openings: [] },
    { pressed: 'Add', when: 'a moment after', openings: [{ name: 'Practice' }] },
    { pressed: 'Add', when: 'right after', openings: [{ name: 'Practice' }] },
  ])(
    'keeps no Add dialog after a restart once $pressed was pressed $when a change',
    async ({ pressed, when, openings }) => {
      const library = showLibrary();
      await button('Add opening').click();
      await pgnField().fill(ITALIAN_PGN);
      await typeNameThenPress[when](pressed);
      await expect.element(dialog()).not.toBeInTheDocument();

      await restart(library);

      expect(document.querySelector('dialog')).toBe(null);
      expect(store.openings()).toMatchObject(openings);
    },
  );

  // Chromium ignores a page's changes to its history past 200 in 10 seconds, as a key held down in
  // the dialog would make. (The tests' browser runs without that limit: this puts it back.)
  function limitHistoryChanges() {
    const replaceState = history.replaceState.bind(history);
    const made = [];
    vi.spyOn(history, 'replaceState').mockImplementation((...args) => {
      const now = performance.now();
      while (made.length && now - made[0] > 10_000) made.shift();
      if (made.length === 200) return;
      made.push(now);
      replaceState(...args);
    });
  }
  // Types `text` into the field a character at a time, as fast as a key held down repeats.
  function typeFast(field, text) {
    for (const character of text) {
      field.value += character;
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    }
  }
  const TYPED = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 '.repeat(10);

  test('keeps the PGN typed in the Add dialog across a restart, however fast', async () => {
    limitHistoryChanges();
    const library = showLibrary();
    await button('Add opening').click();
    typeFast(pgnField().element(), TYPED);

    await restart(library);

    await expect.element(pgnField()).toHaveValue(TYPED);
  });

  test('keeps no Add dialog after a restart once Cancel was pressed, however fast', async () => {
    limitHistoryChanges();
    const library = showLibrary();
    await button('Add opening').click();
    typeFast(pgnField().element(), TYPED);
    await changesKept();
    await button('Cancel').click();

    await restart(library);

    expect(document.querySelector('dialog')).toBe(null);
  });

  test('keeps nothing of an Add dialog left with the library a moment after a change', async () => {
    const library = showLibrary();
    await button('Add opening').click();
    await nameField().fill('Practice');

    library.leave(); // before the dialog keeps the change
    document.querySelector('dialog').remove();
    await restart(showLibrary());

    expect(document.querySelector('dialog')).toBe(null);
  });

  test('notes what the PGN of an Add dialog kept across a restart leaves out', async () => {
    const library = showLibrary();
    await button('Add opening').click();
    await pgnField().fill('1. e4 e5 2. Ke3 *');

    await restart(library);

    const note = () => document.querySelector('dialog .warning').textContent;
    await expect.poll(note).toBe('1 illegal move: 2.\u00a0Ke3. Lines through it stop before it.');
  });

  // What the dialog keeps takes room in the page's state, which Android keeps only up to a limit
  // (MainActivity.kt): longer text keeps nothing.
  test.each([
    { pgnLength: 10_000, nameLength: 0, kept: true },
    { pgnLength: 10_001, nameLength: 0, kept: false },
    { pgnLength: 9_000, nameLength: 1_000, kept: true },
    { pgnLength: 9_000, nameLength: 1_001, kept: false },
  ])(
    'keeps the Add dialog of a $pgnLength-character PGN, $nameLength-character name: $kept',
    async ({ pgnLength, nameLength, kept }) => {
      const longPgn = `{${'x'.repeat(pgnLength - 5)}} *`.padEnd(pgnLength, ' ');
      const library = showLibrary();
      await button('Add opening').click();
      await pgnField().fill(longPgn);
      await nameField().fill('n'.repeat(nameLength));

      await restart(library);

      expect(document.querySelector('dialog') !== null).toBe(kept);
    },
  );

  // A file chosen in the picker, when Android restarts the app meanwhile, comes after the page
  // with the dialog restored (MainActivity.kt).
  test('puts a file chosen across a restart into the Add dialog it restores', async () => {
    const library = showLibrary();
    await button('Add opening').click();
    await nameField().fill('Practice');
    await page.getByRole('radio', { name: 'Black' }).click();
    await restart(library);

    fileFromActivity({ name: 'Italian.pgn', base64: btoa(ITALIAN_PGN) });

    expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    await expect.element(nameField()).toHaveValue('Practice'); // as typed
    expect(colourChosen()).toBe('black');
  });

  // The activity can take a while to read the file, as from the cloud: the tests below hand it
  // over in two steps, with what the user does in between.
  const italianFile = () => window.appOpenFile({ name: 'Italian.pgn', base64: btoa(ITALIAN_PGN) });
  const reading = () => page.getByText('Reading the file…');
  // The object MainActivity.kt adds to the page, here recording when the page drops the file.
  function activityDrops() {
    const dropPickedFile = vi.fn();
    window.android = { dropPickedFile };
    onTestFinished(() => delete window.android);
    return dropPickedFile;
  }
  // The library with an Add dialog that Android's restart brought back, holding `pgn`.
  async function restoredDialog(pgn = '1. c4 *') {
    const library = showLibrary();
    await button('Add opening').click();
    await pgnField().fill(pgn);
    return restart(library);
  }

  test('says it reads a file chosen across a restart, and adds only once it has it', async () => {
    await restoredDialog();

    window.appFileComing();

    await expect.element(reading()).toBeVisible();
    await expect.element(button('Add')).toBeDisabled();
    italianFile();
    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    await expect.element(reading()).not.toBeVisible();
    await expect.element(button('Add')).toBeEnabled();
  });

  test('keeps the PGN pasted while a file chosen across a restart is read', async () => {
    const dropped = activityDrops();
    const library = await restoredDialog();
    window.appFileComing();

    await pgnField().fill('1. d4 d5 *');
    expect(dropped).toHaveBeenCalledOnce(); // so that the next restart doesn't bring the file back
    await expect.element(reading()).not.toBeVisible();
    await expect.element(button('Add')).toBeEnabled();
    italianFile(); // read before the activity heard that it was dropped

    await restart(library);
    await expect.element(pgnField()).toHaveValue('1. d4 d5 *');
  });

  test('takes a file chosen across a restart if only the name or colour changed', async () => {
    const dropped = activityDrops();
    await restoredDialog();
    window.appFileComing();

    await nameField().fill('Practice');
    await page.getByRole('radio', { name: 'Black' }).click();
    italianFile();

    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    await expect.element(nameField()).toHaveValue('Practice');
    expect(colourChosen()).toBe('black');
    await button('Cancel').click(); // once the dialog has the file, there's none to drop
    expect(dropped).not.toHaveBeenCalled();
  });

  test('drops a file chosen across a restart for a file chosen while it is read', async () => {
    const dropped = activityDrops();
    await restoredDialog();
    window.appFileComing();

    chooseAsGiven(pgnFile('Sicilian.pgn', '1. e4 c5 *'));
    await expect.element(nameField()).toHaveValue('Sicilian');
    expect(dropped).toHaveBeenCalledOnce();
    italianFile();

    await expect.element(pgnField()).toHaveValue('1. e4 c5 *');
    await expect.element(nameField()).toHaveValue('Sicilian');
  });

  test('drops a file chosen across a restart when Cancel is pressed while it is read', async () => {
    const dropped = activityDrops();
    await restoredDialog();
    window.appFileComing();

    await button('Cancel').click();
    expect(dropped).toHaveBeenCalledOnce();
    italianFile();

    await expect.element(dialog()).not.toBeInTheDocument();
  });

  // The activity, told that the file was dropped, never gives it: the dialog that waited for it
  // isn't kept in memory for it (gc: see vitest.config.js). The garbage is collected in a task of
  // its own: collected in the midst of the test's code, the dialog was now and then kept.
  test('lets go of a dialog closed while a file chosen across a restart was read', async () => {
    await restoredDialog();
    window.appFileComing();
    const closed = new WeakRef(document.querySelector('dialog'));

    await button('Cancel').click();
    await expect.element(dialog()).not.toBeInTheDocument();
    await gc({ type: 'major', execution: 'async' });

    expect(closed.deref()).toBe(undefined);
  });

  // The dialog's close event comes a moment after it closes, here after the activity's call.
  test('opens a new Add dialog for a file chosen across a restart right after Cancel', async () => {
    const library = showLibrary();
    await button('Add opening').click();
    await nameField().fill('Practice');
    await changesKept();

    button('Cancel').element().click();
    window.appFileComing();
    italianFile();

    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    await expect.element(nameField()).toHaveValue('Italian');
    await restart(library);
    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    await expect.element(nameField()).toHaveValue('Italian');
  });

  test('keeps no Add dialog closed just before a file chosen across a restart comes', async () => {
    const library = showLibrary();
    await button('Add opening').click();
    await nameField().fill('Practice');
    await changesKept();
    button('Cancel').element().click();
    window.appFileComing();

    await restart(library); // while the file is read

    expect(document.querySelector('dialog')).toBe(null);
  });

  test('keeps a file chosen in the Add dialog across a restart, named after it', async () => {
    const library = showLibrary();
    fileFromActivity({ name: 'Italian.pgn', base64: btoa(ITALIAN_PGN) });
    await expect.element(nameField()).toHaveValue('Italian');

    await restart(library);

    await expect.element(pgnField()).toHaveValue(ITALIAN_PGN);
    await expect.element(nameField()).toHaveValue('Italian');
    // Another file names it after itself, the name not being one the user typed.
    fileFromActivity({ name: 'Reti.pgn', base64: btoa('1. Nf3 d5 *') });
    await expect.element(nameField()).toHaveValue('Reti');
  });

  test('refuses a file too large for a PGN, chosen during an Android restart', async () => {
    showLibrary();

    // MainActivity.kt says so, rather than hand over the file.
    fileFromActivity({ name: 'VID_0001.mp4', error: 'tooLarge' });

    await expect
      .element(page.getByText('This file is too large to be a PGN of openings.'))
      .toBeVisible();
  });

  test('takes the largest file during an Android restart without many times its size', async () => {
    showLibrary();
    const base64 = btoa(ITALIAN_PGN.padEnd(MAX_FILE_BYTES));
    const heapUsed = () => performance.memory.usedJSHeapSize; // see vitest.config.js
    gc();

    const before = heapUsed();
    fileFromActivity({ name: 'Italian.pgn', base64 });
    const grown = heapUsed() - before; // what it made, before the garbage is collected

    // The file's text, 5 MB, as base64 decodes it; its bytes are kept outside the heap.
    expect(grown).toBeLessThan(4 * MAX_FILE_BYTES);
    await expect.element(nameField()).toHaveValue('Italian');
  });

  test('says so when a file chosen during an Android restart could not be read', async () => {
    showLibrary();

    expect(fileFromActivity({ name: 'Italian.pgn', error: 'unreadable' })).toBe(true);
    expect(document.querySelector('dialog .error').textContent).toBe('Could not read this file.');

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

  test('refuses a name of only spaces', async () => {
    showLibrary();

    await button('Add opening').click();
    await pgnField().fill(ITALIAN_PGN);
    await nameField().fill('   ');
    await button('Add').click();

    await expect.element(dialog()).toBeVisible();
    expect(nameField().element().validationMessage).toBe('Enter a name.');
    expect(store.openings()).toEqual([]);
  });

  test('scrolls the list to show a new opening below the others', async () => {
    addOpenings(12);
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

test("shows a card's warning readably, with a contrast of 4.5:1 or more", () => {
  store.addOpening({ name: 'Typo', colour: 'white', ...SUMMARY, illegalMoveCount: 1 }, '1. e4 *');
  showLibrary();

  const warning = getComputedStyle(document.querySelector('.meta .warning')).color;
  const card = getComputedStyle(document.querySelector('.card')).backgroundColor;
  expect(contrast(warning, card)).toBeGreaterThanOrEqual(4.5);
});

test('shows the paste hint readably, with a contrast of 4.5:1 or more', async () => {
  showLibrary();
  await button('Add opening').click();

  const textarea = pgnField().element();
  const hint = getComputedStyle(textarea, '::placeholder').color;
  expect(contrast(hint, getComputedStyle(textarea).backgroundColor)).toBeGreaterThanOrEqual(4.5);
});

// The colour buttons are drawn by their labels' boxes: the radio buttons themselves don't show.
test('shows the colour that has the focus of the keyboard with a ring around it', async () => {
  showLibrary();
  await button('Add opening').click();

  while (document.activeElement.type !== 'radio') await userEvent.tab();

  const box = getComputedStyle(document.activeElement.nextElementSibling);
  expect(box.outlineStyle).toBe('solid');
  expect(parseFloat(box.outlineWidth)).toBeGreaterThanOrEqual(2);
  const dialogColour = getComputedStyle(document.querySelector('dialog')).backgroundColor;
  expect(contrast(box.outlineColor, dialogColour)).toBeGreaterThanOrEqual(3);
});

// A screen reader such as TalkBack frames the radio button of the colour it reads.
test("has each colour's radio button cover its box, where a screen reader frames it", async () => {
  showLibrary();
  await button('Add opening').click();

  for (const colour of ['White', 'Black']) {
    const radio = page.getByRole('radio', { name: colour }).element();
    const edges = ({ left, top, right, bottom }) => [left, top, right, bottom];
    const box = radio.nextElementSibling.getBoundingClientRect();
    expect(edges(radio.getBoundingClientRect())).toEqual(edges(box));
  }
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
    expect(cards()).toEqual(['Giuoco Piano\nWhite · 2 lines']);
  });

  test('labels the name field, as the Add dialog does', async () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    showLibrary();

    await button('Rename').click();

    await expect.element(dialog().getByText('Name', { exact: true })).toBeVisible();
  });

  test('refuses a blank name', async () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    showLibrary();

    await button('Rename').click();
    await nameField().fill('   ');
    await button('Save').click();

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

    const message = page.getByText('There is not enough storage space left to save this.');
    await expect.element(message).toBeVisible();
    expect(store.openings()[0].name).toBe('Italian');
    await nameField().fill('Giuoco Piano'); // the user edits the name: the message goes
    await expect.element(message).not.toBeInTheDocument();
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

  test('keeps an opening when a triple tap on its trash icon lands on the question', async () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    showLibrary();

    await button('Delete').click();
    secondTap(dialog().getByRole('button', { name: 'Delete' }).element());
    tap(dialog().getByRole('button', { name: 'Delete' }).element(), 3);

    await expect.element(page.getByText('Delete “Italian”? This can’t be undone.')).toBeVisible();
    expect(store.openings()).toHaveLength(1);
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
    expect(cards()).toEqual(['Italian\nWhite · 2 lines']);
  });
});
