import { describe, expect, it } from 'vitest';
import { byId, demo, empty, huge, one, worst } from './index';

describe('fixtures', () => {
  it('has the expected sets', () => {
    expect(demo.map((w) => w.id)).toEqual(['laroque', 'schneider', 'piaff', 'rose', 'chablis', 'suduiraut', 'qvevri']);
    expect(empty).toEqual([]);
    expect(one).toHaveLength(1);
    expect(huge).toHaveLength(300);
    expect(worst.length).toBeGreaterThanOrEqual(8);
  });
  it('has unique wine ids and event ids per set', () => {
    for (const set of [demo, worst, huge]) {
      expect(new Set(set.map((w) => w.id)).size).toBe(set.length);
      const evs = set.flatMap((w) => w.events.map((e) => e.id));
      expect(new Set(evs).size).toBe(evs.length);
    }
  });
  it('converts prices by source', () => {
    expect(byId(demo, 'laroque').refPrice).toEqual({ amount: 32.9, source: 'alko', checkedAt: '2026-11-30' });
    expect(byId(demo, 'piaff').refPrice?.source).toBe('tallink_silja');
    const rose = byId(demo, 'rose');
    expect(rose.refPrice).toBeNull();
    expect(rose.events.find((e) => e.type === 'purchase')!.price).toBe(14.5);
  });
  it('splits names and places', () => {
    expect(byId(demo, 'schneider')).toMatchObject({ producer: 'Michel Schneider', name: 'Crémant Blanc de Blancs Brut', vintage: null });
    const m16 = byId(worst, 'mouton16');
    const m18 = byId(worst, 'mouton18');
    expect([m16.producer, m16.name]).toEqual([m18.producer, m18.name]);
    expect([m16.vintage, m18.vintage]).toEqual([2016, 2018]);
    expect(byId(worst, 'pax')).toMatchObject({ country: null, region: null, appellation: null, grapes: [], pairings: [] });
  });
  it('types grapes and events', () => {
    expect(byId(demo, 'laroque').grapes).toEqual([{ grape: 'Merlot', percent: 87 }, { grape: 'Cabernet Franc', percent: 13 }]);
    expect(byId(demo, 'schneider').grapes[0]).toEqual({ grape: 'Chardonnay' });
    expect(byId(demo, 'laroque').abv).toBe(14);
    const ev = byId(demo, 'laroque').events;
    expect(ev.map((e) => e.type)).toEqual(['consume', 'purchase']);
    expect(ev.every((e) => e.qty > 0 && !e.undone)).toBe(true);
    expect(byId(demo, 'laroque').lastPurchaseAt).toBe(ev[1].at);
    expect(byId(demo, 'laroque').reviews[0]).toEqual({ by: 'Momo', rating: 4, note: 'Erinomainen lampaan kanssa', eventId: null });
  });
  it('byId throws on unknown ids', () => {
    expect(() => byId(demo, 'nope')).toThrow();
  });
});
