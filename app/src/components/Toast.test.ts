import { fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Toast from './Toast.svelte';
import { dismiss, show } from '../stores/toast';

describe('Toast', () => {
  afterEach(() => dismiss());

  it('is a polite live region and shows the text', async () => {
    render(Toast);
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    show('Lisätty');
    expect(await screen.findByText('Lisätty')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Kumoa' })).toBeNull();
  });

  it('runs the undo and dismisses', async () => {
    const undo = vi.fn();
    render(Toast);
    show('Merkitty juoduksi', { undo });
    await fireEvent.click(await screen.findByRole('button', { name: 'Kumoa' }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Merkitty juoduksi')).toBeNull();
  });
});
