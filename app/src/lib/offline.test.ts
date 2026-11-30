import { afterEach, describe, expect, it, vi } from 'vitest';
import { read, save } from './offline';

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

describe('offline cache', () => {
  it('round-trips JSON under a key', () => {
    save('wine:1', { a: [1, 2] });
    expect(read('wine:1')).toEqual({ a: [1, 2] });
  });
  it('returns null for a missing or corrupt entry', () => {
    expect(read('wines')).toBeNull();
    localStorage.setItem('viinikellari:wines', '{nope');
    expect(read('wines')).toBeNull();
  });
  it('ignores a failed save and a failed read', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(() => save('wines', [1])).not.toThrow();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(read('wines')).toBeNull();
  });
});
