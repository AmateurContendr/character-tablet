import { expect, test } from '@playwright/test';
import { apiCall, openSideMenu, previewPlayer, signIn, stopScrying } from './helpers';
import { png, zip } from './files';

// Original test content only: flat-colour squares and invented item names.
const MENU = {
  schema: 'commission-menu/1', title: 'The Copper Kettle Workshop', currency: 'gp', rules: ['One charm per item.'],
  rarities: ['Plain', 'Fancy'],
  steps: [
    { key: 'base', title: 'Choose item', required: true, options: [
      { id: 'ladle', name: 'Ladle', group: 'Tools', cost: 2, days: 1, tags: ['metal'] },
      { id: 'scarf', name: 'Scarf', group: 'Clothes', cost: 3, days: 1, tags: ['cloth'] },
    ] },
    { key: 'charm', title: 'Charm', options: [
      { id: 'warm', name: 'Ever-warm', cost: 5, days: 2, rarity: 'Fancy', effect: 'Stays pleasantly warm.' },
      { id: 'shiny', name: 'Mirror-bright', cost: 4, days: 1, requires_any: ['metal'], restriction: 'Metal items only' },
    ] },
  ],
};

async function reset(page: import('@playwright/test').Page) {
  for (const key of ['shard-tracker', 'item-commission']) await apiCall(page, 'PATCH', `/api/campaigns/1/addons/${key}`, { enabled: false, visible_to_players: true });
}

// Leave the add-ons off for the other tests (their side-menu checks).
test.afterEach(async ({ page }) => { await reset(page); });

test('add-ons: switch on the shard tracker, upload a pack, show a shard to players', async ({ page }) => {
  await signIn(page);
  await reset(page);
  await page.goto('/#/c/1/dm');
  let menu = await openSideMenu(page);
  await menu.getByRole('link', { name: /^Add-ons/ }).click();
  await expect(page.getByRole('heading', { name: 'Add-ons', level: 1 })).toBeVisible();
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Shard tracker' }) });
  await card.getByRole('button', { name: 'Switch on' }).click();
  await card.getByRole('link', { name: 'Open' }).click();

  const pack = zip({
    'aligned/Base.png': png(20, 30), 'aligned/Shard-01.png': png(20, 30), 'aligned/Shard-02.png': png(20, 30), 'Full-Preview.png': png(20, 30),
  });
  await page.getByLabel('Upload a tracker pack').setInputFiles({ name: 'tracker.zip', mimeType: 'application/zip', buffer: pack });
  await expect(page.getByText(/\d \/ 2 shards found/).last()).toBeVisible();
  // Start from nothing found (an earlier run may have left shards marked).
  for (const id of ['Shard-01', 'Shard-02']) await apiCall(page, 'PUT', `/api/campaigns/1/addons/shard-tracker/pieces/${id}`, { found: false });
  await page.reload();
  await expect(page.getByText('0 / 2 shards found').last()).toBeVisible();
  const shard = page.getByRole('button', { name: /Shard 02/ });
  await shard.click();
  await expect(shard).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('1 / 2 shards found').last()).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Shard tracker' }).click();
  await expect(page.getByText('1 / 2 shards found').last()).toBeVisible();
  await expect(page.getByText('Found', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Shard 01/ })).toHaveCount(0);
});

test('add-ons: a player commissions an item, the DM approves it, the player names it', async ({ page }) => {
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/item-commission', { enabled: true });
  await page.goto('/#/c/1/dm/addons/item-commission');
  await page.getByLabel('Upload a commission menu').setInputFiles({ name: 'menu.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(MENU)) });
  await expect(page.getByText('2 steps, 4 options, prices in gp.')).toBeVisible();
  // The DM adds an option in the menu editor.
  await page.getByText('Edit the menu: add, change or remove options').click();
  await page.locator('summary', { hasText: 'Charm' }).click();
  await page.getByRole('button', { name: 'Add option' }).first().click();
  const form = page.getByRole('form', { name: 'New option in Charm' });
  await form.getByLabel('Name').fill('Sparkly');
  await form.getByLabel('Cost (gp)').fill('1');
  await form.getByRole('button', { name: 'Add option' }).click();
  await expect(page.getByText('2 steps, 5 options, prices in gp.')).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Item commissions' }).click();
  await page.getByLabel('Choose item').selectOption('scarf');
  // A restricted option doesn't fit a scarf, so players can't pick it.
  await expect(page.getByLabel('Charm').locator('option', { hasText: 'Mirror-bright' })).toHaveCount(0);
  await expect(page.getByLabel('Charm').locator('option', { hasText: 'Sparkly' })).toHaveCount(1);
  await page.getByLabel('Charm').selectOption('warm');
  await expect(page.getByText('Total: 8 gp · 3 days')).toBeVisible();
  const name = `Cosy Scarf ${Date.now()}`;
  await page.getByRole('button', { name: 'Send to the DM' }).click();
  await expect(page.getByText('Sent to the DM for approval.')).toBeVisible();

  await stopScrying(page);
  await page.goto('/#/c/1/dm/addons/item-commission');
  const req = page.getByRole('article').filter({ hasText: 'Waiting for the DM' }).first();
  await req.getByLabel(/Charge 8 gp/).uncheck();
  await req.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByRole('heading', { name: 'Approved, not yet named' })).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  await expect(page).toHaveURL(/#\/c\/1\/p\/\d+/);
  const pid = /#\/c\/1\/p\/(\d+)/.exec(page.url())![1];
  await page.goto(`/#/c/1/p/${pid}/addons/item-commission`);
  const ready = page.getByRole('article').filter({ hasText: 'Approved: name it' }).first();
  await ready.getByLabel('Name the item').fill(name);
  await ready.getByRole('button', { name: 'Add to my inventory' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText('Delivered').first()).toBeVisible();
});
