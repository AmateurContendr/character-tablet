import { expect, test, type Page } from '@playwright/test';

const ATTRIBUTION_START = 'This work includes material from the System Reference Document 5.2.1';

async function createCharacter(page: Page, name: string) {
  await page.goto('/#/new');
  await page.getByPlaceholder('Name').fill(name);
  await page.getByRole('radio', { name: /Human/ }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('radio', { name: /Soldier/ }).click();
  await page.getByRole('radio', { name: '+1 to all three' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('radio', { name: /Fighter/ }).first().click();
  const chips = page.locator('fieldset button[aria-pressed]:not([disabled])');
  await chips.nth(0).click();
  await chips.nth(1).click();
  await page.getByRole('button', { name: 'Next' }).click();
  const scores = ['15', '14', '13', '12', '10', '8'];
  for (const [i, ab] of ['Strength', 'Dexterity', 'Constitution', 'Intelligence', 'Wisdom', 'Charisma'].entries()) {
    await page.getByLabel(`${ab} score`).selectOption(scores[i]!);
  }
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Create character' }).click();
  await expect(page).toHaveURL(/#\/c\/[^/]+\/sheet/);
}

test('home shows guest note, attribution, disclaimer and source link', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText(/Guest mode/)).toBeVisible();
  await expect(page.getByText(ATTRIBUTION_START)).toBeVisible();
  await expect(page.getByText(/unofficial fan tool/i)).toBeVisible();
  await expect(page.getByRole('link', { name: /Source code/ })).toBeVisible();
});

test('create a character, override a stat, play, and rest', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await createCharacter(page, 'Smoke Test');
  await expect(page.getByRole('heading', { name: 'Smoke Test' })).toBeVisible();

  // Override AC, then reset it.
  await page.getByRole('button', { name: /^AC\s*\d/ }).click();
  await page.getByRole('radio', { name: 'Add bonus' }).click();
  await page.getByLabel('Bonus (can be negative)').fill('2');
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: /^AC\s*\d.*overridden/ })).toBeVisible();
  await page.getByRole('button', { name: /^AC\s*\d/ }).click();
  await page.getByRole('button', { name: /^Reset to/ }).click();
  await expect(page.getByRole('button', { name: /^AC\s*\d+\s*\.\s*Tap/ })).toBeVisible();

  // Play mode: damage via pad, condition toggle, undo via history.
  await page.goto(page.url().replace('/sheet', '/play'));
  const hp = page.getByTestId('hp');
  const before = Number(await hp.getAttribute('data-hp'));
  await page.getByRole('button', { name: 'Damage', exact: true }).click();
  await page.getByRole('button', { name: '3', exact: true }).click();
  await page.getByRole('button', { name: 'Take 3 damage' }).click();
  await expect(hp).toHaveAttribute('data-hp', String(before - 3));
  await page.getByRole('button', { name: 'All conditions' }).click();
  await page.getByRole('button', { name: 'Prone', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Prone', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('button', { name: 'Long Rest', exact: true }).click();
  await page.getByRole('button', { name: 'To max' }).click();
  await page.getByRole('button', { name: 'Finish Long Rest' }).click();
  await expect(hp).toHaveAttribute('data-hp', String(before));

  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByRole('dialog').getByText('Long Rest')).toBeVisible();
  expect(errors).toEqual([]);
});

test('add SRD spell and item, then delete and undo', async ({ page }) => {
  await createCharacter(page, 'Gear Test');
  const base = page.url().replace('/sheet', '');
  await page.goto(`${base}/gear`);
  await page.getByRole('button', { name: '+ SRD items' }).click();
  await page.getByLabel('Search items').fill('Longsword');
  await page.getByRole('button', { name: 'Add Longsword' }).click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Equip' }).first().click();
  await page.goto(`${base}/sheet`);
  await expect(page.getByRole('button', { name: /^To hit/ })).toBeVisible();

  await page.goto(`${base}/spells`);
  await page.getByRole('button', { name: '+ SRD spells' }).click();
  await page.getByLabel('Search spells').fill('Light');
  await expect(page.getByRole('button', { name: 'Add Light', exact: true })).toBeVisible();

  await page.goto('/#/');
  page.once('dialog', (d) => d.accept());
  await page.locator('li', { hasText: 'Gear Test' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Deleted Gear Test.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('link', { name: /Gear Test/ })).toBeVisible();
});

test('reference browser shows SRD conditions offline-ready', async ({ page }) => {
  await page.goto('/#/reference');
  await page.getByRole('button', { name: 'Blinded' }).click();
  await expect(page.getByRole('dialog')).toContainText('Blinded');
});

test('works offline after first load', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await context.setOffline(true);
  await page.goto('/#/reference');
  await expect(page.getByRole('heading', { name: 'Reference' })).toBeVisible();
  await context.setOffline(false);
});
