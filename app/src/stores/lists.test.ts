import { get } from 'svelte/store';
import { describe, expect, it, vi } from 'vitest';
import type { DrunkItem, WishItem } from '../lib/types';
import { createLists, PAGE } from './lists';

const wish = (n: number): WishItem => ({
  wishId: `w${n}`, wineId: `wine${n}`, producer: 'P', name: `N${n}`, vintage: null, type: 'red', region: null,
  photoUrl: null, photoKind: null, price: null, note: null, addedBy: 'Momo', createdAt: '2026-12-01T10:00:00Z', inStock: 0,
});
const drunk = (n: number): DrunkItem => ({
  kind: 'cellar', id: `d${n}`, wineId: `wine${n}`, producer: 'P', name: `N${n}`, vintage: 2020, type: 'red',
  photoUrl: null, photoKind: null, drunkAt: new Date(Date.UTC(2026, 11, 1) - n * 60_000).toISOString(), by: 'Momo', rating: null, mine: true,
});
const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => drunk(from + i));
const netErr = () => Object.assign(new Error('x'), { code: 'network' });

function setup(over: Partial<{ listWishes: () => Promise<WishItem[]>; listDrunk: (b?: string) => Promise<DrunkItem[]> }> = {}) {
  const api = { listWishes: vi.fn(async () => [wish(1)]), listDrunk: vi.fn(async (_b?: string) => page(0, 3)), ...over };
  return { api, ...createLists(api) };
}

describe('lists', () => {
  it('stays idle until asked; the first load goes loading then ready', async () => {
    const { api, wishes, wishState } = setup();
    expect(get(wishState).status).toBe('idle');
    await wishes.refresh();
    expect(api.listWishes).not.toHaveBeenCalled(); // refresh does nothing before the first ask
    const p = wishes.ensureLoaded();
    expect(get(wishState).status).toBe('loading');
    await p;
    expect(get(wishState).status).toBe('ready');
    expect(get(wishes)).toEqual([wish(1)]);
  });

  it('a failed first load is an error with a retry; a later ensureLoaded retries', async () => {
    const listWishes = vi.fn().mockRejectedValueOnce(netErr()).mockResolvedValue([wish(1)]);
    const { wishes, wishState } = setup({ listWishes });
    await wishes.ensureLoaded();
    expect(get(wishState).status).toBe('error');
    expect(get(wishState).error).not.toBe('');
    await wishes.ensureLoaded();
    expect(get(wishState).status).toBe('ready');
  });

  it('keeps the last rows when a refresh fails offline', async () => {
    const listWishes = vi.fn().mockResolvedValueOnce([wish(1)]).mockRejectedValueOnce(netErr());
    const { wishes, wishState } = setup({ listWishes });
    await wishes.ensureLoaded();
    await wishes.refresh();
    expect(get(wishes)).toEqual([wish(1)]);
    expect(get(wishState).status).toBe('ready');
  });

  it('a refresh replaces the wish rows', async () => {
    const listWishes = vi.fn().mockResolvedValueOnce([wish(1)]).mockResolvedValueOnce([wish(2), wish(1)]);
    const { wishes } = setup({ listWishes });
    await wishes.ensureLoaded();
    await wishes.refresh();
    expect(get(wishes).map((w) => w.wishId)).toEqual(['w2', 'w1']);
  });

  it('loadMore asks for the page before the last row and appends it', async () => {
    const listDrunk = vi.fn(async (b?: string) => (b ? page(PAGE, 7) : page(0, PAGE)));
    const { drunk: store } = setup({ listDrunk });
    await store.ensureLoaded();
    expect(await store.loadMore()).toBe(true);
    expect(listDrunk).toHaveBeenLastCalledWith(drunk(PAGE - 1).drunkAt);
    expect(get(store)).toHaveLength(PAGE + 7);
  });

  it('stops asking once a page comes back short', async () => {
    const listDrunk = vi.fn(async (b?: string) => (b ? page(PAGE, 7) : page(0, PAGE)));
    const { drunk: store, drunkState } = setup({ listDrunk });
    await store.ensureLoaded();
    await store.loadMore();
    expect(get(drunkState).done).toBe(true);
    await store.loadMore();
    expect(listDrunk).toHaveBeenCalledTimes(2);
  });

  it('a short first page is already the end', async () => {
    const { api, drunk: store, drunkState } = setup();
    await store.ensureLoaded();
    expect(get(drunkState).done).toBe(true);
    await store.loadMore();
    expect(api.listDrunk).toHaveBeenCalledTimes(1);
  });

  it('a refresh keeps the pages already loaded below the first one', async () => {
    const listDrunk = vi.fn(async (b?: string) => (b ? page(PAGE, 5) : page(0, PAGE)));
    const { drunk: store } = setup({ listDrunk });
    await store.ensureLoaded();
    await store.loadMore();
    await store.refresh();
    expect(get(store)).toHaveLength(PAGE + 5);
    expect(new Set(get(store).map((d) => d.id)).size).toBe(PAGE + 5);
  });

  it('a failed loadMore keeps the rows and lets the next try go', async () => {
    const listDrunk = vi.fn().mockResolvedValueOnce(page(0, PAGE)).mockRejectedValueOnce(netErr()).mockResolvedValueOnce(page(PAGE, 2));
    const { drunk: store } = setup({ listDrunk });
    await store.ensureLoaded();
    expect(await store.loadMore()).toBe(false);
    expect(get(store)).toHaveLength(PAGE);
    expect(await store.loadMore()).toBe(true);
    expect(get(store)).toHaveLength(PAGE + 2);
  });

  it('reset forgets the rows', async () => {
    const { wishes, wishState } = setup();
    await wishes.ensureLoaded();
    wishes.reset();
    expect(get(wishes)).toEqual([]);
    expect(get(wishState).status).toBe('idle');
  });
});
