import { expect, test } from '@playwright/test';
import { openSideMenu, signIn, stopScrying } from './helpers';

test('profile picture menu, demo players, and Scrying a player to delete a notification', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm');
  // The profile picture replaces the bell; it opens on hover (mouse) or tap, with user name and user ID.
  const avatar = page.getByRole('banner').getByRole('button', { name: /^Profile and notifications/ });
  if (test.info().project.name === 'desktop') await avatar.hover(); else await avatar.click();
  const panel = page.getByRole('region', { name: 'Profile and notifications' });
  await expect(panel).toContainText(/User ID #\d+/);
  await expect(panel.getByRole('link', { name: 'Notification History' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Demo players: fake accounts for the sample characters, labelled Demo.
  await page.goto('/#/c/1/dm/settings');
  const demo = page.getByRole('button', { name: 'Add demo players' });
  await expect(demo).toBeEnabled();
  await demo.click();
  await expect(page.getByRole('list', { name: 'Players' }).getByText('Demo').first()).toBeVisible();

  // Scrying, from the vertical menu.
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: /^Scrying/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scrying' })).toBeVisible();
  const log = page.getByRole('main').getByRole('listitem').filter({ hasText: 'Demo notification' });
  await expect(log).toHaveCount(1);
  await log.getByRole('button', { name: /^Delete/ }).click();
  await expect(log).toHaveCount(0);
  await page.getByRole('link', { name: /^Scry .*'s view$/ }).click();
  const badge = page.getByRole('banner').getByText('Scrying', { exact: true });
  await expect(badge).toBeVisible();

  // Scrying stays on through the vertical menu, the Library, and DM links; only the Scrying page stops it.
  await (await openSideMenu(page)).getByRole('link', { name: 'Account settings' }).click();
  await expect(badge).toBeVisible();
  await page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Character', exact: true })).toBeVisible();
  await expect(badge).toBeVisible();
  await page.goto('/#/c/1/dm/vault');
  await expect(page).toHaveURL(/#\/c\/1\/p\/\d+\/inventory/);
  await expect(badge).toBeVisible();
  // The Scrying status at the top opens the Scrying page.
  await badge.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Scrying' })).toBeVisible();
  await stopScrying(page);

  // Clean up so other tests see the campaign as seeded.
  await page.goto('/#/c/1/dm/settings');
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Remove demo players' }).click();
  await expect(page.getByRole('button', { name: 'Remove demo players' })).toHaveCount(0);
});
