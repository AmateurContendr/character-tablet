import { expect, test } from '@playwright/test';
import { apiCall, openSideMenu, signIn } from './helpers';

// Scroll scribe add-on: SRD 5.2.1 scroll prices (worked out by the server) plus the App-made consumed-materials line.
const SHOTS = process.env.SHOTS_DIR;
const KEY = 'scroll-scribe';

type Item = { id: number; type: string };

async function reset(page: import('@playwright/test').Page) {
  const items = await apiCall<Item[]>(page, 'GET', '/api/campaigns/1/items');
  for (const i of items.filter((x) => x.type === 'Scroll')) await apiCall(page, 'DELETE', `/api/items/${i.id}`);
  await apiCall(page, 'PATCH', `/api/campaigns/1/addons/${KEY}`, { enabled: false });
}

test.afterEach(async ({ page }) => { await reset(page); });

// Disabled for now ("Coming soon", app.services.addons.COMING_SOON). Take out .skip when it returns.
test.skip('scroll scribe: price a scroll from a spell and put it in an inventory, a location and the Vault', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/scrolls-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', `/api/campaigns/1/addons/${KEY}`, { enabled: true });

  await page.goto('/#/c/1/dm');
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Scroll scribe' }).click();
  await expect(page.getByRole('heading', { name: 'Scroll scribe', level: 1 })).toBeVisible();

  await page.getByLabel('Search spells').fill('Revivify');
  await page.getByRole('list', { name: 'Spells' }).getByRole('button', { name: /^Revivify/ }).click();
  await expect(page.getByRole('heading', { name: 'Spell Scroll (Revivify)' })).toBeVisible();
  const prices = page.getByRole('list', { name: 'Price breakdown' });
  await expect(prices.getByText('App-made')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Make scroll (600 GP)' })).toBeVisible();
  await page.getByRole('radio', { name: 'A player’s inventory' }).check();
  await shot('quote');
  await page.getByRole('checkbox', { name: 'Add consumed materials' }).uncheck();
  await expect(page.getByRole('button', { name: 'Make scroll (300 GP)' })).toBeVisible();
  await page.getByRole('checkbox', { name: 'Add consumed materials' }).check();
  await page.getByRole('button', { name: 'Make scroll (600 GP)' }).click();
  await expect(page.getByRole('status', { name: 'Scroll made' })).toContainText('Spell Scroll (Revivify) added to');

  await page.getByRole('button', { name: 'Change spell' }).click();
  await page.getByLabel('Search spells').fill('Fireball');
  await page.getByRole('list', { name: 'Spells' }).getByRole('button', { name: /^Fireball/ }).click();
  await expect(page.getByRole('button', { name: 'Make scroll (300 GP)' })).toBeVisible();
  await page.getByRole('radio', { name: 'A location' }).check();
  await page.getByRole('button', { name: 'Make scroll (300 GP)' }).click();
  await expect(page.getByRole('status', { name: 'Scroll made' })).toContainText('Spell Scroll (Fireball) added to');
  await shot('made');

  await page.getByRole('radio', { name: 'The Vault' }).check();
  await page.getByRole('button', { name: 'Make scroll (300 GP)' }).click();
  await expect(page.getByRole('status', { name: 'Scroll made' })).toContainText('added to Vault');
  const vault = await apiCall<{ items: { name: string }[] }>(page, 'GET', '/api/campaigns/1/vault');
  expect(vault.items.map((i) => i.name)).toContain('Spell Scroll (Fireball)');
});
