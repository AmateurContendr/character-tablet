import { expect, test } from '@playwright/test';
import { apiCall, signIn } from './helpers';

// Invented homebrew names only; the template is an SRD 5.2.1 creature.
const SHOTS = process.env.SHOTS_DIR;

async function reset(page: import('@playwright/test').Page) {
  const mine = await apiCall<{ id: number }[]>(page, 'GET', '/api/homebrew');
  for (const e of mine) await apiCall(page, 'DELETE', `/api/homebrew/${e.id}`);
}

test.afterEach(async ({ page }) => { await reset(page); });

test('homebrew: copy an SRD creature as a template, edit it, find it in the Library, then make a food item', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/homebrew-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);

  await page.goto('/#/compendium/homebrew/new?kind=creatures');
  await page.getByLabel('Copy a Library entry as a template').fill('goblin warrior');
  await page.getByRole('button', { name: /^Goblin Warrior/ }).click();
  await expect(page.getByRole('heading', { name: 'New homebrew creature' })).toBeVisible();
  await expect(page.getByText('Based on Goblin Warrior.')).toBeVisible();
  await expect(page.getByLabel('Name', { exact: true }).first()).toHaveValue('Goblin Warrior');
  await page.getByLabel('Name', { exact: true }).first().fill('Mirefen Skulker');
  await page.getByLabel('Hit Points').fill('22');
  await shot('creature-form');
  await page.getByRole('button', { name: 'Save creature' }).click();
  await expect(page.getByRole('heading', { name: 'Mirefen Skulker' })).toBeVisible();

  // It shows its source in the Library; User-created remains in its details.
  await page.getByRole('link', { name: 'See it in the Library' }).click();
  await page.getByLabel('Search creatures').fill('mirefen');
  const row = page.getByRole('button', { name: /^Mirefen Skulker/ }).first();
  await expect(row).toContainText('Homebrew');
  await expect(row).not.toContainText('User-created');
  await row.click();
  await expect(page.getByRole('article', { name: 'Mirefen Skulker stat block' })).toContainText('HP 22');
  await expect(page.getByRole('article', { name: 'Mirefen Skulker stat block' })).toContainText('User-created');
  await shot('library');
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Alignment').fill('neutral evil');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved Mirefen Skulker.' })).toBeVisible();

  // A blank food item lands under Food.
  await page.goto('/#/compendium/homebrew');
  await page.getByRole('link', { name: 'New item' }).click();
  await page.getByLabel('Name', { exact: true }).first().fill('Smoked River Eel');
  await page.getByLabel(/^Type/).selectOption('Food');
  await page.getByLabel('Cost (GP)').fill('0.2');
  await page.getByLabel('Weight (lb.)').fill('0.5');
  await page.getByRole('button', { name: 'Save item' }).click();
  await expect(page.getByRole('heading', { name: 'Smoked River Eel' })).toBeVisible();
  await page.goto('/#/compendium/homebrew');
  await expect(page.getByRole('list', { name: 'My homebrew' }).getByRole('listitem')).toHaveCount(2);
  await shot('list');
  await page.goto('/#/compendium/food');
  await expect(page.getByRole('button', { name: /^Smoked River Eel/ }).first()).toBeVisible();
});
