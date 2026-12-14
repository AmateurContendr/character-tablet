import { expect, type Page } from '@playwright/test';

export const DM_EMAIL = 'dm@example.com';

/** Ask for a sign-in link (the test back end returns it) and open it, like clicking the emailed link. */
export async function signIn(page: Page, email = DM_EMAIL) {
  await page.goto('/#/about');
  const link = await page.evaluate(async (address) => {
    const r = await fetch('/api/auth/request-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Character-Tablet': '1' },
      body: JSON.stringify({ email: address }),
    });
    return (await r.json()).link as string;
  }, email);
  expect(link).toContain('#/auth/verify?token=');
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'All campaigns' })).toBeVisible();
}

/** Call the API from the signed-in page (same cookies). */
export async function apiCall<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(async ({ method, path, body }) => {
    const r = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Character-Tablet': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.status === 204 ? null : r.json();
  }, { method, path, body }) as Promise<T>;
}

/** DM previews a player's view: the sidebar lists every character on desktop; phones use the header switcher. */
export async function previewPlayer(page: Page, name: string) {
  const switcher = page.getByLabel('Switch view');
  if (await switcher.isVisible()) await switcher.selectOption({ label: `Switch to: ${name} (player)` });
  else await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).first().click();
}
