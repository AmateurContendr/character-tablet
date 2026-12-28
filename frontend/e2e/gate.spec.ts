import { expect, test } from '@playwright/test';

// A server where Cloudflare's gate signs people in (src/api/gate.ts). The gate itself is played by these routes.
test.use({ serviceWorkers: 'block' });

test('a run-out gate sign-in goes through the gate and back to the same page', async ({ page }) => {
  let open = false;
  await page.route('**/api/auth/enter?**', (r) => {
    open = true;
    return r.fulfill({ status: 303, headers: { location: `/#${new URL(r.request().url()).searchParams.get('to')}` } });
  });
  await page.route('**/api/auth/me', (r) => open ? r.fulfill({ json: null })
    : r.fulfill({ status: 302, headers: { location: 'https://team.cloudflareaccess.com/login' } }));
  await page.route('**/api/auth/config', (r) => r.fulfill({ json: { delivery: 'console', signups: false, gate: { email: 'new@example.com', state: 'closed', delete_after: null } } }));
  await page.goto('/#/account');
  await expect(page.getByText('No account here uses new@example.com')).toBeVisible();
  expect(open).toBe(true);
  expect(new URL(page.url()).hash).toBe('#/account');
  await expect(page.getByLabel('Email or user name')).toHaveCount(0);
});

test('a different email means signing out at the gate', async ({ page }) => {
  await page.route('**/api/auth/config', (r) => r.fulfill({ json: { delivery: 'console', signups: true, gate: { email: 'new@example.com', state: 'open', delete_after: null } } }));
  await page.route('**/cdn-cgi/access/logout?**', (r) => r.fulfill({ body: 'signed out at the gate' }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create my account' })).toBeVisible();
  await page.getByRole('button', { name: 'Use a different email' }).click();
  await expect(page.getByText('signed out at the gate')).toBeVisible();
  expect(new URL(page.url()).searchParams.get('returnTo')).toContain('/api/auth/enter?to=');
});
