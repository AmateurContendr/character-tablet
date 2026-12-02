import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/** Automated WCAG 2 A/AA checks (axe-core) on the main screens, in both themes. */
async function seed(page: import('@playwright/test').Page) {
  await page.goto('/#/new');
  await page.getByPlaceholder('Name').fill('Axe');
  await page.getByRole('radio', { name: /Elf/ }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('radio', { name: /Sage/ }).click();
  await page.getByRole('radio', { name: '+1 to all three' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('radio', { name: /Wizard/ }).first().click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('radio', { name: 'Enter scores' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Create character' }).click();
  await expect(page).toHaveURL(/\/sheet/);
  return page.url().replace(/\/sheet$/, '');
}

for (const theme of ['parchment', 'candlelit'] as const) {
  test(`no WCAG A/AA violations (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('character-tablet.theme', t), theme);
    const base = await seed(page);
    for (const path of ['/#/', '/#/reference', '/#/settings', '/#/about', `${base}/play`, `${base}/sheet`, `${base}/spells`, `${base}/gear`, `${base}/features`, `${base}/level-up`]) {
      await page.goto(path.startsWith('/') ? path : path);
      await page.waitForTimeout(250);
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const summary = r.violations.map((v) => `${path} ${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
      expect(summary).toEqual([]);
    }
  });
}
