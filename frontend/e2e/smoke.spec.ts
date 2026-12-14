import { expect, test, type Page } from '@playwright/test';
import { previewPlayer, signIn } from './helpers';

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

test('DM campaign: search NPCs, open the map pin panel, generate and save an NPC', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await page.getByRole('tab', { name: 'NPCs' }).click();
  await page.getByLabel(/Search name/).fill('brightwater');
  await expect(page.getByRole('button', { name: /Odile Brightwater/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Pipkin/ })).toHaveCount(0);

  await page.getByRole('link', { name: 'Map', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Cragwatch Keep' }).click();
  await expect(page.getByRole('complementary', { name: /Cragwatch Keep/ })).toContainText('Kethra Coalbrow');

  await page.getByRole('link', { name: 'DM view', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('tab', { name: 'NPC generator' }).click();
  await page.getByLabel('Race').selectOption({ label: '🔒 Orc' });
  await page.getByRole('button', { name: 'Generate NPC' }).click();
  await expect(page.getByText(/Race:\s*Orc/)).toBeVisible();
  await page.getByRole('button', { name: 'Reroll Voice' }).click();
  await page.getByRole('button', { name: 'Save NPC' }).click();
  await expect(page.getByText(/^Saved .* to the NPC library\.$/)).toBeVisible();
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

test('Player views: DM previews a player, sees the sheet, and never sees unmet NPCs or DM secrets', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await expect(page.getByRole('banner').getByText('DM view', { exact: true })).toBeVisible();
  await previewPlayer(page, 'Hollis Underbough');
  await expect(page).toHaveURL(/#\/c\/1\/p\/\d+\/sheet/);
  // Wait for the sheet itself: the DM roster also shows Hollis's name and stats until the lazy page loads.
  await expect(page.getByRole('tab', { name: 'People met' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Hollis Underbough' })).toBeVisible();
  await expect(page.getByText('Pass. Perc.')).toHaveCount(1);
  await expect(page.getByRole('banner').getByText('Player view', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'People met' }).click();
  await expect(page.getByRole('heading', { name: 'Odile Brightwater' })).toBeVisible();
  await expect(page.getByText('Veshra')).toHaveCount(0);
  await expect(page.getByText(/paying the cult/)).toHaveCount(0);
  await page.getByRole('tab', { name: 'Wallet' }).click();
  await expect(page.getByText('Starting money').first()).toBeVisible();
  await page.goto(page.url().replace('/sheet', '/combat'));
  await expect(page.getByRole('heading', { name: /Initiative/ })).toBeVisible();
  await expect(page.getByText('Veshra')).toHaveCount(0);
});
