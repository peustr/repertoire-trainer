// The app started on a phone whose storage holds openings saved by the first versions of the app,
// with no room left to convert them (store.js). The app starts once, before the test.
import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { limitStorage, storageUsed } from './helpers/storage.js';

// The first versions kept each opening's PGN in the "openings" list.
localStorage.setItem(
  'openings',
  JSON.stringify([{ id: 'a1', name: 'Italian', colour: 'white', pgn: '1. e4 e5 2. Nf3 *' }]),
);
limitStorage(storageUsed());
const app = document.createElement('main');
app.id = 'app';
document.body.append(app);
await import('../../web/js/app.js');
const savedBefore = localStorage.getItem('openings');

test('says the openings are kept but not converted, and offers no way to add one', async () => {
  document.body.append(app); // the test setup empties the page before each test

  await expect
    .element(
      page.getByText(
        'Your openings are kept, but there isn’t enough free storage to convert them for this ' +
          'version of the app.',
      ),
    )
    .toBeVisible();
  await expect.element(page.getByText('Add opening')).not.toBeVisible();
  expect(savedBefore).toContain('"pgn":"1. e4 e5 2. Nf3 *"');
});
