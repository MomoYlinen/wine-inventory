import { fireEvent, render, screen } from '@testing-library/svelte';
import type { Writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WishItem } from '../lib/types';

const h = vi.hoisted(() => ({
  rows: null as unknown as Writable<WishItem[]>,
  state: null as unknown as Writable<{ status: string; error: string }>,
  ensureLoaded: vi.fn(),
  openWine: vi.fn(),
}));
vi.mock('../stores/lists', async () => {
  const { writable } = await import('svelte/store');
  h.rows = writable<WishItem[]>([]);
  h.state = writable({ status: 'ready', error: '' });
  return { wishes: { subscribe: h.rows.subscribe, ensureLoaded: h.ensureLoaded }, wishState: h.state };
});
vi.mock('../stores/nav', () => ({ openWine: h.openWine }));

import Wishes from './Wishes.svelte';

const wish = (over: Partial<WishItem> = {}): WishItem => ({
  wishId: 'w1', wineId: 'wine1', producer: 'Ogier', name: 'Gigondas', vintage: 2024, type: 'red', region: 'Rhône',
  photoUrl: null, photoKind: null, price: { amount: 26.98, source: 'alko', url: null }, note: null, addedBy: 'Momo',
  createdAt: '2026-12-01T10:00:00Z', inStock: 0, ...over,
});

describe('Wishes', () => {
  beforeEach(() => {
    h.ensureLoaded.mockReset();
    h.openWine.mockReset();
    h.state.set({ status: 'ready', error: '' });
    h.rows.set([]);
  });

  it('asks the store to load on mount', () => {
    render(Wishes);
    expect(h.ensureLoaded).toHaveBeenCalledOnce();
  });

  it('a row: title with vintage, region and type, the price with its source, who added it', () => {
    h.rows.set([wish()]);
    render(Wishes);
    expect(screen.getByText('Ogier Gigondas 2024')).toBeTruthy();
    expect(screen.getByText('Rhône · Punainen')).toBeTruthy();
    expect(screen.getByText('Alko 26,98 €')).toBeTruthy();
    expect(screen.getByText('· Momo')).toBeTruthy();
  });

  it('a wine without a vintage has none in the title; Tallink Silja is named in full', () => {
    h.rows.set([wish({ vintage: null, price: { amount: 9.5, source: 'tallink_silja', url: null }, region: null })]);
    render(Wishes);
    expect(screen.getByText('Ogier Gigondas')).toBeTruthy();
    expect(screen.getByText('Punainen')).toBeTruthy();
    expect(screen.getByText('Tallink Silja 9,50 €')).toBeTruthy();
  });

  it('shows the chosen shop with the same vintage mark as the wine page', async () => {
    const { shopChoice } = await import('../stores/shop');
    const prices = [
      { source: 'alko' as const, amount: 27.9, checkedAt: null, vintage: 2022 },
      { source: 'tallink_silja' as const, amount: 21.5, checkedAt: null, vintage: null },
    ];
    h.rows.set([wish({ vintage: 2021, prices })]);
    render(Wishes);
    expect(screen.getByText('Alko 27,90 €')).toBeTruthy();
    expect(screen.getByText('vsk. 2022')).toBeTruthy();
    shopChoice.set('tallink_silja');
    expect(await screen.findByText('Tallink Silja 21,50 €')).toBeTruthy();
    expect(screen.getByText('vsk. ei tiedossa')).toBeTruthy();
    shopChoice.set('alko');
  });

  it('has no mark for the same vintage, without a price, or before the list has shop prices', () => {
    h.rows.set([
      wish({ wishId: 'a', prices: [{ source: 'alko', amount: 27.9, checkedAt: null, vintage: 2024 }] }),
      wish({ wishId: 'b', price: null, prices: [] }),
      wish({ wishId: 'c' }),
    ]);
    render(Wishes);
    expect(screen.queryByText(/vsk\./)).toBeNull();
  });

  it('a note in quotes takes the place of the region; no price says so', () => {
    h.rows.set([wish({ note: 'Isän syntymäpäivälle', price: null })]);
    render(Wishes);
    expect(screen.getByText('”Isän syntymäpäivälle”')).toBeTruthy();
    expect(screen.queryByText('Rhône · Punainen')).toBeNull();
    expect(screen.getByText('Ei hintaa')).toBeTruthy();
  });

  it('shows the empty text', () => {
    render(Wishes);
    expect(screen.getByText('Ei toiveita vielä. Kuvaa pullo ja lisää se toiveisiin.')).toBeTruthy();
  });

  it('opens the wine on tap', async () => {
    h.rows.set([wish()]);
    render(Wishes);
    await fireEvent.click(screen.getByRole('button', { name: /Ogier Gigondas 2024/ }));
    expect(h.openWine).toHaveBeenCalledWith('wine1');
  });

  it('shows the loading status, and the error with a retry', async () => {
    h.state.set({ status: 'loading', error: '' });
    const { container } = render(Wishes);
    expect(container.querySelector('.loading')).not.toBeNull();
    h.state.set({ status: 'error', error: 'Ei yhteyttä.' });
    await fireEvent.click(await screen.findByRole('button', { name: 'Yritä uudelleen' }));
    expect(h.ensureLoaded).toHaveBeenCalledTimes(2);
  });
});
