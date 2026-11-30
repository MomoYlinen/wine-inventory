import { afterEach, describe, expect, it, vi } from 'vitest';
import { CACHE_PREFIX, clearAll, read, remove, save } from './offline';

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

describe('offline cache', () => {
  it('round-trips JSON under a key', () => {
    save('wine:1', { a: [1, 2] });
    expect(read('wine:1')).toEqual({ a: [1, 2] });
  });
  it('returns null for a missing or corrupt entry', () => {
    expect(read('wines')).toBeNull();
    localStorage.setItem('viinikellari:v1:wines', '{nope');
    expect(read('wines')).toBeNull();
  });
  it('stores under the versioned prefix and ignores unversioned entries', () => {
    expect(CACHE_PREFIX).toBe('viinikellari:v1:');
    save('wines', [1]);
    expect(localStorage.getItem('viinikellari:v1:wines')).toBe('[1]');
    localStorage.setItem('viinikellari:member', '{"id":"m"}');
    expect(read('member')).toBeNull();
  });
  it('clearAll removes every key of the app, versioned or not, and nothing else', () => {
    save('wines', [1]);
    save('wine:w1', { a: 1 });
    localStorage.setItem('viinikellari:wines', '[]');
    localStorage.setItem('other-app', 'keep');
    clearAll();
    expect(Object.keys(localStorage)).toEqual(['other-app']);
  });
  it('remove deletes one key', () => {
    save('member', { id: 'm' });
    remove('member');
    expect(read('member')).toBeNull();
  });
  it('ignores a failed save and a failed read', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(() => save('wines', [1])).not.toThrow();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(read('wines')).toBeNull();
  });
});
