import { writable } from 'svelte/store';

export type Tab = 'today' | 'cellar';
export interface NavState { tab: Tab; wineId: string | null; from: Tab; add: boolean }

const tabHash = (t: Tab) => (t === 'cellar' ? '#/kellari' : '#/');

/** Reads the hash into a state. `prev` decides which tab a wine or the add modal sits over. */
function parse(hash: string, prev: NavState, coldWineTab?: Tab): NavState {
  const wine = /^#\/viini\/([^/]+)$/.exec(hash);
  if (wine) {
    const from = prev.wineId ? prev.from : (coldWineTab ?? prev.tab);
    return { tab: from, wineId: decodeURIComponent(wine[1]), from, add: false };
  }
  if (hash === '#/lisaa') return { tab: prev.tab, wineId: null, from: prev.tab, add: true };
  const tab: Tab = hash === '#/kellari' ? 'cellar' : 'today';
  return { tab, wineId: null, from: tab, add: false };
}

export function createNav(win: Window = window) {
  const hash = () => win.location.hash;
  const initial: NavState = { tab: 'today', wineId: null, from: 'today', add: false };
  // A wine link opened cold sits over the cellar; anything else starts on Tänään.
  const state = writable<NavState>(parse(hash(), initial, 'cellar'));
  let current = initial;
  state.subscribe((s) => (current = s));
  let pushed = 0; // entries this session added on top of the first one, so back() can pop them

  win.addEventListener('hashchange', () => {
    const next = parse(hash(), current);
    if (pushed > 0 && !next.wineId && !next.add) pushed = 0;
    state.set(next);
  });

  function go(h: string, next: NavState, push: boolean): void {
    if (push) pushed++;
    win.location.hash = h;
    state.set(next);
  }

  // One-shot: "Onko meillä?" asks the cellar to focus its search field; the cellar clears it by reading it.
  let focusSearch = false;
  function consumeFocusSearch(): boolean {
    const asked = focusSearch;
    focusSearch = false;
    return asked;
  }

  function goTab(tab: Tab, opts: { focusSearch?: boolean } = {}): void {
    focusSearch = tab === 'cellar' && opts.focusSearch === true;
    go(tabHash(tab), { tab, wineId: null, from: tab, add: false }, false);
  }
  function openWine(id: string): void {
    go(`#/viini/${encodeURIComponent(id)}`, { tab: current.tab, wineId: id, from: current.tab, add: false }, true);
  }
  function openAdd(): void {
    go('#/lisaa', { ...current, add: true }, true);
  }
  function leave(to: NavState): void {
    if (pushed > 0) {
      pushed--;
      state.set(to);
      win.history.back();
    } else {
      go(tabHash(to.tab), to, false);
    }
  }
  function back(): void {
    leave({ tab: current.from, wineId: null, from: current.from, add: false });
  }
  function closeAdd(): void {
    leave({ tab: current.tab, wineId: null, from: current.tab, add: false });
  }

  return { nav: { subscribe: state.subscribe }, goTab, consumeFocusSearch, openWine, back, openAdd, closeAdd };
}

export const { nav, goTab, consumeFocusSearch, openWine, back, openAdd, closeAdd } = createNav();
