import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { byId, demo, worst } from '../fixtures';
import TiedotCard from './TiedotCard.svelte';

const card = (w = byId(worst, 'beaucastel'), onverify = vi.fn()) => {
  const view = render(TiedotCard, { wine: w, onverify });
  return { ...view, onverify, rows: () => view.container.querySelectorAll('.grow') };
};

describe('TiedotCard', () => {
  it('shows six grape rows for Beaucastel and all thirteen after "Näytä kaikki (13)"', async () => {
    const { rows } = card();
    expect(rows().length).toBe(6);
    const more = screen.getByRole('button', { name: 'Näytä kaikki (13)' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await fireEvent.click(more);
    expect(rows().length).toBe(13);
    expect(screen.queryByRole('button', { name: /Näytä kaikki/ })).toBeNull();
  });

  it('draws the blend bar with a label for wines with shares, and none without', () => {
    const { container } = card(byId(demo, 'laroque'));
    const bar = container.querySelector('[role="img"]')!;
    expect(bar.getAttribute('aria-label')).toBe('Merlot 87\u00a0%, Cabernet Franc 13\u00a0%');
    expect(bar.querySelectorAll('span').length).toBe(2);
  });

  it('renders no bar when no grape has a share', () => {
    const { container } = card(byId(worst, 'card-no-percent'));
    expect(container.querySelector('[role="img"]')).toBeNull();
    expect(container.querySelectorAll('.grow').length).toBe(2);
  });

  it('names the card and prints style and pairings', () => {
    card(byId(demo, 'laroque'));
    expect(screen.getByRole('heading', { level: 2, name: 'Tiedot' })).toBeTruthy();
    expect(screen.getByText('Täyteläinen, kuiva, napakat tanniinit')).toBeTruthy();
    expect(screen.getByText('Kovat juustot')).toBeTruthy();
  });

  it('shows the empty text and no footer for a wine without details', () => {
    card(byId(worst, 'pax'));
    expect(screen.getByText('Tarkempia tietoja ei vielä ole. Pyydä Claudea täydentämään ne.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '✓ Tiedot oikein' })).toBeNull();
  });

  it('offers "Tiedot oikein" while unverified and calls onverify', async () => {
    const { onverify } = card(byId(demo, 'laroque'));
    expect(screen.getByText(/^Clauden täydentämä · hinta tarkistettu/)).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: '✓ Tiedot oikein' }));
    expect(onverify).toHaveBeenCalledTimes(1);
  });

  it('shows "✓ Tarkistettu" without a button once verified', () => {
    card(byId(worst, 'card-verified'));
    expect(screen.getByText('✓ Tarkistettu')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '✓ Tiedot oikein' })).toBeNull();
  });
});
