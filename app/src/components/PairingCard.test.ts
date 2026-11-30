import { fireEvent, render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { demo, worst } from '../fixtures/pairing';
import { cardName } from '../lib/pairingWords';
import type { PairingCard as Card } from '../lib/types';

const h = vi.hoisted(() => ({ openWine: vi.fn() }));
vi.mock('../stores/nav', () => ({ openWine: h.openWine }));

import PairingCard from './PairingCard.svelte';

const show = (card: Card) => render(PairingCard, { card });
const line = (c: HTMLElement) => c.querySelector('.mt')!.textContent;

describe('PairingCard', () => {
  beforeEach(() => h.openWine.mockReset());

  it('renders the demo and worst cards without undefined, null or NaN', () => {
    for (const card of [...demo.cards, ...worst.cards]) {
      const { container, unmount } = show(card);
      expect(container.textContent).not.toMatch(/undefined|null|NaN/);
      expect(container.textContent).toContain(card.label);
      expect(container.textContent).toContain(card.title);
      expect(container.textContent).toContain(card.reason);
      unmount();
    }
  });

  it('is one button named by cardName', () => {
    for (const card of [...demo.cards, ...worst.cards]) {
      const { unmount } = show(card);
      expect(screen.getAllByRole('button')).toHaveLength(1);
      expect(screen.getByRole('button', { name: cardName(card) })).toBeTruthy();
      unmount();
    }
  });

  it('shows the vintage, the region and the bottle count on one line', () => {
    const { container } = show(demo.cards[1]);
    expect(line(container)).toBe('2016 · Rioja · 2 pulloa');
    expect(container.querySelector('.thumb b')!.textContent).toBe('2016');
  });

  it('marks its thumbnail as the place the wine page grows from', () => {
    const c = demo.cards[0];
    const { container } = show(c);
    expect(container.querySelector('.thumb')!.getAttribute('data-zoom-id')).toBe(c.wineId);
  });

  it('with no vintage: "NV" on the thumbnail and no stray separator in the line', () => {
    const { container } = show(worst.cards[1]);
    expect(container.querySelector('.thumb b')!.textContent).toBe('NV');
    expect(line(container)).toBe('viimeinen pullo');
    const regionOnly = show({ ...worst.cards[1], region: 'Pfalz', inStock: 3 });
    expect(line(regionOnly.container)).toBe('Pfalz · 3 pulloa');
  });

  it('says "viimeinen pullo" for the last bottle and writes thousands with a space', () => {
    const { container } = show(demo.cards[2]);
    expect(container.querySelector('.ct')!.textContent).toContain('viimeinen pullo');
    const many = show(worst.cards[0]);
    expect(many.container.querySelector('.ct')!.textContent!.replace(/\s/g, ' ')).toContain('1 284 pulloa');
  });

  it('shows the photo in the studio look and falls back to the type colour when it fails', async () => {
    const { container } = show(demo.cards[0]);
    const thumb = container.querySelector<HTMLElement>('.thumb')!;
    expect(thumb.classList.contains('studio')).toBe(true);
    const img = thumb.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(demo.cards[0].photoUrl);
    expect(img.getAttribute('alt')).toBe('');
    expect(img.classList.contains('web')).toBe(true);
    await fireEvent.error(img);
    expect(thumb.classList.contains('studio')).toBe(false);
    expect(thumb.querySelector('img')).toBeNull();
    expect(thumb.querySelector('b')!.textContent).toBe('2019');
  });

  it('draws an own photo as a filled picture', () => {
    const { container } = show({ ...demo.cards[0], photoKind: 'own' });
    expect(container.querySelector('.thumb img')!.classList.contains('own')).toBe(true);
  });

  it('renders the server text as plain text, never as markup', () => {
    const { container } = show({ ...demo.cards[0], label: '<b>x</b>', reason: '<img src=x onerror=alert(1)>', title: '<i>T</i>' });
    expect(container.querySelector('.cb b, .cb i, .cb img')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('opens the wine on a tap', async () => {
    show(demo.cards[1]);
    await fireEvent.click(screen.getByRole('button'));
    expect(h.openWine).toHaveBeenCalledWith('riscal');
  });
});
