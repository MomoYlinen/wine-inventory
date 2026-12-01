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

  /** A stand-in IntersectionObserver that records observe() calls and lets the test fire its callback. */
  function fakeObserver() {
    const spy = { observe: vi.fn(), unobserve: vi.fn(), cb: (_: Partial<IntersectionObserverEntry>[]): Promise<void> | void => {} };
    class IO {
      constructor(cb: typeof spy.cb) { spy.cb = cb; }
      observe = spy.observe; unobserve = spy.unobserve; disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', IO);
    return spy;
  }
  const more = () => h.state.set({ status: 'ready', error: '', done: false });

  it('asks for more when the end comes into view, not when it is out of view', async () => {
    const io = fakeObserver();
    h.rows.set([item()]);
    more();
    h.loadMore.mockResolvedValue(false);
    const { container } = render(Drunk);
    expect(container.querySelector('.end')).not.toBeNull();
    await io.cb([{ isIntersecting: false }]);
    expect(h.loadMore).not.toHaveBeenCalled();
    await io.cb([{ isIntersecting: true }]);
    expect(h.loadMore).toHaveBeenCalledOnce();
    h.state.set({ status: 'ready', error: '', done: true });
    await vi.waitFor(() => expect(container.querySelector('.end')).toBeNull());
  });

  it('a load that added nothing does not arm the sentinel again', async () => {
    const io = fakeObserver();
    h.rows.set([item()]);
    more();
    h.loadMore.mockResolvedValue(false);
    render(Drunk);
    expect(io.observe).toHaveBeenCalledTimes(1);
    await io.cb([{ isIntersecting: true }]);
    expect(h.loadMore).toHaveBeenCalledOnce();
    expect(io.observe).toHaveBeenCalledTimes(1);
  });

  it('a load that added rows arms it again', async () => {
    const io = fakeObserver();
    h.rows.set([item()]);
    more();
    h.loadMore.mockResolvedValue(true);
    render(Drunk);
    await io.cb([{ isIntersecting: true }]);
    expect(io.observe).toHaveBeenCalledTimes(2);
  });

  it('a changed row count arms a disarmed sentinel again', async () => {
    const io = fakeObserver();
    h.rows.set([item()]);
    more();
    h.loadMore.mockResolvedValue(false);
    render(Drunk);
    await io.cb([{ isIntersecting: true }]);
    expect(io.observe).toHaveBeenCalledTimes(1);
    h.rows.set([item(), item({ id: 'd2' })]);
    await vi.waitFor(() => expect(io.observe).toHaveBeenCalledTimes(2));
  });

  afterEach(() => vi.unstubAllGlobals());
});
