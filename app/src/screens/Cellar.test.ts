import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Writable } from 'svelte/store';
import type { WineListItem } from '../lib/types';
import { AppError } from '../lib/errors';
import { demo, empty, huge, one, worst } from '../fixtures';

const h = vi.hoisted(() => ({
  list: null as unknown as Writable<WineListItem[]>,
  load: vi.fn(),
  openWine: vi.fn(),
  openAdd: vi.fn(),
  goTab: vi.fn(),
  consumeFocusSearch: vi.fn(() => false),
}));
vi.mock('../stores/wines', async () => {
  const { writable } = await import('svelte/store');
  h.list = writable<WineListItem[]>([]);
  return { wines: { subscribe: h.list.subscribe, load: h.load }, offline: writable(false) };
});
vi.mock('../stores/session', async () => {
  const { writable } = await import('svelte/store');
  return { session: writable({ status: 'ready', member: { id: '1', name: 'Momo' } }), signOut: vi.fn() };
});
vi.mock('../stores/nav', () => ({
  openWine: h.openWine, openAdd: h.openAdd, goTab: h.goTab, consumeFocusSearch: h.consumeFocusSearch,
}));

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
    h.load.mockReset();
    h.load.mockResolvedValue([]);
    h.openWine.mockReset();
    h.consumeFocusSearch.mockReset();
    h.consumeFocusSearch.mockReturnValue(false);
    h.list.set([]);
  });

  it('shows the groups in order with the summary', async () => {
    await show(demo);
    expect(screen.getByRole('heading', { level: 1, name: 'Kellari' })).toBeTruthy();
    expect(headings()).toEqual(['Kuohuvat', 'Punaiset', 'Roseet', 'Jälkiruokaviinit', 'Oranssit']);
    expect(screen.getByText('10 pulloa · 6 viiniä')).toBeTruthy();
    expect(screen.getByRole('img', { name: /^Pullot tyypeittäin: / })).toBeTruthy();
  });

  it('loads the list with finished wines once when the store is empty, and not when it is full', async () => {
    await show(demo);
    expect(h.load).not.toHaveBeenCalled();
    h.list.set([]);
    await show([]);
    expect(h.load).toHaveBeenCalledWith(true);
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
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('shows the empty cellar when every wine is finished, and the tiles once finished wines are on', async () => {
    const { container } = await show(demo.map((w) => ({ ...w, inStock: 0 })));
    expect(screen.getByText('Kellari on tyhjä')).toBeTruthy();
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
    expect(h.load).not.toHaveBeenCalled();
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
    h.load.mockRejectedValueOnce(new AppError('network')).mockResolvedValueOnce(demo);
    render(Cellar);
    expect(await screen.findByText('Yhteys katkesi. Yritä uudelleen.')).toBeTruthy();
    h.list.set(demo);
    await fireEvent.click(screen.getByRole('button', { name: 'Yritä uudelleen' }));
    await waitFor(() => expect(screen.queryByText('Yhteys katkesi. Yritä uudelleen.')).toBeNull());
    expect(h.load).toHaveBeenCalledTimes(2);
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
});
