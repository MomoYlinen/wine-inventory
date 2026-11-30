import { describe, expect, it } from 'vitest';
import { demo, one } from '../fixtures';
import { emptyCard, recentlyAdded } from './today';

describe('today', () => {
  it('recentlyAdded gives up to eight in-stock wines newest first, or fewer when asked', () => {
    expect(recentlyAdded(demo, 3)).toHaveLength(3);
    const stocked = demo.filter((w) => w.inStock > 0 && w.lastPurchaseAt).length;
    const r = recentlyAdded(demo);
    expect(r).toHaveLength(Math.min(8, stocked));
    expect(r.length).toBeGreaterThan(3);
    const times = r.map((w) => w.lastPurchaseAt!);
    expect(times).toEqual([...times].sort().reverse());
    expect(r.every((w) => w.inStock > 0)).toBe(true);
  });
  it('emptyCard leads an empty cellar to adding a wine', () => {
    expect(emptyCard([])).toEqual({ title: 'Kellari on tyhjä', body: 'Lisää ensimmäinen viini kuvaamalla etiketti.' });
  });
  it('emptyCard is gone once anything is in stock', () => {
    expect(emptyCard(demo)).toBeNull();
    expect(emptyCard(one)).toBeNull();
  });
});
