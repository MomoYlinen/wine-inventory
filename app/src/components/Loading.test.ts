import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Loading from './Loading.svelte';

describe('Loading', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is read out at once but only shows on screen after 400 ms, so fast loads do not flash it', async () => {
    render(Loading);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Ladataan…');
    expect(status.classList.contains('sr')).toBe(true);
    vi.advanceTimersByTime(399);
    await tick();
    expect(status.classList.contains('sr')).toBe(true);
    vi.advanceTimersByTime(1);
    await tick();
    expect(status.classList.contains('sr')).toBe(false);
  });

  it('stops its timer when the load ends first', () => {
    const { unmount } = render(Loading);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
