import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';

const env = (k: string) => process.env[k] as string;
const FORBIDDEN = ['Loading', 'Error', 'Sign in', 'Add', 'Undo'];
const BUILT = 'http://localhost:4173/wine-inventory/';

async function login(page: Page, base = '') {
  // Adding a wine starts a paid web search on the server: never from a test.
  await page.route('**/functions/v1/wine-mcp/studio-photo', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"stored":false}' }));
  await page.goto(base || './');
  await page.getByPlaceholder('Sähköposti').fill(env('E2E_EMAIL'));
  await page.getByPlaceholder('Salasana').fill(env('E2E_PASSWORD'));
  await page.getByRole('button', { name: 'Kirjaudu', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Tänään' })).toBeVisible();
}

/** On the scan result of a wine that is new to the household: on to the add form. */
const toForm = (page: Page) => page.getByRole('button', { name: 'Lisää kellariin', exact: true }).click();

const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).last();

/** A Supabase client signed in as the throwaway member, for checking the database directly. */
async function db() {
  const c = createClient(env('E2E_SUPABASE_URL'), env('E2E_ANON_KEY'), { auth: { persistSession: false } });
  const r = await c.auth.signInWithPassword({ email: env('E2E_EMAIL'), password: env('E2E_PASSWORD') });
  if (r.error) throw r.error;
  return c;
}

const tile = (page: Page, producer: string) => page.getByRole('button', { name: new RegExp(`^${producer} `) });

/**
 * A vintage that differs between runs and between the light and dark projects. The duplicate guard is
 * fuzzy on producer and name but exact on vintage, so wines these tests leave behind never look like
 * duplicates of the next run's.
 */
const uniqueVintage = (project: string) => 1900 + (parseInt(env('E2E_RUN_ID').replace(/[^0-9a-f]/gi, '').slice(0, 6) || '0', 16) % 55) * 2 + (project === 'dark' ? 1 : 0);

/**
 * A vintage no wine similar to `producer name` has (nor one without a vintage), so the duplicate guard cannot stop
 * the add whatever earlier runs left in the shared database: the guard's own check, tried from a random start.
 */
async function freeVintage(producer: string, name: string): Promise<number> {
  const c = await db();
  const start = Math.floor(Math.random() * 120);
  for (let i = 0; i < 120; i++) {
    const vintage = 1900 + ((start + i) % 120);
    const { data, error } = await c.rpc('find_wines', { p_query: `${producer} ${name}`, p_vintage: vintage, p_limit: 5 });
    if (error) throw error;
    if (!(data as { vintage: number | null }[]).some((w) => w.vintage === null || w.vintage === vintage)) return vintage;
  }
  throw new Error('no free vintage');
}

/**
 * Undoes the add of the wine named `producer`, but only when that add is the member's latest stock event (undo_last
 * undoes exactly that one), so no other wine is touched. The undone wine is withdrawn: gone from search and lists.
 */
async function undoAdd(producer: string): Promise<void> {
  const c = await db();
  const { data: wines } = await c.rpc('list_wines', { p_include_finished: true });
  const wine = (wines as { wine_id: string; producer: string }[] | null)?.find((w) => w.producer === producer);
  if (!wine) return;
  const { data: added } = await c.from('events').select('id, member_id').eq('wine_id', wine.wine_id).is('undone_at', null);
  if (added?.length !== 1) return;
  const { data: latest } = await c.from('events').select('id').eq('member_id', added[0].member_id).is('undone_at', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1);
  if (latest?.[0]?.id !== added[0].id) return;
  const r = await c.rpc('undo_last');
  if (r.error) throw r.error;
}

function mockRead(page: Page, body: unknown) {
  return page.route('**/functions/v1/wine-mcp/read-label', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }),
  );
}

type SseEvent = [name: string, data: unknown];
const sse = (events: SseEvent[]) => events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join('');

/**
 * Answers the chat's /pairing requests with event streams, one per request in order (the last one repeats).
 * A stream with no `done` or `error` at its end is a cut connection. Returns the request bodies it has seen.
 */
async function mockPairing(page: Page, ...streams: SseEvent[][]) {
  const seen: { message: string; conversation_id: string | null; photo?: string }[] = [];
  await page.route('**/functions/v1/wine-mcp/pairing', (route) => {
    const body = sse(streams[Math.min(seen.length, streams.length - 1)]);
    seen.push(route.request().postDataJSON());
    return route.fulfill({
      status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body,
    });
  });
  return seen;
}

/** The ids of the seeded wines, read from the database, and a full answer proposing them. */
async function seededAnswer(): Promise<{ events: SseEvent[]; text: string }> {
  const c = await db();
  const { data } = await c.rpc('list_wines');
  const wines = data as { wine_id: string; producer: string; name: string; vintage: number | null; color: string; region: string | null; in_stock: number }[];
  const card = (producer: string, label: string, reason: string) => {
    const w = wines.find((x) => x.producer === producer)!;
    return {
      wine_id: w.wine_id, label, reason, producer: w.producer, name: w.name, vintage: w.vintage, color: w.color,
      region: w.region, in_stock: w.in_stock, photo_path: null, photo_kind: null,
    };
  };
  const text = 'Grilliruoalle sopii täyteläinen punaviini.';
  return {
    text,
    events: [
      ['status', { phase: 'scan', total: 20 }],
      ['status', { phase: 'details', names: ['Rouge', 'Crémant de Loire'], more: 0 }],
      ['status', { phase: 'done', total: 20, looked: 2 }],
      ['text', { delta: 'Grilliruoalle sopii ' }],
      ['text', { delta: 'täyteläinen punaviini.' }],
      ['proposals', {
        cards: [card(env('E2E_RED'), 'Varma valinta', 'Pehmeät tanniinit sopivat grilliin.'), card(env('E2E_SPARK'), 'Yllätys', 'Kupla keventää rasvaisen ruoan.')],
        follow_ups: ['Entä jälkiruoaksi?'],
      }],
      ['done', { conversation_id: '11111111-1111-4111-8111-111111111111' }],
    ],
  };
}

/** A 1600x1200 JPEG with some noise, so the app has real work to do shrinking it. */
async function bigJpeg(): Promise<Buffer> {
  const w = 1600, h = 1200;
  const raw = Buffer.alloc(w * h * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = ((i / 3 | 0) % w) / 8 + Math.random() * 60;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 92 }).toBuffer();
}

const choosePhoto = async (page: Page) =>
  page.locator('input.pick').setInputFiles({ name: 'pullo.jpg', mimeType: 'image/jpeg', buffer: await bigJpeg() });

const plainAnswer = (text: string, id = '11111111-1111-4111-8111-111111111111'): SseEvent[] =>
  [['text', { delta: text }], ['done', { conversation_id: id }]];

const openChat = async (page: Page) => {
  await page.getByRole('button', { name: 'Kysy Viiniapurilta' }).click();
  await expect(page.getByRole('heading', { name: 'Mitä avataan tänään?' })).toBeVisible();
};

test('(a) wrong password shows the error', async ({ page }) => {
  await page.goto('./');
  await page.getByPlaceholder('Sähköposti').fill(env('E2E_EMAIL'));
  await page.getByPlaceholder('Salasana').fill('väärä-salasana-123');
  await page.getByRole('button', { name: 'Kirjaudu', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Väärä sähköposti tai salasana.');
});

test('(j) the Kirjaudu button is at least 44 px tall', async ({ page }) => {
  await page.goto('./');
  const box = await page.getByRole('button', { name: 'Kirjaudu', exact: true }).boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

test('(aa) the sign-in screen does not scroll sideways', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Viinikellari' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('(am) the keyboard does not cover the Kirjaudu button', async ({ page }) => {
  // Playwright has no on-screen keyboard: the part of the screen it leaves visible is played here instead.
  await page.addInitScript(() => {
    const vv = Object.assign(new EventTarget(), { width: 390, height: 844, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: vv });
    Object.assign(window, { leaveVisible: (h: number) => { vv.height = h; vv.dispatchEvent(new Event('resize')); } });
  });
  const leaveVisible = (h: number) => page.evaluate((n) => (window as unknown as { leaveVisible: (n: number) => void }).leaveVisible(n), h);
  const button = page.getByRole('button', { name: 'Kirjaudu', exact: true });
  const bottom = async () => { const b = (await button.boundingBox())!; return Math.round(b.y + b.height); };
  await page.goto('./');
  await page.waitForTimeout(1200); // the arrival animation
  const atRest = await bottom();
  await page.getByPlaceholder('Sähköposti').click();
  await leaveVisible(440);
  await expect.poll(bottom).toBeLessThanOrEqual(440 - 8);
  await page.waitForTimeout(400); // it has come to rest
  expect((await page.getByPlaceholder('Sähköposti').boundingBox())!.y, 'the field being typed in').toBeGreaterThan(0);

  // The message between the fields and the button pushes the button down: it still has to show.
  await button.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect.poll(bottom).toBeLessThanOrEqual(440 - 8);

  // A phone on its side leaves less than the form needs: the fields win over the button.
  await leaveVisible(150);
  await expect.poll(async () => (await page.getByPlaceholder('Sähköposti').boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await page.waitForTimeout(400);
  expect((await page.getByPlaceholder('Sähköposti').boundingBox())!.y, 'the first field').toBeGreaterThanOrEqual(0);

  await page.getByPlaceholder('Sähköposti').fill('a'); // the message goes
  await leaveVisible(844);
  await expect.poll(bottom).toBe(atRest);
});

test.describe('signed in', () => {
  test.beforeEach(async ({ page }) => login(page));

  test('(b) Tänään shows the main card; Kellari groups the seeded wines by type', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Kysy Viiniapurilta' })).toBeVisible();
    await tab(page, 'Kellari').click();
    await expect(page.getByRole('heading', { name: 'Kellari', level: 1 })).toBeVisible();
    await expect(tile(page, env('E2E_RED'))).toBeVisible();
    await expect(tile(page, env('E2E_SPARK'))).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Punaiset' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Kuohuvat' })).toBeVisible();
  });

  test('(c) searching "cremant" without the accent finds the Crémant', async ({ page }) => {
    await tab(page, 'Kellari').click();
    await page.getByRole('searchbox', { name: 'Hae viiniä' }).fill('cremant');
    await expect(tile(page, env('E2E_SPARK'))).toBeVisible();
    await expect(tile(page, env('E2E_RED'))).toHaveCount(0);
  });

  test('(d) drinking a bottle and undoing leaves the stock unchanged', async ({ page }) => {
    await tab(page, 'Kellari').click();
    await tile(page, env('E2E_RED')).click();
    await expect(page.getByRole('heading', { name: /Rouge/ })).toBeVisible();
    const stock = page.locator('main.wine .stock');
    await expect(stock).toHaveText('2 pulloa');
    await page.getByRole('button', { name: 'Merkitse juoduksi' }).click();
    await expect(stock).toHaveText('1 pullo');
    await page.getByRole('button', { name: 'Kumoa' }).click();
    await expect(stock).toHaveText('2 pulloa');
    const c = await db();
    await expect.poll(async () => {
      const { data } = await c.rpc('list_wines');
      return (data as { producer: string; in_stock: number }[]).find((w) => w.producer === env('E2E_RED'))?.in_stock;
    }).toBe(2);
  });

  test('(e) adding a wine with the mocked reader, then undoing it', async ({ page }, info) => {
    const producer = `E2E${env('E2E_RUN_ID')} Uusi ${info.project.name}`;
    await mockRead(page, {
      status: 'read',
      wine: { producer, name: 'Testiviini', vintage: 2021, color: 'red', country: 'Italia', region: 'Piemonte' },
      price: null,
      candidates: [],
      match: null,
    });
    await page.getByRole('button', { name: /Kuvaa pullo/ }).click();
    await page.locator('input[type=file]').last().setInputFiles(env('E2E_JPEG'));
    await toForm(page);
    await expect(page.getByRole('heading', { name: 'Uusi viini' })).toBeVisible();
    await expect(page.getByLabel('Tuottaja')).toHaveValue(producer);
    await page.getByRole('button', { name: 'Enemmän' }).click();
    await page.getByRole('button', { name: 'Lisää 2 pulloa kellariin' }).click();
    await tab(page, 'Kellari').click();
    await expect(tile(page, producer)).toBeVisible();
    await page.getByRole('button', { name: 'Kumoa' }).click();
    await expect(tile(page, producer)).toHaveCount(0);
    const c = await db();
    await expect.poll(async () => {
      const { data } = await c.rpc('find_wines', { p_query: producer });
      // find_wines is fuzzy, so other seeded wines can match; only this producer must be gone.
      return (data as { producer: string }[]).filter((w) => w.producer === producer).length;
    }).toBe(0);
  });

  test('(m) after saving, the server is asked for a studio photo, and the open app shows it when it comes', async ({ page }, info) => {
    // As (n): its own name and a vintage no leftover wine shares, and the wine is withdrawn again at the end.
    const producer = `E2E${env('E2E_RUN_ID')} Verkko ${info.project.name} ${Math.random().toString(16).slice(2, 8)}`;
    const vintage = await freeVintage(producer, 'Kuvaviini');
    try {
      await fetchWebPhoto(page, producer, vintage);
    } finally {
      await undoAdd(producer);
    }
  });

  /** The steps of (m). */
  async function fetchWebPhoto(page: Page, producer: string, vintage: number) {
    await mockRead(page, {
      status: 'read',
      wine: { producer, name: 'Kuvaviini', vintage, color: 'white' },
      price: null,
      candidates: [],
      match: null,
      photo_page_url: 'https://producer.example/kuvaviini',
      label_box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    });
    let asked: { wine_id?: string; page_url?: string; replaces?: string | null } = {};
    let found!: () => void;
    const search = new Promise<void>((r) => { found = r; });
    await page.route('**/functions/v1/wine-mcp/studio-photo', async (route) => {
      asked = route.request().postDataJSON();
      await search;
      await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"stored":true}' });
    });
    await page.getByRole('button', { name: /Kuvaa pullo/ }).click();
    await page.locator('input[type=file]').last().setInputFiles(env('E2E_JPEG'));
    await toForm(page);
    await expect(page.getByRole('heading', { name: 'Uusi viini' })).toBeVisible();
    const upload = page.waitForResponse((r) => r.url().includes('/wine-mcp/upload') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Lisää 1 pullo kellariin' }).click();
    // the member's own label comes first, then the search (the local server's first upload after a pause takes ~8 s)
    expect((await upload).status()).toBe(200);
    await expect.poll(() => asked.page_url).toBe('https://producer.example/kuvaviini');
    expect(asked.wine_id).toMatch(/^[0-9a-f-]{36}$/);
    // only the label just stored may be replaced
    expect(asked.replaces).toMatch(new RegExp(`^${asked.wine_id}-\\d+\\.jpg$`));
    // when it is found, the list is read again without the member doing anything
    const reload = page.waitForRequest((r) => r.url().includes('/rpc/list_wines'));
    found();
    await reload;
  }

  test('(n) without a studio photo the cropped label stays; it can be removed and put back', async ({ page }, info) => {
    // Its own name every time it runs (a repeat or a retry too), and a vintage no leftover wine shares; the wine is
    // withdrawn again at the end, so the shared database does not fill up with them.
    const producer = `E2E${env('E2E_RUN_ID')} Rajaus ${info.project.name} ${Math.random().toString(16).slice(2, 8)}`;
    const vintage = await freeVintage(producer, 'Etikettiviini');
    try {
      await cropAndStore(page, producer, vintage);
    } finally {
      await undoAdd(producer);
    }
    const c = await db();
    const { data } = await c.rpc('find_wines', { p_query: producer, p_limit: 25 });
    expect((data as { producer: string }[]).filter((w) => w.producer === producer)).toHaveLength(0);
  });

  /** The steps of (n). */
  async function cropAndStore(page: Page, producer: string, vintage: number) {
    await mockRead(page, {
      status: 'read',
      wine: { producer, name: 'Etikettiviini', vintage, color: 'red' },
      price: null,
      candidates: [],
      match: null,
      photo_page_url: 'https://producer.example/etikettiviini',
      label_box: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    });
    // the server finds no studio photo
    await page.route('**/functions/v1/wine-mcp/studio-photo', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"stored":false}' }));
    // the upload is held back for a moment; until then the wine has no photo
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    await page.route('**/functions/v1/wine-mcp/upload**', async (route) => { await held; await route.continue(); });
    await page.getByRole('button', { name: /Kuvaa pullo/ }).click();
    await page.locator('input[type=file]').last().setInputFiles(env('E2E_JPEG'));
    await toForm(page);
    await expect(page.getByRole('heading', { name: 'Uusi viini' })).toBeVisible();
    await page.getByRole('button', { name: 'Lisää 1 pullo kellariin' }).click();

    // the member opens the new wine at once: the colour look, no photo yet
    await tab(page, 'Kellari').click();
    await tile(page, producer).click();
    await expect(page.getByRole('button', { name: 'Lisää kuva' })).toBeVisible();
    await expect(page.locator('.hero.studio')).toHaveCount(0);

    // now it goes through, and the open page shows it by itself
    const upload = page.waitForResponse((r) => r.url().includes('/wine-mcp/upload') && r.request().method() === 'POST');
    release();
    const stored = await upload; // the local server's first upload after a pause takes ~8 s
    expect(stored.status()).toBe(200);
    const sent = stored.request();
    expect(sent.headers()['content-type']).toBe('image/jpeg');
    expect(sent.url()).toContain('only_if_empty=1');
    await expect(page.locator('.hero.studio img.own')).toBeVisible();

    // the stored photo is the member's own (cropped) one
    const c = await db();
    await expect.poll(async () => {
      const { data } = await c.rpc('list_wines', { p_include_finished: true });
      return (data as { producer: string; label_photo_kind: string | null }[]).find((w) => w.producer === producer)?.label_photo_kind;
    }).toBe('own');

    // remove it: back to the colour look; Kumoa puts the same photo back
    await page.getByRole('button', { name: 'Vaihda kuva' }).click();
    await page.getByRole('button', { name: 'Poista kuva' }).click();
    await expect(page.locator('.hero.studio')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Lisää kuva' })).toBeVisible();
    await page.getByRole('button', { name: 'Kumoa' }).click();
    await expect(page.locator('.hero.studio img.own')).toBeVisible();

    // in Kellari the bottle count on a photo tile is dark enough to read
    await page.goBack();
    await expect(tile(page, producer).locator('.art.studio .count')).toHaveCSS('background-color', 'rgba(22, 22, 24, 0.62)');
  }

  test('(o) a web photo moves a little as the wine page scrolls, and not with reduced motion', async ({ page }) => {
    // the red wine gets a (transparent) web photo: the wine's own record and the signed link are faked
    const PATH = 'e2e/pullo.png';
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    await page.route('**/rest/v1/rpc/get_wine', async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      body.wine.label_photo_path = PATH;
      body.wine.label_photo_kind = 'web';
      await route.fulfill({ response: res, json: body });
    });
    await page.route(`**/storage/v1/object/sign/labels/${PATH}*`, (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ json: { signedURL: `/object/sign/labels/${PATH}?token=e2e` } })
        : route.fulfill({ contentType: 'image/png', body: PNG }),
    );
    const bottle = page.locator('.hero.studio img.web');
    const transform = () => bottle.evaluate((el) => getComputedStyle(el).transform);
    const scrollTo = (y: number) => page.locator('.push .scroll').evaluate((el, top) => el.scrollTo(0, top), y);
    const open = async () => {
      await tab(page, 'Kellari').click();
      await tile(page, env('E2E_RED')).click();
      await expect(bottle).toBeVisible();
      await expect(page.locator('.layer .evdate').first()).toBeVisible(); // until its details come the page is too short to scroll
    };

    await open();
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(await transform());
    await scrollTo(200);
    // halfway out of the hero: lower, a touch larger and tipped (a, b of the matrix: scale·cos, scale·sin)
    await expect.poll(async () => {
      const m = (await transform()).match(/^matrix\(([^)]+)\)$/);
      if (!m) return false;
      const [a, b, , , , ty] = m[1].split(',').map(Number);
      return Math.hypot(a, b) > 1.01 && b < 0 && ty > 10;
    }).toBe(true);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await scrollTo(0);
    await scrollTo(200);
    expect(await transform()).toBe('none');
  });

  test('(s) Viiniapuri: a ready-made question gets the status, the answer, two cards and a follow-up; a card opens its wine and back returns', async ({ page }) => {
    const { events, text } = await seededAnswer();
    const seen = await mockPairing(page, events);
    await openChat(page);
    await page.locator('.layer.chat').getByRole('button', { name: 'Mitä grilliruoalle?' }).click(); // Tänään's chip is under the chat
    await expect(page.locator('.chat .me')).toHaveText('Mitä grilliruoalle?');
    // the earlier status lines fade out while the last one rises in
    await expect(page.locator('.chat .status .lt')).toHaveCount(1);
    await expect(page.locator('.chat .status .lt')).toHaveText('Kävin läpi 20 viiniä, joista 2 tarkemmin');
    await expect(page.locator('.chat .text')).toHaveText(text);
    await expect(page.getByRole('button', { name: /^Varma valinta: / })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Yllätys: / })).toBeVisible();
    await expect(page.locator('.chat button.card')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Entä jälkiruoaksi?' })).toBeVisible();
    expect(seen).toEqual([{ message: 'Mitä grilliruoalle?', conversation_id: null }]);

    // the wine page grows out of the tapped card: the card's thumbnail is lifted out while the page is open
    const tapped = page.getByRole('button', { name: /^Varma valinta: / });
    const thumb = tapped.locator('.thumb');
    await expect(thumb).toHaveCSS('visibility', 'visible');
    await tapped.click();
    await expect(page.getByRole('heading', { name: /Rouge/ })).toBeVisible();
    await expect(thumb).toHaveCSS('visibility', 'hidden');
    await page.getByRole('button', { name: 'Viiniapuri', exact: true }).click();
    await expect(thumb).toHaveCSS('visibility', 'visible');
    await expect(page.locator('.chat .me')).toHaveText('Mitä grilliruoalle?');
    await expect(page.locator('.chat .text')).toHaveText(text);
    await expect(page.locator('.chat button.card')).toHaveCount(2);
    await expect(page.locator('.chat .me')).toHaveCount(1);
  });

  test('(t) Viiniapuri: a cut answer offers a retry that fills the same turn', async ({ page }) => {
    const { events } = await seededAnswer();
    const seen = await mockPairing(page, [['text', { delta: 'Grilliruoalle sopii ' }]], events);
    await openChat(page);
    await page.locator('.layer.chat').getByRole('button', { name: 'Mitä grilliruoalle?' }).click(); // Tänään's chip is under the chat
    await expect(page.locator('.chat .err span', { hasText: 'Yhteys katkesi kesken vastauksen.' })).toBeVisible();
    await expect(page.locator('.chat .me')).toHaveCount(1);
    await page.getByRole('button', { name: 'Yritä uudelleen' }).click();
    await expect(page.locator('.chat button.card')).toHaveCount(2);
    await expect(page.locator('.chat .err span', { hasText: 'Yhteys katkesi kesken vastauksen.' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Yritä uudelleen' })).toHaveCount(0);
    await expect(page.locator('.chat .me')).toHaveCount(1);
    await expect(page.locator('.chat .text')).toHaveText('Grilliruoalle sopii täyteläinen punaviini.');
    expect(seen.map((r) => r.message)).toEqual(['Mitä grilliruoalle?', 'Mitä grilliruoalle?']);
  });

  test('(q) Viiniapuri: the daily limit shows its text and no retry button', async ({ page }) => {
    await mockPairing(page, [['error', { code: 'limit' }]]);
    await openChat(page);
    await page.locator('.layer.chat').getByRole('button', { name: 'Mitä grilliruoalle?' }).click(); // Tänään's chip is under the chat
    await expect(page.locator('.chat .err span', { hasText: 'Tämän päivän kysymykset on käytetty. Uusia voi kysyä taas huomenna.' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Yritä uudelleen' })).toHaveCount(0);
    await expect(page.locator('.chat .me')).toHaveCount(1);
  });

  test('(u) Viiniapuri: a photo with a question shows above the text and goes to the server shrunk', async ({ page }) => {
    const seen = await mockPairing(page, plainAnswer('Tälle sopii kypsä juusto.'));
    await openChat(page);
    await choosePhoto(page);
    await expect(page.locator('.attached img')).toBeVisible();
    // the longer placeholder stays on one line on a narrow phone, ending in an ellipsis
    const placeholder = await page.getByLabel('Viesti').evaluate((el) => {
      const s = getComputedStyle(el, '::placeholder');
      return [(el as HTMLTextAreaElement).placeholder, s.whiteSpace, s.overflow, getComputedStyle(el).textOverflow];
    });
    expect(placeholder).toEqual(['Kysymys kuvasta (ei pakollinen)', 'nowrap', 'hidden', 'ellipsis']);
    await page.getByLabel('Viesti').fill('Mitä juustoa tälle?');
    await page.getByRole('button', { name: 'Lähetä' }).click();
    const bubble = page.locator('.chat .me');
    await expect(bubble).toHaveClass(/shot/);
    await expect(bubble.locator('img.pic')).toHaveAttribute('alt', 'Lähettämäsi kuva');
    await expect(bubble.locator('p.q')).toHaveText('Mitä juustoa tälle?');
    // both boxes are read in one step, once the photo has its size: read one after the other, the photo
    // can load (and push the text down) between the two readings
    await expect.poll(() => bubble.locator('img.pic').evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    const gap = await bubble.evaluate((el) => {
      const img = el.querySelector('img.pic')!.getBoundingClientRect();
      const q = el.querySelector('p.q')!.getBoundingClientRect();
      return q.top - img.bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(-1);
    // a very narrow or very wide photo still has room to be cropped, not drawn as a sliver
    await expect(bubble.locator('img.pic')).toHaveCSS('min-width', '96px');
    await expect(bubble.locator('img.pic')).toHaveCSS('min-height', '96px');
    await expect(page.locator('.chat .text')).toHaveText('Tälle sopii kypsä juusto.');
    await expect(page.locator('.chat button.card')).toHaveCount(0);
    await expect(page.locator('.chat .ph-text, .chat .ph-card')).toHaveCount(0);
    await expect(page.locator('.attached')).toHaveCount(0);
    expect(seen).toHaveLength(1);
    expect(seen[0].message).toBe('Mitä juustoa tälle?');
    expect(seen[0].conversation_id).toBeNull();
    expect(seen[0].photo!.startsWith('/9j/')).toBe(true);
    expect(seen[0].photo!.length).toBeLessThanOrEqual(640_000); // 480,000 bytes is exactly 640,000 characters
  });

  test('(v) Viiniapuri: a photo alone is sent with an empty message and shows no text', async ({ page }) => {
    const seen = await mockPairing(page, plainAnswer('Tämä on punaviini.'));
    await openChat(page);
    await choosePhoto(page);
    await expect(page.locator('.attached img')).toBeVisible();
    await page.getByRole('button', { name: 'Lähetä' }).click();
    const bubble = page.locator('.chat .me');
    await expect(bubble.locator('img.pic')).toBeVisible();
    await expect(bubble.locator('p.q')).toHaveCount(0);
    await expect(bubble).toHaveText('');
    await expect(page.locator('.chat .text')).toHaveText('Tämä on punaviini.');
    expect(seen).toHaveLength(1);
    expect(seen[0].message).toBe('');
    expect(seen[0].photo!.startsWith('/9j/')).toBe(true);
  });

  test('(w) Viiniapuri: retry sends the same photo and leaves one bubble', async ({ page }) => {
    const seen = await mockPairing(page, [['error', { code: 'failed' }]], plainAnswer('Kokeile Rieslingiä.'));
    await openChat(page);
    await choosePhoto(page);
    await page.getByLabel('Viesti').fill('Mikä tämä on?');
    await page.getByRole('button', { name: 'Lähetä' }).click();
    await page.getByRole('button', { name: 'Yritä uudelleen' }).click();
    await expect(page.locator('.chat .text')).toHaveText('Kokeile Rieslingiä.');
    await expect(page.locator('.chat .me')).toHaveCount(1);
    await expect(page.locator('.chat .me img.pic')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Yritä uudelleen' })).toHaveCount(0);
    expect(seen).toHaveLength(2);
    expect(seen[0].photo).toBeTruthy();
    expect(seen[1].photo).toBe(seen[0].photo);
    expect(seen.map((r) => r.message)).toEqual(['Mikä tämä on?', 'Mikä tämä on?']);
  });

  test('(x) Viiniapuri: the fifth photo is refused with the four-photo text, and a text message still sends', async ({ page }) => {
    const seen = await mockPairing(page, plainAnswer('Selvä.'));
    await openChat(page);
    for (let i = 1; i <= 4; i++) {
      await choosePhoto(page);
      await expect(page.locator('.attached img')).toBeVisible();
      await page.getByRole('button', { name: 'Lähetä' }).click();
      await expect(page.locator('.chat .me img.pic')).toHaveCount(i);
      await expect(page.locator('.chat .text')).toHaveCount(i);
    }
    const photoButton = page.getByRole('button', { name: 'Lisää kuva' });
    await expect(photoButton).toHaveAttribute('aria-disabled', 'true');
    await photoButton.click({ force: true }); // aria-disabled, but it still takes the tap and says why
    // the text is a line in the field, above its row of controls; not the toast
    const line = page.locator('.composer .photo-full');
    await expect(line).toHaveText('Yhteen keskusteluun mahtuu neljä kuvaa. Aloita uusi keskustelu, niin voit lähettää lisää.');
    await expect(line).toBeVisible();
    const [l, row] = await Promise.all([line.boundingBox(), page.locator('.composer .row').boundingBox()]);
    expect(l!.y + l!.height).toBeLessThanOrEqual(row!.y + 1);
    await expect(page.locator('.toast')).not.toHaveClass(/show/);
    await expect(page.locator('.attached')).toHaveCount(0);
    await page.getByLabel('Viesti').fill('Kiitos!');
    await expect(line).toHaveCount(0); // typing is the next step
    await page.getByRole('button', { name: 'Lähetä' }).click();
    await expect(page.locator('.chat .text')).toHaveCount(5);
    expect(seen).toHaveLength(5);
    expect(seen[4].message).toBe('Kiitos!');
    expect(seen[4].photo).toBeUndefined();
  });

  test('(r) Viiniapuri: no horizontal scroll and no English UI words, empty and with an answer', async ({ page }) => {
    const { events } = await seededAnswer();
    await mockPairing(page, events);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);
    const scan = async () => {
      const text = await page.evaluate(() => document.body.innerText);
      for (const w of FORBIDDEN) expect(text, `"${w}" on screen`).not.toMatch(new RegExp(`\\b${w}\\b`));
    };
    await openChat(page);
    expect(await fits()).toBe(true);
    await scan();
    await page.locator('.layer.chat').getByRole('button', { name: 'Mitä grilliruoalle?' }).click(); // Tänään's chip is under the chat
    await expect(page.locator('.chat button.card')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Entä jälkiruoaksi?' })).toBeVisible();
    expect(await fits()).toBe(true);
    await scan();
  });

  test('(p) a wine opens from its tile, the tile shows again after back, and reduced motion only fades', async ({ page }) => {
    await tab(page, 'Kellari').click();
    const t = tile(page, env('E2E_RED')).first();
    await t.scrollIntoViewIfNeeded();
    const art = t.locator('.art');
    await t.click();
    await expect(page.getByRole('heading', { level: 1, name: /Rouge/ })).toBeVisible();
    await expect(art).toHaveCSS('visibility', 'hidden'); // lifted out of the grid while its page is open
    await page.locator('.back').click();
    await expect(page.locator('.layer')).toHaveCount(0);
    await expect(art).toHaveCSS('visibility', 'visible');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await t.click();
    await expect(page.getByRole('heading', { level: 1, name: /Rouge/ })).toBeVisible();
    expect(await page.locator('.layer').evaluate((el) => el.getAnimations().map((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => 'transform' in k)))).not.toContain(true);
  });

  test('(y) Tänään stands the bottles on a shelf; a tapped bottle lifts and its name opens the wine', async ({ page }) => {
    // the shared local database holds other runs' wines too, so the shelf's pick varies: take its middle bottle
    const bottles = page.locator('[data-shelf-bottle]');
    await expect(bottles.first()).toBeVisible();
    const bottle = bottles.nth(Math.floor(((await bottles.count()) - 1) / 2));
    const name = (await bottle.getAttribute('aria-label'))!;
    await bottle.click();
    await expect(page.locator('.slot.lifted')).toHaveCount(1);
    await page.getByRole('button', { name: `Avaa ${name}` }).click();
    await expect(page.locator('.layer h1')).toContainText(name.split(' ')[0]);
    await page.locator('.back').click();
    await expect(page.locator('.layer')).toHaveCount(0);
  });

  test('(z) the Viiniapuri field opens the chat with the cursor in its composer; reduced motion only fades', async ({ page }) => {
    await page.getByRole('button', { name: 'Kysy Viiniapurilta' }).click();
    await expect(page.getByRole('heading', { name: 'Mitä avataan tänään?' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Viesti' })).toBeFocused();
    await expect(page.locator('.ask-ring')).toHaveCount(0, { timeout: 3000 });
    await page.getByRole('button', { name: 'Tänään' }).first().click();
    await expect(page.locator('.layer.chat')).toHaveCount(0);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Kysy Viiniapurilta' }).click();
    await expect(page.getByRole('heading', { name: 'Mitä avataan tänään?' })).toBeVisible();
    expect(await page.locator('.layer.chat').evaluate((el) => el.getAnimations().map((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => 'clipPath' in k || 'transform' in k)))).not.toContain(true);
  });

  test('(f) an unreadable label offers the manual form', async ({ page }) => {
    await mockRead(page, { status: 'unreadable' });
    await page.getByRole('button', { name: /Kuvaa pullo/ }).click();
    await page.locator('input[type=file]').last().setInputFiles(env('E2E_JPEG'));
    await expect(page.getByRole('heading', { name: 'Etikettiä ei tunnistettu' })).toBeVisible();
    await page.getByRole('button', { name: 'Täytä tiedot itse' }).click();
    await expect(page.getByRole('heading', { name: 'Uusi viini' })).toBeVisible();
    await expect(page.getByLabel('Tuottaja')).toBeVisible();
  });

  /** A scan of `wine` whose reader answer carries `match`: Tänään, Kuvaa pullo, the photo, the result screen. */
  async function scan(page: Page, wine: Record<string, unknown>, match: unknown = null) {
    await mockRead(page, { status: 'read', wine, price: null, candidates: [], match });
    await page.getByRole('button', { name: /Kuvaa pullo/ }).click();
    await page.locator('input[type=file]').last().setInputFiles(env('E2E_JPEG'));
  }

  /** A producer name of its own, and a vintage no leftover wine shares. */
  async function freshWine(info: { project: { name: string } }, tag: string) {
    const producer = `E2E${env('E2E_RUN_ID')} ${tag} ${info.project.name} ${Math.random().toString(16).slice(2, 8)}`;
    const vintage = await freeVintage(producer, 'Toiveviini');
    return { producer, name: 'Toiveviini', vintage, color: 'red', country: 'Italia', region: 'Piemonte' };
  }

  const segment = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
  const toast = (page: Page, text: string) => page.getByRole('status').filter({ hasText: text });
  const row = (page: Page, producer: string) => page.getByRole('button').filter({ hasText: producer });

  async function seededMatch(producer: string) {
    const c = await db();
    const { data } = await c.rpc('list_wines');
    const w = (data as { wine_id: string; producer: string; in_stock: number }[]).find((x) => x.producer === producer)!;
    return { wine_id: w.wine_id, in_stock: w.in_stock, open_wish: false, last_drunk_at: null };
  }

  test('(ab) a scanned wine goes to Toiveet, is bought, and moves to Kellarissa', async ({ page }, info) => {
    const wine = await freshWine(info, 'Toive');
    try {
      await scan(page, wine);
      await expect(page.getByText('Ei kellarissa')).toBeVisible();
      await page.getByRole('button', { name: 'Toiveisiin' }).click();
      await expect(toast(page, 'Lisätty toiveisiin')).toBeVisible();

      await tab(page, 'Kellari').click();
      await segment(page, 'Toiveet').click();
      await expect(row(page, wine.producer)).toBeVisible();
      await row(page, wine.producer).click();
      await page.getByRole('button', { name: 'Ostettu – lisää kellariin' }).click();
      await page.getByRole('button', { name: 'Enemmän' }).click();
      await page.getByRole('button', { name: 'Lisää 2 pulloa kellariin' }).click();

      await tab(page, 'Kellari').click();
      await segment(page, 'Kellarissa').click();
      await expect(tile(page, wine.producer)).toBeVisible();
      await expect(tile(page, wine.producer).locator('.count')).toHaveText('2 pulloa');
      // The buy closed the wish: wait for that, then for the Toiveet list to have loaded, before asserting it is gone.
      const c = await db();
      await expect.poll(async () => {
        const { data } = await c.rpc('list_wishes');
        return (data as { producer: string }[]).some((w) => w.producer === wine.producer);
      }).toBe(false);
      await segment(page, 'Toiveet').click();
      await expect(page.getByText('Ladataan…')).toHaveCount(0);
      await expect(page.locator('.list, .note').first()).toBeVisible();
      await expect(page.getByText(wine.producer)).toHaveCount(0);
    } finally {
      await undoAdd(wine.producer);
    }
  });

  test('(ac) a scanned wine is drunk elsewhere and shows in Juodut; Kumoa removes it', async ({ page }, info) => {
    const kept = await freshWine(info, 'Muualla');
    await scan(page, kept);
    await page.getByRole('button', { name: 'Joimme tämän' }).click();
    await expect(toast(page, 'Lisätty juotuihin')).toBeVisible();
    await tab(page, 'Kellari').click();
    await segment(page, 'Juodut').click();
    await expect(row(page, kept.producer)).toBeVisible();
    await expect(row(page, kept.producer).locator('.tag')).toHaveText('Muualla');

    const undone = await freshWine(info, 'Kumottu');
    await expect(toast(page, 'Lisätty juotuihin')).toHaveCount(0); // the next one reads the same: do not undo the first wine
    await tab(page, 'Tänään').click();
    await scan(page, undone);
    await page.getByRole('button', { name: 'Joimme tämän' }).click();
    await toast(page, 'Lisätty juotuihin').getByRole('button', { name: 'Kumoa' }).click();
    // Kumoa has reached the database before Juodut is read.
    const c = await db();
    await expect.poll(async () => {
      const { data } = await c.rpc('list_drunk', { p_limit: 100 });
      return (data as { producer: string }[]).some((d) => d.producer === undone.producer);
    }).toBe(false);
    await tab(page, 'Kellari').click();
    await segment(page, 'Juodut').click();
    await expect(row(page, kept.producer)).toBeVisible();
    await expect(row(page, undone.producer)).toHaveCount(0);
  });

  test('(ad) a wine from the cellar: Joimme tämän asks where, and Kellarista takes one bottle', async ({ page }) => {
    const match = await seededMatch(env('E2E_RED'));
    const c = await db();
    try {
      await scan(page, { producer: env('E2E_RED'), name: 'Rouge', vintage: 2019, color: 'red' }, match);
      await expect(page.getByText(`Kellarissa ${match.in_stock === 1 ? '1 pullo' : `${match.in_stock} pulloa`}`)).toBeVisible();
      await page.getByRole('button', { name: 'Joimme tämän' }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Kellarista' }).click();
      await expect(toast(page, 'Otettu kellarista')).toBeVisible();

      await expect.poll(async () => {
        const { data } = await c.rpc('list_wines');
        return (data as { producer: string; in_stock: number }[]).find((w) => w.producer === env('E2E_RED'))?.in_stock;
      }).toBe(match.in_stock - 1);
      await tab(page, 'Kellari').click();
      await segment(page, 'Juodut').click();
      await expect(row(page, env('E2E_RED')).first()).toBeVisible();
      await expect(row(page, env('E2E_RED')).first().locator('.tag')).toHaveText('Kellarista');
    } finally {
      const { data } = await c.rpc('list_wines');
      const now = (data as { producer: string; in_stock: number }[]).find((w) => w.producer === env('E2E_RED'))?.in_stock;
      if (now === match.in_stock - 1) {
        const r = await c.rpc('undo_last');
        if (r.error) throw r.error;
      }
    }
  });

  test('(ag) "Avaa viinin sivu" opens the matched wine, and back returns to Tänään without the add modal', async ({ page }) => {
    const match = await seededMatch(env('E2E_RED'));
    await scan(page, { producer: env('E2E_RED'), name: 'Rouge', vintage: 2019, color: 'red' }, match);
    await page.getByRole('button', { name: /Avaa viinin sivu/ }).click();
    await expect(page.getByRole('heading', { name: /Rouge/ })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Tänään' })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('(ae) Toiveet and Juodut: no horizontal scroll and no English UI words', async ({ page }, info) => {
    const wine = await freshWine(info, 'Näkymä');
    await scan(page, wine);
    await page.getByRole('button', { name: 'Toiveisiin' }).click();
    await expect(toast(page, 'Lisätty toiveisiin')).toBeVisible();
    const check = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const text = await page.evaluate(() => document.body.innerText);
      for (const w of FORBIDDEN) expect(text, `"${w}" on screen`).not.toMatch(new RegExp(`\\b${w}\\b`));
    };
    await tab(page, 'Kellari').click();
    await segment(page, 'Toiveet').click();
    await expect(row(page, wine.producer)).toBeVisible();
    await check();
    await segment(page, 'Juodut').click();
    await expect(segment(page, 'Juodut')).toHaveAttribute('aria-current', 'page');
    await check();
  });

  /** The pixels of a part of the screen, row by row, as [r, g, b]. */
  async function pixels(page: Page, clip: { x: number; y: number; width: number; height: number }) {
    const { data, info } = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return Array.from({ length: info.height }, (_, y) => Array.from({ length: info.width }, (_, x) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)]));
  }
  const apart = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

  test('(ah) nothing shows through behind the greeting while Tänään is scrolled', async ({ page }, info) => {
    const hello = page.locator('.hello');
    const heading = page.getByText('Mitä avataan tänään?');
    await expect(heading).toBeVisible();
    await page.waitForTimeout(1500); // the arrival animation
    // Bring the next heading right behind the greeting's second row, the member's name.
    const h = (await hello.boundingBox())!;
    const t = (await heading.boundingBox())!;
    await page.evaluate((y) => window.scrollTo(0, y), t.y + t.height - (h.y + h.height));
    await page.waitForTimeout(500); // the bar's background fades in
    await hello.evaluate((el) => (el.style.color = 'transparent'));
    const bg = info.project.name === 'dark' ? [0, 0, 0] : [242, 242, 247];
    const seen = (await pixels(page, { x: h.x, y: h.y, width: 200, height: h.height })).flat();
    expect(Math.max(...seen.map((p) => apart(p, bg)))).toBeLessThanOrEqual(3);
  });

  test('(ai) shadows fade out instead of ending in a hard edge', async ({ page }, info) => {
    test.skip(info.project.name === 'dark', 'a shadow does not show on black');
    /** The largest jump in colour between two neighbouring pixel rows where a chip row ends. */
    const jump = async () => {
      const row = (await page.locator('.chips').boundingBox())!;
      const chip = (await page.locator('.chips button').first().boundingBox())!;
      const rows = await pixels(page, { x: chip.x + chip.width / 2, y: row.y + row.height - 2, width: 2, height: 4 });
      return Math.max(...rows.slice(1).map((r, i) => apart(r[0], rows[i][0])));
    };
    await expect(page.locator('.chips')).toBeVisible();
    await page.waitForTimeout(1500); // the arrival animation
    expect(await jump(), 'the question chips on Tänään').toBeLessThanOrEqual(1);

    await tab(page, 'Kellari').click();
    await expect(tile(page, env('E2E_RED'))).toBeVisible();
    expect(await jump(), 'the type chips in Kellari').toBeLessThanOrEqual(1);

    // The card's shadow goes on past its side.
    await tile(page, env('E2E_RED')).scrollIntoViewIfNeeded();
    const art = (await tile(page, env('E2E_RED')).locator('.art').boundingBox())!;
    const [side] = await pixels(page, { x: art.x + art.width, y: art.y + art.height * 0.7, width: 8, height: 1 });
    expect(apart(side[Math.floor(side.length / 4)], [242, 242, 247]), 'the side of a card in Kellari').toBeGreaterThanOrEqual(4);
  });

  test('(aj) the wish note has space above it on the wine page', async ({ page }, info) => {
    const wine = await freshWine(info, 'Väli');
    const c = await db();
    const saved = await c.rpc('save_scan', { p_kind: 'wish', p_wine: wine });
    if (saved.error) throw saved.error;
    await tab(page, 'Kellari').click();
    await segment(page, 'Toiveet').click();
    await row(page, wine.producer).click();
    await expect(page.locator('.layer .wish')).toBeVisible();
    await page.waitForTimeout(1200); // the page zooms open and its parts rise in
    const place = (await page.locator('.layer .origin').boundingBox())!;
    const note = (await page.locator('.layer .wish').boundingBox())!;
    expect(note.y - (place.y + place.height)).toBeGreaterThanOrEqual(12);
  });

  test('(ak) a row in Toiveet highlights while it is pressed', async ({ page }, info) => {
    const wine = await freshWine(info, 'Painallus');
    const c = await db();
    const saved = await c.rpc('save_scan', { p_kind: 'wish', p_wine: wine });
    if (saved.error) throw saved.error;
    await tab(page, 'Kellari').click();
    await segment(page, 'Toiveet').click();
    const box = (await row(page, wine.producer).boundingBox())!;
    /** A spot in the row with nothing on it but its background. */
    const spot = async () => (await pixels(page, { x: box.x + box.width / 2, y: box.y + 3, width: 1, height: 1 }))[0][0];
    const rest = await spot();
    await page.mouse.move(box.x + box.width / 2, box.y + 3);
    await page.mouse.down();
    await expect.poll(async () => apart(await spot(), rest)).toBeGreaterThanOrEqual(16);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 200); // let go elsewhere: the row does not open
    await page.mouse.up();
    await expect.poll(spot).toEqual(rest);
  });

  test('(as) a wish marks a price for another vintage, and the row does not grow', async ({ page }, info) => {
    const c = await db();
    const wish = async (tag: string, price: (vintage: number) => Record<string, unknown>) => {
      const wine = await freshWine(info, tag);
      const saved = await c.rpc('save_scan', { p_kind: 'wish', p_wine: wine });
      if (saved.error) throw saved.error;
      const { data: rows, error } = await c.rpc('list_wishes');
      if (error) throw error;
      const { wine_id } = (rows as { wine_id: string; producer: string }[]).find((w) => w.producer === wine.producer)!;
      const priced = await c.rpc('update_wine', { p_wine_id: wine_id, p_changes: { ref_price: 27.9, ref_price_source: 'alko', ...price(wine.vintage) } });
      if (priced.error) throw priced.error;
      return wine;
    };
    const plain = await wish('Sama', (vintage) => ({ ref_price_vintage: vintage }));
    const other = await wish('Toinen', () => ({ ref_price_vintage: 2022 }));
    const untold = await wish('Kertomaton', () => ({ ref_price_source: 'tallink_silja' }));
    await tab(page, 'Kellari').click();
    await segment(page, 'Toiveet').click();
    await expect(row(page, other.producer).getByText('vsk. 2022')).toBeVisible();
    await expect(row(page, untold.producer).getByText('vsk. ei tiedossa')).toBeVisible();
    await page.waitForTimeout(1500); // the entrance motion
    const height = async (producer: string) => (await row(page, producer).boundingBox())!.height;
    for (const w of [other, untold]) {
      await row(page, w.producer).scrollIntoViewIfNeeded();
      expect(await height(w.producer)).toBeLessThanOrEqual((await height(plain.producer)) + 0.5);
      const box = (await row(page, w.producer).boundingBox())!;
      const note = (await row(page, w.producer).getByText(/^vsk\./).boundingBox())!;
      expect(note.y + note.height).toBeLessThanOrEqual(box.y + box.height);
      expect(note.x + note.width).toBeLessThanOrEqual(box.x + box.width);
    }
    await expect(row(page, plain.producer).getByText(/vsk\./)).toHaveCount(0);
  });

  /** The contrast of an element's text with the worst pixel behind it (WCAG 2, 1 to 21). */
  async function contrast(page: Page, el: ReturnType<Page['locator']>): Promise<number> {
    await el.evaluate((node) => node.scrollIntoView({ block: 'center' })); // clear of the bar along the bottom
    const { box, color } = await el.evaluate((node) => {
      const text = [...node.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim())!;
      const range = document.createRange();
      range.selectNodeContents(text);
      const { x, y, width, height } = range.getBoundingClientRect();
      const [r, g, b, a = 1] = getComputedStyle(node).color.match(/[\d.]+/g)!.map(Number);
      (node as HTMLElement).style.setProperty('-webkit-text-fill-color', 'transparent');
      return { box: { x, y, width, height }, color: { rgb: [r, g, b], a } };
    });
    const behind = (await pixels(page, box)).flat();
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return Math.min(...behind.map((bg) => {
      const [hi, lo] = [lum(color.rgb.map((v, i) => v * color.a + bg[i] * (1 - color.a))), lum(bg)].sort((p, q) => q - p);
      return (hi + 0.05) / (lo + 0.05);
    }));
  }

  test('(al) small labels, and buttons on every light wine colour, are readable (4.5:1)', async ({ page }, info) => {
    await tab(page, 'Kellari').click();
    await tile(page, env('E2E_RED')).click();
    await expect(page.locator('.layer .evdate').first()).toBeVisible();
    await page.waitForTimeout(1200); // the page zooms open and its parts rise in
    for (const [name, label] of [
      ['a fact label', page.locator('.layer .flabel').first()],
      ['a section heading', page.locator('.layer .sec h2:not(.sr)').first()],
      ['a heading in the details card', page.locator('.layer h3').first()],
      ['a history date', page.locator('.layer .evdate').first()],
    ] as const) expect(await contrast(page, label), name).toBeGreaterThanOrEqual(4.5);

    const c = await db();
    for (const color of ['white', 'sparkling', 'rosé']) {
      const wine = { ...(await freshWine(info, 'Lasi')), color };
      const saved = await c.rpc('save_scan', { p_kind: 'wish', p_wine: wine });
      if (saved.error) throw saved.error;
      await page.goto(`./#/viini/${(saved.data as { wine_id: string }).wine_id}`);
      await expect(page.locator('.layer h1')).toContainText(wine.producer);
      await page.waitForTimeout(1200);
      expect(await contrast(page, page.locator('.layer .stock')), `the pill on ${color}`).toBeGreaterThanOrEqual(4.5);
      expect(await contrast(page, page.locator('.layer .back')), `the back button on ${color}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('(k) no horizontal scroll on Tänään, Kellari and a wine page', async ({ page }) => {
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(await fits()).toBe(true);
    await tab(page, 'Kellari').click();
    await expect(tile(page, env('E2E_RED'))).toBeVisible();
    expect(await fits()).toBe(true);
    await tile(page, env('E2E_RED')).click();
    await expect(page.getByRole('heading', { name: /Rouge/ })).toBeVisible();
    expect(await fits()).toBe(true);
  });

  test('(i) no English UI words on the main screens', async ({ page }) => {
    const scan = async () => {
      const text = await page.evaluate(() => document.body.innerText);
      for (const w of FORBIDDEN) expect(text, `"${w}" on screen`).not.toMatch(new RegExp(`\\b${w}\\b`));
    };
    await scan();
    await tab(page, 'Kellari').click();
    await expect(tile(page, env('E2E_RED'))).toBeVisible();
    await scan();
    await tile(page, env('E2E_RED')).click();
    await expect(page.getByRole('heading', { name: /Rouge/ })).toBeVisible();
    await scan();
  });
});

test('(ar) two shop prices: a tap switches, the columns stay level and the page stays put', async ({ page }) => {
  const producer = 'Hintatesti Kaksi Kauppaa';
  const vintage = await freeVintage(producer, 'Riserva');
  const c = await db();
  const added = await c.rpc('add_bottles', { p_quantity: 1, p_confirm_new: true,
    p_wine: { producer, name: 'Riserva', vintage, color: 'red', abv: 13.5, drink_from: 2025, drink_until: 2031 } });
  if (added.error) throw added.error;
  const id = (added.data as { wine_id: string }).wine_id;
  try {
    const save = async (changes: Record<string, unknown>) => {
      const r = await c.rpc('update_wine', { p_wine_id: id, p_changes: changes });
      if (r.error) throw r.error;
    };
    await save({ ref_price: 16.49, ref_price_source: 'alko', ref_price_vintage: vintage, ref_price_checked_at: '2026-12-27' });
    await save({ ref_price: 14.5, ref_price_source: 'tallink_silja', ref_price_checked_at: '2026-12-27' });

    await login(page);
    await tab(page, 'Kellari').click();
    await tile(page, producer).click();
    const strip = page.locator('.facts');
    /** Each column's text block: its middle, measured from the middle of the strip. */
    const offsets = () => strip.evaluate((el) => {
      const mid = (top: number, bottom: number) => (top + bottom) / 2;
      const box = el.getBoundingClientRect();
      return [...el.querySelectorAll('.fact')].map((f) => {
        const lines = [...f.children].map((x) => x.getBoundingClientRect());
        return Math.abs(mid(lines[0].top, lines.at(-1)!.bottom) - mid(box.top, box.bottom));
      });
    });
    const level = async () => { for (const d of await offsets()) expect(d).toBeLessThan(1); };

    const alko = page.getByRole('button', { name: /^Hinta 16,49 €, Alko\. Näytä Tallink Silja$/ });
    await expect(alko).toBeVisible();
    await page.waitForTimeout(1500); // the entrance motion
    await level();
    const height = (await strip.boundingBox())!.height;
    expect((await alko.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await alko.click();
    await expect(page.getByRole('button', { name: /^Hinta 14,50 €, Tallink Silja\. Vuosikerta ei tiedossa\. Näytä Alko$/ })).toBeVisible();
    await expect(strip.getByText('vsk. ei tiedossa')).toBeVisible();
    await level();
    expect((await strip.boundingBox())!.height).toBe(height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    // the phone remembers the shop
    await page.reload();
    await expect(strip.getByText('Tallink Silja')).toBeVisible();

    // one price, for another vintage: named, and nothing to tap
    await save({ ref_price: null, ref_price_source: 'tallink_silja' });
    await save({ ref_price: 14.99, ref_price_source: 'alko', ref_price_vintage: vintage + 1 });
    await page.reload();
    await expect(strip.getByText(`vsk. ${vintage + 1}`)).toBeVisible();
    await expect(strip.getByRole('button')).toHaveCount(0);
    await page.waitForTimeout(1500);
    await level();
  } finally {
    await undoAdd(producer);
  }
});

test('(g) offline: the list still shows with the banner and adding is blocked', async ({ page, context }) => {
  await login(page, BUILT);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await tab(page, 'Kellari').click();
  await expect(tile(page, env('E2E_RED'))).toBeVisible();
  // The service worker must control the page before the network goes away.
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Ei yhteyttä – näytetään viimeksi haetut tiedot')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Kellari', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Tänään', exact: true }).last().click();
  await page.getByRole('button', { name: /Kuvaa pullo/ }).click();
  await expect(page.getByText('Lisääminen vaatii yhteyden.')).toBeVisible();
});

/** True when two boxes share any area. */
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('(l) offline with an expired token: the cellar still opens, and the banner goes when the connection returns', async ({ page, context }) => {
  await login(page, BUILT);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await tab(page, 'Kellari').click();
  await expect(tile(page, env('E2E_RED'))).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  // Age the stored session past its expiry, as after an hour away: opening now needs a token refresh.
  const expired = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => /^sb-.+-auth-token$/.test(k));
    if (!key) return false;
    const session = JSON.parse(localStorage.getItem(key)!);
    session.expires_at = Math.floor(Date.now() / 1000) - 3600;
    localStorage.setItem(key, JSON.stringify(session));
    return true;
  });
  expect(expired).toBe(true);

  await context.setOffline(true);
  await page.reload();
  const banner = page.getByText('Ei yhteyttä – näytetään viimeksi haetut tiedot');
  await expect(page.getByRole('heading', { name: 'Kellari', level: 1 })).toBeVisible();
  await expect(tile(page, env('E2E_RED'))).toBeVisible();
  await expect(banner).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kirjaudu', exact: true })).toHaveCount(0);

  // The banner covers no control: not the profile button, the search field or the tab bar.
  const box = (await banner.boundingBox())!;
  for (const control of [
    page.getByRole('button', { name: 'Profiili ja uloskirjautuminen' }),
    page.getByRole('searchbox', { name: 'Hae viiniä' }),
    tab(page, 'Tänään'),
    tab(page, 'Kellari'),
  ]) {
    expect(overlaps(box, (await control.boundingBox())!)).toBe(false);
  }
  expect(await banner.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');

  await context.setOffline(false);
  await expect(banner).toBeHidden({ timeout: 30_000 });
  await expect(tile(page, env('E2E_RED'))).toBeVisible();
});

test('(h) the consent and upload pages are their own pages, not the app shell', async ({ page }) => {
  for (const [path, title] of [['oauth/consent/', 'Connect wine inventory'], ['upload/', 'Add label photo']]) {
    const res = await page.goto(BUILT + path);
    expect(res!.status()).toBe(200);
    await expect(page.locator('#app')).toHaveCount(0);
    await expect(page).toHaveTitle(title);
  }
});
