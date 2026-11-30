import { render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Writable } from 'svelte/store';

const h = vi.hoisted(() => ({ offline: null as unknown as Writable<boolean> }));
vi.mock('../stores/wines', async () => {
  const { writable } = await import('svelte/store');
  h.offline = writable(false);
  return { offline: h.offline };
});

import OfflineBanner from './OfflineBanner.svelte';

describe('OfflineBanner', () => {
  beforeEach(() => h.offline.set(false));

  it('shows the exact text as a status while offline', () => {
    h.offline.set(true);
    render(OfflineBanner);
    const banner = screen.getByRole('status');
    expect(banner.textContent).toBe('Ei yhteyttä – näytetään viimeksi haetut tiedot');
  });

  it('shows nothing while online', () => {
    const { container } = render(OfflineBanner);
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.textContent?.trim()).toBe('');
  });
  // Component CSS is not applied under jsdom; the placement (no overlap with controls) is checked in e2e.
});
