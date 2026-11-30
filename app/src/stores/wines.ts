import { writable } from 'svelte/store';
import * as offlineCache from '../lib/offline';
import type { WineListItem } from '../lib/types';
import { api as realApi } from '../lib/supabase';

export function createWines(api: { listWines(includeFinished: boolean): Promise<WineListItem[]> }) {
  const list = writable<WineListItem[]>([]);
  const offline = writable(false);

  /** Loads the list. When the request fails, serves the last saved list and sets `offline`; with nothing saved, rethrows. */
  async function load(includeFinished: boolean): Promise<WineListItem[]> {
    try {
      const rows = await api.listWines(includeFinished);
      offlineCache.save('wines', rows);
      offline.set(false);
      list.set(rows);
      return rows;
    } catch (e) {
      const saved = offlineCache.read<WineListItem[]>('wines');
      if (!saved) throw e;
      const rows = includeFinished ? saved : saved.filter((w) => w.inStock > 0);
      offline.set(true);
      list.set(rows);
      return rows;
    }
  }

  function patchStock(id: string, inStock: number): void {
    list.update((l) => l.map((w) => (w.id === id ? { ...w, inStock } : w)));
  }

  function remove(id: string): void {
    list.update((l) => l.filter((w) => w.id !== id));
  }

  return { wines: { subscribe: list.subscribe, load, patchStock, remove }, offline: { subscribe: offline.subscribe } };
}

export const { wines, offline } = createWines(realApi);
