import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WineListItem } from '../lib/types';

const h = vi.hoisted(() => ({ openWine: vi.fn(), preferSource: vi.fn() }));
vi.mock('../stores/nav', () => ({ openWine: h.openWine }));
vi.mock('../lib/zoom', () => ({ preferSource: h.preferSource }));

import RecentShelf from './RecentShelf.svelte';

function wine(id: string, over: Partial<WineListItem> = {}): WineListItem {
  return {
    id, producer: 'Tuottaja', name: id, vintage: null, type: 'spark', country: null, region: null, appellation: null, inStock: 2,
    specsVerified: true, photoPath: null, photoUrl: null, photoKind: null, lastPurchaseAt: '2026-11-30', ...over,
  };
}

describe('RecentShelf', () => {
  afterEach(() => vi.clearAllMocks());

  it('stands a studio photo on the shelf', () => {
    const { container } = render(RecentShelf, { wines: [wine('a', { photoKind: 'web', photoUrl: 'https://x/a.webp' })] });
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://x/a.webp');
    expect(container.querySelector('svg.ph')).toBeNull();
  });

  it('puts the household label photo on a drawn bottle when there is no studio photo', () => {
    const { container } = render(RecentShelf, { wines: [wine('b', { photoKind: 'own', photoUrl: 'https://x/b.jpg' })] });
    expect(container.querySelector('svg.ph-spark image')?.getAttribute('href')).toBe('https://x/b.jpg');
  });

  it('writes the vintage on a drawn bottle without any photo', () => {
    const { container } = render(RecentShelf, { wines: [wine('c'), wine('d', { type: 'red', vintage: 2019 })] });
    const texts = [...container.querySelectorAll('svg.ph text')].map((t) => t.textContent);
    expect(texts).toEqual(['NV', '2019']);
  });

  it('names the type and the bottle count under the name', () => {
    render(RecentShelf, { wines: [wine('e')] });
    expect(screen.getByText('Kuohuva · 2')).toBeTruthy();
  });

  it('clamps a long name to two lines', () => {
    const { container } = render(RecentShelf, { wines: [wine('Äyskärin Öljyinen Ägyptiläinen Pitkä Nimi Joka Ei Mahdu Kahdelle Riville')] });
    expect(container.querySelector('.name')?.classList.contains('clamp')).toBe(true);
  });

  it('opens the wine, zooming out of the bottle that was tapped', async () => {
    const { container } = render(RecentShelf, { wines: [wine('f')] });
    await fireEvent.click(screen.getByRole('button', { name: /Tuottaja f/ }));
    expect(h.preferSource).toHaveBeenCalledWith(container.querySelector('[data-zoom-id="f"]'));
    expect(h.openWine).toHaveBeenCalledWith('f');
  });

  it('draws the bottle instead when its studio photo does not load', async () => {
    const { container } = render(RecentShelf, { wines: [wine('g', { photoKind: 'web', photoUrl: 'https://x/g.webp' })] });
    await fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg.ph-spark')).not.toBeNull();
  });

  it('shows nothing without recent wines', () => {
    const { container } = render(RecentShelf, { wines: [] });
    expect(container.querySelector('h2')).toBeNull();
  });
});
