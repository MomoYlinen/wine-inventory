import { writable } from 'svelte/store';

export type Tab = 'today' | 'cellar';
/** `chat`: the Viiniapuri chat is open over Tänään (a wine opened from it sits over the chat). */
export type CellarView = 'cellar' | 'wish' | 'drunk';
/** `view` is meaningful on the cellar tab; it keeps the last one used, so the tab bar returns to it. */
export interface NavState {
  tab: Tab; wineId: string | null; from: Tab; view: CellarView; add: boolean; chat: boolean;
  /** The add modal is open in buy mode for this wine ("Ostettu"); the wine page stays under it. */
  buyWineId?: string;
  /** The wine's title when the page that opened the buy flow already knows it. */
  buyTitle?: string;
}

const VIEW_HASH: Record<CellarView, string> = { cellar: '#/kellari', wish: '#/kellari/toiveet', drunk: '#/kellari/juodut' };
const tabHash = (t: Tab, view: CellarView = 'cellar') => (t === 'cellar' ? VIEW_HASH[view] : '#/');
const CHAT_HASH = '#/apuri';
const today: NavState = { tab: 'today', wineId: null, from: 'today', view: 'cellar', add: false, chat: false };

/** Reads the hash into a state. `prev` decides which tab a wine or the add modal sits over. */
function parse(hash: string, prev: NavState, coldWineTab?: Tab): NavState {
  const wine = /^#\/viini\/([^/]+)$/.exec(hash);
  if (wine) {
    const from = prev.wineId ? prev.from : (coldWineTab ?? prev.tab);
    return { tab: from, wineId: decodeURIComponent(wine[1]), from, view: prev.view, add: false, chat: prev.chat };
  }
  const buy = /^#\/osta\/([^/]+)$/.exec(hash);
  if (buy) {
    const id = decodeURIComponent(buy[1]);
    const from = prev.wineId ? prev.from : (coldWineTab ?? prev.tab);
    // The wine sits under the modal, so closing it lands on the wine page.
    return { tab: from, wineId: id, from, view: prev.view, add: true, chat: prev.chat, buyWineId: id, ...(prev.buyWineId === id && prev.buyTitle ? { buyTitle: prev.buyTitle } : {}) };
  }
  if (hash === '#/lisaa') return { tab: prev.tab, wineId: null, from: prev.tab, view: prev.view, add: true, chat: false };
  if (hash === CHAT_HASH) return { ...today, view: prev.view, chat: true };
  const view = (Object.keys(VIEW_HASH) as CellarView[]).find((v) => VIEW_HASH[v] === hash);
  const tab: Tab = view ? 'cellar' : 'today';
  return { tab, wineId: null, from: tab, view: view ?? prev.view, add: false, chat: false };
}

export function createNav(win: Window = window) {
  const hash = () => win.location.hash;
  const initial: NavState = today;
  // A wine link opened cold sits over the cellar; anything else starts on Tänään (the chat over it).
  const state = writable<NavState>(parse(hash(), initial, 'cellar'));
  let current = initial;
  state.subscribe((s) => (current = s));
  let pushed = 0; // entries this session added on top of the first one, so back() can pop them

  win.addEventListener('hashchange', () => {
    const next = parse(hash(), current);
    if (pushed > 0 && !next.wineId && !next.add && !next.chat) pushed = 0;
    // The browser's back button took a wine off the chat: its entry is gone. (In-app back() has already
    // closed the wine in the state before history.back(), so this does not count it twice.)
    else if (pushed > 0 && current.wineId && !next.wineId && next.chat) pushed--;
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
    // The search lives on the cellar view itself; the tab otherwise returns to the view last used.
    const view = tab === 'cellar' && opts.focusSearch ? 'cellar' : current.view;
    go(tabHash(tab, view), { tab, wineId: null, from: tab, view, add: false, chat: false }, false);
  }
  function goView(view: CellarView): void {
    go(tabHash('cellar', view), { tab: 'cellar', wineId: null, from: 'cellar', view, add: false, chat: false }, false);
  }
  /** A wine opened from the chat keeps `chat`, so closing it returns to the conversation. */
  function openWine(id: string): void {
    go(`#/viini/${encodeURIComponent(id)}`, { tab: current.tab, wineId: id, from: current.tab, view: current.view, add: false, chat: current.chat }, true);
  }
  function openChat(): void {
    go(CHAT_HASH, { ...today, view: current.view, chat: true }, true);
  }
  function openAdd(): void {
    go('#/lisaa', { ...current, add: true }, true);
  }
  /** The add flow for a wine already on record: straight to its quantity step. The wine page stays under it. */
  function openBuy(wineId: string, wineTitle?: string): void {
    const next: NavState = { ...current, wineId, from: current.wineId ? current.from : current.tab, add: true, buyWineId: wineId };
    if (wineTitle) next.buyTitle = wineTitle;
    go(`#/osta/${encodeURIComponent(wineId)}`, next, true);
  }
  function leave(to: NavState): void {
    if (pushed > 0) {
      pushed--;
      state.set(to);
      win.history.back();
    } else {
      go(to.wineId ? `#/viini/${encodeURIComponent(to.wineId)}` : to.chat ? CHAT_HASH : tabHash(to.tab, to.view), to, false);
    }
  }
  /** From a wine: to the chat if it was opened from there, else to its tab. From the chat: to Tänään. */
  function back(): void {
    leave({ tab: current.from, wineId: null, from: current.from, view: current.view, add: false, chat: !!current.wineId && current.chat });
  }
  function closeAdd(): void {
    // Closed from buy mode: back to the wine page it was opened from.
    if (current.buyWineId) {
      leave({ tab: current.tab, wineId: current.buyWineId, from: current.from, view: current.view, add: false, chat: current.chat });
      return;
    }
    leave({ tab: current.tab, wineId: null, from: current.tab, view: current.view, add: false, chat: current.chat });
  }

  return { nav: { subscribe: state.subscribe }, goTab, goView, consumeFocusSearch, openWine, openChat, back, openAdd, openBuy, closeAdd };
}

export const { nav, goTab, goView, consumeFocusSearch, openWine, openChat, back, openAdd, openBuy, closeAdd } = createNav();
