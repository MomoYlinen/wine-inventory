import { get, writable } from 'svelte/store';
import { errorText } from '../lib/errors';
import * as offlineCache from '../lib/offline';
import type { WineListItem } from '../lib/types';
import { api as realApi } from '../lib/supabase';

/** A tab screen mounted later than this after the last successful load refreshes the list. */
export const STALE_MS = 60_000;

export interface ListState {
  /** idle: nobody asked yet (or signed out); loading: first load, nothing to show; ready: a list is shown. */
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string;
}

interface Env {
  doc: EventTarget & { visibilityState: DocumentVisibilityState };
  win: EventTarget;
  now: () => number;
  online: () => boolean;
}

/**
 * The one wine list (with finished wines; screens filter it). The first load shows a spinner; later loads
 * run in the background and never blank the list. It refreshes when the app becomes visible, when the
 * connection returns, and when a tab screen mounts after STALE_MS.
 */
export function createWines(
  api: { listWines(includeFinished: boolean): Promise<WineListItem[]> },
  env: Env = {
    doc: document, win: window, now: () => Date.now(),
    online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
  },
) {
  const list = writable<WineListItem[]>([]);
  const offline = writable(false);
  const state = writable<ListState>({ status: 'idle', error: '' });
  let lastOk = 0;
  let inflight: Promise<void> | null = null;
  let generation = 0; // bumped by reset() so an answer still in flight is dropped

  function fetchList(): Promise<void> {
    if (inflight) return inflight;
    const mine = generation;
    let first = get(state).status !== 'ready';
    // Opening offline: show the saved list at once. The request may wait a long time first
    // (auth-js retries an expired token's refresh for about 25 s) and then runs as a background refresh.
    const saved = first && !env.online() ? offlineCache.read<WineListItem[]>('wines') : null;
    if (saved) {
      list.set(saved);
      offline.set(true);
      state.set({ status: 'ready', error: '' });
      first = false;
    }
    if (first) state.set({ status: 'loading', error: '' });
    inflight = (async () => {
      try {
        const rows = await api.listWines(true);
        if (mine !== generation) return;
        offlineCache.save('wines', rows);
        lastOk = env.now();
        list.set(rows);
        offline.set(false);
        state.set({ status: 'ready', error: '' });
      } catch (e) {
        if (mine !== generation) return;
        if (!first) {
          offline.set(true); // keep showing the list we have
          return;
        }
        const saved = offlineCache.read<WineListItem[]>('wines');
        if (saved) {
          list.set(saved);
          offline.set(true);
          state.set({ status: 'ready', error: '' });
        } else {
          state.set({ status: 'error', error: errorText((e as { code?: string }).code ?? 'network') });
        }
      } finally {
        if (mine === generation) inflight = null;
      }
    })();
    return inflight;
  }

  /** First load (or a retry after an error); a stale list refreshes in the background. */
  function ensureLoaded(): Promise<void> {
    const { status } = get(state);
    if (status === 'ready') {
      if (env.now() - lastOk > STALE_MS) void fetchList();
      return inflight ?? Promise.resolve();
    }
    return fetchList();
  }

  /** Background reload that keeps the current list. Does nothing until someone has asked for the list. */
  function refresh(): Promise<void> {
    return get(state).status === 'idle' ? Promise.resolve() : fetchList();
  }

  function patchStock(id: string, inStock: number): void {
    list.update((l) => l.map((w) => (w.id === id ? { ...w, inStock } : w)));
  }

  /** Signed out: forget the list and stop refreshing until it is asked for again. */
  function reset(): void {
    generation++;
    inflight = null;
    lastOk = 0;
    list.set([]);
    offline.set(false);
    state.set({ status: 'idle', error: '' });
  }

  env.doc.addEventListener('visibilitychange', () => {
    if (env.doc.visibilityState === 'visible') void refresh();
  });
  env.win.addEventListener('online', () => void refresh());

  return {
    wines: { subscribe: list.subscribe, ensureLoaded, refresh, patchStock, reset },
    offline: { subscribe: offline.subscribe },
    listState: { subscribe: state.subscribe },
  };
}

export const { wines, offline, listState } = createWines(realApi);
