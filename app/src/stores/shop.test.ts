import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CACHE_PREFIX } from '../lib/offline';

const load = async () => (await import('./shop')).shopChoice;

describe('shopChoice', () => {
  beforeEach(() => { localStorage.clear(); vi.resetModules(); });

  it('starts from Alko', async () => {
    expect(get(await load())).toBe('alko');
  });
  it('remembers the last choice on this phone', async () => {
    (await load()).set('tallink_silja');
    vi.resetModules();
    expect(get(await load())).toBe('tallink_silja');
  });
  it('an unknown saved value counts as Alko', async () => {
    localStorage.setItem(`${CACHE_PREFIX}shop`, '"vivino"');
    expect(get(await load())).toBe('alko');
  });
});
