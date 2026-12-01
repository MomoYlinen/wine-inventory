import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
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
  arrival: vi.fn(() => false),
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
vi.mock('../lib/arrival', () => ({ takeArrival: h.arrival }));
vi.mock('../stores/pairing', () => ({ pairing: { reset: vi.fn(), send: vi.fn(() => Promise.resolve()) } }));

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

  it('greets by name as the title, the name on its own line, and keeps "Tänään" for screen readers', async () => {
    const { container } = await show(demo);
    expect(screen.getByRole('heading', { level: 1, name: 'Tänään' }).classList.contains('sr')).toBe(true);
    const hello = container.querySelector('.hello')!;
    expect(hello.innerHTML.replace(/<!---->/g, '')).toMatch(/^Hyvää (huomenta|päivää|iltaa|yötä),<br>Momo$/);
    expect(screen.getByRole('button', { name: 'Profiili ja uloskirjautuminen' })).toBeTruthy();
  });

  it('puts Viiniapuri on the page instead of the old card', async () => {
    const { container } = await show(demo);
    expect(container.querySelector('button.cta')).toBeNull();
    expect(screen.getByText('Mitä avataan tänään?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Kysy Viiniapurilta' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mitä grilliruoalle?' })).toBeTruthy();
  });

  it('stands the stocked bottles on the shelf', async () => {
    const { container } = await show(demo);
    const stocked = demo.filter((w) => w.inStock > 0).length;
    expect(container.querySelectorAll('[data-shelf-bottle]')).toHaveLength(Math.min(7, stocked));
  });

  it('shows the newest wines on the recent shelf and opens one', async () => {
    await show(demo);
    expect(screen.getByRole('heading', { name: 'Viimeksi lisätyt' })).toBeTruthy();
    const items = document.querySelectorAll<HTMLButtonElement>('.recent .item');
    expect(items.length).toBeGreaterThan(3);
    await fireEvent.click(items[0]);
    expect(h.openWine).toHaveBeenCalledTimes(1);
  });

  it('starts Viiniapuri 380 px from the top of the screen, counting the safe area only once (the bar already has it)', async () => {
    const { container } = await show(demo);
    const spacer = container.querySelector<HTMLElement>('.under-shelf')!;
    expect(spacer.style.height).toContain('23.75rem');
    expect(spacer.style.height).not.toContain('safe-top');
  });

  it('gives the title bar its background only once the page has scrolled', async () => {
    const { container } = await show(demo);
    const bar = container.querySelector('.bar')!;
    expect(bar.classList.contains('scrolled')).toBe(false);
    Object.defineProperty(window, 'scrollY', { value: 41, configurable: true });
    window.dispatchEvent(new Event('scroll'));
    await waitFor(() => expect(bar.classList.contains('scrolled')).toBe(true));
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  });

  it('offers Kuvaa pullo with its sub text', async () => {
    await show(demo);
    expect(screen.getByText('Kuvaa pullo')).toBeTruthy();
    expect(screen.getByText('Tunnista mikä tahansa viini')).toBeTruthy();
    expect(screen.queryByText('Lisää viini')).toBeNull();
  });

  it('runs both quick actions', async () => {
    await show(demo);
    await fireEvent.click(screen.getByRole('button', { name: /Kuvaa pullo/ }));
    expect(h.openAdd).toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: /Onko meillä\?/ }));
    expect(h.goTab).toHaveBeenCalledWith('cellar', { focusSearch: true });
  });

  it('shows the empty cellar and a card that opens the add flow', async () => {
    await show(empty);
    expect(screen.getByText('Kellari on tyhjä')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Viimeksi lisätyt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Kysy Viiniapurilta' })).toBeNull();
    expect(document.querySelector('[data-shelf-bottle]')).toBeNull();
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

  it('plays the arrival when it is the first visit after the app starts', async () => {
    h.arrival.mockReturnValue(true);
    const { container } = await show(demo);
    expect(container.querySelector('.today')!.classList.contains('arrive')).toBe(true);
  });

  it('does not play the arrival on later visits', async () => {
    h.arrival.mockReturnValue(false);
    const { container } = await show(demo);
    expect(container.querySelector('.today')!.classList.contains('arrive')).toBe(false);
  });
});
