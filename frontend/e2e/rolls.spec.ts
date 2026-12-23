import { expect, test } from '@playwright/test';
import { apiCall, signIn } from './helpers';

const SHOTS = process.env.SHOTS;

test.afterEach(async ({ page }) => {
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/random-encounters', { enabled: false }).catch(() => undefined);
});

// The app never rolls: each roll is asked for, and Back and Next go through the rolls entered to correct one.
test('Roll prompts: enter rolls for an encounter, go back, correct one, go forward', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/roll-prompts-${info.project.name}-${name}.png` }); };
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/random-encounters', { enabled: true });
  await page.goto('/#/c/1/dm/addons/random-encounters');
  await page.getByLabel('Encounter type').selectOption('social');
  await page.getByLabel('Creature type').selectOption('beast');
  await page.getByRole('button', { name: 'Roll for an encounter' }).click();
  const sheet = page.getByRole('dialog', { name: 'Roll for an encounter' });
  const which = sheet.getByLabel('Which creature do they meet?');
  const next = sheet.getByRole('button', { name: 'Next' });
  await expect(which).toBeFocused();
  await expect(sheet.getByRole('button', { name: 'Back' })).toBeDisabled();
  await which.fill('0');
  await expect(sheet.getByText(/^Enter a number from 1 to/)).toBeVisible();
  await expect(next).toBeDisabled();
  await which.fill('1');
  await next.click();
  const situation = sheet.getByLabel('What is the situation?');
  await expect(situation).toBeFocused();
  await expect(sheet.getByRole('list', { name: 'Rolls so far' }).getByRole('listitem')).toHaveCount(1);
  await shot('step');
  await situation.fill('1');
  await situation.press('Enter');
  await expect(sheet.getByRole('status')).toContainText('A chance meeting offers the party a lead.');
  const before = await sheet.getByRole('status').innerText();

  // Back twice to the creature, change it, then forward: the situation roll is kept.
  await sheet.getByRole('button', { name: 'Back' }).click();
  await expect(situation).toHaveValue('1');
  await sheet.getByRole('button', { name: 'Back' }).click();
  await expect(which).toHaveValue('1');
  await expect(sheet.getByText(/^Result:/)).toBeVisible();
  await which.fill('60');
  await next.click();
  await expect(situation).toHaveValue('1');
  await next.click();
  await expect(sheet.getByRole('status')).toContainText('A chance meeting offers the party a lead.');
  expect(await sheet.getByRole('status').innerText()).not.toBe(before);
  await shot('done');
  await sheet.getByRole('button', { name: 'Use this encounter' }).click();
  await expect(page.getByRole('heading', { name: 'Generated encounter' })).toBeVisible();

  // The rolls can be reopened from the result.
  await page.getByRole('button', { name: 'Change rolls' }).click();
  await expect(sheet.getByText('All rolls are in')).toBeVisible();
  await sheet.getByRole('button', { name: /^Change roll 1: 60/ }).click();
  await expect(which).toHaveValue('60');
});

test('The Dice Roller is gone', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/c/1/dm/addons');
  await expect(page.getByRole('heading', { name: 'Loot Drops' })).toBeVisible();
  await expect(page.getByText('Dice Roller')).toHaveCount(0);
});
