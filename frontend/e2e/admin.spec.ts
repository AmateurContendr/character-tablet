import { expect, test } from '@playwright/test';
import { apiCall, signIn } from './helpers';

test('an Admin lets someone create campaigns, and the DM adds a Co-DM', async ({ page, browser }) => {
  const project = test.info().project.name;
  const name = `newdm-${project}`;
  await signIn(page); // dm@example.com is the Admin (playwright.config.ts)

  const theirs = await (await browser.newContext()).newPage();
  await signIn(theirs, `${name}@example.com`);
  await theirs.goto('/#/campaigns');
  await expect(theirs.getByText('ask an Admin of this server to let you create campaigns')).toBeVisible();
  await expect(theirs.getByRole('link', { name: 'Create New Campaign' })).toHaveCount(0);
  await theirs.goto('/#/campaigns/new');
  await expect(theirs.getByRole('heading', { name: 'You can’t create campaigns yet' })).toBeVisible();
  await theirs.goto('/#/account');
  await expect(theirs.getByRole('tab', { name: 'Admin' })).toHaveCount(0);

  await page.goto('/#/account');
  await page.getByRole('tab', { name: 'Admin' }).click();
  const allowed = page.getByRole('switch', { name: `${name} can create campaigns` });
  await expect(allowed).not.toBeChecked();
  await allowed.click();
  await expect(allowed).toBeChecked();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/admin-tab-${project}.png` });

  await theirs.reload();
  await theirs.goto('/#/campaigns/new');
  await theirs.getByLabel('Start an empty campaign named').fill(`First table ${project}`);
  await theirs.getByRole('button', { name: 'Create campaign' }).click();
  await expect(theirs).toHaveURL(/#\/c\/\d+\/dm$/);

  // The campaign's DM makes a player a Co-DM, who can manage players but not Co-DMs.
  const cid = Number(/c\/(\d+)\/dm/.exec(theirs.url())![1]);
  const helper = await (await browser.newContext()).newPage();
  const helperName = `helper-${project}`;
  await signIn(helper, `${helperName}@example.com`);
  const guest = await (await browser.newContext()).newPage();
  await signIn(guest, `guest-${project}@example.com`);
  const invite = await apiCall<{ link: string }>(theirs, 'POST', `/api/campaigns/${cid}/invites/link`, { role: 'player', reusable: true });
  for (const p of [helper, guest]) await apiCall(p, 'POST', `/api/invites/link/${invite.link.split('/').pop()}/accept`, {});
  await theirs.goto(`/#/c/${cid}/dm/settings`);
  await theirs.reload();
  const row = (p: typeof page, who: string) => p.getByRole('list', { name: 'Players', exact: true }).getByRole('listitem').filter({ hasText: who });
  await row(theirs, helperName).getByRole('button', { name: 'Modify player' }).click();
  await theirs.getByLabel('Co-DM').check();
  theirs.once('dialog', (d) => void d.accept());
  await theirs.getByRole('button', { name: 'Save changes' }).click();
  await expect(row(theirs, helperName).getByText('Co-DM', { exact: true })).toBeVisible();
  await expect(row(theirs, name).getByRole('button')).toHaveCount(0); // the DM can't be removed
  await theirs.getByRole('button', { name: 'Add player', exact: true }).click();
  await expect(theirs.getByLabel('Invite as a Co-DM')).toBeVisible();
  if (process.env.SHOTS) {
    await theirs.keyboard.press('Escape');
    await theirs.getByRole('list', { name: 'Players', exact: true }).scrollIntoViewIfNeeded();
    await theirs.screenshot({ path: `${process.env.SHOTS}/co-dm-players-${project}.png` });
  }

  await helper.goto(`/#/c/${cid}/dm/settings`);
  await helper.reload();
  await expect(row(helper, name).getByRole('button')).toHaveCount(0);
  await expect(helper.getByRole('button', { name: 'Delete campaign' })).toHaveCount(0);
  await row(helper, `guest-${project}`).getByRole('button', { name: 'Modify player' }).click();
  await expect(helper.getByLabel('Co-DM')).toBeDisabled();
  await helper.keyboard.press('Escape');
  helper.once('dialog', (d) => void d.accept());
  await row(helper, `guest-${project}`).getByRole('button', { name: /^Remove/ }).click();
  await expect(row(helper, `guest-${project}`)).toHaveCount(0);
});
