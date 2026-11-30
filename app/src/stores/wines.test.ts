import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('../lib/supabase', () => ({ api: {} })); // the real client is never built in tests

import { createWines, STALE_MS } from './wines';
import { AppError } from '../lib/errors';
import * as offlineCache from '../lib/offline';
import type { WineListItem } from '../lib/types';

const w = (id: string, inStock: number): WineListItem => ({
  id, producer: 'P', name: id, vintage: null, type: 'red', country: null, region: null, appellation: null,
  inStock, specsVerified: false, photoPath: null, photoUrl: null, photoKind: null, lastPurchaseAt: null,
});

/** A store with its own document/window stand-ins and clock. */
function setup(listWines: (includeFinished: boolean) => Promise<WineListItem[]>, opts: { online?: () => boolean } = {}) {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' as DocumentVisibilityState });
  const win = new EventTarget();
  let now = 1_000_000;
  const api = { listWines: vi.fn(listWines) };
  const store = createWines(api, { doc, win, now: () => now, online: opts.online ?? (() => true) });
  return { ...store, api, doc, win, tick: (ms: number) => { now += ms; } };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => localStorage.clear());

describe('wines store', () => {
  it('ensureLoaded loads with finished wines, publishes, saves for offline use and is ready', async () => {
    const rows = [w('a', 2), w('b', 0)];
    const s = setup(async () => rows);
    expect(get(s.listState).status).toBe('idle');
    const p = s.wines.ensureLoaded();
    expect(get(s.listState).status).toBe('loading');
    await p;
    expect(s.api.listWines).toHaveBeenCalledWith(true);
    expect(get(s.wines)).toEqual(rows);
    expect(get(s.offline)).toBe(false);
    expect(get(s.listState).status).toBe('ready');
    expect(offlineCache.read('wines')).toEqual(rows);
  });

  it('falls back to the saved list with offline true when the first load fails', async () => {
    const rows = [w('a', 2), w('b', 0)];
    await setup(async () => rows).wines.ensureLoaded();
    const down = setup(async () => { throw new AppError('network'); });
    await down.wines.ensureLoaded();
    expect(get(down.wines)).toEqual(rows);
    expect(get(down.offline)).toBe(true);
    expect(get(down.listState).status).toBe('ready');
  });

  it('opening offline shows the saved list at once, while the request still waits (e.g. on a token refresh)', async () => {
    const rows = [w('a', 2)];
    await setup(async () => rows).wines.ensureLoaded();
    let release!: (v: WineListItem[]) => void;
    let online = false;
    const s = setup(() => new Promise((r) => { release = r; }), { online: () => online });
    const p = s.wines.ensureLoaded();
    expect(get(s.listState).status).toBe('ready');
    expect(get(s.wines)).toEqual(rows);
    expect(get(s.offline)).toBe(true);
    online = true;
    release([w('a', 1)]);
    await p;
    expect(get(s.offline)).toBe(false);
    expect(get(s.wines)[0].inStock).toBe(1);
  });

  it('is in error with the Finnish text when the first load fails and nothing is saved', async () => {
    const s = setup(async () => { throw new AppError('network'); });
    await s.wines.ensureLoaded();
    expect(get(s.listState)).toEqual({ status: 'error', error: 'Yhteys katkesi. Yritä uudelleen.' });
    s.api.listWines.mockResolvedValueOnce([w('a', 1)]);
    await s.wines.ensureLoaded(); // the retry
    expect(get(s.listState).status).toBe('ready');
  });

  it('a mount within 60 s does not reload; an older one refreshes in the background', async () => {
    const s = setup(async () => [w('a', 1)]);
    await s.wines.ensureLoaded();
    s.tick(STALE_MS - 1);
    await s.wines.ensureLoaded();
    expect(s.api.listWines).toHaveBeenCalledTimes(1);
    s.tick(2);
    s.api.listWines.mockResolvedValueOnce([w('a', 1), w('b', 3)]);
    await s.wines.ensureLoaded();
    await flush();
    expect(s.api.listWines).toHaveBeenCalledTimes(2);
    expect(get(s.listState).status).toBe('ready'); // never back to loading
    expect(get(s.wines).map((x) => x.id)).toEqual(['a', 'b']);
    expect(STALE_MS).toBe(60_000);
  });

  it('refreshes when the app becomes visible and when the connection returns', async () => {
    const s = setup(async () => [w('a', 1)]);
    await s.wines.ensureLoaded();
    s.doc.visibilityState = 'hidden';
    s.doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(s.api.listWines).toHaveBeenCalledTimes(1);
    s.doc.visibilityState = 'visible';
    s.doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(s.api.listWines).toHaveBeenCalledTimes(2);
    s.win.dispatchEvent(new Event('online'));
    await flush();
    expect(s.api.listWines).toHaveBeenCalledTimes(3);
  });

  it('does not load on events before anything asked for the list (signed out)', async () => {
    const s = setup(async () => [w('a', 1)]);
    s.doc.dispatchEvent(new Event('visibilitychange'));
    s.win.dispatchEvent(new Event('online'));
    await flush();
    expect(s.api.listWines).not.toHaveBeenCalled();
  });

  it('offline flips back to false after a successful refresh', async () => {
    await setup(async () => [w('a', 1)]).wines.ensureLoaded(); // something saved
    let fail = true;
    const s = setup(async () => { if (fail) throw new AppError('network'); return [w('a', 2)]; });
    await s.wines.ensureLoaded();
    expect(get(s.offline)).toBe(true);
    fail = false;
    s.win.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(get(s.offline)).toBe(false));
    expect(get(s.wines)[0].inStock).toBe(2);
  });

  it('a failed background refresh keeps the list and never blanks it', async () => {
    let fail = false;
    const s = setup(async () => { if (fail) throw new AppError('network'); return [w('a', 2), w('b', 1)]; });
    await s.wines.ensureLoaded();
    fail = true;
    await s.wines.refresh();
    expect(get(s.wines).map((x) => x.id)).toEqual(['a', 'b']);
    expect(get(s.listState).status).toBe('ready');
    expect(get(s.offline)).toBe(true);
  });

  it('runs one request at a time', async () => {
    let release!: (v: WineListItem[]) => void;
    const s = setup(() => new Promise((r) => { release = r; }));
    const a = s.wines.ensureLoaded();
    const b = s.wines.refresh();
    release([w('a', 1)]);
    await Promise.all([a, b]);
    expect(s.api.listWines).toHaveBeenCalledTimes(1);
  });

  it('patchStock changes one wine', async () => {
    const s = setup(async () => [w('a', 2), w('b', 1)]);
    await s.wines.ensureLoaded();
    s.wines.patchStock('a', 1);
    expect(get(s.wines).map((x) => x.inStock)).toEqual([1, 1]);
  });

  it('reset empties the list, clears offline and drops an answer still in flight', async () => {
    let release!: (v: WineListItem[]) => void;
    const s = setup(async () => [w('a', 1)]);
    await s.wines.ensureLoaded();
    s.api.listWines.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    const p = s.wines.refresh();
    s.wines.reset();
    release([w('x', 9)]);
    await p;
    expect(get(s.wines)).toEqual([]);
    expect(get(s.offline)).toBe(false);
    expect(get(s.listState).status).toBe('idle');
  });
});
