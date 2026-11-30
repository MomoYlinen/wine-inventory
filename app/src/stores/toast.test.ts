import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { dismiss, show, toast } from './toast';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { dismiss(); vi.useRealTimers(); });

describe('toast', () => {
  it('shows for 2600 ms without undo', () => {
    show('Valmis');
    expect(get(toast)?.text).toBe('Valmis');
    vi.advanceTimersByTime(2599);
    expect(get(toast)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(get(toast)).toBeNull();
  });
  it('shows for 4500 ms with undo', () => {
    const undo = vi.fn();
    show('Kumoa?', { undo });
    expect(get(toast)?.undo).toBe(undo);
    vi.advanceTimersByTime(4499);
    expect(get(toast)).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(get(toast)).toBeNull();
  });
  it('honours ms, and a new toast replaces the old one and its timer', () => {
    show('a', { ms: 1000 });
    vi.advanceTimersByTime(900);
    show('b', { ms: 1000 });
    vi.advanceTimersByTime(500);
    expect(get(toast)?.text).toBe('b');
    dismiss();
    expect(get(toast)).toBeNull();
  });
});
