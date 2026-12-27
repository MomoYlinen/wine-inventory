import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import FactsStrip from './FactsStrip.svelte';

const type = { label: 'Tyyppi', value: 'Punainen', sub: '' };
const price = { label: 'Hinta', value: '14,50 €', sub: 'Tallink Silja', note: 'vsk. ei tiedossa' };

describe('FactsStrip', () => {
  it('a price with another shop is one button that asks for that shop', async () => {
    const onswap = vi.fn();
    const label = 'Hinta 14,50 €, Tallink Silja. Vuosikerta ei tiedossa. Näytä Alko';
    render(FactsStrip, { facts: [type, { ...price, swap: { to: 'alko', label }, tall: true }], onswap });
    await fireEvent.click(screen.getByRole('button', { name: label }));
    expect(onswap).toHaveBeenCalledExactlyOnceWith('alko');
  });
  it('without another shop there is nothing to tap, and the mark still shows', () => {
    render(FactsStrip, { facts: [type, price] });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('vsk. ei tiedossa')).toBeTruthy();
  });
  it('an empty line under a value takes no room', () => {
    const { container } = render(FactsStrip, { facts: [type] });
    expect(container.querySelector('.fsub')).toBeNull();
  });
});
