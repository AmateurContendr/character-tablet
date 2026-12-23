import { expect, test } from '@playwright/test';
import { apiCall, importFile, openSideMenu, previewPlayer, signIn, stopScrying, tabletpack } from './helpers';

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

/** Every category in order, with its add-ons as the sample campaign first lists them: active, inactive, coming soon. */
const LISTED: [string, string[]][] = [
  ['Scheduling', ['Session Manager']],
  ['Time', ['Calendar', 'Downtime Manager']],
  ['World & Exploration', ['Loot Drops', 'Shops', 'Bastion', 'Battle map', 'Currency', 'Faction reputation', 'Travel']],
  ['Story', ['Shard tracker']],
  ['Notes & Trackers', ['Relationship map']],
  ['Items', ['Item commissions', 'Scroll scribe', 'Sending stones']],
  ['DM Tools', ['Scrying', 'Vault', 'Encounters']],
];
const COMING_SOON = 11;

async function reset(page: import('@playwright/test').Page) {
  // Found shards are items in someone's inventory: take them out again so other tests see the usual inventories.
  for (let i = 1; i <= 7; i++) {
    await apiCall(page, 'PUT', `/api/campaigns/1/addons/shard-tracker/pieces/Shard-0${i}`, { found: false }).catch(() => undefined);
  }
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/shard-tracker', { enabled: false, visible_to_players: false });
}

/** The shard tracker and item commissions come with a content pack: put the sample campaign on a small test pack. */
async function unlock(page: import('@playwright/test').Page) {
  await importFile(page, 'unlock.tabletpack', tabletpack({ name: 'E2E Unlock', addons: ['shard-tracker', 'item-commission'] }));
  const now = await apiCall<{ packs: { key: string; used: boolean }[] }>(page, 'GET', '/api/campaigns/1/packs');
  const keys = now.packs.filter((p) => p.used).map((p) => p.key);
  await apiCall(page, 'PUT', '/api/campaigns/1/packs', { packs: [...new Set([...keys, 'pack-e2e-unlock'])] });
}

// Leave the add-ons off for the other tests (their side-menu checks).
test.afterEach(async ({ page }) => { await reset(page); });

test('add-ons: switch on the shard tracker, put a found shard in an inventory, show it to players', async ({ page }) => {
  await signIn(page);
  await reset(page);
  await unlock(page);
  await page.goto('/#/c/1/dm');
  let menu = await openSideMenu(page);
  await menu.getByRole('link', { name: /^Add-ons/ }).click();
  await expect(page.getByRole('heading', { name: 'Add-ons', level: 1 })).toBeVisible();
  const main = page.getByRole('main');
  const names = (category: string) => main.getByRole('region', { name: category, exact: true }).getByRole('heading', { level: 3 });
  for (const [category, list] of LISTED) await expect(names(category)).toHaveText(list);
  const soon = main.getByRole('button', { name: 'Coming soon' });
  await expect(soon).toHaveCount(COMING_SOON);
  for (const b of await soon.all()) await expect(b).toBeDisabled();

  // The filter: any mix of active, inactive and coming soon.
  const show = (name: RegExp) => main.getByRole('group', { name: 'Show' }).getByRole('checkbox', { name });
  await show(/^Coming soon/).uncheck();
  await expect(soon).toHaveCount(0);
  await expect(main.getByRole('region', { name: 'Items', exact: true })).toHaveCount(0);
  await show(/^Inactive/).uncheck();
  await expect(main.getByRole('heading', { level: 3 })).toHaveText(['Scrying', 'Vault']);
  await show(/^Active/).uncheck();
  await expect(main.getByText('No add-ons to show.')).toBeVisible();
  for (const s of [/^Active/, /^Inactive/, /^Coming soon/]) await show(s).check();

  // A category closes, stays closed after a reload, and opens again.
  const story = main.getByRole('region', { name: 'Story', exact: true }).getByRole('button', { name: /^Story/ });
  await story.click();
  await expect(names('Story')).toHaveCount(0);
  await page.reload();
  await expect(story).toHaveAttribute('aria-expanded', 'false');
  await story.click();
  await expect(names('Story')).toHaveText(['Shard tracker']);
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Shard tracker' }) });
  await card.getByRole('button', { name: 'Switch on' }).click();
  const forPlayers = card.getByLabel('Enable for Players');
  await expect(forPlayers).not.toBeChecked(); // new add-ons start off for players
  await forPlayers.click();
  await expect(forPlayers).toBeChecked();
  await apiCall(page, 'PUT', '/api/campaigns/1/addons/shard-tracker/scrambled', { scrambled: false });
  await card.getByRole('link', { name: 'Open' }).click();
  await expect(page.getByRole('heading', { name: 'Obelisk', level: 1 })).toBeVisible();
  // No upload and no name field any more.
  await expect(page.getByRole('button', { name: /Use your own images|Change tracker/ })).toHaveCount(0);
  await expect(page.getByLabel('Name shown to players')).toHaveCount(0);

  await page.reload();
  await expect(page.getByText('0 / 7 shards found').last()).toBeVisible();
  const shard = page.getByRole('table', { name: 'Shard list' }).getByRole('row').filter({ has: page.getByText('Shard 02', { exact: true }) });
  await expect(shard.getByLabel('Weight (lb)')).toHaveCount(0);
  await shard.getByRole('button', { name: 'Override weight' }).click();
  await shard.getByLabel('Weight (lb)').fill('33');
  await shard.getByLabel('Weight (lb)').press('Enter');
  await expect(shard.getByRole('button', { name: 'Override weight' })).toHaveText('33');
  const location = shard.getByLabel('Found by / put in');
  await expect(location.locator('optgroup')).toHaveAttribute('label', 'Player inventories');
  await expect(location.locator('option').filter({ hasText: /Vault|Party fund/ })).toHaveCount(0);
  await location.selectOption({ label: 'Hollis Underbough' });
  await shard.getByRole('button', { name: 'Mark found' }).click();
  await expect(page.getByText('1 / 7 shards found').last()).toBeVisible();
  await expect(shard.getByText('with Hollis Underbough: Inventory')).toBeVisible();

  await page.getByRole('button', { name: 'Shatter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Shards', level: 1 })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Assembled obelisk' })).toHaveCount(0);
  await expect(shard.getByText('with Hollis Underbough: Inventory')).toBeVisible();
  await page.getByRole('button', { name: 'Preview assembled' }).click();
  const preview = page.getByRole('dialog', { name: 'Preview assembled' });
  await expect(preview.getByRole('img', { name: 'Assembled obelisk' })).toBeVisible();
  await preview.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('heading', { name: 'Shards', level: 1 })).toBeVisible();
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Assemble', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Shards', level: 1 })).toBeVisible();
  page.once('dialog', async dialog => {
    expect(dialog.message()).toBe('Do you wish to assemble to obelisk?');
    await dialog.accept();
  });
  await page.getByRole('button', { name: 'Assemble', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Obelisk', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Shatter', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Preview assembled' })).toHaveCount(0);

  await previewPlayer(page, 'Hollis Underbough');
  menu = await openSideMenu(page);
  await expect(menu.getByRole('link', { name: 'Combat', exact: true })).toHaveCount(0);
  await menu.getByRole('region', { name: 'Story' }).getByRole('link', { name: 'Shard tracker' }).click();
  await expect(page.getByText('1 / 7 shards found').last()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Shard list' }).getByText('33', { exact: true })).toBeVisible();
  await expect(page.getByText('Hollis Underbough: Inventory')).toBeVisible();
});

// Disabled for now ("Coming soon", app.services.addons.COMING_SOON). Take out .skip when it returns.
test.skip('add-ons: a player commissions an item step by step, the DM approves it, the player names it', async ({ page }) => {
  await signIn(page);
  await reset(page);
  await unlock(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/item-commission', { enabled: true, visible_to_players: true });
  await importFile(page, 'kettle.tabletpack', tabletpack({ name: 'E2E Menus', commission_menus: [{ name: 'Kettle Workshop', menu: MENU }] }));
  await page.goto('/#/c/1/dm/addons/item-commission/edit');
  await page.getByRole('button', { name: /from a content pack/ }).click();
  await page.getByRole('listitem').filter({ hasText: 'Kettle Workshop' }).getByRole('button', { name: /Use/ }).click();
  await expect(page.getByText('2 steps, 4 options, prices in gp.')).toBeVisible();
  // The DM adds an option in the menu editor.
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
  // The home page lists every option.
  await expect(page.getByRole('heading', { name: 'Compendium of options' })).toBeVisible();
  await page.getByRole('button', { name: /^2\. Charm/ }).click();
  await expect(page.getByText('Sparkly')).toBeVisible();

  await page.getByRole('link', { name: /Start an order|Continue your order/ }).click();
  const progress = page.getByRole('navigation', { name: 'Order progress' });
  await expect(progress.locator('[aria-current="step"]')).toContainText('1');
  await page.getByRole('radio', { name: /Scarf/ }).check();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(progress.locator('[aria-current="step"]')).toContainText('2');
  // A restricted option doesn't fit a scarf, so players don't see it.
  await expect(page.getByRole('radio', { name: /Mirror-bright/ })).toHaveCount(0);
  await page.getByRole('radio', { name: /Ever-warm/ }).check();
  await expect(page.getByText('Running total: 8 gp · 3 days')).toBeVisible();
  // Back to step 1 with the progress bar, then forward again.
  await progress.getByRole('link', { name: 'Step 1: Choose item' }).click();
  await expect(page.getByRole('radio', { name: /Scarf/ })).toBeChecked();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Review order' }).click();
  await expect(progress.locator('[aria-current="step"]')).toContainText('3');
  await expect(page.getByText('Total: 8 gp · 3 days')).toBeVisible();
  const name = `Cosy Scarf ${Date.now()}`;
  await page.getByRole('button', { name: 'Submit order to the DM' }).click();
  await expect(page.getByText('Order sent to the DM for approval.')).toBeVisible();

  await stopScrying(page);
  await page.goto('/#/c/1/dm/addons/item-commission/orders');
  const req = page.getByRole('article').filter({ hasText: 'Waiting for the DM' }).first();
  await req.getByLabel(/Charge 8 gp/).uncheck();
  await req.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('No orders are waiting for you.')).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  await expect(page).toHaveURL(/#\/c\/1\/p\/\d+/);
  const pid = /#\/c\/1\/p\/(\d+)/.exec(page.url())![1];
  await page.goto(`/#/c/1/p/${pid}/addons/item-commission/orders`);
  const ready = page.getByRole('article').filter({ hasText: 'Approved: name it' }).first();
  await ready.getByLabel('Name the item').fill(name);
  await ready.getByRole('button', { name: 'Add to my inventory' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.getByText('Delivered').first()).toBeVisible();
});
