// The library's workflows: adding an opening from a PGN file or from pasted PGN, renaming an
// opening and deleting one.
import { fileURLToPath } from 'node:url';
import { button, card, expect, startWithOpening, test } from './app.js';

// A study of two chapters, as Lichess exports it: two games that share their first moves.
const ITALIAN_FILE = fileURLToPath(new URL('../fixtures/Italian Game.pgn', import.meta.url));
const ITALIAN = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 *';
const EMPTY_LIBRARY = 'No openings yet. Add one from a PGN file.';

test('adds an opening from a PGN file', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText(EMPTY_LIBRARY)).toBeVisible();

  await button(page, 'Add opening').click();
  const fileChooser = page.waitForEvent('filechooser');
  await button(page, 'Choose PGN file').click();
  await (await fileChooser).setFiles(ITALIAN_FILE);
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Italian Game');
  await button(page, 'Add').click();

  // The two games make one opening, with the lines of both, kept when the app starts again.
  await expect(card(page, 'Italian Game')).toContainText('White · 3 lines');
  await page.reload();
  await expect(card(page, 'Italian Game')).toContainText('White · 3 lines');
});

test('adds an opening from pasted PGN', async ({ page }) => {
  await page.goto('/');

  await button(page, 'Add opening').click();
  await page
    .getByPlaceholder('…or paste PGN here')
    .fill('1. e4 c5 2. Nf3 d6 (2... Nc6 3. d4) (2... Ke7) 3. d4 cxd4 *');
  await expect(page.locator('dialog .warning')).toHaveText(
    '1 move could not be read: 2...\u00a0Ke7. Lines through it stop before it.',
  );
  await page.getByRole('textbox', { name: 'Name' }).fill('Sicilian');
  await page.getByRole('radio', { name: 'Black' }).check();
  await button(page, 'Add').click();

  await expect(card(page, 'Sicilian')).toContainText('Black · 2 lines1 unreadable move');
});

test('renames an opening', async ({ page }) => {
  await startWithOpening(page, { name: 'Italian', pgn: ITALIAN });

  await card(page, 'Italian').getByRole('button', { name: 'Rename' }).click();
  await page.keyboard.type('Giuoco Piano'); // over the old name, which is selected
  await button(page, 'Save').click();

  await expect(card(page, 'Giuoco Piano')).toBeVisible();
  await page.reload();
  await expect(page.locator('.card .name')).toHaveText(['Giuoco Piano']);
});

test('deletes an opening, once the user confirms', async ({ page }) => {
  await startWithOpening(page, { name: 'Italian', pgn: ITALIAN });
  const deleteButton = card(page, 'Italian').getByRole('button', { name: 'Delete' });

  await deleteButton.click();
  const question = page.getByRole('dialog');
  await expect(question).toContainText('Delete “Italian”? This can’t be undone.');
  await button(page, 'Cancel').click();
  await expect(card(page, 'Italian')).toBeVisible();
  await deleteButton.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();

  await expect(page.getByText(EMPTY_LIBRARY)).toBeVisible();
  await page.reload();
  await expect(page.getByText(EMPTY_LIBRARY)).toBeVisible();
});
