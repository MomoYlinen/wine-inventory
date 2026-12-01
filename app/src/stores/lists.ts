import { get, writable } from 'svelte/store';
import { errorText } from '../lib/errors';
import type { DrunkItem, WishItem } from '../lib/types';
import { api as realApi } from '../lib/supabase';

/** Rows per page of the drunk list; a shorter page is the end. */
export const PAGE = 50;

export interface ViewState {
  /** idle: nobody asked yet; loading: first load, nothing to show; ready: rows are shown (maybe none). */
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string;
}
export interface DrunkState extends ViewState {
  /** The last page came back short: nothing older to load. */
  done: boolean;
}

/**
 * The wishlist and the drunk list. Same shape as the wine list: the first load shows a spinner, later loads
 * run in the background, and a failed refresh keeps the rows already shown (the offline banner is the
 * wine list's).
 */
export function createLists(api: { listWishes(): Promise<WishItem[]>; listDrunk(before?: string): Promise<DrunkItem[]> }) {
  const wishRows = writable<WishItem[]>([]);
  const wishState = writable<ViewState>({ status: 'idle', error: '' });
  const drunkRows = writable<DrunkItem[]>([]);
  const drunkState = writable<DrunkState>({ status: 'idle', error: '', done: false });
  let wishFlight: Promise<void> | null = null;
  let drunkFlight: Promise<void> | null = null;
  let moreFlight: Promise<boolean> | null = null;
  let generation = 0; // bumped by reset() so an answer still in flight is dropped

  const code = (e: unknown) => (e as { code?: string }).code ?? 'network';

  function loadWishes(): Promise<void> {
    if (wishFlight) return wishFlight;
    const mine = generation;
    const first = get(wishState).status !== 'ready';
    if (first) wishState.set({ status: 'loading', error: '' });
    wishFlight = (async () => {
      try {
        const rows = await api.listWishes();
        if (mine !== generation) return;
        wishRows.set(rows);
        wishState.set({ status: 'ready', error: '' });
      } catch (e) {
        if (mine === generation && first) wishState.set({ status: 'error', error: errorText(code(e)) });
      } finally {
        if (mine === generation) wishFlight = null;
      }
    })();
    return wishFlight;
  }

  function loadDrunk(): Promise<void> {
    if (drunkFlight) return drunkFlight;
    const mine = generation;
    const first = get(drunkState).status !== 'ready';
    if (first) drunkState.set({ status: 'loading', error: '', done: false });
    drunkFlight = (async () => {
      try {
        const head = await api.listDrunk();
        if (mine !== generation) return;
        const full = head.length >= PAGE;
        // The pages already loaded below the new first page stay (until the new one reaches into them).
        const edge = full ? Date.parse(head[head.length - 1].drunkAt) : Infinity;
        const tail = full ? get(drunkRows).filter((r) => Date.parse(r.drunkAt) < edge) : [];
        drunkRows.set([...head, ...tail]);
        drunkState.update((s) => ({ status: 'ready', error: '', done: first ? !full : tail.length ? s.done : !full }));
      } catch (e) {
        if (mine === generation && first) drunkState.set({ status: 'error', error: errorText(code(e)), done: false });
      } finally {
        if (mine === generation) drunkFlight = null;
      }
    })();
    return drunkFlight;
  }

  /**
   * Older rows, from the last one shown. Resolves true only when rows were added; does nothing (false) before
   * the first load, while one runs, or at the end, and a failed request is false too.
   */
  function loadMore(): Promise<boolean> {
    const s = get(drunkState);
    const rows = get(drunkRows);
    if (moreFlight) return moreFlight;
    if (s.status !== 'ready' || s.done || drunkFlight || !rows.length) return Promise.resolve(false);
    const mine = generation;
    moreFlight = (async () => {
      try {
        const next = await api.listDrunk(rows[rows.length - 1].drunkAt);
        if (mine !== generation) return false;
        const seen = new Set(get(drunkRows).map((r) => `${r.kind}:${r.id}`));
        const fresh = next.filter((r) => !seen.has(`${r.kind}:${r.id}`));
        drunkRows.update((l) => [...l, ...fresh]);
        drunkState.update((st) => ({ ...st, done: next.length < PAGE }));
        return fresh.length > 0;
      } catch {
        return false; // keep the rows; the next time the end comes into view it tries again
      } finally {
        if (mine === generation) moreFlight = null;
      }
    })();
    return moreFlight;
  }

  const ensure = (state: { subscribe: typeof wishState.subscribe }, load: () => Promise<void>) => (): Promise<void> => {
    // A list already shown refreshes in the background; nothing to wait for.
    const ready = get(state).status === 'ready';
    const p = load();
    return ready ? Promise.resolve() : p;
  };
  const refreshIf = (state: { subscribe: typeof wishState.subscribe }, load: () => Promise<void>) => (): Promise<void> =>
    get(state).status === 'idle' ? Promise.resolve() : load();

  function reset(): void {
    generation++;
    wishFlight = drunkFlight = moreFlight = null;
    wishRows.set([]);
    wishState.set({ status: 'idle', error: '' });
    drunkRows.set([]);
    drunkState.set({ status: 'idle', error: '', done: false });
  }

  return {
    wishes: { subscribe: wishRows.subscribe, ensureLoaded: ensure(wishState, loadWishes), refresh: refreshIf(wishState, loadWishes), reset },
    drunk: { subscribe: drunkRows.subscribe, ensureLoaded: ensure(drunkState, loadDrunk), refresh: refreshIf(drunkState, loadDrunk), loadMore, reset },
    wishState: { subscribe: wishState.subscribe },
    drunkState: { subscribe: drunkState.subscribe },
  };
}

export const { wishes, drunk, wishState, drunkState } = createLists(realApi);
