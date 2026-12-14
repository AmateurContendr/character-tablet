import { expect, test, type Page } from '@playwright/test';
import { openNav, previewPlayer, signIn } from './helpers';

async function noConsoleErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

test('campaign list shows the sample campaign and the SRD attribution', async ({ page }) => {
  const errors = await noConsoleErrors(page);
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'The Gullwater Reach' })).toBeVisible();
  await expect(page.getByText('System Reference Document 5.2.1').first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Source code/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('DM view: sidebar sections, NPCs, map pin panel, and the NPC generator', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await expect(page.getByRole('heading', { level: 1, name: 'Party' })).toBeVisible();
  await openNav(page, 'NPCs');
  await expect(page.getByRole('heading', { level: 1, name: 'NPCs' })).toBeVisible();
  const library = page.getByRole('region', { name: 'NPC library' });
  await page.getByLabel(/Search name/).fill('brightwater');
  await expect(library.getByRole('button', { name: /Odile Brightwater/ })).toBeVisible();
  await expect(library.getByRole('button', { name: /Pipkin/ })).toHaveCount(0);

  await openNav(page, 'Map');
  await page.getByRole('button', { name: 'Cragwatch Keep' }).click();
  await expect(page.getByRole('complementary', { name: /Cragwatch Keep/ })).toContainText('Kethra Coalbrow');

  await openNav(page, 'NPCs');
  await page.getByLabel('Race', { exact: true }).selectOption({ label: '🔒 Orc' });
  await page.getByRole('button', { name: 'Generate NPC' }).click();
  await expect(page.getByText(/Race:\s*Orc/)).toBeVisible();
  await page.getByRole('button', { name: 'Reroll Voice' }).click();
  await page.getByRole('button', { name: 'Save NPC' }).click();
  await expect(page.getByText(/^Saved .* to the NPC library\.$/)).toBeVisible();
});

test('DM view: set the current location, reveal it, and a player sees it with its NPCs', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm/here');
  await page.getByLabel('Current location').selectOption({ label: 'Cragwatch Keep' });
  await expect(page.getByRole('heading', { name: 'Cragwatch Keep' })).toBeVisible();
  const reveal = page.getByRole('button', { name: 'Reveal to players' });
  if (await reveal.isVisible()) await reveal.click();
  await expect(page.getByRole('button', { name: 'Revealed · hide' })).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  await openNav(page, 'Current location');
  await expect(page.getByRole('heading', { name: 'Cragwatch Keep' })).toBeVisible();
  await openNav(page, 'NPCs');
  await expect(page.getByRole('heading', { name: 'At Cragwatch Keep' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to DM view' }).click();
  await expect(page.getByRole('banner').getByText('DM view', { exact: true })).toBeVisible();
});

test('DM combat: start the encounter and apply damage', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm/combat');
  await expect(page.getByText(/Round \d+|Not started|Ended/).first()).toBeVisible();
  const start = page.getByRole('button', { name: /^(Start|Restart)$/ });
  if (await start.isVisible()) await start.click();
  await expect(page.getByText(/^Round \d+$/)).toBeVisible();
  const row = page.getByRole('list', { name: 'Initiative order' }).getByRole('listitem').filter({ hasText: 'Snikka Knifeear' });
  const hpBefore = await row.getByRole('meter').getAttribute('aria-valuenow');
  await row.getByLabel(/Amount for Snikka/).fill('2');
  await row.getByRole('button', { name: 'Damage' }).click();
  await expect(row.getByRole('meter')).not.toHaveAttribute('aria-valuenow', hpBefore ?? '');
  await page.getByRole('button', { name: /Next turn/ }).click();
});

test('Player views: DM opens a player view from the home page and never sees unmet NPCs or DM secrets', async ({ page }) => {
  await signIn(page);
  await previewPlayer(page, 'Hollis Underbough');
  await expect(page).toHaveURL(/#\/c\/1\/p\/\d+\/sheet/);
  await expect(page.getByRole('heading', { level: 1, name: 'Hollis Underbough' })).toBeVisible();
  await expect(page.getByText('Pass. Perc.')).toHaveCount(1);
  await expect(page.getByRole('banner').getByText('Player view', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to DM view' })).toBeVisible();
  await page.getByRole('tab', { name: 'Wallet' }).click();
  await expect(page.getByText('Starting money').first()).toBeVisible();

  await openNav(page, 'NPCs');
  await expect(page.getByRole('heading', { name: 'Odile Brightwater' }).first()).toBeVisible();
  await expect(page.getByText('Veshra')).toHaveCount(0);
  await expect(page.getByText(/paying the cult/)).toHaveCount(0);

  await openNav(page, 'Personal items');
  await page.getByRole('button', { name: /^Share / }).first().click();
  await expect(page.getByRole('button', { name: /^Stop sharing / }).first()).toBeVisible();
  await openNav(page, 'Shared items');
  await expect(page.getByText('Held by').first()).toBeVisible();
  await openNav(page, 'Personal items');
  await page.getByRole('button', { name: /^Stop sharing / }).first().click();
  await expect(page.getByRole('button', { name: /^Stop sharing / })).toHaveCount(0);

  await openNav(page, 'Combat');
  await expect(page.getByRole('heading', { name: /Initiative/ })).toBeVisible();
  await expect(page.getByText('Veshra')).toHaveCount(0);
});
