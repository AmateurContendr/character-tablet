import { expect, test } from '@playwright/test';
import { apiCall, openSideMenu, previewPlayer, signIn, stopScrying } from './helpers';

// An invented custom calendar; travel times come from the SRD 5.2.1 Travel Pace table (worked out by the server).
const SHOTS = process.env.SHOTS_DIR;

async function reset(page: import('@playwright/test').Page) {
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/travel', { enabled: true });
  const t = await apiCall<{ trips: { id: string }[] }>(page, 'GET', '/api/campaigns/1/addons/travel');
  for (const trip of t.trips) await apiCall(page, 'DELETE', `/api/campaigns/1/addons/travel/trips/${trip.id}`);
  for (const key of ['calendar', 'travel']) await apiCall(page, 'PATCH', `/api/campaigns/1/addons/${key}`, { enabled: false, visible_to_players: false });
}

test.afterEach(async ({ page }) => { await reset(page); });

test('calendar and travel add-ons: a custom calendar, a journey that moves the date on, the player view', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/time-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  for (const key of ['calendar', 'travel']) await apiCall(page, 'PATCH', `/api/campaigns/1/addons/${key}`, { enabled: true, visible_to_players: true });

  await page.goto('/#/c/1/dm');
  let menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Calendar' }).click();
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();
  // An earlier run may have left a calendar chosen.
  const change = page.getByRole('button', { name: 'Change calendar' });
  if (await change.isVisible()) await change.click();
  // The real-world calendar is offered with this year by default.
  await page.getByRole('radio', { name: /Real world/ }).check();
  await expect(page.getByLabel('Current year')).toHaveValue(String(new Date().getFullYear()));

  await page.getByRole('radio', { name: /Custom calendar/ }).check();
  await page.getByLabel('Name', { exact: true }).fill('Reckoning of the Tides');
  await page.getByRole('spinbutton', { name: 'Number of months' }).fill('3');
  await page.getByRole('spinbutton', { name: 'Days per month' }).fill('10');
  await page.getByRole('button', { name: 'Apply to every month' }).click();
  await page.getByLabel('Month 1 name').fill('Ebb');
  await page.getByLabel('After the year (optional)').fill('AT');
  await page.getByLabel('Current year').fill('7');
  await shot('choose');
  await page.getByRole('button', { name: 'Use this calendar' }).click();
  await expect(page.getByText('1 Ebb, 7 AT').first()).toBeVisible();
  await page.getByRole('button', { name: 'Next day ▶' }).click();
  await expect(page.getByText('2 Ebb, 7 AT').first()).toBeVisible();
  await shot('calendar');

  menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Travel' }).click();
  await expect(page.getByRole('heading', { name: 'Travel', level: 1 })).toBeVisible();
  await page.getByLabel('From').fill('Saltmere');
  await page.getByLabel('To').fill('Greywatch');
  await page.getByLabel('Distance (miles)').fill('50');
  await page.getByRole('button', { name: 'Work out travel time' }).click();
  const times = page.getByRole('list', { name: 'Travel times' });
  await expect(times.getByText('2 days, 1 hour')).toBeVisible();
  await shot('plan');
  await times.getByRole('button', { name: 'Set out at a Normal pace' }).click();
  const log = page.getByRole('list', { name: 'Journey log' });
  await expect(log.getByText('Saltmere → Greywatch')).toBeVisible();
  await expect(log.getByText('Set out 2 Ebb, 7 AT · arrived 5 Ebb, 7 AT')).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  const pmenu = await openSideMenu(page);
  await pmenu.getByRole('link', { name: 'Calendar' }).click();
  await expect(page.getByText('5 Ebb, 7 AT').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next day ▶' })).toHaveCount(0);
  await shot('player');
  await stopScrying(page);
});
