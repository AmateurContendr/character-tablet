import { expect, test, type Page } from '@playwright/test';
import { apiCall, openNav, openSideMenu, previewPlayer, signIn, stopScrying } from './helpers';

async function noConsoleErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

test('campaign list shows the sample campaign; SRD attribution and source link are on About & Legal', async ({ page }) => {
  const errors = await noConsoleErrors(page);
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Your Campaigns' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Campaigns', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^Your Campaigns/ })).toBeVisible();
  await expect(page.getByRole('main').getByRole('heading', { name: 'The Gullwater Reach' })).toBeVisible();
  // No page footer; no legal text or source link on the main pages.
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await expect(page.getByText('System Reference Document 5.2.1')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Source code/ })).toHaveCount(0);
  // About & Legal (with Privacy on the same page) is one quiet link at the bottom of the vertical menu.
  const menu = await openSideMenu(page);
  await expect(menu.getByRole('navigation', { name: 'About this app' }).getByRole('link')).toHaveText(['About & Legal']);
  await menu.getByRole('link', { name: /About & Legal/ }).click();
  await expect(page.getByText('System Reference Document 5.2.1').first()).toBeVisible();
  await expect(page.getByText('System Reference Document 5.1').first()).toBeVisible();
  const legal = page.getByRole('navigation', { name: 'Legal' });
  await expect(legal.getByRole('link', { name: 'Source code (AGPL-3.0)' })).toBeVisible();
  await expect(legal.getByRole('link', { name: 'Privacy' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Privacy', level: 2 })).toBeVisible();
  await page.goto('/#/privacy'); // the old address opens the same page
  await expect(page).toHaveURL(/#\/about$/);
  expect(errors).toEqual([]);
});

test('Create New Campaign: open Campaigns from Home and start an empty campaign', async ({ page }) => {
  await signIn(page);
  // The form lives on its own page now, not on Home.
  await expect(page.getByLabel('Start an empty campaign named')).toHaveCount(0);
  await page.getByRole('link', { name: 'Campaigns', exact: true }).click();
  await page.getByRole('link', { name: 'Create New Campaign' }).click();
  await expect(page).toHaveURL(/#\/campaigns\/new$/);
  await page.getByRole('link', { name: 'Back to Campaigns' }).click();
  await expect(page).toHaveURL(/#\/campaigns$/);
  const campaign = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'The Gullwater Reach' }) });
  await expect(campaign.getByRole('button', { name: /Scrying/ })).toHaveCount(0);
  await expect(campaign).toBeVisible();
  if (await campaign.getByRole('button', { name: 'Set Active' }).isVisible()) {
    await campaign.getByRole('button', { name: 'Set Active' }).click();
  }
  await expect(campaign.getByText('Active', { exact: true })).toBeVisible();
  await campaign.getByRole('link', { name: 'View', exact: true }).click();
  await expect(page.getByText('Campaign summary')).toBeVisible();
  for (const name of ['Currency', 'Characters', 'Bastions']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('link', { name: 'Back to campaigns' }).click();
  await campaign.getByRole('link', { name: 'Manage', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export campaign' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete campaign' })).toBeVisible();
  await expect(page).toHaveURL(/#\/c\/1\/dm\/settings$/);
  await page.goBack();
  await page.getByRole('link', { name: 'Create New Campaign' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Create New Campaign' })).toBeVisible();
  await expect(page.getByLabel('Import a campaign')).toBeAttached();
  await expect(page.getByText('Restore from an export ZIP', { exact: true })).toHaveCount(0); // backups: Account settings
  const name = `Empty test campaign ${test.info().project.name}`;
  await page.getByLabel('Start an empty campaign named').fill(name);
  await page.getByRole('button', { name: 'Create campaign' }).click();
  await expect(page).toHaveURL(/#\/c\/\d+\/dm$/);
  const cid = Number(/#\/c\/(\d+)\/dm/.exec(page.url())![1]);
  const saved = await apiCall<{ name: string }>(page, 'GET', `/api/campaigns/${cid}`);
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}`, { name: saved.name });
  const rows = await apiCall<{ id: number; token: string }[]>(page, 'GET', '/api/pending-campaigns');
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}/pending/${rows.find(c => c.id === cid)!.token}`);
});

test('DM view: horizontal menu, NPC table with filters, map pin panel, and creating an NPC', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  const sections = page.getByRole('navigation', { name: 'Sections' });
  // Home, then the main pages, in this order. The campaign title is centered in the top bar and opens the Campaign page.
  await expect(sections.getByRole('link')).toHaveText(['Home', 'Play', 'Journal', 'Location', 'Library']);
  // Home: title with a settings gear, notifications, players, current location.
  await expect(page.getByRole('heading', { level: 1, name: 'The Gullwater Reach' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Campaign', exact: true })).toBeVisible();
  await page.getByRole('banner').getByRole('link', { name: 'The Gullwater Reach' }).click();
  await expect(page).toHaveURL(/#\/c\/1\/dm\/settings$/);
  await sections.getByRole('link', { name: 'Home', exact: true }).click();
  for (const h of ['Notifications', 'Current location', 'Players']) await expect(page.getByRole('heading', { name: h, exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Players' }).getByRole('link', { name: /Hollis Underbough/ })).toBeVisible();
  // Party management lives within Exploration; the shared Play tabs stay the same.
  await sections.getByRole('link', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Exploration' })).toBeVisible();
  const playTabs = page.getByRole('navigation', { name: 'Play pages' });
  await expect(playTabs.getByRole('link')).toHaveText(['Exploration', 'Combat']);
  await expect(page.getByRole('button', { name: 'Add player', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add a premade character' })).toBeVisible();
  await page.getByRole('list', { name: 'Party member tiles' }).getByRole('link', { name: 'Hollis Underbough' }).click();
  await expect(page).toHaveURL(/\/dm\/play\/exploration\/characters\/\d+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Hollis Underbough' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to Exploration' }).click();
  await page.getByRole('link', { name: 'Party inventory', exact: true }).click();
  await expect(page).toHaveURL(/\/dm\/play\/exploration\/inventory$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Party inventory' })).toBeVisible();
  await playTabs.getByRole('link', { name: 'Exploration' }).click();
  await page.getByRole('link', { name: 'Character edits', exact: true }).click();
  await expect(page).toHaveURL(/\/dm\/play\/exploration\/character-edits$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Character edits' })).toBeVisible();
  // Vault's and Notes' pages.
  const vertical = await openSideMenu(page);
  await expect(vertical.getByRole('link', { name: 'Journal', exact: true })).toHaveCount(0);
  await vertical.getByRole('link', { name: 'Vault', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Vault pages' }).getByRole('link')).toHaveText(['Items', 'Lore documents', 'NPCs', 'Encounters']);
  await sections.getByRole('link', { name: 'Journal', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Journal pages' }).getByRole('link')).toHaveText(['DM notes', 'Quests', 'Player notes', 'Library bookmarks']);
  await sections.getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('tablist', { name: 'Library sections' }).getByRole('tab')).toHaveText(['Creatures', 'Spells', 'Weapons', 'Items', 'Potions', 'Food', 'Rules', 'My homebrew', 'My books']);
  await page.getByRole('tab', { name: 'Food' }).click();
  await expect(page.getByRole('table', { name: 'Food' })).toContainText('Rations');
  // The app's own food and drink (App-made): weight, price, how long it keeps and its attributes; filter by storage.
  await expect(page.getByRole('table', { name: 'Food' })).toContainText('Jerky (bundle)');
  await page.getByLabel('Keeps').selectOption('perishable');
  await expect(page.getByRole('table', { name: 'Food' })).not.toContainText('Hardtack');
  await expect(page.getByRole('table', { name: 'Food' })).toContainText('Perishable');
  await page.getByLabel('Keeps').selectOption('');
  // Enabled add-ons and account links.
  const side = page.getByRole('complementary', { name: 'Account' });
  if (await side.isVisible()) {
    await expect(side.getByRole('link')).toHaveText([/^Currency/, /^Vault/, /^Scrying/, /^Add-ons/, /Account settings/, /About & Legal/]);
    await expect(side.getByRole('heading', { name: 'Campaign', exact: true })).toHaveCount(0);
    await expect(side.getByText('Signed in as')).toHaveCount(0);
    await side.getByRole('button', { name: 'Collapse the side menu' }).click();
    await expect(side.getByText('Scrying')).toHaveCount(0);
    await side.getByRole('button', { name: 'Expand the side menu' }).click();
  }

  await openNav(page, 'NPCs', 'Vault');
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

  await openNav(page, 'Map');
  await page.getByRole('button', { name: /^Cragwatch Keep \(/ }).click();
  await expect(page.getByRole('complementary', { name: /Cragwatch Keep/ })).toContainText('Kethra Coalbrow');

  await openNav(page, 'NPCs', 'Vault');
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
  await page.goto('/#/c/1/dm/party');
  await page.getByRole('button', { name: 'Add a premade character' }).click();
  await page.getByLabel('Class', { exact: true }).selectOption('Wizard');
  await page.getByRole('button', { name: 'Add Archibald Fizzwick to the party' }).click();
  await expect(page.getByRole('heading', { name: 'Archibald Fizzwick' })).toBeVisible();

  await page.goto('/#/c/1/dm/settings');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export campaign' }).click();
  const got = await download;
  expect(got.suggestedFilename()).toBe('the-gullwater-reach.tablet');
  const { readFileSync } = await import('node:fs');
  const buffer = readFileSync(await got.path());
  expect(buffer.subarray(0, 2).toString()).toBe('PK'); // a ZIP: campaign.json, tablet.json and the maps

  await page.goto('/#/');
  await page.getByRole('link', { name: 'Campaigns', exact: true }).click();
  await page.getByRole('link', { name: 'Create New Campaign' }).click();
  await page.getByLabel('Import a campaign').setInputFiles({ name: 'copy.tablet', mimeType: 'application/octet-stream', buffer });
  await expect(page).toHaveURL(/#\/c\/\d+\/dm$/);
  const cid = Number(/#\/c\/(\d+)\/dm/.exec(page.url())![1]);
  await expect(page.getByRole('list', { name: 'Players' }).getByRole('link', { name: /Archibald Fizzwick/ })).toBeVisible();

  // Clean up so the other device project starts from the same campaign.
  const saved = await apiCall<{ name: string }>(page, 'GET', `/api/campaigns/${cid}`);
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}`, { name: saved.name });
  const rows = await apiCall<{ id: number; token: string }[]>(page, 'GET', '/api/pending-campaigns');
  await apiCall(page, 'DELETE', `/api/campaigns/${cid}/pending/${rows.find(c => c.id === cid)!.token}`);
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  for (const p of players.filter((x) => x.name === 'Archibald Fizzwick')) await apiCall(page, 'DELETE', `/api/creatures/${p.id}`);
});

test('DM view: set the current location, reveal it, and a player sees it with its NPCs', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm/here'); // the old address still works
  await expect(page).toHaveURL(/#\/c\/1\/dm\/location$/);
  await page.getByRole('button', { name: 'View other locations' }).click();
  await page.getByRole('dialog', { name: 'Locations' }).getByRole('button', { name: /^Cragwatch Keep/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Cragwatch Keep' })).toBeVisible();
  const go = page.getByRole('button', { name: 'Party goes here' });
  if (await go.isVisible()) await go.click();
  await expect(page.getByText('The party is here')).toBeVisible();
  // Info: nicknames and population.
  const pop = `about 40 (${test.info().project.name})`;
  await page.getByLabel('Population', { exact: true }).fill(pop);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Population', { exact: true })).toHaveValue(pop);
  await openNav(page, 'NPCs', 'Location');
  await expect(page.getByRole('heading', { name: 'NPCs at Cragwatch Keep' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kethra Coalbrow', exact: true })).toBeVisible();
  await openNav(page, 'Info', 'Location');
  const reveal = page.getByRole('button', { name: 'Reveal to players' });
  if (await reveal.isVisible()) await reveal.click();
  await expect(page.getByRole('button', { name: 'Revealed · hide' })).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  await openNav(page, 'Location');
  await expect(page.getByRole('heading', { name: 'Cragwatch Keep' })).toBeVisible();
  await openNav(page, 'NPCs');
  await expect(page.getByRole('heading', { name: 'At Cragwatch Keep' })).toBeVisible();
  await stopScrying(page);
});

test('DM combat: start the current encounter, apply damage, end it and find it in the history', async ({ page }) => {
  await signIn(page);
  // A failed earlier run may have left the sample encounter ended.
  const encs = await apiCall<{ id: number; name: string; status: string }[]>(page, 'GET', '/api/campaigns/1/encounters');
  const sample = encs.find((e) => e.name === 'Ambush at the Hollow Well');
  if (sample?.status === 'ended') await apiCall(page, 'POST', `/api/encounters/${sample.id}/start`);
  await page.goto('/#/c/1/dm/combat');
  await expect(page.getByRole('heading', { name: 'Current encounter' })).toBeVisible();
  // Run the sample encounter with its Play button in the encounter list.
  await page.getByRole('button', { name: 'Play Ambush at the Hollow Well' }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'Ambush at the Hollow Well' })).toBeVisible();
  await expect(page.getByText(/Round \d+|Not started|Ended/).first()).toBeVisible();
  const start = page.getByRole('button', { name: /^(Start|Restart)$/ });
  if (await start.isVisible()) await start.click();
  await expect(page.getByText(/^Round \d+$/)).toBeVisible();
  const active = await apiCall<{ name: string; participants: { kind: string; creature: { name: string } }[] }>(page, 'GET', `/api/encounters/${sample!.id}`);
  for (const part of active.participants.filter(p => p.kind === 'player')) {
    const tile = page.getByRole('list', { name: 'Party member tiles' }).getByRole('article', { name: part.creature.name, exact: true });
    await expect(tile.getByText(/Initiative:/)).toBeVisible();
    await expect(tile.getByRole('img', { name: /Action.*Reaction/ })).toBeVisible();
  }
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

test('Initiative: enter rolls for the party, one roll for all NPCs, drag a combatant out of order', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await page.goto('/#/c/1/dm/combat');
  await expect(page.getByRole('heading', { name: 'Current encounter' })).toBeVisible();
  // Run the sample encounter with its Play button in the encounter list.
  await page.getByRole('button', { name: 'Play Ambush at the Hollow Well' }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'Ambush at the Hollow Well' })).toBeVisible();
  await page.getByRole('button', { name: 'Set Initiative…' }).click();
  const sheet = page.getByRole('dialog', { name: 'Set Initiative' });
  await sheet.getByRole('button', { name: /Enter rolls/ }).click();
  let first = true;
  for (let i = 0; i < 20; i++) {
    const q = sheet.getByLabel(/roll for Initiative\?$/);
    if (await q.isVisible()) {
      await q.fill(first ? '20' : '5');
      first = false;
      await sheet.getByRole('button', { name: 'Next' }).click();
      continue;
    }
    await sheet.getByText('One roll for all NPCs').click();
    await sheet.getByRole('button', { name: 'Next' }).click();
    await sheet.getByLabel('The d20 you rolled for all NPCs').fill('12');
    await sheet.getByRole('button', { name: 'Set turn order' }).click();
    break;
  }
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('list', { name: 'Enemies combatants' })).toBeVisible();
  const order = page.getByRole('list', { name: 'Initiative order' });
  const rows = order.locator(':scope > li');
  const lastName = (await rows.last().locator('strong').first().innerText()).replace(/^▶ /, '');
  // Drag the last combatant to the top: it is marked with * (placed out of Initiative order).
  await rows.last().getByRole('button', { name: /^Drag / }).dragTo(rows.first().getByRole('button', { name: /^Drag / }), { targetPosition: { x: 5, y: 2 } });
  await expect(rows.first()).toContainText(lastName);
  await expect(rows.first()).toContainText('placed out of Initiative order');
  await page.getByRole('button', { name: 'Back to Initiative order' }).click();
  await expect(rows.first()).not.toContainText(lastName);
  await expect(page.getByText('placed out of Initiative order')).toHaveCount(0);
});

test('Player views: DM opens a player view from the home page and never sees unmet NPCs or DM secrets', async ({ page }) => {
  await signIn(page);
  await previewPlayer(page, 'Hollis Underbough');
  await expect(page).toHaveURL(/#\/c\/1\/p\/\d+\/sheet/);
  await expect(page.getByRole('heading', { level: 1, name: 'Hollis Underbough' })).toBeVisible();
  await expect(page.getByText('Pass. Perc.')).toHaveCount(1);
  await expect(page.getByRole('banner').getByText('Scrying', { exact: true })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Scrying', exact: true })).toBeVisible();
  await expect(page.getByRole('banner').getByText('Hollis Underbough', { exact: true })).toBeVisible();
  // Combat stays core but is hidden from the menus pending Play.
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Combat' })).toHaveCount(0);
  const vertical = await openSideMenu(page);
  await expect(vertical.getByRole('link', { name: 'Combat' })).toHaveCount(0);
  await expect(vertical.getByRole('link', { name: 'Journal', exact: true })).toHaveCount(0);
  const sheetUrl = page.url();
  await page.goto(sheetUrl.replace(/\/sheet$/, '/combat'));
  await expect(page).toHaveURL(/#\/c\/1\/p\/\d+\/combat/);
  await page.goto(sheetUrl);
  await page.getByText('Transaction history', { exact: true }).click();
  await expect(page.getByText('Starting money').first()).toBeVisible();

  await openNav(page, 'NPCs');
  // Player view top menu order, and NPCs as a table.
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link')).toHaveText(['Home', 'Play', 'Character', 'Journal', 'Location', 'Library']);
  const npcTable = page.getByRole('table', { name: 'NPCs' });
  await expect(npcTable.getByRole('button', { name: 'Odile Brightwater' })).toBeVisible();
  await npcTable.getByRole('button', { name: 'Odile Brightwater' }).click();
  await expect(page.getByRole('dialog', { name: 'Odile Brightwater' }).getByLabel('My notes')).toBeVisible();
  await page.getByRole('dialog', { name: 'Odile Brightwater' }).getByRole('button', { name: /close/i }).first().click();
  await expect(page.getByText('Veshra')).toHaveCount(0);
  await expect(page.getByText(/paying the cult/)).toHaveCount(0);

  await openNav(page, 'Character');
  // The inventory is a preview table; opening an item shows the rest and the Share button.
  const inventory = page.getByRole('table', { name: 'Inventory' });
  await expect(inventory.getByRole('columnheader')).toHaveText(['Name', 'Type', 'Weight', 'GP value']);
  await inventory.getByRole('row').nth(1).getByRole('button').click();
  const item = page.getByRole('dialog');
  await item.getByRole('button', { name: /^Share / }).click();
  await expect(item.getByRole('button', { name: /^Stop sharing / })).toBeVisible();
  await expect(page.getByText('Held by').first()).toBeAttached();
  await item.getByRole('button', { name: /^Stop sharing / }).click();
  await expect(item.getByRole('button', { name: /^Stop sharing / })).toHaveCount(0);

});

test('DM vault: keep an item hidden, leave it at a location, then give it to a player', async ({ page }) => {
  await signIn(page);
  const name = `E2E Owl Key ${test.info().project.name}`;
  await page.goto('/#/c/1/dm/vault');
  await expect(page.getByRole('heading', { level: 1, name: 'Vault items' })).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Add to Vault' }).click();
  const table = page.getByRole('table', { name: 'Vault items' });
  await expect(table.getByRole('columnheader')).toHaveText(['Name', 'Type', 'Weight', 'GP value', 'Give']);
  const give = page.getByRole('button', { name: `Give ${name}`, exact: true });
  const sheet = page.getByRole('dialog', { name: `Give ${name}` });

  // Into a location: it leaves the Vault and shows on that location's page.
  await give.click();
  await expect(sheet.getByRole('radio', { name: 'Hollis Underbough' })).toBeVisible();
  await expect(sheet.getByText(/party fund/i)).toHaveCount(0);
  await sheet.getByRole('radio', { name: 'A location' }).check();
  await expect(sheet.getByRole('button', { name: 'Give', exact: true })).toBeDisabled();
  const [place] = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/locations');
  await sheet.getByLabel('Location', { exact: true }).selectOption(String(place!.id));
  await sheet.getByRole('button', { name: 'Give', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: `${name} is now at` })).toBeVisible();
  await expect(give).toHaveCount(0);

  // From the location to a character.
  await page.goto(`/#/c/1/dm/location?at=${place!.id}`);
  await give.click();
  await expect(sheet.getByRole('radio', { name: 'Back to the Vault' })).toBeVisible();
  await sheet.getByRole('radio', { name: 'Hollis Underbough' }).check();
  await sheet.getByRole('button', { name: 'Give', exact: true }).click();
  await expect(give).toHaveCount(0);

  // Clean up so the other device project starts the same.
  const items = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/items');
  for (const i of items.filter((x) => x.name === name)) await apiCall(page, 'DELETE', `/api/items/${i.id}`);
});

test('Play has the same Exploration and Combat tabs for DM and player', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  const navigation = page.getByRole('navigation', { name: 'Sections' });
  const tabs = page.getByRole('navigation', { name: 'Play pages' });
  const locationInHeader = async () => {
    const header = page.getByTestId('play-header');
    await expect(header.getByRole('heading', { name: 'Current location' })).toBeVisible();
    await expect.poll(() => header.evaluate(el => {
      const title = el.querySelector('h1')!.getBoundingClientRect();
      const location = el.querySelector('section')!.getBoundingClientRect();
      return window.matchMedia('(min-width: 768px)').matches ? location.left > title.left : location.top > title.top;
    })).toBe(true);
  };
  await navigation.getByRole('link', { name: 'Play', exact: true }).click();
  await expect(tabs.getByRole('link')).toHaveText(['Exploration', 'Combat']);
  await expect(tabs.getByRole('link', { name: 'Exploration' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Party status' })).toBeVisible();
  const party = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  const tiles = page.getByRole('list', { name: 'Party member tiles' });
  await expect(tiles.getByRole('article')).toHaveCount(party.length);
  for (const p of party) {
    const tile = tiles.getByRole('article', { name: p.name, exact: true });
    await expect(tile.getByRole('heading', { name: 'Hit points and conditions' })).toBeVisible();
    await expect(tile.getByRole('meter', { name: 'Hit points' })).toBeVisible();
    await expect(tile.getByRole('button', { name: 'Damage', exact: true })).toBeVisible();
    await expect(tile.getByRole('heading', { name: 'Cast spells' })).toBeVisible();
    await expect(tile.getByRole('heading', { name: 'Spell slots' })).toBeVisible();
    await expect(tile.getByRole('heading', { name: 'Encounter status' })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Edit character', exact: true })).toHaveCount(0);
  await locationInHeader();
  await tabs.getByRole('link', { name: 'Combat' }).click();
  await expect(page.getByRole('heading', { name: 'Current encounter' })).toBeVisible();
  await expect(tiles.getByRole('article')).toHaveCount(party.length);
  for (const p of party) {
    const tile = tiles.getByRole('article', { name: p.name, exact: true });
    await expect(tile.getByRole('meter', { name: 'Hit points' })).toBeVisible();
    await expect(tile.getByRole('heading', { name: 'Encounter status' })).toBeVisible();
    await expect(tile.getByRole('heading', { name: 'Spell slots' })).toBeVisible();
    await expect(tile.getByRole('heading', { name: 'Cast spells' })).toHaveCount(0);
  }
  await locationInHeader();
  await expect(tabs.getByRole('link', { name: 'Combat' })).toHaveAttribute('aria-current', 'page');

  await previewPlayer(page, 'Hollis Underbough');
  try {
    await navigation.getByRole('link', { name: 'Play', exact: true }).click();
    await expect(tabs.getByRole('link')).toHaveText(['Exploration', 'Combat']);
    await expect(page.getByRole('heading', { name: 'Cast spells' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Spell slots' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Edit character', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Personal items' })).toHaveCount(0);
    await locationInHeader();
    await navigation.getByRole('link', { name: 'Character', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Abilities' })).toBeVisible();
    for (const name of ['Saving throws', 'Skills']) {
      const list = page.getByRole('list', { name, exact: true });
      await expect(list.getByRole('listitem').first()).toBeVisible();
      await expect.poll(() => list.getByRole('listitem').evaluateAll(rows =>
        rows.every((row, index) => index === 0 || row.getBoundingClientRect().top > rows[index - 1]!.getBoundingClientRect().top)
      )).toBe(true);
    }
    await expect(page.getByRole('heading', { name: 'Personal items' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Wallet', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cast spell', exact: true })).toHaveCount(0);
    await page.getByRole('link', { name: 'Edit character', exact: true }).click();
    await expect(page).toHaveURL(/\/sheet\/edit$/);
    await expect(page.getByRole('heading', { name: 'Edit character sheet' })).toBeVisible();
    const backstory = page.getByLabel('Backstory');
    await expect(backstory).toBeEditable();
    const original = await backstory.inputValue();
    await backstory.fill(original + ' (Proposed change)');
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect(page).toHaveURL(/\/sheet$/);
    await expect(page.getByText('1 awaiting DM approval', { exact: true })).toBeVisible();
    await navigation.getByRole('link', { name: 'Play', exact: true }).click();
    await tabs.getByRole('link', { name: 'Combat' }).click();
    await expect(tabs.getByRole('link', { name: 'Combat' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: 'Hit points and conditions' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Personal items' })).toHaveCount(0);
    await locationInHeader();
    await expect(page.getByRole('link', { name: '+ Create Encounter' })).toHaveCount(0);
  } finally {
    await stopScrying(page);
  }
  await page.goto('/#/c/1/dm/party/character-edits');
  const pending = page.getByRole('region', { name: 'Awaiting approval' });
  await expect(pending.getByText('Proposed', { exact: true }).first()).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await pending.getByRole('button', { name: 'Reject' }).first().click();
  await expect(page.getByRole('region', { name: 'Reviewed requests' }).getByText('rejected', { exact: true }).first()).toBeVisible();
});
