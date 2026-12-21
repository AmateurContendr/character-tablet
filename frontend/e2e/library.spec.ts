import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

const SHOTS = process.env.SHOTS_DIR;

test('Library: attribute columns, sort by name, weight and value, and App-made as a Source filter', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/library-${info.project.name}-${name}.png`, fullPage: true }); };
  const phone = info.project.name === 'phone';
  await signIn(page);
  await page.goto('/#/compendium/food');
  const table = page.getByRole('table', { name: 'Food' });
  const names = () => table.locator('tbody th[scope=row]').allInnerTexts();

  // Columns: value, weight and keeps on every screen; the rest on desktop only. No App-made badge on names.
  await expect(table.getByRole('columnheader', { name: /Value/ })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: /Keeps/ })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Attributes' })).toBeVisible({ visible: !phone });
  await expect(table.getByText('App-made', { exact: true })).toHaveCount(0);

  // Source › App-made keeps only the built-in food (Rations are SRD).
  await page.getByLabel('Source').selectOption({ label: 'App-made' });
  await expect(page.getByRole('heading', { name: 'Food and drink (100)' })).toBeVisible();
  await expect(table.getByRole('button', { name: /^Rations/ })).toHaveCount(0);
  await page.getByLabel('Source').selectOption({ label: 'SRD 5.2.1' });
  await expect(page.getByRole('heading', { name: 'Food and drink (1)' })).toBeVisible();
  await page.getByLabel('Source').selectOption({ label: 'Any' });

  // Sort by menu, and the column headers do the same.
  await page.getByLabel('Sort by').selectOption({ label: 'Name (Z to A)' });
  await expect(table.getByRole('columnheader', { name: /Name/ })).toHaveAttribute('aria-sort', 'descending');
  const za = await names();
  expect(za).toEqual([...za].sort((a, b) => b.localeCompare(a, 'en', { sensitivity: 'base' })));
  await page.getByLabel('Sort by').selectOption({ label: 'Weight (heaviest first)' });
  await expect(table.getByRole('columnheader', { name: /Weight/ })).toHaveAttribute('aria-sort', 'descending');
  await table.getByRole('button', { name: /^Value/ }).click();
  await expect(table.getByRole('columnheader', { name: /Value/ })).toHaveAttribute('aria-sort', 'ascending');
  await expect(page.getByLabel('Sort by')).toHaveValue('value');
  await shot('food-by-value');

  // Spells: concentration is a mark after the name, not a column.
  await page.getByRole('tab', { name: 'Spells' }).click();
  await page.getByLabel('Search spells').fill('hold person');
  const spells = page.getByRole('table', { name: 'Spells' });
  await expect(spells.getByRole('button', { name: 'Hold Person (Concentration)' })).toBeVisible();
  await expect(spells.getByRole('columnheader', { name: /Concentration/ })).toHaveCount(0);
  await page.getByLabel('Search spells').fill('');
  await shot('spells');

  // Items: open a row in place.
  await page.getByRole('tab', { name: 'Items' }).click();
  await page.getByLabel('Search items').fill('rope');
  const items = page.getByRole('table', { name: 'Items' });
  await items.getByRole('button', { name: /^Rope/ }).first().click();
  await expect(items.getByRole('button', { name: 'Copy as homebrew' }).or(items.getByRole('link', { name: 'Copy as homebrew' }))).toHaveCount(0);
});
