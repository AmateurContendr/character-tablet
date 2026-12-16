import { expect, test, type Page } from '@playwright/test';
import { apiCall, importFile, openSideMenu, previewPlayer, signIn, stopScrying, tabletpack } from './helpers';

// Invented factions, ranks and NPCs only.
const SHOTS = process.env.SHOTS_DIR;
const NPC = 'Marro the Ferryman';

async function reset(page: Page) {
  for (const key of ['factions', 'relationships']) await apiCall(page, 'PATCH', `/api/campaigns/1/addons/${key}`, { enabled: true });
  const f = await apiCall<{ factions: { id: number }[] }>(page, 'GET', '/api/campaigns/1/addons/factions');
  for (const x of f.factions) await apiCall(page, 'DELETE', `/api/campaigns/1/factions/${x.id}`);
  const m = await apiCall<{ links: { id: number }[]; nodes: { ref: string }[] }>(page, 'GET', '/api/campaigns/1/addons/relationships');
  for (const l of m.links) await apiCall(page, 'DELETE', `/api/campaigns/1/addons/relationships/links/${l.id}`);
  for (const n of m.nodes) await apiCall(page, 'POST', '/api/campaigns/1/addons/relationships/remove', { ref: n.ref });
  const npcs = await apiCall<{ id: number; name: string }[]>(page, 'GET', '/api/campaigns/1/npcs');
  for (const n of npcs.filter((x) => x.name === NPC)) await apiCall(page, 'DELETE', `/api/creatures/${n.id}`);
  for (const key of ['factions', 'relationships']) await apiCall(page, 'PATCH', `/api/campaigns/1/addons/${key}`, { enabled: false, visible_to_players: false });
}

test.afterEach(async ({ page }) => { await reset(page); });

test('faction reputation: a ladder, renown, a promotion, and the player sees their standing', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/factions-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/factions', { enabled: true, visible_to_players: true });
  // More factions come in a content pack (Account settings › Import & export); enemies are linked by name.
  const pack = { name: 'E2E Factions', factions: [{ name: 'Smoke Market', alignment: 'Neutral', enemy_names: ["Lamplighters' Guild"], ranks: [{ title: 'Runner', renown: 0 }] }] };
  await importFile(page, 'factions.tabletpack', tabletpack(pack));
  await page.goto('/#/c/1/dm');
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Faction reputation' }).click();
  await page.getByRole('button', { name: 'New faction' }).click();
  await page.getByLabel('Name', { exact: true }).fill("Lamplighters' Guild");
  await page.getByLabel('Values').fill('Safe roads at night');
  for (const [title, renown] of [['Lantern-bearer', '0'], ['Wick', '5']] as const) {
    await page.getByRole('button', { name: 'Add a rank' }).click();
    const last = page.getByRole('list', { name: 'Rank ladder' }).getByRole('listitem').last();
    await last.getByLabel(/title/).fill(title);
    await last.getByLabel('Renown needed').fill(renown);
  }
  await page.getByLabel('Perks').last().fill('A brass token');
  await page.getByLabel('Players can see this faction').check();
  await shot('edit');
  await page.getByRole('button', { name: 'Create faction' }).click();
  await expect(page.getByRole('heading', { name: "Lamplighters' Guild" })).toBeVisible();

  const standing = page.getByRole('list', { name: /Standing with/ });
  await standing.getByRole('button', { name: "Change Hollis Underbough's standing" }).click();
  await standing.getByRole('button', { name: /^Join/ }).click();
  await expect(standing.getByText('0 renown · Lantern-bearer · next: Wick at 5')).toBeVisible();
  await standing.getByLabel('Reason (shown in the log)').fill('Relit the Fen Road lamps');
  await standing.getByLabel('Renown').fill('5');
  await standing.getByRole('button', { name: 'Award 5' }).click();
  await expect(standing.getByText('Ready for Wick')).toBeVisible();
  await standing.getByRole('button', { name: 'Promote to Wick' }).click();
  await expect(standing.getByText('5 renown · Wick')).toBeVisible();
  await shot('dm');

  await page.getByRole('button', { name: 'Factions from a content pack' }).click();
  await page.getByRole('listitem').filter({ hasText: 'E2E Factions' }).getByRole('button', { name: /^Add/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Added 1 faction' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Factions' }).getByRole('button', { name: 'Smoke Market' }).click();
  await expect(page.getByText("Lamplighters' Guild", { exact: true }).last()).toBeVisible();

  await previewPlayer(page, 'Hollis Underbough');
  const pmenu = await openSideMenu(page);
  await pmenu.getByRole('link', { name: 'Faction reputation' }).click();
  await expect(page.getByText('Smoke Market')).toHaveCount(0);
  await expect(page.getByLabel("Your standing with Lamplighters' Guild")).toHaveText('5 renown · Wick');
  await expect(page.getByText('Relit the Fen Road lamps')).toBeVisible();
  await expect(page.getByRole('button', { name: /Award/ })).toHaveCount(0);
  await shot('player');
  await stopScrying(page);
});

test('relationship map: link a character to an NPC, drag them, and the player sees met people only', async ({ page }, info) => {
  const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/relmap-${info.project.name}-${name}.png`, fullPage: true }); };
  await signIn(page);
  await reset(page);
  await apiCall(page, 'PATCH', '/api/campaigns/1/addons/relationships', { enabled: true, visible_to_players: true });
  const npc = await apiCall<{ id: number }>(page, 'POST', '/api/campaigns/1/npcs', { name: NPC });
  await page.goto('/#/c/1/dm');
  const menu = await openSideMenu(page);
  await menu.getByRole('link', { name: 'Relationship map' }).click();
  await page.getByRole('button', { name: 'Add a link' }).click();
  await page.getByLabel('From', { exact: true }).selectOption({ label: 'Hollis Underbough' });
  await page.getByLabel('Relationship', { exact: true }).selectOption({ label: 'Friend' });
  await page.getByLabel('To', { exact: true }).selectOption({ label: NPC });
  await page.getByLabel('Note for players').fill('Owes Hollis a crossing');
  await page.getByLabel('DM note (players never see it)').fill('Smuggles on the side');
  await page.getByRole('button', { name: 'Add link' }).click();
  const links = page.getByRole('list', { name: 'Links' });
  await expect(links.getByText(`Hollis Underbough — Friend — ${NPC}`)).toBeVisible();

  // Drag the NPC across the board; the new spot is saved.
  const xOf = async () => {
    const m = await apiCall<{ nodes: { ref: string; x: number }[] }>(page, 'GET', '/api/campaigns/1/addons/relationships');
    return m.nodes.find((n) => n.ref === `npc:${npc.id}`)?.x;
  };
  const x0 = await xOf();
  const node = page.getByRole('button', { name: `${NPC}, NPC, hidden from players` });
  await node.scrollIntoViewIfNeeded();
  const box = (await node.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40, { steps: 6 });
  await page.mouse.up();
  await expect.poll(xOf).toBeGreaterThan(x0! + 20);
  await shot('dm');

  // Players don't see an NPC they haven't met, then do once the DM reveals them.
  await previewPlayer(page, 'Hollis Underbough');
  let pmenu = await openSideMenu(page);
  await pmenu.getByRole('link', { name: 'Relationship map' }).click();
  await expect(page.getByText('Nothing to show yet.')).toBeVisible();
  await stopScrying(page);
  await apiCall(page, 'PATCH', `/api/npcs/${npc.id}`, { revealed: true });
  await previewPlayer(page, 'Hollis Underbough');
  pmenu = await openSideMenu(page);
  await pmenu.getByRole('link', { name: 'Relationship map' }).click();
  await expect(page.getByRole('list', { name: 'Links' }).getByText('Owes Hollis a crossing')).toBeVisible();
  await expect(page.getByText('Smuggles on the side')).toHaveCount(0);
  await shot('player');
  await stopScrying(page);
});
