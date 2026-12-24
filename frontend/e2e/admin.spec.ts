import { expect, test } from '@playwright/test';
import { apiCall, signIn } from './helpers';

test('only an Admin can add new DMs', async ({ page, browser }) => {
  const project = test.info().project.name;
  const name = `newdm-${project}`;
  await signIn(page); // dm@example.com is the Admin (playwright.config.ts)

  const theirs = await (await browser.newContext()).newPage();
  await signIn(theirs, `${name}@example.com`);
  await theirs.goto('/#/campaigns');
  await expect(theirs.getByText('ask an Admin of this server to make your account a DM')).toBeVisible();
  await expect(theirs.getByRole('link', { name: 'Create New Campaign' })).toHaveCount(0);
  await theirs.goto('/#/campaigns/new');
  await expect(theirs.getByRole('heading', { name: 'Only DMs can create campaigns' })).toBeVisible();
  await theirs.goto('/#/account');
  await expect(theirs.getByRole('tab', { name: 'Admin' })).toHaveCount(0);

  await page.goto('/#/account');
  await page.getByRole('tab', { name: 'Admin' }).click();
  const isDm = page.getByRole('switch', { name: `${name} is a DM` });
  await expect(isDm).not.toBeChecked();
  await isDm.click();
  await expect(isDm).toBeChecked();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/admin-tab-${project}.png` });

  await theirs.reload();
  await theirs.goto('/#/campaigns/new');
  await theirs.getByLabel('Start an empty campaign named').fill(`First table ${project}`);
  await theirs.getByRole('button', { name: 'Create campaign' }).click();
  await expect(theirs).toHaveURL(/#\/c\/\d+\/dm$/);

  // Modify player: this DM isn't an Admin, so they can't make a player who isn't a DM into one.
  const cid = Number(/c\/(\d+)\/dm/.exec(theirs.url())![1]);
  const player = await (await browser.newContext()).newPage();
  await signIn(player, `newplayer-${project}@example.com`);
  const invite = await apiCall<{ link: string }>(theirs, 'POST', `/api/campaigns/${cid}/invites/link`, { role: 'player', reusable: true });
  await apiCall(player, 'POST', `/api/invites/link/${invite.link.split('/').pop()}/accept`, {});
  await theirs.goto(`/#/c/${cid}/dm/settings`);
  await theirs.reload();
  await theirs.getByRole('listitem').filter({ hasText: `newplayer-${project}` }).getByRole('button', { name: 'Modify player' }).click();
  await expect(theirs.getByLabel('Dungeon Master (DM)')).toBeDisabled();
  await expect(theirs.getByText('Only an Admin can add new DMs.')).toBeVisible();
});
