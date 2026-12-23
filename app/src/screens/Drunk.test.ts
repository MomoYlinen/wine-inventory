import { fireEvent, render, screen, within } from '@testing-library/svelte';
import type { Writable } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrunkItem } from '../lib/types';

const h = vi.hoisted(() => ({
  rows: null as unknown as Writable<DrunkItem[]>,
  state: null as unknown as Writable<{ status: string; error: string; done: boolean }>,
  ensureLoaded: vi.fn(),
  loadMore: vi.fn(),
  openWine: vi.fn(),
}));
vi.mock('../stores/lists', async () => {
  const { writable } = await import('svelte/store');
  h.rows = writable<DrunkItem[]>([]);
  h.state = writable({ status: 'ready', error: '', done: true });
  return { drunk: { subscribe: h.rows.subscribe, ensureLoaded: h.ensureLoaded, loadMore: h.loadMore }, drunkState: h.state };
});
vi.mock('../stores/nav', () => ({ openWine: h.openWine }));

import Drunk from './Drunk.svelte';

const item = (over: Partial<DrunkItem> = {}): DrunkItem => ({
  kind: 'cellar', id: 'd1', wineId: 'wine1', producer: 'Pol Roger', name: 'Brut', vintage: 2018, type: 'spark',
  photoUrl: null, photoKind: null, drunkAt: '2026-12-01T18:00:00Z', by: 'Momo', rating: 5, mine: true, ...over,
});

describe('Drunk', () => {
  beforeEach(() => {
    h.ensureLoaded.mockReset();
    h.loadMore.mockReset();
    h.openWine.mockReset();
    h.state.set({ status: 'ready', error: '', done: true });
    h.rows.set([]);
  });

  it('groups rows under capitalised Finnish month headers', () => {
    h.rows.set([
      item({ id: 'a' }),
      item({ id: 'b', drunkAt: '2026-12-01T10:00:00Z' }),
      item({ id: 'c', kind: 'elsewhere', drunkAt: '2026-11-20T10:00:00Z' }),
    ]);
    render(Drunk);
    expect(screen.getAllByRole('heading', { level: 2 }).map((e) => e.textContent)).toEqual(['Joulukuu 2026', 'Marraskuu 2026']);
  });

  it('a row: title with vintage, short date and member, stars and the Kellarista tag', () => {
    h.rows.set([item()]);
    render(Drunk);
    expect(screen.getByText('Pol Roger Brut 2018')).toBeTruthy();
    expect(screen.getByText('1.12. · Momo')).toBeTruthy();
    expect(screen.getByRole('img', { name: '5 tähteä' }).textContent).toBe('★★★★★');
    expect(screen.getByText('Kellarista')).toBeTruthy();
  });

  it('reads one star out as "1 tähti", not "1 tähteä"', () => {
    h.rows.set([item({ rating: 1 })]);
    render(Drunk);
    expect(screen.getByRole('img', { name: '1 tähti' }).textContent).toBe('★');
  });

  it('no rating says Ei arviota; a tasting is tagged Muualla', () => {
    h.rows.set([item({ kind: 'elsewhere', rating: null })]);
    render(Drunk);
    expect(screen.getByText('Ei arviota')).toBeTruthy();
    expect(screen.queryByRole('img', { name: /tähteä/ })).toBeNull();
    expect(screen.getByText('Muualla')).toBeTruthy();
    expect(screen.queryByText('Kellarista')).toBeNull();
  });

  it('shows the empty text', () => {
    render(Drunk);
    expect(screen.getByText('Ei vielä juotuja viinejä.')).toBeTruthy();
  });

  it('opens the wine on tap', async () => {
    h.rows.set([item()]);
    render(Drunk);
    await fireEvent.click(within(screen.getByRole('button', { name: /Pol Roger/ })).getByText('Pol Roger Brut 2018'));
    expect(h.openWine).toHaveBeenCalledWith('wine1');
  });

  /** Stand-in IntersectionObserver instances; `live` is true from observe() until disconnect(). */
  type Fake = { cb: (e: Partial<IntersectionObserverEntry>[]) => void; live: boolean; observed: number };
  function fakeObservers() {
    const all: Fake[] = [];
    class IO {
      f: Fake;
      constructor(cb: Fake['cb']) { this.f = { cb, live: false, observed: 0 }; all.push(this.f); }
      observe() { this.f.live = true; this.f.observed++; }
      unobserve() {}
      disconnect() { this.f.live = false; }
    }
    vi.stubGlobal('IntersectionObserver', IO);
    return { all, live: () => all.filter((f) => f.live), last: () => all[all.length - 1] };
  }
  const more = () => h.state.set({ status: 'ready', error: '', done: false });
  const see = (f: Fake) => f.cb([{ isIntersecting: true }]);

  it('asks for more when the end comes into view, not when it is out of view', async () => {
    const io = fakeObservers();
    h.rows.set([item()]);
    more();
    h.loadMore.mockResolvedValue(false);
    const { container } = render(Drunk);
    expect(container.querySelector('.end')).not.toBeNull();
    io.last().cb([{ isIntersecting: false }]);
    expect(h.loadMore).not.toHaveBeenCalled();
    see(io.last());
    expect(h.loadMore).toHaveBeenCalledOnce();
    h.state.set({ status: 'ready', error: '', done: true });
    await vi.waitFor(() => expect(container.querySelector('.end')).toBeNull());
    expect(io.live()).toHaveLength(0);
  });

  it('a load that added nothing changes nothing: no new observer, no loop', async () => {
    const io = fakeObservers();
    h.rows.set([item()]);
    more();
    h.loadMore.mockResolvedValue(false);
    render(Drunk);
    see(io.last());
    await Promise.resolve();
    await Promise.resolve();
    expect(h.loadMore).toHaveBeenCalledOnce();
    expect(io.all).toHaveLength(1);
    expect(io.live()).toHaveLength(1);
  });

  it('ignores intersections while its load is in flight', async () => {
    const io = fakeObservers();
    h.rows.set([item()]);
    more();
    let finish!: (v: boolean) => void;
    h.loadMore.mockReturnValue(new Promise<boolean>((r) => (finish = r)));
    render(Drunk);
    see(io.last());
    see(io.last());
    expect(h.loadMore).toHaveBeenCalledOnce();
    finish(false);
  });

  it('appended rows replace the observer: the old one is disconnected, exactly one stays live', async () => {
    const io = fakeObservers();
    h.rows.set([item()]);
    more();
    h.loadMore.mockImplementation(async () => { h.rows.set([item(), item({ id: 'd2' })]); return true; });
    render(Drunk);
    const old = io.last();
    see(old);
    await vi.waitFor(() => expect(io.all).toHaveLength(2));
    await Promise.resolve();
    expect(old.live).toBe(false);
    expect(io.live()).toEqual([io.last()]);
    expect(io.last().observed).toBe(1);
  });

  it('after unmount no observer is live, and a late-resolving load does nothing more', async () => {
    const io = fakeObservers();
    h.rows.set([item()]);
    more();
    let finish!: (v: boolean) => void;
    h.loadMore.mockReturnValue(new Promise<boolean>((r) => (finish = r)));
    const { unmount } = render(Drunk);
    const first = io.last();
    see(first);
    unmount();
    expect(io.live()).toHaveLength(0);
    finish(true);
    await Promise.resolve();
    await Promise.resolve();
    see(first); // a late entry from the dead observer
    expect(h.loadMore).toHaveBeenCalledOnce();
    expect(io.all).toHaveLength(1);
    expect(io.live()).toHaveLength(0);
  });

  afterEach(() => vi.unstubAllGlobals());
});
