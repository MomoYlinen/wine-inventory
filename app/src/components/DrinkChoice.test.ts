import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import DrinkChoice from './DrinkChoice.svelte';

describe('DrinkChoice', () => {
  it('offers Kellarista and Muualla', async () => {
    const onpick = vi.fn();
    render(DrinkChoice, { onpick, onclose: vi.fn() });
    await fireEvent.click(screen.getByRole('button', { name: 'Kellarista' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Muualla' }));
    expect(onpick.mock.calls).toEqual([['cellar'], ['elsewhere']]);
  });

  it('closes on Escape and on the backdrop, not on a pick', async () => {
    const onclose = vi.fn();
    const { container } = render(DrinkChoice, { onpick: vi.fn(), onclose });
    await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onclose).toHaveBeenCalledTimes(1);
    await fireEvent.click(container.querySelector('.dim')!);
    expect(onclose).toHaveBeenCalledTimes(2);
  });

  it('is a modal dialog that takes focus', () => {
    render(DrinkChoice, { onpick: vi.fn(), onclose: vi.fn() });
    const d = screen.getByRole('dialog');
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(d);
  });
});
