import { describe, expect, it } from 'vitest';
import type { WineListItem, WineType } from './types';
import { centreOut, footTop, localDay, pickShelf, slotLefts } from './shelf';

const TYPES: WineType[] = ['red', 'white', 'spark', 'rose', 'orange', 'sweet'];

function wine(i: number, over: Partial<WineListItem> = {}): WineListItem {
  return {
    id: `w${i}`, producer: `P${i}`, name: `N${i}`, vintage: 2020, type: TYPES[i % 3], country: null, region: null,
    appellation: null, inStock: 1 + (i % 4), specsVerified: true, photoPath: `p${i}.webp`, photoUrl: `https://x/${i}.webp`,
    photoKind: 'web', lastPurchaseAt: null, ...over,
  };
}

const twelve = Array.from({ length: 12 }, (_, i) => wine(i));

describe('pickShelf', () => {
  it('is the same all day and changes the next day', () => {
    expect(pickShelf(twelve, '2026-11-30').map((w) => w.id)).toEqual(pickShelf(twelve, '2026-11-30').map((w) => w.id));
    expect(pickShelf(twelve, '2026-11-30').map((w) => w.id)).not.toEqual(pickShelf(twelve, '2026-12-01').map((w) => w.id));
  });

  it('takes at most seven and shows every type before any type repeats', () => {
    const picked = pickShelf(twelve, '2026-11-30');
    expect(picked).toHaveLength(7);
    expect(new Set(picked.slice(0, 3).map((w) => w.type)).size).toBe(3);
  });

  it('skips finished wines and wines without a studio photo while any studio photo exists', () => {
    const set = [wine(1), wine(2, { inStock: 0 }), wine(3, { photoKind: 'own' }), wine(4, { photoKind: null, photoUrl: null })];
    expect(pickShelf(set, '2026-11-30').map((w) => w.id)).toEqual(['w1']);
  });

  it('falls back to stocked wines when none has a studio photo, and to nothing for an empty cellar', () => {
    const own = Array.from({ length: 9 }, (_, i) => wine(i, { photoKind: 'own' }));
    expect(pickShelf(own, '2026-11-30')).toHaveLength(7);
    expect(pickShelf([], '2026-11-30')).toEqual([]);
  });
});

describe('centreOut', () => {
  it('puts the first in the middle and the rest outwards, right then left', () => {
    expect(centreOut(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toEqual(['g', 'e', 'c', 'a', 'b', 'd', 'f']);
    expect(centreOut(['a'])).toEqual(['a']);
    expect(centreOut(['a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('layout', () => {
  it('centres 52 px slots in the row', () => {
    expect(slotLefts(7, 390)).toEqual([13, 65, 117, 169, 221, 273, 325]);
    expect(slotLefts(1, 390)).toEqual([169]);
  });

  it('stands a photo on the floor by its foot', () => {
    expect(footTop(360, 220)).toBeCloseTo(360 - (220 * 998) / 1100, 6);
  });

  it('names the local day', () => {
    expect(localDay(new Date(2026, 10, 30, 23, 59))).toBe('2026-11-30');
    expect(localDay(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});
