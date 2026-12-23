import { expect, test } from '@playwright/test';
import { apiCall, enterRolls, signIn } from './helpers';

// Leave the add-on switched off for the other tests.
test.afterEach(async ({ page }) => {
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/loot-drops', { enabled: false }).catch(() => undefined);
});

// Loot Drops add-on: switched on, a drop generated in Create Encounter from the enemies (gold suggested from XP,
// overridden), edited, saved, put in the encounter's loot, then listed and edited in Vault › Loot Drops.
test('Loot Drops: generate from an encounter, edit, save, see it in the Vault', async ({ page }, info) => {
  const name = `Toll bridge ${info.project.name}`;
  const drop = `Bandit purses ${info.project.name}`;
  test.setTimeout(60_000);
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/loot-drops', { enabled: true });
  await page.goto('/#/c/1/dm/addons');
  await expect(page.getByRole('heading', { name: 'Loot Drops' })).toBeVisible();
  await expect(page.getByText('For the DM only').first()).toBeVisible();

  await page.goto('/#/c/1/dm/combat/new');
  await page.getByLabel('Search the Library').fill('bandit');
  await page.getByRole('list', { name: 'Library creatures' }).getByRole('button', { name: 'Add Bandit', exact: true }).click();
  const opts = page.getByRole('dialog', { name: 'Bandit' });
  await opts.getByRole('button', { name: 'Add to enemy side' }).click();
  await page.getByRole('list', { name: 'Enemy side' }).getByRole('button', { name: /^Bandit,/ }).click();
  await opts.getByRole('button', { name: 'One more Bandit' }).click();
  await opts.getByRole('button', { name: 'One more Bandit' }).click();
  await opts.getByRole('button', { name: 'Close' }).click();
  await page.getByLabel('Encounter name').fill(name);
  await page.getByText('Loot (optional)').click();

  const box = page.getByRole('region', { name: 'Loot Drop' });
  // Race, class and faction come from the enemies; the gold value is suggested from their XP.
  await expect(box.getByRole('button', { name: '✓ Criminal' })).toBeVisible();
  await expect(box.getByText(/Suggested \d+ gp from 75 XP of enemies × 0.2 gp per XP/)).toBeVisible();
  await expect(box.getByText(/House formula, not from the SRD/)).toBeVisible();
  await expect(box.getByLabel('Value in gold')).toHaveValue('15');
  await box.getByLabel('Value in gold').fill('120');
  await expect(box.getByRole('button', { name: 'Use the suggestion' })).toBeVisible();
  await box.getByRole('button', { name: 'Roll a Loot Drop' }).click();
  await enterRolls(page, 'Use this loot');

  // The generated table is shown first, not saved.
  await expect(box.getByText('This drop is not saved yet.')).toBeVisible();
  await expect(box.getByText(/^Total 120 gp/)).toBeVisible();
  await box.getByLabel('Add your own item').fill('Toll ledger');
  await box.getByLabel('Value (gp)').fill('3');
  await box.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(box.getByRole('table')).toContainText('Toll ledger');
  await expect(box.getByText(/^Total 123 gp/)).toBeVisible();
  await box.getByLabel('Add an item from the Library').fill('lantern');
  await box.getByRole('list', { name: 'Library items' }).getByRole('button', { name: '+ Lantern, Hooded' }).click();
  await expect(box.getByRole('table')).toContainText('Lantern, Hooded');
  await box.getByRole('button', { name: 'Remove Lantern, Hooded' }).click();
  await box.getByLabel('Name', { exact: true }).fill(drop);
  await box.getByRole('button', { name: 'Save Loot Drop' }).click();
  await expect(box.getByText(`goes in this encounter’s loot when you save it`)).toBeVisible();
  await page.getByRole('button', { name: 'Create Encounter' }).click();

  // The drop's items are in the encounter's loot.
  const list = page.getByRole('list', { name: 'Encounters' });
  await list.getByRole('button', { name: `Preview ${name}` }).click();
  await expect(page.getByRole('dialog', { name }).getByText('Toll ledger')).toBeVisible();
  await page.keyboard.press('Escape');

  // Vault › Loot Drops.
  await page.goto('/#/c/1/dm/vault/loot-drops');
  await page.getByRole('list', { name: 'Saved Loot Drops' }).getByRole('link', { name: new RegExp(drop) }).click();
  await expect(page.getByRole('heading', { level: 1, name: drop })).toBeVisible();
  await expect(page.getByText(`Loot of the encounter “${name}”`)).toBeVisible();
  await page.getByRole('button', { name: 'One more Toll ledger' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(/^Total 126 gp/)).toBeVisible();
  await page.getByRole('button', { name: 'Delete this Loot Drop' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Loot Drops' })).toBeVisible();
});

test('Loot Drops page: generate by faction and race, then save', async ({ page }, info) => {
  const drop = `Temple alms ${info.project.name}`;
  await signIn(page);
  await page.goto('/#/c/1/dm');
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/loot-drops', { enabled: true });
  await page.goto('/#/c/1/dm/addons/loot-drops');
  await expect(page.getByRole('heading', { level: 1, name: 'Loot Drops' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Roll a Loot Drop' })).toBeDisabled();
  await page.getByLabel('Value in gold').fill('40');
  await page.getByRole('button', { name: 'Church' }).click();
  await page.getByRole('button', { name: 'Dwarf' }).click();
  await page.getByRole('button', { name: 'Roll a Loot Drop' }).click();
  await enterRolls(page, 'Use this loot');
  await expect(page.getByText(/From the loot tables: .*Temple offerings/)).toBeVisible();
  await expect(page.getByText(/^Total 40 gp/)).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill(drop);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText(`Saved “${drop}” to the Vault`)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Loot tables' })).toBeVisible();
});
