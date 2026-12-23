import { expect, test, type Page } from '@playwright/test';
import { apiCall, openSideMenu, previewPlayer, signIn, stopScrying } from './helpers';

// Invented bastion, facilities, hirelings and events only (the SRD has no Bastion rules).
const SHOTS = process.env.SHOTS_DIR;

type View = { bastions: { id: number }[]; players: { id: number; name: string; level: number }[] };

async function hollis(page: Page) {
  const v = await apiCall<View>(page, 'GET', '/api/campaigns/1/addons/bastion');
  return v.players.find((p) => p.name === 'Hollis Underbough')!.id;
}

async function reset(page: Page) {
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/bastion', { enabled: true });
  const v = await apiCall<View>(page, 'GET', '/api/campaigns/1/addons/bastion');
  for (const b of v.bastions) await apiCall(page, 'DELETE', `/api/campaigns/1/bastions/${b.id}`);
  await apiCall(page, 'DELETE', '/api/campaigns/1/addons/bastion/rules');
  await apiCall(page, 'PATCH', `/api/players/${await hollis(page)}`, { level: 3 });
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/bastion', { enabled: false, visible_to_players: false });
}

test.afterEach(async ({ page }) => { await reset(page); });

// Disabled for now ("Coming soon", app.services.addons.COMING_SOON). Take out .skip when it returns.
test.skip('bastion: facilities, hirelings with wages, events, and the player view', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/bastion-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/bastion', { enabled: true, visible_to_players: true });
  await page.goto('/#/c/1/dm');
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Bastion' }).click();
  await page.getByRole('button', { name: 'New bastion' }).click();
  await page.getByLabel('Bastion name').fill('Reedholt');
  await page.getByLabel('Hollis Underbough (level 3)').check();
  await page.getByLabel('DM notes (players never see these)').fill('Built over a drowned shrine');
  await page.getByLabel('Players can see this bastion').check();
  await page.getByRole('button', { name: 'Create bastion' }).click();
  await expect(page.getByRole('heading', { name: 'Reedholt' })).toBeVisible();

  // App-made rules: a level 3 owner has no special facility slot yet; the DM can set their own limits.
  await expect(page.getByTestId('bastion-stats')).toContainText('0 of 0');
  await page.getByRole('button', { name: 'Set your limits' }).click();
  await page.getByLabel('From level').first().fill('1');
  await page.getByRole('button', { name: 'Save limits' }).click();
  await expect(page.getByText('Your limits', { exact: true })).toBeVisible();
  await expect(page.getByTestId('bastion-stats')).toContainText('0 of 1');
  await page.getByRole('button', { name: 'Write your own' }).first().click();
  await page.getByLabel('Facility name').fill('Glassworks');
  await page.getByLabel('Size').fill('Big');
  await page.getByLabel('Current order').fill('Craft: lanterns');
  await page.getByRole('button', { name: 'Add facility' }).click();
  await expect(page.getByRole('button', { name: 'Write your own' })).toBeDisabled();  // the one slot is used
  // The purchase menu: the free starting facility first.
  await page.getByRole('button', { name: 'Buy a basic facility' }).click();
  await page.getByLabel('Facility', { exact: true }).fill('Kitchen');
  await expect(page.getByTestId('buy-total')).toHaveText('Free, ready now');
  await page.getByRole('button', { name: 'Add facility' }).click();
  await expect(page.getByRole('list', { name: 'Basic facilities' }).getByText('Kitchen · Spacious')).toBeVisible();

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

  // A bastion turn moves building and orders on and logs it.
  await page.getByRole('button', { name: 'Take turn' }).click();
  await page.getByRole('dialog', { name: 'Bastion event' }).getByRole('button', { name: 'No event this turn' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Turn 1 done.' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Bastion events' }).getByText('Bastion turn 1')).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  const pmenu = await openSideMenu(page);
  await pmenu.getByRole('link', { name: 'Bastion' }).click();
  await expect(page.getByRole('list', { name: 'Special facilities' }).getByText('Glassworks · Big')).toBeVisible();
  await expect(page.getByText('A storm cracks the kiln')).toBeVisible();
  await expect(page.getByText('A thief in the cellar')).toHaveCount(0);
  await expect(page.getByText('drowned shrine')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a hireling' })).toHaveCount(0);
  await shot('player');
  await stopScrying(page);
});

// Disabled for now ("Coming soon", app.services.addons.COMING_SOON). Take out .skip when it returns.
test.skip('bastion: rules facilities, paid building, orders and an event roll', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/bastion-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/bastion', { enabled: true });
  const id = await hollis(page);
  await apiCall(page, 'PATCH', `/api/players/${id}`, { level: 8 });
  await apiCall(page, 'POST', '/api/campaigns/1/money/transfer', { from_ref: 'world', to_ref: `creature:${id}`, amounts: { gp: 500 } });
  await apiCall(page, 'POST', '/api/campaigns/1/bastions', { name: 'Gullwatch', owner_ids: [id] });
  await page.goto('/#/c/1/dm');
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Bastion' }).click();
  await expect(page.getByTestId('bastion-stats')).toContainText('0 of 2');

  await page.getByRole('button', { name: 'Add a special facility' }).click();
  await page.getByLabel('Find a special facility').fill('count');
  await page.getByRole('button', { name: 'Add Counting house' }).click();
  await expect(page.getByRole('list', { name: 'Special facilities' }).getByText('Staff: Counting house hireling 1, Counting house hireling 2')).toBeVisible();
  await page.getByRole('button', { name: 'Give an order to Counting house' }).click();
  await page.getByLabel('Details (optional)').fill('sell the old rope');
  await page.getByRole('button', { name: 'Give order' }).click();
  await expect(page.getByText('Order: Barter: Trade run (sell the old rope) · 10 days left')).toBeVisible();

  await page.getByRole('button', { name: 'Buy a basic facility' }).click();
  await page.getByLabel('Facility', { exact: true }).fill('Cellar');
  await page.getByLabel('Size').selectOption({ label: 'Snug' });
  await page.getByLabel('Who pays').selectOption({ label: 'Hollis Underbough' });
  await expect(page.getByTestId('buy-total')).toHaveText('400 gp · ready in 15 days');
  await shot('buy');
  await page.getByRole('button', { name: 'Buy facility' }).click();
  await expect(page.getByRole('list', { name: 'Basic facilities' }).getByText('Being built: 15 days')).toBeVisible();

  // The event roll is asked for; a wrong number can be corrected before the turn is taken.
  await page.getByRole('button', { name: 'Take turn' }).click();
  const ask = page.getByRole('dialog', { name: 'Bastion event' });
  await ask.getByLabel('Roll for this turn\'s bastion event').fill('3');
  await ask.getByRole('button', { name: 'Next' }).click();
  await expect(ask.getByText('All rolls are in')).toBeVisible();
  await ask.getByRole('button', { name: 'Back' }).click();
  await ask.getByLabel('Roll for this turn\'s bastion event').fill('16');
  await ask.getByRole('button', { name: 'Next' }).click();
  await expect(ask.getByRole('status')).toContainText('A windfall');
  await ask.getByRole('button', { name: 'Take turn' }).click();
  const done = page.getByRole('status').filter({ hasText: 'Turn 1 done.' });
  await expect(done).toContainText('Counting house finished');
  await expect(done).toContainText('Event: A windfall.');
  await expect(page.getByRole('list', { name: 'Basic facilities' }).getByText('Being built: 5 days')).toBeVisible();
  await shot('turn');
});
