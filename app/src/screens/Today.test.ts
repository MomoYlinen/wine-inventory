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
  openChat: vi.fn(),
}));
vi.mock('../stores/wines', async () => {
  const { writable } = await import('svelte/store');
  h.list = writable<WineListItem[]>([]);
  h.state = writable({ status: 'ready', error: '' });
  return { wines: { subscribe: h.list.subscribe, ensureLoaded: h.ensureLoaded }, offline: writable(false), listState: h.state };
});
vi.mock('../stores/session', async () => {
  const { writable } = await import('svelte/store');
  return { session: writable({ status: 'ready', member: { id: '1', name: 'Momo' } }), signOut: vi.fn() };
});
vi.mock('../stores/nav', () => ({ openWine: h.openWine, openAdd: h.openAdd, goTab: h.goTab, openChat: h.openChat }));

import Today from './Today.svelte';

async function show(set: WineListItem[]) {
  h.list.set(set);
  const view = render(Today);
  await waitFor(() => expect(view.container.querySelector('.loading')).toBeNull());
  return view;
}

describe('Today', () => {
  beforeEach(() => {
    h.ensureLoaded.mockReset();
    h.ensureLoaded.mockResolvedValue(undefined);
    h.state.set({ status: 'ready', error: '' });
    h.openWine.mockReset();
    h.openAdd.mockReset();
    h.goTab.mockReset();
    h.openChat.mockReset();
    h.list.set([]);
  });

  it('greets by name above the title and shows the main card', async () => {
    const { container } = await show(demo);
    expect(screen.getByRole('heading', { level: 1, name: 'Tänään' })).toBeTruthy();
    expect(container.querySelector('.greet')?.textContent).toMatch(/^Hyvää (huomenta|päivää|iltaa|yötä), Momo$/);
    expect(screen.getByText('Mitä avataan tänään?')).toBeTruthy();
    expect(screen.getByText('10 pulloa · 6 viiniä kellarissa')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Profiili ja uloskirjautuminen' })).toBeTruthy();
  });

  it('opens the chat from the main card', async () => {
    await show(demo);
    await fireEvent.click(screen.getByRole('button', { name: /Mitä avataan tänään\?/ }));
    expect(h.openChat).toHaveBeenCalledTimes(1);
    expect(h.goTab).not.toHaveBeenCalled();
    expect(h.openAdd).not.toHaveBeenCalled();
  });

  it('lists the three latest wines and opens one', async () => {
    await show(demo);
    expect(screen.getByRole('heading', { name: 'Viimeksi lisätyt' })).toBeTruthy();
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    await fireEvent.click(within(rows[0]).getByRole('button'));
    expect(h.openWine).toHaveBeenCalledTimes(1);
  });

  it('runs both quick actions', async () => {
    await show(demo);
    await fireEvent.click(screen.getByRole('button', { name: /Lisää viini/ }));
    expect(h.openAdd).toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: /Onko meillä\?/ }));
    expect(h.goTab).toHaveBeenCalledWith('cellar', { focusSearch: true });
  });

  it('shows the empty cellar and a card that opens the add flow', async () => {
    await show(empty);
    expect(screen.getByText('Kellari on tyhjä')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Viimeksi lisätyt' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: /Kellari on tyhjä/ }));
    expect(h.openAdd).toHaveBeenCalled();
    expect(h.openChat).not.toHaveBeenCalled();
  });

  it('asks the shared loader for the list on mount', async () => {
    await show(demo);
    expect(h.ensureLoaded).toHaveBeenCalledTimes(1);
  });

  it('never says "juomavalmis" in any data set', async () => {
    for (const set of [demo, worst, empty, one, huge]) {
      const { container, unmount } = await show(set);
      expect(container.innerHTML.toLowerCase()).not.toContain('juomavalmi');
      unmount();
    }
  });

  it('shows the Finnish error with a retry when the first load fails', async () => {
    h.state.set({ status: 'error', error: new AppError('network').message });
    render(Today);
    expect(await screen.findByText('Yhteys katkesi. Yritä uudelleen.')).toBeTruthy();
    expect(screen.queryByText('Kellari on tyhjä')).toBeNull();
    h.ensureLoaded.mockImplementation(async () => { h.list.set(demo); h.state.set({ status: 'ready', error: '' }); });
    await fireEvent.click(screen.getByRole('button', { name: 'Yritä uudelleen' }));
    expect(await screen.findByText('Mitä avataan tänään?')).toBeTruthy();
  });

  it('shows the photo in the small thumbnail of a recent wine that has one', async () => {
    const { container } = await show(demo.map((w) => ({ ...w, photoUrl: 'https://example.test/l.jpg', photoKind: 'web' as const })));
    const thumbs = [...container.querySelectorAll('.thumb')];
    expect(thumbs.length).toBe(3);
    for (const t of thumbs) {
      expect(t.classList.contains('studio')).toBe(true);
      expect(t.querySelector('img')!.getAttribute('alt')).toBe('');
    }
    await fireEvent.error(thumbs[0].querySelector('img')!);
    expect(container.querySelector('.thumb')!.classList.contains('studio')).toBe(false);
  });
});
