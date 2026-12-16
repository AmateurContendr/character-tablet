import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

// Original placeholder pack written for this test.
const PACK = { name: 'Lantern Lore', spells: [{ name: 'Moth Glow', level: 0 }] };

test('Home: upload a content pack, create a campaign on it, make a character and bring it in', async ({ page }) => {
  const who = `home-${test.info().project.name}`;
  // The sample campaign goes to the first account that signs in: let the DM have it, as the other tests expect.
  await signIn(page);
  await page.context().clearCookies();
  await signIn(page, `${who}@example.com`);
  const tiles = page.getByRole('list', { name: 'What would you like to do?' });
  for (const name of [/^Create campaign/, /^Characters/, /^Library/]) await expect(tiles.getByRole('link', { name })).toBeVisible();
  // Sign out sits at the top right of the Home title, not among the tiles (owner, 2026-12-16).
  await expect(page.getByRole('banner').getByRole('button', { name: 'Sign out' }).or(page.locator('header').getByRole('button', { name: 'Sign out' }))).toBeVisible();
  await expect(tiles.getByRole('button', { name: /Sign out/ })).toHaveCount(0);

  // Upload content pack (any account can).
  await page.getByLabel('Upload content pack').setInputFiles({
    name: 'lantern.tabletpack', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(PACK)),
  });
  await expect(page.getByText('Added the content pack “Lantern Lore”')).toBeVisible();

  // Create campaign: installed packs are ticked.
  await tiles.getByRole('link', { name: /^Create campaign/ }).click();
  await expect(page.getByLabel(/Lantern Lore/)).toBeChecked();
  await page.getByLabel('Start an empty campaign named').fill(`${who} table`);
  await page.getByRole('button', { name: 'Create campaign' }).click();
  await expect(page).toHaveURL(/#\/c\/\d+\/dm$/);

  // Characters: a blank character built with the pack, then into the campaign as a copy.
  await page.goto('/#/characters/new');
  await page.getByLabel('Name').fill('Wick');
  await page.getByLabel(/Lantern Lore/).check();
  await page.getByRole('button', { name: 'Create character' }).click();
  await expect(page).toHaveURL(/#\/characters$/);
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Wick' }) });
  await expect(card).toContainText('Needs: Lantern Lore');
  const row = card.getByRole('listitem').filter({ hasText: `${who} table` });
  await expect(row).toContainText('Compatible');
  await row.getByRole('button', { name: 'Add to party' }).click();
  await expect(card.getByText('Added a copy of Wick to the party.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Save back to my account' })).toBeVisible();
});
