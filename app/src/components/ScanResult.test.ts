import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import type { RefPriceFields, ScanMatch, WineDraft } from '../lib/types';
import ScanResult from './ScanResult.svelte';

const draft: WineDraft = {
  producer: 'Ogier', name: 'Les Dentelles', vintage: 2024, color: 'red', region: 'Rhône', country: 'Ranska',
  grapes: [{ grape: 'Grenache' }, { grape: 'Syrah' }], abv: 14.5, drink_from: 2027, drink_until: 2034,
  description: 'Garrigue-yrttejä.', pairings: ['Lammas', 'Riistapata'],
};
const price: RefPriceFields = {
  ref_price: 26.98, ref_price_currency: 'EUR', ref_price_source: 'alko', ref_price_url: 'https://alko.example/p/1', ref_price_checked_at: '2026-12-01',
};
const match = (m: Partial<ScanMatch> = {}): ScanMatch => ({ wineId: 'w1', inStock: 0, openWish: false, lastDrunkAt: null, ...m });
function show(over: Record<string, unknown> = {}) {
  const props = {
    draft, price, match: null as ScanMatch | null, preview: null as string | null, busy: false, blocked: false, error: null,
    onwish: vi.fn(), ondrank: vi.fn(), oncellar: vi.fn(), onretake: vi.fn(), onopen: vi.fn(), ...over,
  };
  return { props, ...render(ScanResult, props) };
}

describe('ScanResult', () => {
  it('shows an unknown wine as not in the cellar, without a known-wine row', () => {
    show();
    expect(screen.getByText('Ei kellarissa')).toBeTruthy();
    expect(screen.queryByText('Avaa viinin sivu')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Ogier Les Dentelles 2024' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lisää kellariin' })).toBeTruthy();
  });

  it('shows stock, the known-wine row and the plain-bottle primary for a wine in the cellar', async () => {
    const { props } = show({ match: match({ inStock: 2 }) });
    expect(screen.getByText('Kellarissa 2 pulloa')).toBeTruthy();
    expect(screen.getByText('Teillä on tämä viini.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lisää pullo kellariin' })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: /Avaa viinin sivu/ }));
    expect(props.onopen).toHaveBeenCalled();
  });

  it('says 1 pullo for one bottle', () => {
    show({ match: match({ inStock: 1 }) });
    expect(screen.getByText('Kellarissa 1 pullo')).toBeTruthy();
  });

  it('shows Toiveissa for an open wish', () => {
    show({ match: match({ openWish: true, lastDrunkAt: '2026-12-01T10:00:00Z' }) });
    expect(screen.getByText('Toiveissa')).toBeTruthy();
    expect(screen.getByText('Toiveissa.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lisää kellariin' })).toBeTruthy();
  });

  it('shows the last drunk date', () => {
    show({ match: match({ lastDrunkAt: '2026-12-01T10:00:00Z' }) });
    expect(screen.getByText('Juotu 1.12.')).toBeTruthy();
    expect(screen.getByText('Olette juoneet tämän.')).toBeTruthy();
  });

  it('shows Ei kellarissa for a match with no stock, wish or drinking', () => {
    show({ match: match() });
    expect(screen.getByText('Ei kellarissa')).toBeTruthy();
  });

  it('puts the actions in order: Toiveisiin, Joimme tämän, then the primary', () => {
    show();
    const names = [...document.querySelectorAll('.drinkbar button')].map((b) => b.textContent?.trim());
    expect(names).toEqual(['Toiveisiin', 'Joimme tämän', 'Lisää kellariin']);
  });

  it('runs the actions and the back button', async () => {
    const { props } = show();
    await fireEvent.click(screen.getByRole('button', { name: 'Toiveisiin' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Joimme tämän' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Lisää kellariin' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Kuvaa uusi' }));
    expect(props.onwish).toHaveBeenCalledOnce();
    expect(props.ondrank).toHaveBeenCalledOnce();
    expect(props.oncellar).toHaveBeenCalledOnce();
    expect(props.onretake).toHaveBeenCalledOnce();
  });

  it.each([['blocked'], ['busy']])('disables the three actions when %s', (k) => {
    show({ [k]: true });
    for (const n of ['Toiveisiin', 'Joimme tämän', 'Lisää kellariin']) {
      expect((screen.getByRole('button', { name: n }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('links the price fact to the reference page', () => {
    show();
    const link = screen.getByRole('link', { name: 'Katso →' });
    expect(link.getAttribute('href')).toBe('https://alko.example/p/1');
    expect(screen.getByText('Alko')).toBeTruthy();
  });

  it('marks a price for another vintage, and one whose shop does not tell it', async () => {
    const view = show({ draft: { ...draft, vintage: 2021 }, price: { ...price, ref_price_vintage: 2022 } });
    expect(screen.getByText('vsk. 2022')).toBeTruthy();
    view.unmount();
    show({ draft: { ...draft, vintage: 2021 } });
    expect(screen.getByText('vsk. ei tiedossa')).toBeTruthy();
  });

  it('names Tallink Silja in full', () => {
    show({ price: { ...price, ref_price_source: 'tallink_silja' } });
    expect(screen.getByText('Tallink Silja')).toBeTruthy();
  });

  it('shows type, grapes, alcohol, window, description and pairings', () => {
    show();
    expect(screen.getByText('Punainen')).toBeTruthy();
    expect(screen.getByText('Grenache')).toBeTruthy();
    expect(screen.getByText('+ Syrah')).toBeTruthy();
    expect(screen.getByText(/14,5/)).toBeTruthy();
    expect(screen.getByText('2027–2034')).toBeTruthy();
    expect(screen.getByText('Garrigue-yrttejä.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Sopii' })).toBeTruthy();
    expect(screen.getByText('Riistapata')).toBeTruthy();
  });

  it('writes the drinking window with a space on both sides of the dot', () => {
    show();
    expect(screen.getByText('Juomaikkuna').parentElement!.textContent).toMatch(/2027–2034 · \S/);
  });

  it('leaves out what is missing', () => {
    show({ draft: { producer: 'Ogier', color: 'red' }, price: null });
    expect(screen.queryByText('Rypäleet')).toBeNull();
    expect(screen.queryByText('Alkoholi')).toBeNull();
    expect(screen.queryByText('Hinta')).toBeNull();
    expect(screen.queryByText('Juomaikkuna')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Sopii' })).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Ogier NV' })).toBeTruthy();
  });

  it('draws the preview photo like an own photo, or the type placeholder without one', () => {
    const { container, unmount } = show({ preview: 'blob:x' });
    expect(container.querySelector('img.own')?.getAttribute('src')).toBe('blob:x');
    expect(container.querySelector('.hero.studio')).toBeTruthy();
    unmount();
    const again = show();
    expect(again.container.querySelector('img')).toBeNull();
    expect(again.container.querySelector('.hero svg')).toBeTruthy();
  });

  it('shows an error', () => {
    show({ error: 'Ei yhteyttä.' });
    expect(screen.getByRole('alert').textContent).toBe('Ei yhteyttä.');
  });
});
