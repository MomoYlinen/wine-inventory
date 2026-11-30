import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WineListItem, WineType } from '../lib/types';

const h = vi.hoisted(() => ({ openWine: vi.fn(), preferSource: vi.fn() }));
vi.mock('../stores/nav', () => ({ openWine: h.openWine }));
vi.mock('../lib/zoom', () => ({ preferSource: h.preferSource }));

import HeroShelf from './HeroShelf.svelte';

const TYPES: WineType[] = ['red', 'white', 'spark'];
function wine(i: number, over: Partial<WineListItem> = {}): WineListItem {
  return {
    id: `w${i}`, producer: `Tuottaja ${i}`, name: `Viini ${i}`, vintage: 2020, type: TYPES[i % 3], country: null, region: null,
    appellation: null, inStock: 1, specsVerified: true, photoPath: `p${i}.webp`, photoUrl: `https://x/${i}.webp`, photoKind: 'web',
    lastPurchaseAt: null, ...over,
  };
}
const seven = Array.from({ length: 7 }, (_, i) => wine(i));
const bottle = (i: number) => screen.getByRole('button', { name: `Tuottaja ${i} Viini ${i}` });

describe('HeroShelf', () => {
  afterEach(() => {
    vi.useRealTimers();
    h.openWine.mockReset();
    h.preferSource.mockReset();
  });

  it('stands one named button per bottle', () => {
    render(HeroShelf, { wines: seven, arrive: false });
    expect(document.querySelectorAll('[data-shelf-bottle]')).toHaveLength(7);
    expect(bottle(3)).toBeTruthy();
  });

  it('lifts a tapped bottle, dims the others, shows its name tag and puts it back on a second tap', async () => {
    render(HeroShelf, { wines: seven, arrive: false });
    await fireEvent.click(bottle(2));
    expect(bottle(2).closest('.slot')!.classList.contains('lifted')).toBe(true);
    expect(document.querySelectorAll('.slot.dim')).toHaveLength(6);
    expect(screen.getByRole('button', { name: /Avaa Tuottaja 2 Viini 2/ })).toBeTruthy();
    await fireEvent.click(bottle(2));
    expect(document.querySelectorAll('.slot.lifted')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /Avaa/ })).toBeNull();
  });

  it('keeps exactly one bottle lifted', async () => {
    render(HeroShelf, { wines: seven, arrive: false });
    await fireEvent.click(bottle(1));
    await fireEvent.click(bottle(4));
    const lifted = document.querySelectorAll('.slot.lifted');
    expect(lifted).toHaveLength(1);
    expect(lifted[0].contains(bottle(4))).toBe(true);
  });

  it('opens the wine from its tag, zooming out of that bottle', async () => {
    render(HeroShelf, { wines: seven, arrive: false });
    await fireEvent.click(bottle(5));
    await fireEvent.click(screen.getByRole('button', { name: /Avaa Tuottaja 5 Viini 5/ }));
    expect(h.preferSource).toHaveBeenCalledWith(document.querySelector('[data-zoom-id="w5"]'));
    expect(h.openWine).toHaveBeenCalledWith('w5');
  });

  it('starts the arrival once the photos are in, or after 600 ms', async () => {
    vi.useFakeTimers();
    const { container } = render(HeroShelf, { wines: seven, arrive: true });
    const root = container.querySelector('.hero-shelf')!;
    expect(root.classList.contains('arrive')).toBe(false);
    vi.advanceTimersByTime(599);
    await Promise.resolve();
    expect(root.classList.contains('arrive')).toBe(false);
    vi.advanceTimersByTime(1);
    await vi.waitFor(() => expect(root.classList.contains('arrive')).toBe(true));
  });

  it('starts the arrival as soon as every photo has loaded', async () => {
    vi.useFakeTimers();
    const { container } = render(HeroShelf, { wines: seven.slice(0, 2), arrive: true });
    for (const img of container.querySelectorAll('img')) await fireEvent.load(img);
    expect(container.querySelector('.hero-shelf')!.classList.contains('arrive')).toBe(true);
  });

  it('puts a lifted bottle back when the page scrolls', async () => {
    render(HeroShelf, { wines: seven, arrive: false });
    await fireEvent.click(bottle(3));
    expect(document.querySelectorAll('.slot.lifted')).toHaveLength(1);
    await fireEvent.scroll(window);
    expect(document.querySelectorAll('.slot.lifted')).toHaveLength(0);
  });

  it('keeps a photo that is not in yet hidden after the arrival starts, and fades it in when it loads', async () => {
    vi.useFakeTimers();
    const { container } = render(HeroShelf, { wines: seven.slice(0, 2), arrive: true });
    vi.advanceTimersByTime(600);
    await vi.waitFor(() => expect(container.querySelector('.hero-shelf')!.classList.contains('arrive')).toBe(true));
    const arts = [...container.querySelectorAll('.art')];
    expect(arts.every((a) => a.classList.contains('pending'))).toBe(true);
    await fireEvent.load(arts[0].querySelector('img')!);
    expect(arts[0].classList.contains('pending')).toBe(false);
    expect(arts[1].classList.contains('pending')).toBe(true);
  });

  it('draws placeholder bottles when no wine has a studio photo', () => {
    render(HeroShelf, { wines: [wine(1, { photoKind: 'own' }), wine(2, { photoKind: null, photoUrl: null })], arrive: false });
    expect(document.querySelectorAll('svg.ph')).toHaveLength(2);
    expect(document.querySelectorAll('img')).toHaveLength(0);
  });
});
