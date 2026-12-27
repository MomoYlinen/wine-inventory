import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi, PAIRING_TIMEOUT_MS, STUDIO_PHOTO_TIMEOUT_MS, READ_LABEL_TIMEOUT_MS, RPC_TIMEOUT_MS, UPLOAD_TIMEOUT_MS, withTimeout, type ApiClient } from './api';
import { AppError } from './errors';
import type { PairingEvent } from './types';

const cfg = { supabaseUrl: 'http://x', publishableKey: 'k', functionUrl: 'http://fn/wine-mcp' };

interface Fake { client: ApiClient; signOuts: unknown[]; calls: { fn: string; args: unknown }[]; signed: string[][]; singles: string[] }
function fake(opts: {
  rpc?: Record<string, { data?: unknown; error?: { message: string; code?: string } | Error }>;
  session?: { access_token: string; user: { id: string } } | null;
  member?: { id: string; name: string } | null;
  signFails?: boolean;
} = {}): Fake {
  const signOuts: unknown[] = []; const calls: Fake['calls'] = []; const signed: string[][] = []; const singles: string[] = [];
  const session = opts.session === undefined ? { access_token: 'tok', user: { id: 'u1' } } : opts.session;
  const client = {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      const r = opts.rpc?.[fn] ?? { data: null };
      if (r.error instanceof Error) throw r.error;
      return { data: r.data ?? null, error: r.error ?? null };
    },
    from: (table: string) => ({ select: () => ({ eq: (col: string, v: string) => ({
      maybeSingle: async () => { calls.push({ fn: `from:${table}`, args: [col, v] }); return { data: opts.member ?? null, error: null }; },
    }) }) }),
    auth: { getSession: async () => ({ data: { session } }), signOut: async (o: unknown) => { signOuts.push(o); return {}; } },
    storage: { from: (b: string) => ({
      createSignedUrls: async (paths: string[]) => {
        signed.push(paths);
        return opts.signFails ? { data: null, error: { message: 'x' } }
          : { data: paths.map((p) => ({ path: p, signedUrl: `https://signed/${p}` })), error: null };
      },
      createSignedUrl: async (p: string) => {
        singles.push(`${b}/${p}`);
        return opts.signFails ? { data: null, error: { message: 'x' } } : { data: { signedUrl: `https://signed/${p}` }, error: null };
      },
    }) },
  } as unknown as ApiClient;
  return { client, calls, signed, singles, signOuts };
}

const row = (o: Record<string, unknown> = {}) => ({
  wine_id: 'w1', producer: 'P', name: 'N', vintage: 2019, color: 'sparkling', country: 'FR', region: 'R', appellation: null,
  in_stock: 3, specs_verified: true, label_photo_path: null, last_purchase_at: '2026-01-02T00:00:00Z', ...o,
});

describe('listWines', () => {
  it('calls list_wines, maps rows and signs all photos in one call', async () => {
    const f = fake({ rpc: { list_wines: { data: [row({ label_photo_path: 'w1.jpg' }), row({ wine_id: 'w2', color: 'rosé' }), row({ wine_id: 'w3', label_photo_path: 'w3.png' })] } } });
    const list = await createApi(f.client, cfg).listWines(true);
    expect(f.calls[0]).toEqual({ fn: 'list_wines', args: { p_include_finished: true } });
    expect(f.signed).toEqual([['w1.jpg', 'w3.png']]);
    expect(list[0]).toMatchObject({ id: 'w1', type: 'spark', inStock: 3, specsVerified: true, photoPath: 'w1.jpg', photoUrl: 'https://signed/w1.jpg', lastPurchaseAt: '2026-01-02T00:00:00Z' });
    expect(list[1]).toMatchObject({ type: 'rose', photoPath: null, photoUrl: null });
  });
  it('does not sign when there are no photos, and survives a signing failure', async () => {
    const none = fake({ rpc: { list_wines: { data: [row()] } } });
    await createApi(none.client, cfg).listWines(false);
    expect(none.signed).toEqual([]);
    const bad = fake({ signFails: true, rpc: { list_wines: { data: [row({ label_photo_path: 'a.jpg' })] } } });
    expect((await createApi(bad.client, cfg).listWines(false))[0].photoUrl).toBeNull();
  });
});

const detail = (o: Record<string, unknown> = {}) => ({
  wine: { id: 'w1', producer: 'P', name: 'N', vintage: 2019, color: 'red', country: 'IT', region: 'R', appellation: 'A',
    grapes: [{ grape: 'Nebbiolo', percent: 100 }, 'Barbera'], abv: '13.5', style: 's', drink_from: 2024, drink_until: 2030,
    pairings: ['lamb'], description: 'd', specs_verified: false, label_photo_path: 'w1.jpg', merged_into: null,
    ref_price: '19.90', ref_price_currency: 'EUR', ref_price_source: 'alko', ref_price_url: 'u', ref_price_checked_at: '2026-05-01', ...(o.wine as object) },
  in_stock: 2, merged_into: null,
  events: [
    { id: 'e3', type: 'adjust', qty_delta: -2, price: null, by: 'A', occurred_at: '2026-03-01', undone: false },
    { id: 'e2', type: 'consume', qty_delta: -1, price: null, by: 'B', occurred_at: '2026-02-01', undone: false },
    { id: 'e1', type: 'purchase', qty_delta: 4, price: '12.50', by: 'A', occurred_at: '2026-01-01', undone: false },
  ],
  reviews: [{ id: 'r1', by: 'A', rating: 4, note: 'hyvä', event_id: 'e2', created_at: 'x' }],
  edits: [],
});

describe('getWine', () => {
  it('maps events newest-first with qty rules, reviews, refPrice and signs the photo', async () => {
    const f = fake({ rpc: { get_wine: { data: detail() } } });
    const w = await createApi(f.client, cfg).getWine('w1');
    expect(f.calls[0]).toEqual({ fn: 'get_wine', args: { p_wine_id: 'w1' } });
    expect(w.events.map((e) => e.id)).toEqual(['e3', 'e2', 'e1']);
    expect(w.events.map((e) => e.qty)).toEqual([-2, 1, 4]);
    expect(w.events[2]).toMatchObject({ type: 'purchase', price: 12.5, by: 'A', at: '2026-01-01', undone: false });
    expect(w.reviews).toEqual([{ by: 'A', rating: 4, note: 'hyvä', eventId: 'e2' }]);
    expect(w.refPrice).toEqual({ amount: 19.9, source: 'alko', checkedAt: '2026-05-01' });
    expect(w).toMatchObject({ type: 'red', inStock: 2, abv: 13.5, drinkFrom: 2024, photoUrl: 'https://signed/w1.jpg', lastPurchaseAt: '2026-01-01' });
    expect(w.grapes).toEqual([{ grape: 'Nebbiolo', percent: 100 }, { grape: 'Barbera' }]);
    expect(f.singles).toEqual(['labels/w1.jpg']);
  });
  it('maps the shop prices, and leaves them out for an older server', async () => {
    const prices = [
      { source: 'alko', price: '24.99', currency: 'EUR', url: 'https://a', checked_at: '2026-12-27', vintage: 2023 },
      { source: 'tallink_silja', price: 15.95, currency: null, url: null, checked_at: null, vintage: null },
    ];
    const f = fake({ rpc: { get_wine: { data: { ...detail(), prices } } } });
    expect((await createApi(f.client, cfg).getWine('w1')).prices).toEqual([
      { source: 'alko', amount: 24.99, checkedAt: '2026-12-27', vintage: 2023 },
      { source: 'tallink_silja', amount: 15.95, checkedAt: null, vintage: null },
    ]);
    const old = fake({ rpc: { get_wine: { data: detail() } } });
    expect((await createApi(old.client, cfg).getWine('w1')).prices).toBeUndefined();
  });
  it('gives refPrice null, and no photo, when the database has none', async () => {
    const f = fake({ rpc: { get_wine: { data: detail({ wine: { ref_price: null, label_photo_path: null } }) } } });
    const w = await createApi(f.client, cfg).getWine('w1');
    expect(w.refPrice).toBeNull();
    expect(w.photoUrl).toBeNull();
    expect(f.singles).toEqual([]);
  });
  it('keeps a reference price without a source or date as null fields', async () => {
    const f = fake({ rpc: { get_wine: { data: detail({ wine: { ref_price_source: null, ref_price_checked_at: null } }) } } });
    const w = await createApi(f.client, cfg).getWine('w1');
    expect(w.refPrice).toEqual({ amount: 19.9, source: null, checkedAt: null });
  });
  it('gives photoUrl null when signing fails instead of throwing', async () => {
    const f = fake({ signFails: true, rpc: { get_wine: { data: detail() } } });
    expect((await createApi(f.client, cfg).getWine('w1')).photoUrl).toBeNull();
  });
});

describe('writes', () => {
  it('drinkBottle maps the result', async () => {
    const f = fake({ rpc: { drink_bottle: { data: { event_id: 'e', in_stock: 1 } } } });
    expect(await createApi(f.client, cfg).drinkBottle('w1')).toEqual({ eventId: 'e', inStock: 1 });
    expect(f.calls[0]).toEqual({ fn: 'drink_bottle', args: { p_wine_id: 'w1' } });
  });
  it('turns a database error into AppError with the code', async () => {
    const f = fake({ rpc: { drink_bottle: { error: { message: 'out_of_stock' } } } });
    const err = await createApi(f.client, cfg).drinkBottle('w1').catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe('out_of_stock');
    expect(err.message).toBe('Pulloja ei ole enää jäljellä.');
  });
  it('maps a failure without a code, or a thrown fetch error, to network', async () => {
    for (const error of [{ message: 'TypeError: Failed to fetch' }, new TypeError('Failed to fetch')]) {
      const f = fake({ rpc: { drink_bottle: { error } } });
      const err = await createApi(f.client, cfg).drinkBottle('w1').catch((e) => e);
      expect(err.code).toBe('network');
      expect(err.message).toBe('Yhteys katkesi. Yritä uudelleen.');
    }
  });
  it('reviewWine passes rating, note and event; empty note becomes null', async () => {
    const f = fake();
    const api = createApi(f.client, cfg);
    await api.reviewWine('w1', 'e1', 4, 'hyvä');
    await api.reviewWine('w1', 'e1', null, '  ');
    expect(f.calls[0].args).toEqual({ p_wine_id: 'w1', p_event_id: 'e1', p_rating: 4, p_note: 'hyvä' });
    expect(f.calls[1].args).toEqual({ p_wine_id: 'w1', p_event_id: 'e1', p_rating: null, p_note: null });
  });
  it('undoLast returns the wine and stock', async () => {
    const f = fake({ rpc: { undo_last: { data: { undone: { event_id: 'e', type: 'consume', qty_delta: -1, wine_id: 'w9', producer: 'P', name: 'N', vintage: 1 }, in_stock: 5 } } } });
    expect(await createApi(f.client, cfg).undoLast()).toEqual({ wineId: 'w9', inStock: 5 });
  });
  it('markVerified sends specs_verified true', async () => {
    const f = fake();
    await createApi(f.client, cfg).markVerified('w1');
    expect(f.calls[0]).toEqual({ fn: 'update_wine', args: { p_wine_id: 'w1', p_changes: { specs_verified: true } } });
  });
  it('addBottles sends only the given args and maps both result shapes', async () => {
    const f = fake({ rpc: { add_bottles: { data: { status: 'created', wine_id: 'n1', in_stock: 2 } } } });
    const api = createApi(f.client, cfg);
    const wine = { producer: 'P', color: 'red' as const };
    expect(await api.addBottles({ quantity: 2, wine, confirmNew: true })).toEqual({ status: 'created', wineId: 'n1', inStock: 2 });
    expect(f.calls[0].args).toEqual({ p_quantity: 2, p_wine: wine, p_confirm_new: true });
    const g = fake({ rpc: { add_bottles: { data: { status: 'possible_duplicates', candidates: [{ wine_id: 'c', producer: 'P', name: 'N', vintage: null, color: 'red', in_stock: 1 }] } } } });
    const r = await createApi(g.client, cfg).addBottles({ quantity: 1, wineId: 'c' });
    expect(g.calls[0].args).toEqual({ p_quantity: 1, p_wine_id: 'c' });
    expect(r).toMatchObject({ status: 'possible_duplicates', candidates: [{ wine_id: 'c' }] });
  });
});

describe('auth rejection and unclassified errors', () => {
  const blob = new Blob(['x'], { type: 'image/png' });
  it('signs out locally and throws session_expired on a JWT rejection', async () => {
    for (const error of [{ code: 'PGRST301', message: 'JWT expired' }, { code: 'PGRST303', message: 'x' }, { message: 'Invalid JWT' }]) {
      const f = fake({ rpc: { drink_bottle: { error } } });
      const err = await createApi(f.client, cfg).drinkBottle('w1').catch((e) => e);
      expect(err.code).toBe('session_expired');
      expect(f.signOuts).toEqual([{ scope: 'local' }]);
    }
  });
  it('readLabel and uploadLabel 401 responses do the same', async () => {
    const f = fake({ rpc: { create_photo_upload_token: { data: 't' } } });
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ error: 'x' }), { status: 401 }));
    const api = createApi(f.client, cfg, fetchFn as unknown as typeof fetch);
    expect((await api.readLabel(blob).catch((e) => e)).code).toBe('session_expired');
    expect((await api.uploadLabel('w1', blob).catch((e) => e)).code).toBe('session_expired');
    expect(f.signOuts).toEqual([{ scope: 'local' }, { scope: 'local' }]);
  });
  it('a failing signOut does not change the error', async () => {
    const f = fake({ rpc: { drink_bottle: { error: { code: 'PGRST301', message: 'JWT expired' } } } });
    (f.client.auth as unknown as { signOut: () => Promise<never> }).signOut = async () => { throw new Error('x'); };
    expect((await createApi(f.client, cfg).drinkBottle('w1').catch((e) => e)).code).toBe('session_expired');
  });
  it('maps browser fetch failures to network and other unknown errors to generic, without signing out', async () => {
    const net = fake({ rpc: { drink_bottle: { error: { message: 'TypeError: Failed to fetch' } } } });
    expect((await createApi(net.client, cfg).drinkBottle('w1').catch((e) => e)).code).toBe('network');
    const other = fake({ rpc: { drink_bottle: { error: { message: 'permission denied for table x' } } } });
    const err = await createApi(other.client, cfg).drinkBottle('w1').catch((e) => e);
    expect(err.code).toBe('generic');
    expect(err.message).toBe('Jokin meni vikaan. Yritä uudelleen.');
    const coded = fake({ rpc: { drink_bottle: { error: { message: 'out_of_stock' } } } });
    await createApi(coded.client, cfg).drinkBottle('w1').catch(() => {});
    expect(net.signOuts.length + other.signOuts.length + coded.signOuts.length).toBe(0);
  });
});

describe('members', () => {
  it('looks the member up by session user id, or null without a row or session', async () => {
    const f = fake({ member: { id: 'm1', name: 'Anna' } });
    expect(await createApi(f.client, cfg).currentMember()).toEqual({ id: 'm1', name: 'Anna' });
    expect(f.calls[0]).toEqual({ fn: 'from:members', args: ['user_id', 'u1'] });
    expect(await createApi(fake().client, cfg).currentMember()).toBeNull();
    expect(await createApi(fake({ session: null }).client, cfg).currentMember()).toBeNull();
  });
});

describe('Edge Function routes', () => {
  const blob = new Blob(['x'], { type: 'image/png' });
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it('readLabel sends bearer token and content type, returns the body', async () => {
    const fetchFn = vi.fn(async () => reply(200, { status: 'unreadable' }));
    const r = await createApi(fake().client, cfg, fetchFn as unknown as typeof fetch).readLabel(blob);
    expect(r).toEqual({ status: 'unreadable' });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fn/wine-mcp/read-label');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'content-type': 'image/png' });
    expect(init.body).toBe(blob);
  });
  it('readLabel rejects with the server\'s Finnish message on non-2xx', async () => {
    const msg = 'Päivän lukuraja on täynnä. Täytä tiedot itse tai kokeile huomenna.';
    const fetchFn = vi.fn(async () => reply(429, { error: msg }));
    const err = await createApi(fake().client, cfg, fetchFn as unknown as typeof fetch).readLabel(blob).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.message).toBe(msg);
  });
  it('readLabel without a session never calls fetch; a fetch failure is network', async () => {
    const fetchFn = vi.fn();
    const e1 = await createApi(fake({ session: null }).client, cfg, fetchFn as unknown as typeof fetch).readLabel(blob).catch((e) => e);
    expect(e1.code).toBe('session_expired');
    expect(fetchFn).not.toHaveBeenCalled();
    const down = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const e2 = await createApi(fake().client, cfg, down as unknown as typeof fetch).readLabel(blob).catch((e) => e);
    expect(e2.code).toBe('network');
  });
  it('readLabel falls back to the generic text when the error body is not JSON', async () => {
    const fetchFn = vi.fn(async () => new Response('boom', { status: 500 }));
    const err = await createApi(fake().client, cfg, fetchFn as unknown as typeof fetch).readLabel(blob).catch((e) => e);
    expect(err.message).toBe('Jokin meni vikaan. Yritä uudelleen.');
  });
  it('uploadLabel can ask the server to keep a photo the wine already has', async () => {
    const f = fake({ rpc: { create_photo_upload_token: { data: 'tok' } } });
    const fetchFn = vi.fn(async () => reply(200, { ok: true, path: null }));
    expect(await createApi(f.client, cfg, fetchFn as unknown as typeof fetch).uploadLabel('w1', blob, { onlyIfEmpty: true })).toBeNull();
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toBe('http://fn/wine-mcp/upload?t=tok&only_if_empty=1');
  });

  it('uploadLabel gets a token then posts the blob to /upload?t=', async () => {
    const f = fake({ rpc: { create_photo_upload_token: { data: 'a b/c' } } });
    const fetchFn = vi.fn(async () => reply(200, { ok: true, path: 'w1-1.png' }));
    expect(await createApi(f.client, cfg, fetchFn as unknown as typeof fetch).uploadLabel('w1', blob)).toBe('w1-1.png');
    expect(f.calls[0]).toEqual({ fn: 'create_photo_upload_token', args: { p_wine_id: 'w1' } });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fn/wine-mcp/upload?t=a%20b%2Fc');
    expect(init.headers).toEqual({ 'content-type': 'image/png' });
    expect(init.body).toBe(blob);
  });
  it('shows the server text only for the statuses the routes use', async () => {
    for (const status of [400, 401, 413, 429, 502, 503]) {
      if (status === 401) continue; // 401 is session_expired, tested above
      const fetchFn = vi.fn(async () => reply(status, { error: 'Palvelimen viesti.' }));
      const err = await createApi(fake().client, cfg, fetchFn as unknown as typeof fetch).readLabel(blob).catch((e) => e);
      expect(err.message, String(status)).toBe('Palvelimen viesti.');
    }
    for (const status of [403, 404, 405, 418, 500, 504]) {
      const fetchFn = vi.fn(async () => reply(status, { error: 'Function not found' }));
      const api = createApi(fake({ rpc: { create_photo_upload_token: { data: 't' } } }).client, cfg, fetchFn as unknown as typeof fetch);
      const e1 = await api.readLabel(blob).catch((e) => e);
      const e2 = await api.uploadLabel('w1', blob).catch((e) => e);
      expect(e1.message, String(status)).toBe('Jokin meni vikaan. Yritä uudelleen.');
      expect(e2.message, String(status)).toBe('Jokin meni vikaan. Yritä uudelleen.');
    }
  });
  it('uploadLabel rejects with the server message on failure', async () => {
    const f = fake({ rpc: { create_photo_upload_token: { data: 't' } } });
    const fetchFn = vi.fn(async () => reply(400, { error: 'Kuva on liian suuri.' }));
    const err = await createApi(f.client, cfg, fetchFn as unknown as typeof fetch).uploadLabel('w1', blob).catch((e) => e);
    expect(err.message).toBe('Kuva on liian suuri.');
  });
});

describe('timeouts', () => {
  // jsdom's AbortSignal.timeout runs on real timers; route it through the (fake) setTimeout.
  function fakeTimeoutSignals() {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException('signal timed out', 'TimeoutError')), ms);
      return c.signal;
    });
  }
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  /** A fetch that never answers; like the browser's, it rejects when its signal aborts. */
  const hang = () => vi.fn((_u: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
  }));
  const blob = new Blob(['x'], { type: 'image/png' });
  const settled = (p: Promise<unknown>) => {
    const box = { done: false, value: undefined as unknown };
    p.then((v) => { box.done = true; box.value = v; }, (e) => { box.done = true; box.value = e; });
    return box;
  };

  it('uses 20 s for RPCs, 60 s for reading a label and 30 s for uploading', () => {
    expect(RPC_TIMEOUT_MS).toBe(20_000);
    expect(READ_LABEL_TIMEOUT_MS).toBe(60_000);
    expect(UPLOAD_TIMEOUT_MS).toBe(30_000);
  });

  it('withTimeout aborts a hung request after the given time', async () => {
    fakeTimeoutSignals();
    const f = hang();
    const box = settled(withTimeout(f as unknown as typeof fetch, RPC_TIMEOUT_MS)('http://x/rest/v1/rpc/drink_bottle', { method: 'POST' }));
    await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS - 1);
    expect(box.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(box.done).toBe(true);
    expect((box.value as Error).name).toBe('TimeoutError');
  });

  it('withTimeout keeps a caller\'s own abort signal working', async () => {
    fakeTimeoutSignals();
    const f = hang();
    const own = new AbortController();
    const box = settled(withTimeout(f as unknown as typeof fetch, RPC_TIMEOUT_MS)('http://x', { signal: own.signal }));
    own.abort(new DOMException('mine', 'AbortError'));
    await vi.advanceTimersByTimeAsync(0);
    expect(box.done).toBe(true);
    expect((box.value as Error).name).toBe('AbortError');
  });

  it('readLabel gives up after 60 s with network', async () => {
    fakeTimeoutSignals();
    const box = settled(createApi(fake().client, cfg, hang() as unknown as typeof fetch).readLabel(blob));
    await vi.advanceTimersByTimeAsync(READ_LABEL_TIMEOUT_MS - 1);
    expect(box.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(box.done).toBe(true);
    expect(box.value).toBeInstanceOf(AppError);
    expect((box.value as AppError).code).toBe('network');
  });

  it('studioPhoto waits longer than the server looks for a photo (110 s)', async () => {
    fakeTimeoutSignals();
    expect(STUDIO_PHOTO_TIMEOUT_MS).toBe(130_000);
    const box = settled(createApi(fake().client, cfg, hang() as unknown as typeof fetch).studioPhoto('w1', null, null));
    await vi.advanceTimersByTimeAsync(STUDIO_PHOTO_TIMEOUT_MS - 1);
    expect(box.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(box.done).toBe(true);
    expect((box.value as AppError).code).toBe('network');
  });

  it('uploadLabel gives up after 30 s with network', async () => {
    fakeTimeoutSignals();
    const f = fake({ rpc: { create_photo_upload_token: { data: 't' } } });
    const box = settled(createApi(f.client, cfg, hang() as unknown as typeof fetch).uploadLabel('w1', blob));
    await vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS - 1);
    expect(box.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(box.done).toBe(true);
    expect((box.value as AppError).code).toBe('network');
  });

  it('an RPC aborted by the timeout is network, not the generic error', async () => {
    // What supabase-js returns when its fetch rejects with an abort or timeout.
    for (const message of ['AbortError: signal is aborted without reason', 'TimeoutError: signal timed out', 'AbortError: The operation was aborted.']) {
      const f = fake({ rpc: { drink_bottle: { error: { message, code: '' } } } });
      const err = await createApi(f.client, cfg).drinkBottle('w1').catch((e) => e);
      expect(err.code, message).toBe('network');
    }
  });
});

describe('photos', () => {
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it('reuses a photo link while it is fresh, so a reload does not download every photo again', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
    const f = fake({ rpc: {
      list_wines: { data: [row({ label_photo_path: 'w1-1.jpg' }), row({ wine_id: 'w2', label_photo_path: 'w2-1.jpg' })] },
      get_wine: { data: { wine: { id: 'w1', producer: 'P', name: 'N', vintage: 2019, color: 'red', label_photo_path: 'w1-1.jpg', label_photo_kind: 'web', specs_verified: false, abv: null, grapes: [], pairings: [], ref_price: null }, in_stock: 1, events: [], reviews: [] } },
    } });
    const api = createApi(f.client, cfg);
    const first = await api.listWines(true);
    const again = await api.listWines(true);
    expect(f.signed).toEqual([['w1-1.jpg', 'w2-1.jpg']]); // signed once
    expect(again.map((w) => w.photoUrl)).toEqual(first.map((w) => w.photoUrl));
    expect((await api.getWine('w1')).photoUrl).toBe(first[0].photoUrl);
    expect(f.singles).toEqual([]);
    // a link in the second half of its hour is renewed
    vi.setSystemTime(new Date('2026-12-01T10:31:00Z'));
    await api.listWines(true);
    expect(f.signed).toHaveLength(2);
    vi.useRealTimers();
  });

  it('maps label_photo_kind to photoKind in the list and the detail', async () => {
    const f = fake({ rpc: {
      list_wines: { data: [row({ label_photo_path: 'w1-1.jpg', label_photo_kind: 'web' }), row({ wine_id: 'w2', label_photo_path: 'w2.jpg', label_photo_kind: null }), row({ wine_id: 'w3' })] },
      get_wine: { data: { wine: { id: 'w1', producer: 'P', name: 'N', vintage: 2019, color: 'red', label_photo_path: 'w1-1.jpg', label_photo_kind: 'own', specs_verified: false, abv: null, grapes: [], pairings: [], ref_price: null }, in_stock: 1, events: [], reviews: [] } },
    } });
    const api = createApi(f.client, cfg);
    const list = await api.listWines(true);
    expect(list.map((w) => w.photoKind)).toEqual(['web', null, null]);
    expect((await api.getWine('w1')).photoKind).toBe('own');
  });

  it('studioPhoto posts the wine, and the page when there is one, with the bearer token', async () => {
    const fetchFn = vi.fn(async () => reply(200, { stored: true }));
    const api = createApi(fake().client, cfg, fetchFn as unknown as typeof fetch);
    expect(await api.studioPhoto('w1', 'https://producer.example/wine', 'w1-1.jpg')).toBe(true);
    await api.studioPhoto('w1', null, null);
    const calls = fetchFn.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0][0]).toBe('http://fn/wine-mcp/studio-photo');
    expect(calls[0][1].method).toBe('POST');
    expect(calls[0][1].headers).toMatchObject({ Authorization: 'Bearer tok', 'content-type': 'application/json' });
    expect(calls.map(([, init]) => JSON.parse(init.body as string))).toEqual([
      { wine_id: 'w1', page_url: 'https://producer.example/wine', replaces: 'w1-1.jpg' }, { wine_id: 'w1', replaces: null },
    ]);
  });

  it('studioPhoto says when no photo was stored, and rejects when the server failed', async () => {
    const none = vi.fn(async () => reply(200, { stored: false }));
    expect(await createApi(fake().client, cfg, none as unknown as typeof fetch).studioPhoto('w1', null, null)).toBe(false);
    const failed = vi.fn(async () => reply(400, { error: 'Kuvaa ei voitu hakea.' }));
    await expect(createApi(fake().client, cfg, failed as unknown as typeof fetch).studioPhoto('w1', null, null))
      .rejects.toMatchObject({ message: 'Kuvaa ei voitu hakea.' });
  });

  it('clearPhoto returns what was removed; restorePhoto sends it back', async () => {
    const f = fake({ rpc: { clear_label_photo: { data: { path: 'w1-1.jpg', kind: 'web' } } } });
    const api = createApi(f.client, cfg);
    expect(await api.clearPhoto('w1')).toEqual({ path: 'w1-1.jpg', kind: 'web' });
    await api.restorePhoto('w1', 'w1-1.jpg', 'web');
    expect(f.calls).toEqual([
      { fn: 'clear_label_photo', args: { p_wine_id: 'w1' } },
      { fn: 'restore_label_photo', args: { p_wine_id: 'w1', p_path: 'w1-1.jpg', p_kind: 'web' } },
    ]);
  });

  it('readLabel gives null for a photo page or label box an older server does not send', async () => {
    const fetchFn = vi.fn(async () => reply(200, { status: 'read', wine: { producer: 'P', color: 'red' }, price: null, candidates: [] }));
    const r = await createApi(fake().client, cfg, fetchFn as unknown as typeof fetch).readLabel(new Blob(['x']));
    expect(r).toMatchObject({ status: 'read', photo_page_url: null, label_box: null });
  });
});

describe('scans, wishes and tastings', () => {
  it('saveScan sends p_note only when given and maps the answer', async () => {
    const f = fake({ rpc: { save_scan: { data: { wine_id: 'w1', wish_id: 'x1', created_wine: true, created_wish: true } } } });
    const api = createApi(f.client, cfg);
    const draft = { producer: 'P', color: 'red' as const };
    expect(await api.saveScan('wish', { wine: draft })).toEqual({ wineId: 'w1', id: 'x1', createdWine: true, createdWish: true });
    expect(f.calls[0]).toEqual({ fn: 'save_scan', args: { p_kind: 'wish', p_wine: draft } });
    const g = fake({ rpc: { save_scan: { data: { wine_id: 'w2', tasting_id: 't1', created_wine: false } } } });
    expect(await createApi(g.client, cfg).saveScan('tasting', { wineId: 'w2' }, 'hyvä')).toEqual({ wineId: 'w2', id: 't1', createdWine: false, createdWish: false });
    const h = fake({ rpc: { save_scan: { data: { wine_id: 'w3', wish_id: 'x2', created_wine: false, created_wish: false } } } });
    expect((await createApi(h.client, cfg).saveScan('wish', { wineId: 'w3' })).createdWish).toBe(false);
    expect(g.calls[0]).toEqual({ fn: 'save_scan', args: { p_kind: 'tasting', p_wine_id: 'w2', p_note: 'hyvä' } });
  });
  it('removeWish, reopenWish, setWishNote and undoTasting send the right rpc', async () => {
    const f = fake();
    const api = createApi(f.client, cfg);
    await api.removeWish('a'); await api.reopenWish('b'); await api.setWishNote('c', 'n'); await api.setWishNote('d', null); await api.undoTasting('e'); await api.restoreTasting('f');
    expect(f.calls).toEqual([
      { fn: 'remove_wish', args: { p_wish_id: 'a' } },
      { fn: 'reopen_wish', args: { p_wish_id: 'b' } },
      { fn: 'set_wish_note', args: { p_wish_id: 'c', p_note: 'n' } },
      { fn: 'set_wish_note', args: { p_wish_id: 'd', p_note: null } },
      { fn: 'undo_tasting', args: { p_tasting_id: 'e' } },
      { fn: 'restore_tasting', args: { p_tasting_id: 'f' } },
    ]);
  });
  it('listWishes maps rows and signs photos in one call', async () => {
    const r = { wish_id: 'x', wine_id: 'w', producer: 'P', name: 'N', vintage: null, color: 'rosé', region: 'R', label_photo_path: 'w.jpg', label_photo_kind: 'web',
      ref_price: '12.50', ref_price_source: 'alko', ref_price_url: 'http://u', note: 'n', added_by: 'Anna', created_at: '2026-01-01T00:00:00Z', in_stock: 0 };
    const prices = [{ source: 'alko', price: 12.5, currency: 'EUR', url: 'http://u', checked_at: null, vintage: 2022 }];
    const f = fake({ rpc: { list_wishes: { data: [{ ...r, prices }, { ...r, wish_id: 'y', label_photo_path: null, label_photo_kind: null, ref_price: null, ref_price_source: null, ref_price_url: null, note: null }] } } });
    const list = await createApi(f.client, cfg).listWishes();
    expect(f.calls[0]).toEqual({ fn: 'list_wishes', args: {} });
    expect(f.signed).toEqual([['w.jpg']]);
    expect(list[0]).toEqual({ wishId: 'x', wineId: 'w', producer: 'P', name: 'N', vintage: null, type: 'rose', region: 'R', photoUrl: 'https://signed/w.jpg', photoKind: 'web',
      price: { amount: 12.5, source: 'alko', url: 'http://u' }, prices: [{ source: 'alko', amount: 12.5, checkedAt: null, vintage: 2022 }], note: 'n', addedBy: 'Anna', createdAt: '2026-01-01T00:00:00Z', inStock: 0 });
    expect(list[1]).toMatchObject({ wishId: 'y', price: null, note: null, photoUrl: null, photoKind: null });
  });
  it('listDrunk maps rows, passes the paging arguments and signs photos', async () => {
    const r = { kind: 'cellar', id: 'd1', wine_id: 'w', producer: 'P', name: 'N', vintage: 2019, color: 'red', label_photo_path: 'w.jpg', label_photo_kind: 'own',
      drunk_at: '2026-02-01T00:00:00Z', member_name: 'Anna', rating: 4, mine: true };
    const f = fake({ rpc: { list_drunk: { data: [r, { ...r, kind: 'elsewhere', id: 'd2', label_photo_path: null, rating: null, mine: false }] } } });
    const api = createApi(f.client, cfg);
    const list = await api.listDrunk('2026-03-01T00:00:00Z');
    expect(f.calls[0].fn).toBe('list_drunk');
    expect((f.calls[0].args as Record<string, unknown>).p_before).toBe('2026-03-01T00:00:00Z');
    expect(f.signed).toEqual([['w.jpg']]);
    expect(list[0]).toEqual({ kind: 'cellar', id: 'd1', wineId: 'w', producer: 'P', name: 'N', vintage: 2019, type: 'red', photoUrl: 'https://signed/w.jpg', photoKind: 'own',
      drunkAt: '2026-02-01T00:00:00Z', by: 'Anna', rating: 4, mine: true });
    expect(list[1]).toMatchObject({ kind: 'elsewhere', rating: null, mine: false, photoUrl: null, photoKind: null });
    const g = fake({ rpc: { list_drunk: { data: [] } } });
    await createApi(g.client, cfg).listDrunk();
    expect(g.calls[0].args).toEqual({ p_before: null, p_limit: 50 });
  });
  it('getWine maps open_wish and tastings, and defaults them for an older server', async () => {
    const base = { wine: { id: 'w1', producer: 'P', name: 'N', vintage: null, color: 'red', abv: null, label_photo_path: null, ref_price: null }, in_stock: 0, events: [], reviews: [] };
    const full = fake({ rpc: { get_wine: { data: { ...base, open_wish: { id: 'x', by: 'Anna', note: null, created_at: 'c' }, tastings: [{ id: 't', by: 'Bo', drunk_at: 'd', mine: true }] } } } });
    expect(await createApi(full.client, cfg).getWine('w1')).toMatchObject({ openWish: { id: 'x', by: 'Anna', note: null, createdAt: 'c' }, tastings: [{ id: 't', by: 'Bo', at: 'd', mine: true }] });
    const old = fake({ rpc: { get_wine: { data: base } } });
    expect(await createApi(old.client, cfg).getWine('w1')).toMatchObject({ openWish: null, tastings: [] });
  });
  it('readLabel passes the match through, mapped, and gives null without one', async () => {
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const mk = (extra: object) => vi.fn(async () => reply(200, { status: 'read', wine: { producer: 'P', color: 'red' }, price: null, candidates: [], ...extra }));
    const m = await createApi(fake().client, cfg, mk({ match: { wine_id: 'w1', in_stock: 2, open_wish: true, last_drunk_at: '2026-01-01' } }) as unknown as typeof fetch).readLabel(new Blob(['x']));
    expect(m).toMatchObject({ match: { wineId: 'w1', inStock: 2, openWish: true, lastDrunkAt: '2026-01-01' } });
    const n = await createApi(fake().client, cfg, mk({}) as unknown as typeof fetch).readLabel(new Blob(['x']));
    expect(n).toMatchObject({ match: null });
  });
});

describe('withTimeout without AbortSignal.timeout / AbortSignal.any (older iOS)', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const hang = () => vi.fn((_u: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason ?? new DOMException('aborted', 'AbortError')));
  }));
  function removeStatics() {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(undefined as never);
    Object.defineProperty(AbortSignal, 'timeout', { value: undefined, configurable: true, writable: true });
    Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true, writable: true });
  }

  it('still aborts after the given time', async () => {
    const realTimeout = AbortSignal.timeout; const realAny = AbortSignal.any;
    try {
      removeStatics();
      vi.useFakeTimers();
      const f = hang();
      const p = withTimeout(f as unknown as typeof fetch, 1000)('http://x');
      const seen = p.then(() => 'ok', (e: Error) => e.name);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await seen).toBe('TimeoutError');
    } finally {
      Object.defineProperty(AbortSignal, 'timeout', { value: realTimeout, configurable: true, writable: true });
      Object.defineProperty(AbortSignal, 'any', { value: realAny, configurable: true, writable: true });
    }
  });

  it('still follows the caller\'s own signal', async () => {
    const realTimeout = AbortSignal.timeout; const realAny = AbortSignal.any;
    try {
      removeStatics();
      const own = new AbortController();
      const f = hang();
      const p = withTimeout(f as unknown as typeof fetch, 60_000)('http://x', { signal: own.signal });
      const seen = p.then(() => 'ok', () => 'aborted');
      own.abort();
      expect(await seen).toBe('aborted');
    } finally {
      Object.defineProperty(AbortSignal, 'timeout', { value: realTimeout, configurable: true, writable: true });
      Object.defineProperty(AbortSignal, 'any', { value: realAny, configurable: true, writable: true });
    }
  });
});

describe('pairing', () => {
  const sse = (...events: [string, unknown][]) => events.map(([n, d]) => `event: ${n}\ndata: ${JSON.stringify(d)}\n\n`).join('');
  const streamOf = (...chunks: string[]) => new Response(new ReadableStream<Uint8Array>({
    start(c) { for (const x of chunks) c.enqueue(new TextEncoder().encode(x)); c.close(); },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  const run = (fetchFn: unknown, f = fake(), conv: string | null = null) => {
    const seen: PairingEvent[] = [];
    const done = createApi(f.client, cfg, fetchFn as typeof fetch).pairing('Lohta', conv, (e) => seen.push(e));
    return { seen, done, f };
  };
  const apiCard = (o: Record<string, unknown> = {}) => ({
    wine_id: 'w1', label: 'Varma valinta', reason: 'Sopii.', producer: 'Château de Beaucastel', name: 'Rouge', vintage: 2019,
    color: 'sparkling', region: 'Rhône', in_stock: 3, photo_path: 'w1.jpg', photo_kind: 'web', ...o,
  });

  it('posts the message and conversation with the bearer token, and passes events in order until done', async () => {
    const fetchFn = vi.fn(async () => streamOf(sse(
      ['status', { phase: 'scan', total: 62 }], ['status', { phase: 'details', names: ['A'], more: 2 }], ['status', { phase: 'web' }],
      ['status', { phase: 'done', total: 62, looked: 4 }], ['text', { delta: 'Hei' }],
      ['proposals', { cards: [apiCard()], follow_ups: ['Entä juusto?'] }], ['done', { conversation_id: 'c1' }],
    )));
    const r = run(fetchFn, fake(), 'c0');
    await r.done;
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fn/wine-mcp/pairing');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok', 'content-type': 'application/json' });
    expect(JSON.parse(init.body as string)).toEqual({ message: 'Lohta', conversation_id: 'c0' });
    expect(r.seen.map((e) => (e.type === 'status' ? `status:${e.phase}` : e.type))).toEqual([
      'status:scan', 'status:details', 'status:web', 'status:done', 'text', 'proposals', 'done']);
    expect(r.seen[1]).toEqual({ type: 'status', phase: 'details', names: ['A'], more: 2 });
    expect(r.seen[6]).toEqual({ type: 'done', conversationId: 'c1' });
  });
  describe('photo', () => {
    const bodyOf = (fetchFn: ReturnType<typeof vi.fn>) => JSON.parse((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    const ok = () => vi.fn(async () => streamOf(sse(['done', { conversation_id: 'c' }])));
    const ask = (fetchFn: unknown, photo?: Blob | null, signal?: AbortSignal) =>
      createApi(fake().client, cfg, fetchFn as typeof fetch).pairing('Mitä tälle?', null, () => {}, signal, photo);

    it('sends the photo as base64 without a data: prefix', async () => {
      const fetchFn = ok();
      await ask(fetchFn, new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]));
      expect(bodyOf(fetchFn)).toEqual({ message: 'Mitä tälle?', conversation_id: null, photo: '/9j/4A==' });
    });
    it('has no photo key without a photo (missing or null)', async () => {
      for (const photo of [undefined, null]) {
        const fetchFn = ok();
        await ask(fetchFn, photo);
        expect(Object.keys(bodyOf(fetchFn))).toEqual(['message', 'conversation_id']);
      }
    });
    it('sends nothing when the caller aborts while the photo is being encoded', async () => {
      const fetchFn = ok();
      let release!: (b: ArrayBuffer) => void;
      const slow = { arrayBuffer: () => new Promise<ArrayBuffer>((r) => { release = r; }) } as unknown as Blob;
      const own = new AbortController();
      const done = ask(fetchFn, slow, own.signal);
      const seen = done.then(() => 'ok', (e) => e);
      await new Promise((r) => setTimeout(r, 0));
      const reason = new DOMException('Uusi keskustelu', 'AbortError');
      own.abort(reason);
      release(new Uint8Array([1]).buffer);
      expect(await seen).toBe(reason);
      expect(fetchFn).not.toHaveBeenCalled();
    });
  });
  it('maps cards: joined title, Finnish type, signed photo link', async () => {
    const r = run(async () => streamOf(sse(
      ['proposals', { cards: [apiCard(), apiCard({ wine_id: 'w2', producer: '', name: 'Solo', color: 'rosé', vintage: null, region: null, photo_path: null, photo_kind: null })], follow_ups: [] }],
      ['done', { conversation_id: 'c' }])));
    await r.done;
    expect(r.f.signed).toEqual([['w1.jpg']]);
    expect(r.seen[0]).toEqual({ type: 'proposals', followUps: [], cards: [
      { wineId: 'w1', label: 'Varma valinta', reason: 'Sopii.', title: 'Château de Beaucastel Rouge', vintage: 2019, type: 'spark',
        region: 'Rhône', inStock: 3, photoUrl: 'https://signed/w1.jpg', photoKind: 'web' },
      { wineId: 'w2', label: 'Varma valinta', reason: 'Sopii.', title: 'Solo', vintage: null, type: 'rose',
        region: null, inStock: 3, photoUrl: null, photoKind: null },
    ] });
  });
  it('resolves after an error event, having passed it on', async () => {
    const r = run(async () => streamOf(sse(['error', { code: 'limit' }])));
    await r.done;
    expect(r.seen).toEqual([{ type: 'error', code: 'limit' }]);
  });
  it('reads events split across chunks', async () => {
    const all = sse(['text', { delta: 'ä' }], ['done', { conversation_id: 'c' }]);
    const r = run(async () => streamOf(all.slice(0, 20), all.slice(20)));
    await r.done;
    expect(r.seen).toEqual([{ type: 'text', delta: 'ä' }, { type: 'done', conversationId: 'c' }]);
  });
  it('rejects with network when the stream ends after a text event', async () => {
    const r = run(async () => streamOf(sse(['text', { delta: 'Hei' }])));
    const err = await r.done.catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe('network');
    expect(r.seen).toEqual([{ type: 'text', delta: 'Hei' }]);
  });
  it('a non-200 answer rejects through serverError', async () => {
    const msg = 'Tämän päivän kysymykset on käytetty.';
    const err = await run(async () => new Response(JSON.stringify({ error: msg }), { status: 429 })).done.catch((e) => e);
    expect(err.message).toBe(msg);
  });
  it('a 401 signs out like the other routes', async () => {
    const f = fake();
    const err = await run(async () => new Response('{}', { status: 401 }), f).done.catch((e) => e);
    expect(err.code).toBe('session_expired');
    expect(f.signOuts).toEqual([{ scope: 'local' }]);
  });
  it('a fetch failure is network, and without a session fetch is never called', async () => {
    const err = await run(async () => { throw new TypeError('Failed to fetch'); }).done.catch((e) => e);
    expect(err.code).toBe('network');
    const fetchFn = vi.fn();
    const none = await run(fetchFn, fake({ session: null })).done.catch((e) => e);
    expect(none.code).toBe('session_expired');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  describe('timeout', () => {
    afterEach(() => { vi.useRealTimers(); });
    /** A body the test feeds by hand; like the browser's, a read rejects when the request's signal aborts. */
    function manual(init: RequestInit) {
      let ctl!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start(c) { ctl = c; } });
      init.signal!.addEventListener('abort', () => { try { ctl.error(init.signal!.reason); } catch { /* closed */ } });
      return { response: new Response(body, { status: 200 }), send: (s: string) => ctl.enqueue(new TextEncoder().encode(s)) };
    }
    it('ends a silent stream after 75 s, but not while events keep arriving', async () => {
      vi.useFakeTimers();
      expect(PAIRING_TIMEOUT_MS).toBe(75_000);
      let feed!: (s: string) => void;
      const fetchFn = async (_u: unknown, init: RequestInit) => { const m = manual(init); feed = m.send; return m.response; };
      const r = run(fetchFn);
      const box = { done: false, value: undefined as unknown };
      r.done.then(() => { box.done = true; }, (e) => { box.done = true; box.value = e; });
      await vi.advanceTimersByTimeAsync(0);
      for (let i = 0; i < 3; i++) {
        await vi.advanceTimersByTimeAsync(PAIRING_TIMEOUT_MS - 1000);
        expect(box.done).toBe(false);
        feed(sse(['text', { delta: String(i) }]));
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(r.seen).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(PAIRING_TIMEOUT_MS);
      expect(box.done).toBe(true);
      expect((box.value as AppError).code).toBe('network');
    });
  });
});
