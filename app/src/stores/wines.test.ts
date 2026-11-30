import { afterEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('../lib/supabase', () => ({ api: {} })); // the real client is never built in tests

import { createWines } from './wines';
import * as offlineCache from '../lib/offline';
import type { WineListItem } from '../lib/types';

const w = (id: string, inStock: number): WineListItem => ({
  id, producer: 'P', name: id, vintage: null, type: 'red', country: null, region: null, appellation: null,
  inStock, specsVerified: false, photoPath: null, photoUrl: null, lastPurchaseAt: null,
});

afterEach(() => localStorage.clear());

describe('wines store', () => {
  it('loads, publishes and saves the list for offline use', async () => {
    const rows = [w('a', 2), w('b', 0)];
    const { wines, offline } = createWines({ listWines: vi.fn(async () => rows) });
    expect(await wines.load(true)).toEqual(rows);
    expect(get(wines)).toEqual(rows);
    expect(get(offline)).toBe(false);
    expect(offlineCache.read('wines')).toEqual(rows);
  });
  it('falls back to the saved list with offline true when the request fails', async () => {
    const rows = [w('a', 2), w('b', 0)];
    const ok = createWines({ listWines: async () => rows });
    await ok.wines.load(true);
    const down = createWines({ listWines: async () => { throw new Error('network'); } });
    expect(await down.wines.load(true)).toEqual(rows);
    expect(get(down.wines)).toEqual(rows);
    expect(get(down.offline)).toBe(true);
    expect(await down.wines.load(false)).toEqual([w('a', 2)]); // finished wines stay hidden
  });
  it('rethrows when it fails and nothing is saved', async () => {
    const { wines } = createWines({ listWines: async () => { throw new Error('network'); } });
    await expect(wines.load(false)).rejects.toThrow('network');
  });
  it('a later successful load clears offline', async () => {
    let fail = false;
    const { wines, offline } = createWines({ listWines: async () => { if (fail) throw new Error('x'); return [w('a', 1)]; } });
    await wines.load(false);
    fail = true; await wines.load(false);
    expect(get(offline)).toBe(true);
    fail = false; await wines.load(false);
    expect(get(offline)).toBe(false);
  });
  it('patchStock and remove change the list', async () => {
    const { wines } = createWines({ listWines: async () => [w('a', 2), w('b', 1)] });
    await wines.load(false);
    wines.patchStock('a', 1);
    expect(get(wines).map((x) => x.inStock)).toEqual([1, 1]);
    wines.remove('a');
    expect(get(wines).map((x) => x.id)).toEqual(['b']);
  });
});
