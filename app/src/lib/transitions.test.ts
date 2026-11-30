import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from 'svelte';
import { fade, pop, push, rise, skipNextLeave } from './transitions';

const el = () => document.createElement('div');
const out = { direction: 'out' as const };
const inn = { direction: 'in' as const };

function mockReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn((q: string) => ({
    matches: reduce && q.includes('prefers-reduced-motion: reduce'),
    media: q,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

describe('layer transitions', () => {
  const realMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('push runs 380 ms and rise 500 ms on the drawer curve', () => {
    const p = push(el(), {}, inn);
    const r = rise(el(), {}, inn);
    expect(p.duration).toBe(380);
    expect(r.duration).toBe(500);
    // cubic-bezier(0.32, 0.72, 0, 1) is well past half way at the midpoint and exact at the ends
    for (const easing of [p.easing!, r.easing!]) {
      expect(easing(0)).toBeCloseTo(0, 5);
      expect(easing(1)).toBeCloseTo(1, 5);
      expect(easing(0.5)).toBeGreaterThan(0.85);
    }
  });

  it('becomes a 200 ms fade under reduced motion', () => {
    mockReducedMotion(true);
    for (const fn of [push, rise, pop]) {
      expect(fn(el(), {}, out).duration).toBe(200);
    }
  });

  it('skips one leave after a swipe has already moved the layer away, and only one', async () => {
    skipNextLeave();
    expect(push(el(), {}, inn).duration).toBe(380); // an entering layer does not use it up
    expect(push(el(), {}, out).duration).toBe(0);
    expect(push(el(), {}, out).duration).toBe(380);
    skipNextLeave();
    await tick();
    expect(rise(el(), {}, out).duration).toBe(500); // cleared once the update that used it is done
  });

  it('fade runs on the given duration', () => {
    expect(fade(el(), { duration: 300 }).duration).toBe(300);
  });
});
