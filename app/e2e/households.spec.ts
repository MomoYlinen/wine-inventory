import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';

const env = (k: string) => process.env[k] as string;

/** A Supabase client signed in as one of the two throwaway members (the first household's, or the second's). */
async function db(second = false) {
  const c = createClient(env('E2E_SUPABASE_URL'), env('E2E_ANON_KEY'), { auth: { persistSession: false } });
  const r = await c.auth.signInWithPassword({
    email: env(second ? 'E2E_EMAIL2' : 'E2E_EMAIL'),
    password: env(second ? 'E2E_PASSWORD2' : 'E2E_PASSWORD'),
  });
  if (r.error) throw r.error;
  return c;
}

async function loginSecond(page: Page) {
  // Adding a wine starts a paid web search on the server: never from a test.
  await page.route('**/functions/v1/wine-mcp/studio-photo', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"stored":false}' }));
  await page.goto('./');
  await page.getByPlaceholder('Sähköposti').fill(env('E2E_EMAIL2'));
  await page.getByPlaceholder('Salasana').fill(env('E2E_PASSWORD2'));
  await page.getByRole('button', { name: 'Kirjaudu', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tänään' })).toBeVisible();
}

const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).last();

test('a second household starts empty and reuses a catalog wine when scanning it', async ({ page }) => {
  // The first member's view of the catalog wine the reader will return.
  const first = await db();
  const inventory = async () => {
    const { data, error } = await first.rpc('list_inventory');
    if (error) throw error;
    return data as { wine_id: string; producer: string; in_stock: number }[];
  };
  const before = (await inventory()).find((w) => w.producer === env('E2E_RED'))!;
  expect(before.in_stock).toBeGreaterThan(0);
  const { data: detail } = await first.rpc('get_wine', { p_wine_id: before.wine_id });
  const catalog = detail.wine as { label_photo_path: string; description: string };
  expect(catalog.label_photo_path).toBeTruthy();

  await loginSecond(page);

  // Tänään: the other household's wines are not here.
  const emptyCard = page.getByRole('button', { name: /Kellari on tyhjä/ });
  await expect(emptyCard).toBeVisible();
  await tab(page, 'Kellari').click();
  await expect(page.getByText('Kellari on tyhjä')).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`^${env('E2E_RED')} `) })).toHaveCount(0);
  await tab(page, 'Tänään').click();

  // The reader finds the catalog wine; for this household it is known but not in the cellar.
  const wine = { producer: env('E2E_RED'), name: 'Rouge', vintage: 2019, color: 'red', country: 'Ranska', region: 'Rhône' };
  const second = await db(true);
  const scanned = await second.rpc('scan_match', { p_wine: wine });
  if (scanned.error) throw scanned.error;
  expect(scanned.data.wine_id).toBe(before.wine_id);
  await page.route('**/functions/v1/wine-mcp/read-label', (route) =>
    route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ status: 'read', wine, price: null, candidates: [], match: scanned.data }),
    }),
  );
  await emptyCard.click(); // the empty card is the way to scan
  await page.locator('input[type=file]').last().setInputFiles(env('E2E_JPEG'));
  await expect(page.getByRole('heading', { name: new RegExp(`${env('E2E_RED')} Rouge 2019`) })).toBeVisible();
  await expect(page.getByText('Ei kellarissa')).toBeVisible();

  try {
    await page.getByRole('button', { name: 'Lisää kellariin', exact: true }).click();
    await page.getByRole('button', { name: 'Lisää 1 pullo kellariin' }).click();

    // It is the same wine: its tile opens the page with the catalog's photo and facts.
    await tab(page, 'Kellari').click();
    const t = page.getByRole('button', { name: new RegExp(`^${env('E2E_RED')} `) });
    await expect(t).toHaveCount(1);
    await expect(t.locator('.count')).toHaveText('1 pullo');
    await t.click();
    await expect(page.getByRole('heading', { level: 1, name: /Rouge/ })).toBeVisible();
    await expect(page.getByText(catalog.description)).toBeVisible();
    await expect(page.locator('.hero.studio img.web')).toBeVisible();
    await expect.poll(() => page.locator('.hero.studio img.web').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);

    // One wine in the catalog, one bottle for the second household, and the first one's stock is untouched.
    const { data: mine } = await second.rpc('list_inventory');
    expect((mine as { wine_id: string; in_stock: number }[]).filter((w) => w.wine_id === before.wine_id)).toEqual([
      expect.objectContaining({ in_stock: 1 }),
    ]);
    const { data: again } = await first.rpc('get_wine', { p_wine_id: before.wine_id });
    expect(again.wine.label_photo_path).toBe(catalog.label_photo_path);
    const after = (await inventory()).find((w) => w.wine_id === before.wine_id)!;
    expect(after.in_stock).toBe(before.in_stock);
  } finally {
    // The two projects share the second household: leave it empty for the next one.
    const r = await second.rpc('undo_last');
    if (r.error && !/nothing_to_undo/.test(r.error.message)) throw r.error;
  }
});
