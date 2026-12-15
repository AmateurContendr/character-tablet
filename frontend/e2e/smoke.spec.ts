import { expect, test, type Page } from '@playwright/test';
import { apiCall, openNav, previewPlayer, signIn } from './helpers';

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

test('DM view: horizontal menu, NPC table with filters, map pin panel, and creating an NPC', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  const sections = page.getByRole('navigation', { name: 'Sections' });
  for (const name of ['Notes', 'Party', 'Current Location', 'Map', 'Compendium']) await expect(sections.getByRole('link', { name })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Party' })).toBeVisible();
  // Party's pages are tabs inside Party.
  await expect(page.getByRole('navigation', { name: 'Party pages' }).getByRole('link', { name: 'Party inventory' })).toBeVisible();
  // The side menu (desktop) holds the account, the campaign (its settings, the Campaign Library) and Add-ons, and collapses.
  const side = page.getByRole('complementary', { name: 'Account' });
  if (await side.isVisible()) {
    await expect(side.getByRole('link')).toHaveText([/The Gullwater Reach/, /Campaign Library/, /^Add-ons/, /Account settings/]);
    await expect(side.getByText('Signed in as')).toBeVisible();
    await side.getByRole('button', { name: 'Collapse the side menu' }).click();
    await expect(side.getByText('Signed in as')).toHaveCount(0);
    await side.getByRole('button', { name: 'Expand the side menu' }).click();
  }

  await openNav(page, 'NPCs');
  await expect(page.getByRole('heading', { level: 1, name: 'NPCs' })).toBeVisible();
  const table = page.getByRole('table');
  await page.getByLabel('Search', { exact: true }).fill('brightwater');
  await expect(table.getByRole('button', { name: 'Odile Brightwater' })).toBeVisible();
  await expect(table.getByRole('button', { name: /Pipkin/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear search and filters' }).click();
  await page.getByLabel('Sort by').selectOption('cr');
  await table.getByRole('button', { name: 'Odile Brightwater' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Combat' })).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'Roleplay' })).toBeVisible();
  await sheet.getByRole('button', { name: /close/i }).first().click();

  await sections.getByRole('link', { name: 'Map' }).click();
  await page.getByRole('button', { name: /^Cragwatch Keep \(/ }).click();
  await expect(page.getByRole('complementary', { name: /Cragwatch Keep/ })).toContainText('Kethra Coalbrow');

  await openNav(page, 'NPCs');
  await page.getByRole('link', { name: 'Create NPC' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Create NPC' })).toBeVisible();
  await page.getByLabel('Race', { exact: true }).selectOption({ label: '🔒 Orc' });
  await page.getByRole('button', { name: 'Generate NPC' }).click();
  await expect(page.getByText(/Race:\s*Orc/)).toBeVisible();
  await page.getByRole('button', { name: 'Reroll Voice' }).click();
  await page.getByRole('button', { name: 'Save NPC' }).click();
  await expect(page.getByText(/^Saved .* to the NPC library\.$/)).toBeVisible();
});

test('DM view: add a premade character, then export the campaign and import the file', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await page.getByRole('button', { name: 'Add a premade character' }).click();
  await page.getByLabel('Class', { exact: true }).selectOption('Wizard');
  await page.getByRole('button', { name: 'Add Archibald Fizzwick to the party' }).click();
  await expect(page.getByRole('heading', { name: 'Archibald Fizzwick' })).toBeVisible();

  await page.goto('/#/c/1/dm/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download campaign file' }).click();
  const file = await (await download).path();
  const { readFileSync } = await import('node:fs');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  expect(data.format).toBe('character-tablet-campaign/1');
  expect(data.players.map((p: { name: string }) => p.name)).toContain('Archibald Fizzwick');

  data.campaign.name = `Exported copy ${test.info().project.name}`;
  await page.goto('/#/');
  await page.getByLabel('Import a campaign file').setInputFiles({ name: 'copy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page).toHaveURL(/#\/c\/\d+\/dm$/);
  const cid = Number(/#\/c\/(\d+)\/dm/.exec(page.url())![1]);
  await expect(page.getByRole('heading', { name: 'Archibald Fizzwick' })).toBeVisible();

  // Clean up so the other device project starts from the same campaign.
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}`);
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  for (const p of players.filter((x) => x.name === 'Archibald Fizzwick')) await apiCall(page, 'DELETE', `/api/creatures/${p.id}`);
});

test('DM view: set the current location, reveal it, and a player sees it with its NPCs', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm/here');
  await page.getByLabel('Current location', { exact: true }).selectOption({ label: 'Cragwatch Keep' });
  await expect(page.getByRole('heading', { name: 'Cragwatch Keep' })).toBeVisible();
  const reveal = page.getByRole('button', { name: 'Reveal to players' });
  if (await reveal.isVisible()) await reveal.click();
  await expect(page.getByRole('button', { name: 'Revealed · hide' })).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  await openNav(page, 'Current Location');
  await expect(page.getByRole('heading', { name: 'Cragwatch Keep' })).toBeVisible();
  await openNav(page, 'NPCs');
  await expect(page.getByRole('heading', { name: 'At Cragwatch Keep' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to DM view' }).click();
  await expect(page.getByRole('banner').getByText('DM view', { exact: true })).toBeVisible();
});

test('DM combat: start the current encounter, apply damage, end it and find it in the history', async ({ page }) => {
  await signIn(page);
  // A failed earlier run may have left the sample encounter ended.
  const encs = await apiCall<{ id: number; name: string; status: string }[]>(page, 'GET', '/api/campaigns/1/encounters');
  const sample = encs.find((e) => e.name === 'Ambush at the Hollow Well');
  if (sample?.status === 'ended') await apiCall(page, 'POST', `/api/encounters/${sample.id}/start`);
  await page.goto('/#/c/1/dm');
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Combat' }).click();
  await expect(page.getByRole('heading', { name: 'Current encounter' })).toBeVisible();
  await expect(page.getByText(/Round \d+|Not started|Ended/).first()).toBeVisible();
  const start = page.getByRole('button', { name: /^(Start|Restart)$/ });
  if (await start.isVisible()) await start.click();
  await expect(page.getByText(/^Round \d+$/)).toBeVisible();
  const row = page.getByRole('list', { name: 'Initiative order' }).getByRole('listitem').filter({ hasText: 'Snikka Knifeear' });
  const hpBefore = await row.getByRole('meter').getAttribute('aria-valuenow');
  await row.getByLabel(/Amount for Snikka/).fill('2');
  await row.getByRole('button', { name: 'Damage' }).click();
  await expect(row.getByRole('meter')).not.toHaveAttribute('aria-valuenow', hpBefore ?? '');
  await expect(page.getByRole('list', { name: 'Encounter log' })).toContainText('Snikka Knifeear takes 2 damage');
  await page.getByRole('button', { name: /Next turn/ }).click();

  // End it: it moves to the history, with its log.
  await page.getByRole('button', { name: 'End', exact: true }).click();
  const past = page.getByRole('list', { name: 'Past encounters' }).getByRole('listitem').filter({ hasText: 'Ambush at the Hollow Well' });
  await past.locator('button[aria-expanded]').click();
  await expect(past.getByRole('list', { name: 'Encounter log' })).toContainText('Encounter started');
  await expect(past.getByText('At the end')).toBeVisible();
  // Run it again for the next test run.
  await past.getByRole('button', { name: 'Run again' }).click();
  await expect(page.getByRole('heading', { name: 'Ambush at the Hollow Well' })).toBeVisible();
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

});
