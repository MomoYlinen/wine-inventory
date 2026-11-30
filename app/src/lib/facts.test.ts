import { describe, expect, it } from 'vitest';
import { byId, demo, huge, one, worst } from '../fixtures';
import { factsView } from './facts';

const all = [...demo, ...worst, ...one, ...huge];

describe('factsView', () => {
  it('shows type, alcohol and reference price with its source', () => {
    const v = factsView(byId(demo, 'laroque'), 2026);
    expect(v.facts.map((f) => f.label)).toEqual(['Tyyppi', 'Alkoholi', 'Hinta']);
    expect(v.facts[0]).toMatchObject({ value: 'Punainen' });
    expect(v.facts[1].value).toBe('14 %');
    expect(v.facts[2]).toMatchObject({ value: '32,90 €', sub: 'Alko' });
    expect(v.window).toEqual({ range: '2025–2035', status: 'ready', text: 'Juomavalmis' });
  });
  it('names Tallink Silja as a source', () => {
    expect(factsView(byId(demo, 'piaff'), 2026).facts.at(-1)!.sub).toBe('Tallink Silja');
  });
  it('shows a reference price without a source with no sub-line', () => {
    const w = byId(demo, 'laroque');
    const f = factsView({ ...w, refPrice: { ...w.refPrice!, source: null } }, 2026).facts.at(-1)!;
    expect(f).toEqual({ label: 'Hinta', value: '32,90\u00a0€', sub: '' });
  });
  it('falls back to the latest non-undone purchase price', () => {
    expect(factsView(byId(demo, 'rose'), 2026).facts.at(-1)).toMatchObject({ label: 'Hinta', sub: 'Ostohinta' });
    const w = { ...byId(worst, 'pax'), events: [
      { id: 'a', type: 'purchase' as const, qty: 1, price: 10, by: 'M', at: '2026-01-01T10:00:00Z', undone: false },
      { id: 'b', type: 'purchase' as const, qty: 1, price: 12, by: 'M', at: '2026-02-01T10:00:00Z', undone: false },
      { id: 'c', type: 'purchase' as const, qty: 1, price: 99, by: 'M', at: '2026-03-01T10:00:00Z', undone: true },
    ] };
    expect(factsView(w, 2026).facts.at(-1)).toMatchObject({ value: '12,00 €', sub: 'Ostohinta' });
  });
  it('leaves out missing facts and the window', () => {
    const v = factsView(byId(worst, 'pax'), 2026);
    expect(v.facts.map((f) => f.label)).toEqual(['Tyyppi']);
    expect(v.window).toBeNull();
  });
  it('classifies the window against the given year', () => {
    expect(factsView(byId(worst, 'muscadet'), 2026).window).toMatchObject({ status: 'past', text: 'Ohi parhaan' });
    expect(factsView(byId(demo, 'qvevri'), 2026).window).toMatchObject({ status: 'young', text: 'Kypsyy vielä' });
    expect(factsView(byId(demo, 'qvevri'), 2027).window!.status).toBe('ready');
    expect(factsView(byId(worst, 'muscadet'), 2019).window!.status).toBe('ready');
  });
  it('allows open ends', () => {
    const w = byId(demo, 'laroque');
    expect(factsView({ ...w, drinkUntil: null }, 2026).window!.range).toBe('2025–');
    expect(factsView({ ...w, drinkFrom: null }, 2026).window!.range).toBe('–2035');
    expect(factsView({ ...w, drinkFrom: null }, 2040).window!.status).toBe('past');
  });
  it('never says "Juo milloin vain" and prints no undefined/null/NaN', () => {
    for (const w of all) {
      const v = factsView(w, 2026);
      const strings = [...v.facts.flatMap((f) => [f.label, f.value, f.sub]), ...(v.window ? Object.values(v.window) : [])];
      for (const s of strings) expect(s).not.toMatch(/undefined|null|NaN|Juo milloin vain/);
    }
  });
});
