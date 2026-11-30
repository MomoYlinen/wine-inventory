import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import type { WineType } from '../lib/types';
import PlaceholderBottle from './PlaceholderBottle.svelte';

const TYPES: WineType[] = ['red', 'white', 'spark', 'rose', 'orange', 'sweet'];

describe('PlaceholderBottle', () => {
  it.each(TYPES)('draws the %s bottle', (type) => {
    const { container } = render(PlaceholderBottle, { type, photo: null, vintage: '2020' });
    expect(container.querySelector(`svg.ph.ph-${type}`)).not.toBeNull();
  });

  it('puts the household label photo on the label', () => {
    const { container } = render(PlaceholderBottle, { type: 'spark', photo: 'https://x/label.jpg', vintage: 'NV' });
    expect(container.querySelector('image')?.getAttribute('href')).toBe('https://x/label.jpg');
  });

  it('writes the vintage on the label when there is no photo', () => {
    const { container } = render(PlaceholderBottle, { type: 'red', photo: null, vintage: 'NV' });
    expect(container.querySelector('image')).toBeNull();
    expect(container.querySelector('text')?.textContent).toBe('NV');
  });

  it('keeps ids unique when two bottles share a page', () => {
    const { container } = render(PlaceholderBottle, { type: 'rose', photo: null, vintage: '2025' });
    const second = render(PlaceholderBottle, { type: 'rose', photo: null, vintage: '2024' });
    const ids = [...container.querySelectorAll('[id]'), ...second.container.querySelectorAll('[id]')].map((e) => e.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
