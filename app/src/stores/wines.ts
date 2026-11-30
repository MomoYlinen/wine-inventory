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
  /** Runs `fn` after `ms` (a timer; replaceable in tests). */
  later?: (fn: () => void, ms: number) => void;
}

/** Coming back to the app does not reload a list that was loaded less than this ago. */
export const REVISIT_MS = 3000;

/** How long after a failed background refresh the one automatic retry runs. */
export const RETRY_MS = 5000;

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
  let queued: Promise<void> | null = null; // one more load, asked for while `inflight` was running
  let retried = false; // the one automatic retry after a network failure has been used
  let generation = 0; // bumped by reset() so an answer still in flight is dropped
  const later = env.later ?? ((fn: () => void, ms: number) => void setTimeout(fn, ms));

  /**
   * Loads the list. While a request is running, `fresh` asks for one more after it (the running one
   * may have started before the change the caller wants to see); otherwise the running one is shared.
   */
  function fetchList(fresh = false): Promise<void> {
    if (inflight) {
      if (!fresh) return inflight;
      const mine = generation;
      queued ??= inflight.then(() => {
        queued = null;
        return mine === generation && get(state).status !== 'idle' ? fetchList() : undefined;
      });
      return queued;
    }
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
        retried = false;
        state.set({ status: 'ready', error: '' });
      } catch (e) {
        if (mine !== generation) return;
        if (!first) {
          // Keep showing the list we have. Only a network failure means "no connection";
          // then try once more shortly, so a brief blip does not leave the banner up.
          if ((e as { code?: string }).code === 'network') {
            offline.set(true);
            if (!retried) {
              retried = true;
              later(() => { if (mine === generation && get(state).status === 'ready') void fetchList(); }, RETRY_MS);
            }
          }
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
    return get(state).status === 'idle' ? Promise.resolve() : fetchList(true);
  }

  /**
   * Coming back to the app: reload, unless a load is running or has just finished. Two signals arrive
   * then (the page becomes visible, and the session is confirmed), and one load serves both.
   */
  function revisit(): Promise<void> {
    if (get(state).status === 'idle') return Promise.resolve();
    if (inflight) return inflight;
    return env.now() - lastOk < REVISIT_MS ? Promise.resolve() : fetchList();
  }

  function patchStock(id: string, inStock: number): void {
    list.update((l) => l.map((w) => (w.id === id ? { ...w, inStock } : w)));
  }

  /** Signed out: forget the list and stop refreshing until it is asked for again. */
  function reset(): void {
    generation++;
    inflight = null;
    queued = null;
    retried = false;
    lastOk = 0;
    list.set([]);
    offline.set(false);
    state.set({ status: 'idle', error: '' });
  }

  env.doc.addEventListener('visibilitychange', () => {
    if (env.doc.visibilityState === 'visible') void revisit();
  });
  env.win.addEventListener('online', () => void refresh());

  return {
    wines: { subscribe: list.subscribe, ensureLoaded, refresh, revisit, patchStock, reset },
    offline: { subscribe: offline.subscribe },
    listState: { subscribe: state.subscribe },
  };
}

export const { wines, offline, listState } = createWines(realApi);
