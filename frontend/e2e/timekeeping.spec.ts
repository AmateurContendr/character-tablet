import { expect, test } from '@playwright/test';
import { apiCall, openSideMenu, previewPlayer, signIn, stopScrying } from './helpers';

// An invented custom calendar; Travel's times come from the SRD 5.2.1 Travel Pace table (worked out by the server).
const SHOTS = process.env.SHOTS_DIR;

async function reset(page: import('@playwright/test').Page) {
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/calendar', { enabled: false, visible_to_players: false });
}

test.afterEach(async ({ page }) => { await reset(page); });

test('calendar add-on: a custom calendar, moving the date on, the player view', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/time-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/calendar', { enabled: true, visible_to_players: true });

  await page.goto('/#/c/1/dm');
  const menu = await openSideMenu(page);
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

  await previewPlayer(page, 'Hollis Underbough');
  const pmenu = await openSideMenu(page);
  await pmenu.getByRole('link', { name: 'Calendar' }).click();
  await expect(page.getByText('2 Ebb, 7 AT').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next day ▶' })).toHaveCount(0);
  await shot('player');
  await stopScrying(page);
});

// Disabled for now ("Coming soon", app.services.addons.COMING_SOON). Take out .skip when it returns.
test.skip('travel add-on: a journey that moves the date on', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/time-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  for (const key of ['calendar', 'travel']) await apiCall(page, 'PATCH', `/api/campaigns/1/addons/${key}`, { enabled: true, visible_to_players: true });
  await apiCall(page, 'PUT', '/api/campaigns/1/addons/calendar', { kind: 'custom', name: 'Reckoning of the Tides', year: 7, year_label: 'AT', months: [{ name: 'Ebb', days: 10 }] });
  await apiCall(page, 'POST', '/api/campaigns/1/addons/calendar/advance', { days: 1 });
  await page.goto('/#/c/1/dm');
  const menu = await openSideMenu(page);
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
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/travel', { enabled: false, visible_to_players: false });
});
