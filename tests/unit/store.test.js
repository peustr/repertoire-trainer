// store.js: the openings, their PGNs and Stockfish's settings in localStorage, and the conversion
// of what the first versions of the app saved.
import { describe, expect, test, vi } from 'vitest';
import * as store from '../../web/js/store.js';
import { freshCopy } from './helpers/modules.js';
import { failWrites, limitStorage, storageUsed } from './helpers/storage.js';

const ITALIAN_PGN = '1. e4 e5 2. Nf3 Nc6 3. Bc4 (3. Bb5) *';
const ITALIAN = {
  name: 'Italian',
  colour: 'white',
  lineCount: 2,
  unreadMoveCount: 0,
  skippedGameCount: 0,
};
const SICILIAN_PGN = '1. e4 c5 *';
const SICILIAN = {
  name: 'Sicilian',
  colour: 'black',
  lineCount: 1,
  unreadMoveCount: 0,
  skippedGameCount: 0,
};

const savedItems = () => ({ ...localStorage });
const quotaError = expect.objectContaining({ name: 'QuotaExceededError' });

describe('openings', () => {
  test('adds an opening: listed with its summary, and its PGN kept as it was written', () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);

    const [added] = store.openings();
    expect(added).toEqual({ id: expect.any(String), ...ITALIAN });
    expect(store.opening(added.id)).toEqual(added);
    expect(store.pgn(added.id)).toBe(ITALIAN_PGN);
  });

  test('keeps the openings in the order they were added', () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    store.addOpening(ITALIAN, ITALIAN_PGN);
    store.addOpening(SICILIAN, SICILIAN_PGN);

    expect(store.openings().map(opening => opening.name)).toEqual(['Italian', 'Sicilian']);
  });

  test('gives two openings added in the same millisecond ids of their own', () => {
    vi.spyOn(Date, 'now').mockReturnValue(1767225600000);
    store.addOpening(ITALIAN, ITALIAN_PGN);
    store.addOpening(SICILIAN, SICILIAN_PGN);

    const [italian, sicilian] = store.openings();
    expect(italian.id).not.toBe(sicilian.id);
    expect(store.pgn(italian.id)).toBe(ITALIAN_PGN);
    expect(store.pgn(sicilian.id)).toBe(SICILIAN_PGN);
  });

  test('saves nothing when storage is full, and says so with a QuotaExceededError', () => {
    store.addOpening(SICILIAN, SICILIAN_PGN);
    const before = savedItems();
    limitStorage(storageUsed());

    expect(() => store.addOpening(ITALIAN, ITALIAN_PGN)).toThrow(quotaError);
    expect(savedItems()).toEqual(before);
  });

  test('takes the PGN out again when there is room for it but not for the list', () => {
    store.addOpening(SICILIAN, SICILIAN_PGN);
    const before = savedItems();
    const longestKey = 'pgn:'.length + 10;
    limitStorage(storageUsed() + longestKey + ITALIAN_PGN.length);

    expect(() => store.addOpening(ITALIAN, ITALIAN_PGN)).toThrow(quotaError);
    expect(savedItems()).toEqual(before);
  });

  test('renames an opening, leaving the others as they were', () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    store.addOpening(ITALIAN, ITALIAN_PGN);
    store.addOpening(SICILIAN, SICILIAN_PGN);
    const [italian, sicilian] = store.openings();

    store.renameOpening(italian.id, 'Giuoco Piano');

    expect(store.openings()).toEqual([{ ...italian, name: 'Giuoco Piano' }, sicilian]);
  });

  test('deletes an opening and its PGN, leaving the others as they were', () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    store.addOpening(ITALIAN, ITALIAN_PGN);
    store.addOpening(SICILIAN, SICILIAN_PGN);
    const [italian, sicilian] = store.openings();

    store.deleteOpening(italian.id);

    expect(store.openings()).toEqual([sicilian]);
    expect(store.opening(italian.id)).toBeUndefined();
    expect(store.pgn(italian.id)).toBeNull();
    expect(store.pgn(sicilian.id)).toBe(SICILIAN_PGN);
  });
});

test('has no Stockfish settings until they are saved, then the saved ones', () => {
  expect(store.engineSettings()).toEqual({});

  store.saveEngineSettings({ depth: 16, lines: 2, memory: 64 });

  expect(store.engineSettings()).toEqual({ depth: 16, lines: 2, memory: 64 });
});

describe('converting what the first versions saved', () => {
  // The first versions kept each opening's PGN in its entry of the "openings" list.
  const OLD_LIST = [
    { id: 'a1', name: 'Italian', colour: 'white', pgn: ITALIAN_PGN },
    { id: 'b2', name: 'Broken', colour: 'black', pgn: '1. e4 e5 2. Sf3 *' },
  ];
  const saveOldList = () => localStorage.setItem('openings', JSON.stringify(OLD_LIST));

  test('moves each PGN to a key of its own, and lists each opening with its summary', async () => {
    saveOldList();

    const converted = await freshCopy('store.js');

    expect(converted.openings()).toEqual([
      {
        id: 'a1',
        name: 'Italian',
        colour: 'white',
        lineCount: 2,
        unreadMoveCount: 0,
        skippedGameCount: 0,
      },
      {
        id: 'b2',
        name: 'Broken',
        colour: 'black',
        lineCount: 1,
        unreadMoveCount: 1,
        skippedGameCount: 0,
      },
    ]);
    expect(converted.pgn('a1')).toBe(ITALIAN_PGN);
    expect(converted.pgn('b2')).toBe('1. e4 e5 2. Sf3 *');
    expect(converted.upgradeFailed).toBe(false);
  });

  test('leaves what the current version saved as it is', async () => {
    store.addOpening(ITALIAN, ITALIAN_PGN);
    const before = savedItems();

    await freshCopy('store.js');

    expect(savedItems()).toEqual(before);
  });

  test('puts everything back, and says so, when the conversion doesn’t fit', async () => {
    saveOldList();
    const before = savedItems();
    limitStorage(storageUsed());

    const converted = await freshCopy('store.js');

    expect(savedItems()).toEqual(before);
    expect(converted.upgradeFailed).toBe(true);
  });

  test('puts the old list back and throws when something else goes wrong', async () => {
    saveOldList();
    const before = savedItems();
    failWrites('pgn:', new Error('Storage is broken'));

    await expect(freshCopy('store.js')).rejects.toThrow('Storage is broken');
    expect(savedItems()).toEqual(before);
  });
});
