import { expect, test, type Page } from '@playwright/test';
import { apiCall, openSideMenu, previewPlayer, signIn, stopScrying } from './helpers';

// Invented bastion, facilities, hirelings and events only (the SRD has no Bastion rules).
const SHOTS = process.env.SHOTS_DIR;

async function reset(page: Page) {
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/bastion', { enabled: true });
  const v = await apiCall<{ bastions: { id: number }[] }>(page, 'GET', '/api/campaigns/1/addons/bastion');
  for (const b of v.bastions) await apiCall(page, 'DELETE', `/api/campaigns/1/bastions/${b.id}`);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/bastion', { enabled: false, visible_to_players: false });
}

test.afterEach(async ({ page }) => { await reset(page); });

test('bastion: facilities, hirelings with wages, events, and the player view', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/bastion-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/bastion', { enabled: true, visible_to_players: true });
  await page.goto('/#/c/1/dm');
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Bastion' }).click();
  await page.getByRole('button', { name: 'New bastion' }).click();
  await page.getByLabel('Bastion name').fill('Reedholt');
  await page.getByLabel('Owner').selectOption({ label: 'Hollis Underbough' });
  await page.getByLabel('DM notes (players never see these)').fill('Built over a drowned shrine');
  await page.getByLabel('Players can see this bastion').check();
  await page.getByRole('button', { name: 'Create bastion' }).click();
  await expect(page.getByRole('heading', { name: 'Reedholt' })).toBeVisible();

  await page.getByRole('button', { name: 'Add a special facility' }).click();
  await page.getByLabel('Facility name').fill('Glassworks');
  await page.getByLabel('Size').fill('Roomy');
  await page.getByLabel('Current order').fill('Craft: lanterns');
  await page.getByRole('button', { name: 'Add facility' }).click();
  await page.getByRole('button', { name: 'Add a basic facility' }).click();
  await page.getByLabel('Facility name').fill('Kitchen');
  await page.getByRole('button', { name: 'Add facility' }).click();
  await expect(page.getByRole('list', { name: 'Basic facilities' }).getByText('Kitchen')).toBeVisible();

  await page.getByRole('button', { name: 'Add a hireling' }).click();
  await page.getByLabel('Hireling name').fill('Tamsin');
  await page.getByLabel('Specialty').fill('Glassblower');
  await page.getByRole('button', { name: /Skilled hireling/ }).click();
  await page.getByLabel('Works in').selectOption({ label: 'Glassworks' });
  await page.getByRole('button', { name: 'Add hireling' }).click();
  await page.getByRole('button', { name: 'Add a hireling' }).click();
  await page.getByLabel('Hireling name').fill('Odo');
  await page.getByLabel('Wage per day').fill('2');
  await page.getByLabel('Coin').selectOption('sp');
  await page.getByRole('button', { name: 'Add hireling' }).click();
  await expect(page.getByTestId('wage-bill')).toHaveText(/Wages: 2 gp, 2 sp per day/);
  await page.getByLabel('Wages for how many days?').fill('10');
  await page.getByRole('button', { name: 'Work out wages' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'for 10 days' })).toHaveText('2 pp, 2 gp for 10 days');
  await expect(page.getByText('Staff: Tamsin')).toBeVisible();

  await page.getByLabel('What happened').fill('A storm cracks the kiln');
  await page.getByLabel('When').fill('Day 3');
  await page.getByRole('button', { name: 'Log event' }).click();
  await expect(page.getByRole('list', { name: 'Bastion events' }).getByText('Day 3')).toBeVisible();
  await page.getByLabel('What happened').fill('A thief in the cellar');
  await page.getByLabel('Secret (DM only)').check();
  await page.getByRole('button', { name: 'Log event' }).click();
  await expect(page.getByRole('list', { name: 'Bastion events' }).getByRole('listitem')).toHaveCount(2);
  await shot('dm');

  await previewPlayer(page, 'Hollis Underbough');
  const pmenu = await openSideMenu(page);
  await pmenu.getByRole('link', { name: 'Bastion' }).click();
  await expect(page.getByRole('list', { name: 'Special facilities' }).getByText('Glassworks')).toBeVisible();
  await expect(page.getByText('A storm cracks the kiln')).toBeVisible();
  await expect(page.getByText('A thief in the cellar')).toHaveCount(0);
  await expect(page.getByText('drowned shrine')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a hireling' })).toHaveCount(0);
  await shot('player');
  await stopScrying(page);
});
