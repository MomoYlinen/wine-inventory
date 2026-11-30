import { render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ReviewSheet from './ReviewSheet.svelte';

describe('ReviewSheet', () => {
  afterEach(() => vi.restoreAllMocks());

  it('binds its star buttons to reactive state (no binding_property_non_reactive warning)', () => {
    const warn = vi.spyOn(console, 'warn');
    render(ReviewSheet, { wineTitle: 'Château Laroque', saving: false, error: '', onsave: () => {}, onclose: () => {} });
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('binding_property_non_reactive'))).toEqual([]);
  });
});
