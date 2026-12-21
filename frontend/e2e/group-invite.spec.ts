import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test('campaign link, sign-in and DM status', async ({ page, browser }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm/settings');
  await page.getByRole('button', { name: 'Create invite link' }).click();
  const url = await page.getByLabel('Campaign invite link', { exact: true }).inputValue();
  const guest = await browser.newPage();
  await guest.goto(url);
  await expect(guest.getByRole('heading', { name: 'Join campaign' })).toBeVisible();
  const username = 'group-' + test.info().project.name;
  await signIn(guest, username + '@example.com');
  await guest.goto(url);
  await guest.getByRole('button', { name: 'Join The Gullwater Reach' }).click();
  await expect(guest.getByText(/You joined this campaign/)).toBeVisible();
  await page.reload();
  const row = page.getByRole('list', { name: 'Players', exact: true }).getByRole('listitem').filter({ hasText: username });
  await row.getByRole('button', { name: 'Modify player' }).click();
  await page.getByLabel('Dungeon Master (DM)').check();
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(row.getByText('DM', { exact: true })).toBeVisible();
  page.once('dialog', d => d.accept());
  await page.getByRole('button', { name: 'Revoke link' }).click();
  await expect(page.getByRole('button', { name: 'Create invite link' })).toBeVisible();
  await guest.close();
});
