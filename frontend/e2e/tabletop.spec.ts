import { expect, test } from '@playwright/test';
import { apiCall, openSideMenu, signIn } from './helpers';

// The Battle map is disabled ("Coming soon", app.services.addons.COMING_SOON). Take out both .skip when it returns.
type Scene = { id: number; tokens: { id: number; name: string; creature_id: number | null; kind: string }[] };

test.skip('Battle map add-on: a scene with tokens, the ruler, ranges, the turn order, and the presentation screen', async ({ page }) => {
  test.setTimeout(60_000);
  await signIn(page);
  // Off: Combat is the tracker alone.
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/battle-map', { enabled: false, visible_to_players: false });
  await page.goto('/#/c/1/dm/combat');
  await expect(page.getByRole('heading', { name: 'Combat', level: 1 })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Battle map' })).toHaveCount(0);

  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/battle-map', { enabled: true });
  const map = await apiCall<{ id: number }>(page, 'POST', '/api/campaigns/1/maps/sample');
  const players = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/players');
  const encs = await apiCall<{ id: number; name: string; status: string }[]>(page, 'GET', '/api/campaigns/1/encounters');
  const enc = encs.find((e) => e.name === 'Ambush at the Hollow Well')!;
  if (enc.status !== 'active') await apiCall(page, 'POST', `/api/encounters/${enc.id}/start`);
  let scene = await apiCall<Scene>(page, 'POST', '/api/campaigns/1/scenes', {
    name: 'E2E ford', map_id: map.id, grid_px: 60, encounter_id: enc.id, player_ids: [players[0]!.id], fog_on: false,
  });
  try {
    scene = await apiCall<Scene>(page, 'POST', `/api/scenes/${scene.id}/tokens/from-encounter`);
    expect(scene.tokens.length).toBeGreaterThan(1);

    // Its own entry in the side menu, and the board in Combat.
    await page.goto('/#/c/1/dm');
    await page.reload(); // the DM's menu reads the add-on list once per load
    await expect(page.getByRole('heading', { name: 'The Gullwater Reach', level: 1 })).toBeVisible();
    await (await openSideMenu(page)).getByRole('link', { name: /Battle map/ }).click();
    await expect(page.getByRole('heading', { name: 'Battle map', level: 1 })).toBeVisible();
    await page.goto('/#/c/1/dm/combat');
    await page.getByRole('radio', { name: 'Battle map' }).click();
    await page.getByLabel('Scene', { exact: true }).selectOption({ label: 'E2E ford' });
    const board = page.getByRole('group', { name: 'Scene E2E ford' });
    await expect(board).toBeVisible();
    await expect(page.getByRole('list', { name: 'Initiative order' }).locator('[aria-current="step"]')).toBeVisible();

    // Select the first player's token: its attack ranges come from the server.
    const first = scene.tokens.find((t) => t.kind === 'player')!;
    await board.locator(`[data-token="${first.id}"]`).click();
    await expect(page.getByRole('region', { name: `Selected: ${first.name}` })).toBeVisible();

    // The ruler: drag across the map; the distance comes back in feet.
    await page.getByRole('button', { name: 'Measure' }).click();
    const box = (await page.locator('[data-board-frame]').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 6 });
    await page.mouse.up();
    await expect(page.getByRole('status').filter({ hasText: /Distance: \d+ ft/ })).toBeVisible();

    // The screen for the table: no menus, the turn order along the bottom.
    await page.goto(`/#/present/c/1/scene/${scene.id}`);
    await expect(page.getByRole('group', { name: 'Scene E2E ford' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Initiative order' })).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
  } finally {
    await apiCall(page, 'DELETE', `/api/scenes/${scene.id}`);
    await apiCall(page, 'PATCH', '/api/campaigns/1/addons/battle-map', { enabled: false, visible_to_players: false });
  }
});

test.skip('Battle map page: fills the screen without scrolling; New scene opens its own tabletop to set the scale', async ({ page }) => {
  test.setTimeout(60_000);
  await signIn(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/battle-map', { enabled: true });
  const map = await apiCall<{ id: number; name: string }>(page, 'POST', '/api/campaigns/1/maps/sample');
  let created: number | null = null;
  try {
    await page.goto('/#/c/1/dm/addons/battle-map');
    await expect(page.getByRole('heading', { name: 'Battle map', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: '+ New scene' }).click();
    await expect(page).toHaveURL(/battle-map\/new$/);
    await page.getByLabel('Name', { exact: true }).fill('E2E scale');
    await page.getByLabel('Map', { exact: true }).selectOption({ value: String(map.id) });
    await page.getByRole('button', { name: 'Create and set the scale' }).click();

    // The new scene's own tabletop, with the Scale panel open.
    await expect(page).toHaveURL(/battle-map\/\d+\?scale=1$/);
    created = Number(/battle-map\/(\d+)/.exec(page.url())![1]);
    const scale = page.getByRole('region', { name: 'Scale' });
    await expect(scale).toBeVisible();
    await expect(page.getByRole('group', { name: 'Scene E2E scale' })).toBeVisible();
    const across = scale.getByLabel('Squares across the map', { exact: true });
    await across.fill('10');
    await across.blur();
    const pxField = scale.getByLabel('Square size (pixels)', { exact: true });
    await expect(pxField).not.toHaveValue('70'); // the default square changes to fit 10 across
    await expect(across).toHaveValue('10');
    const px = await pxField.inputValue();
    const scene = await apiCall<{ grid: { px: number } }>(page, 'GET', `/api/scenes/${created}`);
    expect(scene.grid.px).toBeCloseTo(Number(px), 1);
    await scale.getByRole('button', { name: 'Done' }).click();
    await expect(scale).toHaveCount(0);

    // The page never scrolls: the wheel zooms the map instead.
    const fits = await page.evaluate(() => getComputedStyle(document.documentElement).overflow === 'hidden'
      && (document.querySelector('[data-battle-map]') as HTMLElement).getBoundingClientRect().bottom <= window.innerHeight);
    expect(fits).toBe(true);
    const box = (await page.locator('[data-board-frame]').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 400);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  } finally {
    if (created) await apiCall(page, 'DELETE', `/api/scenes/${created}`);
    await apiCall(page, 'PATCH', '/api/campaigns/1/addons/battle-map', { enabled: false, visible_to_players: false });
  }
});
