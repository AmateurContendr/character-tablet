import { expect, test } from '@playwright/test';
import { apiCall, signIn, stopScrying } from './helpers';

// Loot on the current location: the DM drops encounter loot there, a player claims it, and both see it as claimed.
test('Loot: drop encounter loot at the current location and claim it', async ({ page }, info) => {
  await signIn(page);
  const tag = info.project.name;
  const [spear, beads, whistle] = [`Bent Spear ${tag}`, `Glass Beads ${tag}`, `Tin Whistle ${tag}`];
  const name = `Reed ambush ${tag}`;
  const places = await apiCall<{ id: number; name: string; revealed: boolean }[]>(page, 'GET', '/api/campaigns/1/locations');
  const town = places.find((l) => l.name === 'Fernbridge')!;
  const before = await apiCall<{ current_location_id: number | null }>(page, 'GET', '/api/campaigns/1');
  await apiCall(page, 'PATCH', '/api/campaigns/1', { current_location_id: town.id });
  await apiCall(page, 'PATCH', `/api/locations/${town.id}`, { revealed: true });
  const players = await apiCall<{ id: number; name: string; inventory_container_id: number }[]>(page, 'GET', '/api/campaigns/1/players');
  const hollis = players.find((p) => p.name === 'Hollis Underbough')!;
  await apiCall(page, 'POST', '/api/campaigns/1/encounters', { name, location_id: town.id, loot: {
    items: [{ name: spear, value_cp: 50, type: 'weapon' }, { name: beads, quantity: 5, value_cp: 10 }, { name: whistle }], coins: { gp: 9 },
  } });

  // Give to offers the current location instead of the party fund.
  await page.goto('/#/c/1/dm/combat');
  await page.getByRole('button', { name: `Preview ${name}` }).click();
  const sheet = page.getByRole('dialog', { name });
  const give = sheet.getByLabel(`Give ${spear} to`);
  await expect(give.locator('option', { hasText: 'Current location (Fernbridge)' })).toHaveCount(1);
  await expect(give.locator('option', { hasText: /party fund/i })).toHaveCount(0);
  await give.selectOption('here');
  await expect(give).toHaveCount(0);
  await sheet.getByLabel(`Give ${whistle} to`).selectOption({ label: hollis.name });
  await expect(sheet.getByLabel(`Give ${whistle} to`)).toHaveCount(0);
  const coinsTo = sheet.getByLabel('Give the loot coins to');
  await expect(coinsTo.locator('option', { hasText: 'Current location (Fernbridge)' })).toHaveCount(1);
  await expect(coinsTo.locator('option', { hasText: /party fund/i })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Drop all loot at Fernbridge' }).click();
  await expect(sheet.getByLabel(`Give ${beads} to`)).toHaveCount(0);

  await expect(sheet.getByLabel('Give the loot coins to')).toHaveCount(0);

  // The player claims the spear, and two of the five beads.
  await page.goto(`/#/c/1/p/${hollis.id}/here`);
  const available = page.getByRole('table', { name: 'Loot available' });
  await expect(available.getByRole('columnheader')).toHaveText(['Name', 'Type', 'Weight', 'GP value', 'Claim']);
  await available.getByRole('button', { name: `Claim ${spear}` }).click();
  await expect(available.getByRole('button', { name: `Claim ${spear}` })).toHaveCount(0);
  await available.getByRole('button', { name: `Claim ${beads}` }).click();
  const ask = page.getByRole('dialog', { name: `Claim ${beads}` });
  await ask.getByLabel(/How many/).fill('2');
  await ask.getByRole('button', { name: 'Claim', exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect(available).toContainText(`3× ${beads}`);
  // Some of the coins; the DM splits the rest.
  await page.getByRole('button', { name: 'Claim coins' }).click();
  const purse = page.getByRole('dialog', { name: 'Claim coins' });
  await purse.getByLabel('gp', { exact: true }).fill('2');
  await purse.getByRole('button', { name: 'Claim this much' }).click();
  await expect(purse).toHaveCount(0);
  await expect(page.getByText('7 gp', { exact: true })).toBeVisible();
  const claimed = page.getByRole('table', { name: 'Loot claimed' });
  await expect(claimed.getByRole('row').filter({ hasText: spear })).toContainText('Claimed');
  await expect(claimed.getByRole('row').filter({ hasText: beads })).toContainText(`2× ${beads}`);
  await expect(claimed.getByRole('row').filter({ hasText: whistle })).toContainText('Given by the DM');

  await expect(claimed.getByRole('row').filter({ hasText: '2 gp' })).toContainText('Claimed');

  // The item remembers where it was first obtained.
  await page.goto(`/#/c/1/p/${hollis.id}/inventory/personal`);
  await page.getByRole('table', { name: 'Inventory' }).getByRole('button', { name: spear }).click();
  await expect(page.getByRole('dialog', { name: spear })).toContainText('Fernbridge');

  // The DM sees who got what, and can correct the item's location.
  await stopScrying(page); // opening a player's page as the DM is Scrying
  await page.goto('/#/c/1/dm/location');
  await expect(page.getByRole('table', { name: 'Loot claimed' }).getByRole('row').filter({ hasText: spear })).toContainText(`Claimed by ${hollis.name}`);
  await page.getByRole('button', { name: 'Split evenly' }).click();
  // 700 cp between the party: any odd coppers stay, and the rest is handed out.
  await expect(page.getByText('7 gp', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Loot claimed' })).toContainText(`Given to ${hollis.name} by the DM`);
  await page.getByRole('table', { name: 'Loot available at Fernbridge' }).getByRole('button', { name: `3× ${beads}` }).click();
  await page.getByRole('dialog', { name: beads }).getByRole('button', { name: 'Stop offering as loot' }).click();
  await expect(page.getByRole('table', { name: 'Items at Fernbridge' })).toContainText(beads);
  await page.goto(`/#/c/1/dm/party/${hollis.id}`);
  await page.getByRole('table', { name: 'Inventory' }).getByRole('button', { name: spear }).click();
  const found = page.getByRole('dialog', { name: spear }).getByLabel('First obtained at (optional)');
  await expect(found).toHaveValue(String(town.id));
  await found.selectOption('');
  await expect(found).toHaveValue('');

  // Clean up so the other device project starts the same.
  await apiCall(page, 'PATCH', '/api/campaigns/1', { current_location_id: before.current_location_id });
  await apiCall(page, 'PATCH', `/api/locations/${town.id}`, { revealed: town.revealed });
  const items = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/items');
  for (const i of items.filter((x) => [spear, beads, whistle].includes(x.name))) await apiCall(page, 'DELETE', `/api/items/${i.id}`);
  for (const e of (await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/encounters')).filter((x) => x.name === name)) await apiCall(page, 'DELETE', `/api/encounters/${e.id}`);
});
