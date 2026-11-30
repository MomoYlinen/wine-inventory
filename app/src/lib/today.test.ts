import { describe, expect, it } from 'vitest';
import { demo, one } from '../fixtures';
import { mainCard, recentlyAdded } from './today';

describe('today', () => {
  it('recentlyAdded gives three in-stock wines newest first', () => {
    const r = recentlyAdded(demo);
    expect(r).toHaveLength(3);
    const times = r.map((w) => w.lastPurchaseAt!);
    expect(times).toEqual([...times].sort().reverse());
    expect(r.every((w) => w.inStock > 0)).toBe(true);
  });
  it('mainCard for an empty cellar', () => {
    expect(mainCard([])).toEqual({ title: 'Kellari on tyhjä', body: 'Lisää ensimmäinen viini kuvaamalla etiketti.', target: 'add' });
  });
  it('mainCard for a stocked cellar', () => {
    expect(mainCard(demo)).toEqual({ title: 'Mitä avataan tänään?', body: '10 pulloa · 6 viiniä kellarissa', target: 'cellar' });
    expect(mainCard(one).body).toBe('1 pullo · 1 viini kellarissa');
  });
});
