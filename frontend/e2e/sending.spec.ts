import { expect, test } from '@playwright/test';
import { apiCall, openSideMenu, previewPlayer, signIn, stopScrying } from './helpers';

// Sending stones: a new pair from the Vault, one handed to a player, a message from the DM and the free reply.
const URL = '/api/campaigns/1/addons/sending-stones';
type View = { stones: { id: number; item_id: number }[] };

async function reset(page: import('@playwright/test').Page) {
  await apiCall(page, 'PATCH', URL, { enabled: true });
  const v = await apiCall<View>(page, 'GET', URL);
  for (const s of v.stones) await apiCall(page, 'DELETE', `/api/items/${s.item_id}`);
  await apiCall(page, 'PATCH', URL, { enabled: false, visible_to_players: false });
}

test.afterEach(async ({ page }) => { await reset(page); });

// Disabled for now ("Coming soon", app.services.addons.COMING_SOON). Take out .skip when it returns.
test.skip('sending stones: pair, hand one to a player, send, and the free reply', async ({ page }) => {
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', URL, { enabled: true, visible_to_players: true });

  await page.goto('/#/c/1/dm');
  await page.reload(); // the menu lists add-ons switched on before the page loaded
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Sending stones' }).click();
  await expect(page.getByRole('heading', { name: 'Sending stones', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Add a linked pair to the Vault' }).click();
  const stones = page.getByRole('list', { name: 'Sending stones' });
  await expect(stones.getByText('Linked to Sending stone (Vault)')).toHaveCount(2);

  // Hand the first stone to Hollis.
  const v = await apiCall<View>(page, 'GET', URL);
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  const hollis = players.find((p) => p.name === 'Hollis Underbough')!;
  const sheet = await apiCall<{ inventory: { id: number } }>(page, 'GET', `/api/campaigns/1/as-player/${hollis.id}/sheet`);
  await apiCall(page, 'POST', `/api/items/${v.stones[0]!.item_id}/move`, { to_container_id: sheet.inventory.id, quantity: 1 });
  await page.reload();

  // The DM speaks through the stone still in the Vault.
  const vaultStone = stones.getByRole('listitem').filter({ hasText: 'Ready · Vault' });
  await vaultStone.getByRole('button', { name: 'Send message' }).click();
  const box = page.getByLabel(/Your message/);
  await box.fill('The bridge is out.');
  await expect(page.getByText('4 of 25 words')).toBeVisible();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Messages' }).getByText('“The bridge is out.”')).toBeVisible();

  // Hollis's stone received it; it can answer once for free.
  await previewPlayer(page, 'Hollis Underbough');
  const pmenu = await openSideMenu(page);
  await pmenu.getByRole('link', { name: 'Sending stones' }).click();
  const mine = page.getByRole('list', { name: 'Sending stones' });
  await expect(mine.getByText('Can send one free reply')).toBeVisible();
  await expect(page.getByText('Received on Sending stone')).toBeVisible();
  await mine.getByRole('button', { name: 'Name and describe Sending stone' }).click();
  await page.getByLabel('Name', { exact: true }).fill('River stone');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(mine.getByText('River stone')).toBeVisible();
  await mine.getByRole('button', { name: 'Send a reply' }).click();
  await page.getByLabel(/Your reply/).fill('We will ford it.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(mine.getByText('Used today')).toBeVisible();
  await expect(mine.getByRole('button', { name: /Send/ })).toHaveCount(0);
  await stopScrying(page);
});
