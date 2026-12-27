import { describe, expect, it } from 'vitest';
import { byId, demo, huge, one, worst } from '../fixtures';
import { tiedotView } from './tiedot';

const t = (id: string, showAllGrapes = false) => tiedotView(byId(worst, id), { showAllGrapes });
const all = [...demo, ...worst, ...one, ...huge];

describe('tiedotView', () => {
  it('1 beaucastel: four segments plus rest, six rows, total in moreCount', () => {
    const v = t('beaucastel');
    expect(v.bar).toHaveLength(5);
    expect(v.bar.at(-1)).toMatchObject({ tone: 'rest' });
    expect(v.bar.slice(0, 4).map((b) => b.tone)).toEqual([0, 1, 2, 3]);
    expect(v.rows).toHaveLength(6);
    expect(v.rows[0].tone).toBe(0);
    expect(v.rows[5].tone).toBeNull();
    expect(v.moreCount).toBe(13);
    expect(v.pairings).toHaveLength(9);
    const full = t('beaucastel', true);
    expect(full.rows).toHaveLength(13);
    expect(full.moreCount).toBe(0);
  });
  it('2 lone grape: [60, 40], english pairings capitalised, no style', () => {
    const v = t('card-lone-grape');
    expect(v.bar.map((b) => b.share)).toEqual([60, 40]);
    expect(v.bar[1].tone).toBe('rest');
    expect(v.style).toBeNull();
    expect(v.pairings).toEqual(['Lamb', 'Mushrooms', 'Hard cheese']);
  });
  it('3 no shares: empty bar, empty pct, no tone', () => {
    const v = t('card-no-percent');
    expect(v.bar).toEqual([]);
    expect(v.barLabel).toBe('');
    expect(v.rows.map((r) => r.pct)).toEqual(['', '']);
    expect(v.rows.map((r) => r.tone)).toEqual([null, null]);
  });
  it('4 partial shares: pct only where known, blank and repeated pairing removed', () => {
    const v = t('card-partial');
    expect(v.rows.find((r) => r.name === 'Grenache')!.pct).toBe('60 %');
    expect(v.rows.find((r) => r.name === 'Syrah')!.pct).toBe('');
    expect(v.pairings).toEqual(['Grilliruoka']);
    expect(v.barLabel).toBe('Grenache 60 %');
  });
  it('5 decimals and long names', () => {
    const v = t('card-long');
    expect(v.rows[0].pct).toBe('87,5 %');
    expect(v.rows[1].pct).toBe('12,5 %');
    expect(v.bar.map((b) => b.share)).toEqual([87.5, 12.5]);
    expect(v.pairings[0]).toContain('Comté ja Gruyère');
  });
  it('6 sum 104 with a 0 %: no rest segment, 0 % ignored', () => {
    const v = t('card-sum-104');
    expect(v.bar.map((b) => b.tone)).toEqual([0, 1]);
    const pv = v.rows.find((r) => r.name === 'Petit Verdot')!;
    expect(pv).toMatchObject({ pct: '', tone: null });
  });
  it('7 pax: nothing to show', () => {
    const v = t('pax');
    expect(v.hasAny).toBe(false);
    expect(v.foot).toBeNull();
    expect(v.rows).toEqual([]);
    expect(v.style).toBeNull();
  });
  it('8 verified without reference price', () => {
    expect(t('card-verified').foot).toEqual({ kind: 'verified', text: '✓ Tarkistettu' });
  });
  it('unverified with reference price date', () => {
    expect(tiedotView(byId(demo, 'laroque'), { showAllGrapes: false }).foot)
      .toEqual({ kind: 'unverified', text: 'Clauden täydentämä · hinta tarkistettu 30.11.2026' });
  });
  it('leaves out the price clause when the check date is missing or invalid', () => {
    const w = byId(demo, 'laroque');
    for (const checkedAt of [null, '', 'eilen']) {
      const v = tiedotView({ ...w, refPrice: { ...w.refPrice!, checkedAt } }, { showAllGrapes: false });
      expect(v.foot).toEqual({ kind: 'unverified', text: 'Clauden täydentämä' });
    }
  });
  it('the check date follows the shop on show', () => {
    const w = { ...byId(demo, 'laroque'), prices: [
      { source: 'alko' as const, amount: 24.99, vintage: null, checkedAt: '2026-12-27' },
      { source: 'tallink_silja' as const, amount: 15.95, vintage: null, checkedAt: '2026-12-20' },
    ] };
    expect(tiedotView(w, { showAllGrapes: false }).foot!.text).toContain('hinta tarkistettu 27.12.2026');
    expect(tiedotView(w, { showAllGrapes: false, shop: 'tallink_silja' }).foot!.text).toContain('hinta tarkistettu 20.12.2026');
  });
  it('only a description: hasAny false but foot present', () => {
    const w = { ...byId(worst, 'pax'), description: 'Kuvaus' };
    const v = tiedotView(w, { showAllGrapes: false });
    expect(v.hasAny).toBe(false);
    expect(v.foot).toEqual({ kind: 'unverified', text: 'Clauden täydentämä' });
  });
  it('blank style becomes null; pairings dedupe case-insensitively', () => {
    const w = { ...byId(worst, 'pax'), style: '  ', pairings: [' kala', 'KALA', 'Kala '] };
    const v = tiedotView(w, { showAllGrapes: false });
    expect(v.style).toBeNull();
    expect(v.pairings).toEqual(['Kala']);
    expect(v.hasAny).toBe(true);
  });
  it('exactly six grapes shows no "more"', () => {
    const grapes = Array.from({ length: 6 }, (_, i) => ({ grape: `G${i}`, percent: 10 }));
    expect(tiedotView({ ...byId(worst, 'pax'), grapes }, { showAllGrapes: false })).toMatchObject({ moreCount: 0 });
  });
  it('prints no undefined/null/NaN for any fixture wine', () => {
    for (const w of all) {
      for (const showAllGrapes of [false, true]) {
        const v = tiedotView(w, { showAllGrapes });
        for (const s of [v.barLabel, v.style ?? '', v.foot?.text ?? '', ...v.pairings, ...v.rows.map((r) => r.name + r.pct)]) {
          expect(s).not.toMatch(/undefined|null|NaN/);
        }
      }
    }
  });
});
