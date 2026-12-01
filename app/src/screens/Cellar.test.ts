import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Writable } from 'svelte/store';
import type { WineListItem } from '../lib/types';
import { AppError } from '../lib/errors';
import { demo, empty, huge, one, worst } from '../fixtures';

const h = vi.hoisted(() => ({
  list: null as unknown as Writable<WineListItem[]>,
  state: null as unknown as Writable<{ status: string; error: string }>,
  ensureLoaded: vi.fn(),
  openWine: vi.fn(),
  openAdd: vi.fn(),
  goTab: vi.fn(),
  consumeFocusSearch: vi.fn(() => false),
  goView: vi.fn(),
  view: null as unknown as Writable<{ view: string }>,
}));
vi.mock('../stores/wines', async () => {
  const { writable } = await import('svelte/store');
  h.list = writable<WineListItem[]>([]);
  h.state = writable({ status: 'ready', error: '' });
  return { wines: { subscribe: h.list.subscribe, ensureLoaded: h.ensureLoaded }, offline: writable(false), listState: h.state };
});
vi.mock('../stores/lists', async () => {
  const { writable } = await import('svelte/store');
  const list = (extra = {}) => ({ ...writable([]), ensureLoaded: vi.fn(), refresh: vi.fn(), ...extra });
  return {
    wishes: list(), drunk: list({ loadMore: vi.fn() }),
    wishState: writable({ status: 'ready', error: '' }), drunkState: writable({ status: 'ready', error: '', done: true }),
  };
});
vi.mock('../stores/session', async () => {
  const { writable } = await import('svelte/store');
  return { session: writable({ status: 'ready', member: { id: '1', name: 'Momo' } }), signOut: vi.fn() };
});
vi.mock('../stores/nav', async () => {
  const { writable } = await import('svelte/store');
  h.view = writable({ view: 'cellar' });
  return { openWine: h.openWine, openAdd: h.openAdd, goTab: h.goTab, consumeFocusSearch: h.consumeFocusSearch, goView: h.goView, nav: h.view };
});
vi.mock('../stores/session', async () => {
  const { writable } = await import('svelte/store');
  return { session: writable({ status: 'ready', member: { id: '1', name: 'Momo' } }), signOut: vi.fn() };
});
vi.mock('../stores/nav', async () => {
  const { writable } = await import('svelte/store');
  h.view = writable({ view: 'cellar' });
  return { openWine: h.openWine, openAdd: h.openAdd, goTab: h.goTab, consumeFocusSearch: h.consumeFocusSearch, goView: h.goView, nav: h.view };
});

import Cellar from './Cellar.svelte';

async function show(set: WineListItem[]) {
  h.list.set(set);
  const view = render(Cellar);
  await waitFor(() => expect(view.container.querySelector('.loading')).toBeNull());
  return view;
}
const headings = () => screen.getAllByRole('heading', { level: 2 }).map((e) => e.textContent);

describe('Cellar', () => {
  beforeEach(() => {
    h.ensureLoaded.mockReset();
    h.ensureLoaded.mockResolvedValue(undefined);
    h.state.set({ status: 'ready', error: '' });
    h.openWine.mockReset();
    h.consumeFocusSearch.mockReset();
    h.consumeFocusSearch.mockReturnValue(false);
    h.list.set([]);
    h.view.set({ view: 'cellar' });
    h.goView.mockReset();
  });

  it('shows the groups in order with the summary', async () => {
    await show(demo);
    expect(screen.getByRole('heading', { level: 1, name: 'Kellari' })).toBeTruthy();
    expect(headings()).toEqual(['Kuohuvat', 'Punaiset', 'Roseet', 'Jälkiruokaviinit', 'Oranssit']);
    expect(screen.getByText('10 pulloa · 6 viiniä')).toBeTruthy();
    expect(screen.getByRole('img', { name: /^Pullot tyypeittäin: / })).toBeTruthy();
  });

  it('asks the shared loader for the list on every mount (it decides whether to fetch)', async () => {
    const { unmount } = await show(demo);
    expect(h.ensureLoaded).toHaveBeenCalledTimes(1);
    unmount();
    await show(demo);
    expect(h.ensureLoaded).toHaveBeenCalledTimes(2);
  });

  it('keeps showing the list while a background refresh runs', async () => {
    await show(demo);
    expect(headings()).toContain('Punaiset');
    expect(document.querySelector('.loading')).toBeNull();
  });

  it('shows the loading status only for the first load', async () => {
    h.state.set({ status: 'loading', error: '' });
    render(Cellar);
    expect(screen.getByRole('status').textContent).toBe('Ladataan…');
  });

  it('never says "juomavalmis" in any data set', async () => {
    for (const set of [demo, worst, empty, one, huge]) {
      const { container, unmount } = await show(set);
      expect(container.innerHTML.toLowerCase()).not.toContain('juomavalmi');
      unmount();
    }
  });

  it('survives the worst case and shows the finished Krug with NV after switching finished on', async () => {
    await show(worst);
    expect(screen.queryByRole('button', { name: /Krug/ })).toBeNull();
    await fireEvent.click(screen.getByRole('switch', { name: 'Näytä loppuneet' }));
    const krug = screen.getByRole('button', { name: /Krug/ });
    expect(within(krug).getByText('NV')).toBeTruthy();
    expect(within(krug).getByText('Loppunut')).toBeTruthy();
    expect(krug.classList.contains('done')).toBe(true);
  });

  it('shows the empty cellar text', async () => {
    await show(empty);
    expect(screen.getByText('Kellari on tyhjä')).toBeTruthy();
    expect(screen.getByText('Lisää ensimmäinen viini kuvaamalla etiketti.')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('shows the empty cellar when every wine is finished, and the tiles once finished wines are on', async () => {
    const { container } = await show(demo.map((w) => ({ ...w, inStock: 0 })));
    expect(screen.getByText('Kellari on tyhjä')).toBeTruthy();
    expect(screen.getByText('Kaikki pullot on juotu. Loppuneet viinit näkyvät, kun valitset Näytä loppuneet.')).toBeTruthy();
    expect(screen.queryByText('Lisää ensimmäinen viini kuvaamalla etiketti.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Näytä kaikki' })).toBeNull();
    expect(container.querySelectorAll('.tile').length).toBe(0);
    await fireEvent.click(screen.getByRole('switch', { name: 'Näytä loppuneet' }));
    expect(container.querySelectorAll('.tile').length).toBe(demo.length);
    expect(screen.queryByText('Kellari on tyhjä')).toBeNull();
  });

  it('shows the no-results text for a search and clears it', async () => {
    await show(demo);
    const input = screen.getByRole('searchbox', { name: 'Hae viiniä' }) as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'barolo' } });
    expect(screen.getByText('Ei osumia haulle ”barolo”')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Tyhjennä haku' }));
    expect(input.value).toBe('');
    expect(screen.queryByText(/Ei osumia/)).toBeNull();
    expect(headings()).toContain('Punaiset');
  });

  it('has a clear control in the field only while it has text', async () => {
    await show(demo);
    expect(screen.queryByRole('button', { name: 'Tyhjennä hakukenttä' })).toBeNull();
    const input = screen.getByRole('searchbox', { name: 'Hae viiniä' }) as HTMLInputElement;
    await fireEvent.input(input, { target: { value: 'laroque' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Tyhjennä hakukenttä' }));
    expect(input.value).toBe('');
  });

  it('gives the search field its input hints', async () => {
    await show(demo);
    const input = screen.getByRole('searchbox', { name: 'Hae viiniä' });
    expect(input.getAttribute('enterkeyhint')).toBe('search');
    expect(input.getAttribute('autocapitalize')).toBe('none');
    expect(input.getAttribute('autocorrect')).toBe('off');
  });

  it('shows the filter empty state with a way back', async () => {
    await show(demo);
    await fireEvent.click(screen.getByRole('button', { name: 'Valkoiset' }));
    expect(screen.getByText('Ei viinejä tässä ryhmässä')).toBeTruthy();
    expect(screen.getByText('Loppuneet viinit näkyvät, kun kytket ne päälle alta.')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Näytä kaikki' }));
    expect(screen.queryByText('Ei viinejä tässä ryhmässä')).toBeNull();
  });

  it('renders 300 tiles for the huge set with finished wines on', async () => {
    const { container } = await show(huge);
    await fireEvent.click(screen.getByRole('switch', { name: 'Näytä loppuneet' }));
    expect(container.querySelectorAll('.tile').length).toBe(300);
  });

  it('opens a wine from its tile, named by title, vintage and stock', async () => {
    await show(demo);
    await fireEvent.click(screen.getByRole('button', { name: 'Château Laroque, 2019, 2 pulloa' }));
    expect(h.openWine).toHaveBeenCalledWith('laroque');
  });

  it('has seven chips and exactly one pressed', async () => {
    await show(demo);
    const chips = within(screen.getByRole('group', { name: 'Viinityyppi' })).getAllByRole('button');
    expect(chips.map((c) => c.textContent?.trim())).toEqual(
      ['Kaikki', 'Punaiset', 'Valkoiset', 'Kuohuvat', 'Roseet', 'Oranssit', 'Jälkiruoka']);
    expect(chips.filter((c) => c.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
    await fireEvent.click(chips[1]);
    expect(chips[1].getAttribute('aria-pressed')).toBe('true');
    expect(headings()).toEqual(['Punaiset']);
  });

  it('makes the switch a real switch', async () => {
    await show(demo);
    const sw = screen.getByRole('switch', { name: 'Näytä loppuneet' });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    await fireEvent.click(sw);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(headings()).toContain('Valkoiset');
    expect(h.ensureLoaded).toHaveBeenCalledTimes(1);
  });

  it('draws a photo tile in the studio look, by kind, with the vintage in the text line', async () => {
    const web = await show([{ ...demo[0], photoUrl: 'https://example.test/l.jpg', photoKind: 'web' }]);
    expect(web.container.querySelector('.art')!.classList.contains('studio')).toBe(true);
    expect(web.container.querySelector('.art img')!.classList.contains('web')).toBe(true);
    expect(web.container.querySelector('.place')!.textContent).toBe('2019 · Saint-Émilion Grand Cru');
    web.unmount();
    const own = await show([{ ...demo[0], photoUrl: 'https://example.test/l.jpg', photoKind: null }]);
    expect(own.container.querySelector('.art img')!.classList.contains('own')).toBe(true);
  });

  it('goes back to the colour tile, numerals and plain place line when the photo fails', async () => {
    const { container } = await show([{ ...demo[0], photoUrl: 'https://example.test/l.jpg', photoKind: 'web' }]);
    await fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('.art')!.classList.contains('studio')).toBe(false);
    expect(container.querySelector('.vint')?.textContent).toBe('2019');
    expect(container.querySelector('.place')!.textContent).toBe('Saint-Émilion Grand Cru');
  });

  it('puts a photo in the art block, and falls back when it fails', async () => {
    const { container } = await show([{ ...demo[0], photoUrl: 'https://example.test/l.jpg' }]);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(container.querySelector('.vint')).toBeNull();
    expect(container.querySelector('.count')?.textContent).toBe('2 pulloa');
    await fireEvent.error(img);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.vint')?.textContent).toBe('2019');
  });

  it('shows the Finnish error with a retry when the first load fails', async () => {
    h.state.set({ status: 'error', error: new AppError('network').message });
    render(Cellar);
    expect(await screen.findByText('Yhteys katkesi. Yritä uudelleen.')).toBeTruthy();
    h.ensureLoaded.mockClear();
    h.ensureLoaded.mockImplementation(async () => { h.list.set(demo); h.state.set({ status: 'ready', error: '' }); });
    await fireEvent.click(screen.getByRole('button', { name: 'Yritä uudelleen' }));
    await waitFor(() => expect(screen.queryByText('Yhteys katkesi. Yritä uudelleen.')).toBeNull());
    expect(h.ensureLoaded).toHaveBeenCalledTimes(1);
  });

  it('focuses the search field when Tänään asked for it', async () => {
    h.consumeFocusSearch.mockReturnValue(true);
    await show(demo);
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  });

  it('keeps the profile button on the screen', async () => {
    await show(demo);
    expect(screen.getByRole('button', { name: 'Profiili ja uloskirjautuminen' })).toBeTruthy();
  });

  describe('segments', () => {
    const labels = () => within(screen.getByRole('group', { name: 'Kellarin näkymä' })).getAllByRole('button');

    it('shows Kellarissa, Toiveet and Juodut with the active one marked', async () => {
      h.view.set({ view: 'wish' });
      render(Cellar);
      expect(labels().map((b) => b.textContent)).toEqual(['Kellarissa', 'Toiveet', 'Juodut']);
      expect(labels().map((b) => b.getAttribute('aria-current'))).toEqual([null, 'page', null]);
      h.view.set({ view: 'drunk' });
      await waitFor(() => expect(labels()[2].getAttribute('aria-current')).toBe('page'));
    });

    it('tapping a segment goes to that view', async () => {
      h.view.set({ view: 'cellar' });
      render(Cellar);
      await fireEvent.click(screen.getByRole('button', { name: 'Juodut' }));
      expect(h.goView).toHaveBeenCalledWith('drunk');
      await fireEvent.click(screen.getByRole('button', { name: 'Toiveet' }));
      expect(h.goView).toHaveBeenCalledWith('wish');
    });

    it('the search and the type chips belong to Kellarissa only; the other views show their lists', async () => {
      h.view.set({ view: 'wish' });
      render(Cellar);
      expect(screen.queryByRole('searchbox')).toBeNull();
      expect(screen.queryByRole('group', { name: 'Viinityyppi' })).toBeNull();
      expect(screen.getByText('Ei toiveita vielä. Kuvaa pullo ja lisää se toiveisiin.')).toBeTruthy();
      h.view.set({ view: 'drunk' });
      await waitFor(() => expect(screen.getByText('Ei vielä juotuja viinejä.')).toBeTruthy());
      h.view.set({ view: 'cellar' });
      await waitFor(() => expect(screen.getByRole('searchbox')).toBeTruthy());
    });
  });
});
