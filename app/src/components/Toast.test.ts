import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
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
    expect(screen.getByRole('status').classList.contains('show')).toBe(false);
    await waitFor(() => expect(screen.queryByText('Merkitty juoduksi')).toBeNull());
  });

  describe('leaving', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('keeps the last text while it leaves upward, then clears it after 400 ms', async () => {
      render(Toast);
      show('Lisätty kellariin');
      await tick();
      const region = screen.getByRole('status');
      expect(region.classList.contains('show')).toBe(true);
      vi.advanceTimersByTime(2600); // the store clears
      await tick();
      expect(region.classList.contains('show')).toBe(false);
      expect(region.textContent).toContain('Lisätty kellariin');
      vi.advanceTimersByTime(399);
      await tick();
      expect(region.textContent).toContain('Lisätty kellariin');
      vi.advanceTimersByTime(1);
      await tick();
      expect(region.textContent?.trim()).toBe('');
    });

    it('shows a new toast straight away when one arrives during the leave', async () => {
      render(Toast);
      show('Ensimmäinen');
      await tick();
      dismiss();
      await tick();
      vi.advanceTimersByTime(200);
      show('Toinen');
      await tick();
      const region = screen.getByRole('status');
      expect(region.classList.contains('show')).toBe(true);
      expect(region.textContent).toContain('Toinen');
      vi.advanceTimersByTime(300); // the first leave's clear must not wipe the new text
      await tick();
      expect(region.textContent).toContain('Toinen');
    });
  });
});
