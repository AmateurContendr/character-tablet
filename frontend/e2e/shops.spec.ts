import { expect, test } from '@playwright/test';
import { apiCall, openSideMenu, previewPlayer, signIn, stopScrying } from './helpers';

// Invented shop and item names only; stock comes from the SRD 5.2.1 Library.
const SHOTS = process.env.SHOTS_DIR;

async function reset(page: import('@playwright/test').Page) {
  const shops = await apiCall<{ shops: { id: number }[] }>(page, 'PATCH', '/api/campaigns/1/addons/shop', { enabled: true })
    .then(() => apiCall<{ shops: { id: number }[] }>(page, 'GET', '/api/campaigns/1/addons/shop'));
  for (const s of shops.shops) await apiCall(page, 'DELETE', `/api/campaigns/1/shops/${s.id}`);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/shop', { enabled: false, visible_to_players: false });
}

test.afterEach(async ({ page }) => { await reset(page); });

test('shops: stock a shop, trade on the barter screen, a player orders, the DM approves', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/shop-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/shop', { enabled: true, visible_to_players: true });
  await page.goto('/#/c/1/dm');
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Shops' }).click();
  await expect(page.getByRole('heading', { name: 'Shops', level: 1 })).toBeVisible();

  await page.getByLabel('Shop name').fill('The Brass Kettle');
  await page.getByRole('button', { name: 'Create shop' }).click();
  await page.getByRole('link', { name: /The Brass Kettle/ }).click();
  await expect(page.getByRole('heading', { name: 'The Brass Kettle', level: 1 })).toBeVisible();

  const library = page.getByRole('region', { name: 'Add from the Library' });
  await library.getByLabel('Search SRD and content-pack items').fill('rope');
  await library.getByRole('button', { name: '+ Rope', exact: true }).click();
  await library.getByLabel('Quantity').fill('3');
  await library.getByRole('button', { name: 'Add to stock' }).click();
  await expect(page.getByText('3 in stock · 1 gp each')).toBeVisible();
  await library.getByLabel('Search SRD and content-pack items').fill('torch');
  await library.getByRole('button', { name: '+ Torch', exact: true }).click();
  await library.getByLabel('Quantity').fill('10');
  await library.getByRole('button', { name: 'Add to stock' }).click();

  await page.getByRole('button', { name: 'Set coins' }).click();
  await page.locator('#shop-coin-gp').fill('25');
  await page.getByRole('button', { name: 'Save coins' }).click();
  await expect(page.getByText('25 gp')).toBeVisible();

  // What the shop buys.
  await page.getByRole('tab', { name: /Buys/ }).click();
  await page.getByLabel('Search the Library').fill('dagger');
  await page.getByRole('button', { name: '+ Dagger', exact: true }).click();
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Pays 1 gp each')).toBeVisible();

  // Details: show it to players.
  await page.getByRole('tab', { name: 'Details' }).click();
  await page.getByLabel('Players can see this shop').check();
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(page.getByText('Players see it')).toBeVisible();
  await page.getByRole('tab', { name: /Stock/ }).click();
  await shot('dm-stock');

  // The DM's barter screen: sell a coil of rope to a character.
  await page.getByRole('tab', { name: 'Trade', exact: true }).click();
  await page.getByLabel('Trade with').selectOption({ label: 'Hollis Underbough' });
  await page.getByRole('button', { name: /^Buy Rope/ }).click();
  await expect(page.getByTestId('barter-total')).toHaveText('−1 gp');
  await page.getByRole('button', { name: 'Confirm trade' }).click();
  await page.getByRole('button', { name: 'Yes, make the trade' }).click();
  await expect(page.getByText('Trade done.')).toBeVisible();

  // A player orders on the barter screen: two torches and a coil, then puts the coil back.
  await previewPlayer(page, 'Hollis Underbough');
  const pmenu = await openSideMenu(page);
  await pmenu.getByRole('link', { name: 'Shops' }).click();
  await page.getByRole('link', { name: /The Brass Kettle/ }).click();
  const goods = page.getByRole('region', { name: 'Merchant’s goods' });
  await goods.getByRole('button', { name: /^Buy Torch/ }).click();
  await goods.getByRole('button', { name: /^Buy Torch/ }).click();
  await goods.getByRole('button', { name: /^Buy Rope/ }).click();
  await expect(page.getByTestId('barter-total')).toHaveText('−1 gp, 2 cp');
  await page.getByRole('region', { name: 'Buy' }).getByRole('button', { name: /^Put back Rope/ }).click();
  await expect(page.getByTestId('barter-total')).toHaveText('−2 cp');
  await page.getByRole('region', { name: 'Your items' }).getByRole('button', { name: /^Sell Rope/ }).first().click();
  await expect(page.getByTestId('barter-total')).toHaveText('−2 cp');  // rope isn't on the buy list: the DM prices it
  await expect(page.getByText(/plus 1 item the DM will price/)).toBeVisible();
  await shot('player-barter');
  await page.getByRole('button', { name: 'Confirm trade' }).click();
  await expect(page.getByRole('dialog', { name: 'Send this order to the DM?' })).toBeVisible();
  await shot('player-confirm');
  await page.getByRole('button', { name: 'Yes, send the order' }).click();
  await expect(page.getByText('Order sent to the DM.')).toBeVisible();
  await stopScrying(page);

  // The DM prices the rope and approves.
  await page.goto('/#/c/1/dm/addons/shop');
  await expect(page.getByText(/Buys: 2 × Torch/)).toBeVisible();
  await shot('dm-list');
  await page.getByRole('link', { name: /Answer at The Brass Kettle/ }).click();
  await expect(page.getByRole('tab', { name: /Orders \(1 waiting\)/ })).toHaveAttribute('aria-selected', 'true');
  await page.getByLabel('Price each: Rope', { exact: true }).fill('5');
  await page.getByLabel('Price each: Rope currency').selectOption('sp');
  await shot('dm-orders');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('No orders are waiting.')).toBeVisible();
  await page.getByRole('tab', { name: /Stock/ }).click();
  await expect(page.getByText('3 in stock · 1 gp each')).toBeVisible();  // 3 - 1 sold + 1 bought back

  // An order the character can't afford is still sent, and boldly flagged for the DM.
  const shop = (await apiCall<{ shops: { id: number }[] }>(page, 'GET', '/api/campaigns/1/addons/shop')).shops[0]!;
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  const hollis = players.find((p) => p.name === 'Hollis Underbough')!;
  const stocked = await apiCall<{ stock: { id: number; name: string }[] }>(page, 'POST', `/api/campaigns/1/shops/${shop.id}/stock`,
    { name: 'Gilded throne', price: { amount: 9000, currency: 'gp' } });
  const throne = stocked.stock.find((i) => i.name === 'Gilded throne')!;
  await apiCall(page, 'POST', `/api/campaigns/1/as-player/${hollis.id}/shops/${shop.id}/requests`, { buy: [{ item_id: throne.id }], note: 'On credit?' });
  await page.reload();
  await page.getByRole('tab', { name: /Orders/ }).click();
  await expect(page.getByText(/Not enough money: Hollis Underbough is short/)).toBeVisible();
  await shot('dm-flagged');
  await page.getByRole('button', { name: 'Turn down' }).click();
  await expect(page.getByText('No orders are waiting.')).toBeVisible();
});

test('shops: generate an inventory from the shop tables and stock the shop', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/shop-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/shop', { enabled: true });
  const made = await apiCall<{ id: number }>(page, 'POST', '/api/campaigns/1/shops', { name: 'Ember & Flint' });
  await page.goto(`/#/c/1/dm/addons/shop/${made.id}`);
  await expect(page.getByRole('heading', { name: 'Ember & Flint', level: 1 })).toBeVisible();
  await page.getByLabel('Shop type').selectOption({ label: 'Gunsmith' });
  await page.getByLabel('Location type').selectOption({ label: 'City' });
  await page.getByLabel('Shop wealth').selectOption({ index: 2 });
  await page.getByLabel('Culture (optional)').selectOption({ label: 'Barbarian' });
  await expect(page.getByText(/It changes what is stocked and the prices/)).toBeVisible();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByText(/^Barbarian · Stock worth/)).toBeVisible();
  await expect(page.getByText('Pistol', { exact: true }).first()).toBeVisible();
  await shot('dm-generated');
  await page.getByRole('button', { name: /^Stock the shop/ }).click();
  await expect(page.getByText(/Stock worth/)).toHaveCount(0);
  await expect(page.getByText(/in stock · 375 gp each/)).toBeVisible();  // the SRD Pistol (250 gp) at a barbarian markup
});
