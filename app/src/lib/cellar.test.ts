import { describe, expect, it } from 'vitest';
import { byId, demo, empty, huge, worst } from '../fixtures';
import { cellarView } from './cellar';
import { title, vintageLabel } from './names';

const all = { filter: 'all', query: '', showFinished: false } as const;

describe('cellarView', () => {
  it('summarises the in-stock demo cellar', () => {
    const v = cellarView(demo, all);
    expect(v.summary).toEqual({ bottles: 10, wines: 6, text: '10 pulloa · 6 viiniä' });
    expect(v.meter[0]).toEqual({ type: 'spark', bottles: 4 });
    expect(v.groups[0]).toMatchObject({ type: 'spark', title: 'Kuohuvat', total: '4 pulloa' });
    expect(v.groups.flatMap((g) => g.wines).some((w) => w.id === 'chablis')).toBe(false);
    expect(v.empty).toBeNull();
  });
  it('orders groups by bottles then Finnish title', () => {
    const v = cellarView(demo, all);
    // red 2, rose 2, spark 4, sweet 1, orange 1: ties by title (Punaiset, Roseet / Jälkiruokaviinit, Oranssit)
    expect(v.groups.map((g) => g.title)).toEqual(['Kuohuvat', 'Punaiset', 'Roseet', 'Jälkiruokaviinit', 'Oranssit']);
  });
  it('shows finished wines last when asked', () => {
    const v = cellarView(demo, { ...all, showFinished: true });
    const white = v.groups.find((g) => g.title === 'Valkoiset')!;
    expect(white.total).toBe('loppunut');
    expect(white.wines.map((w) => w.id)).toEqual(['chablis']);
    expect(v.groups[v.groups.length - 1]).toBe(white);
    expect(v.summary.text).toBe('10 pulloa · 6 viiniä');
  });
  it('keeps summary and meter whole when filtering', () => {
    const v = cellarView(demo, { ...all, filter: 'red' });
    expect(v.groups.map((g) => g.type)).toEqual(['red']);
    expect(v.summary.bottles).toBe(10);
    expect(v.meter[0]).toEqual({ type: 'spark', bottles: 4 });
  });
  it('sorts inside a group: in stock first, then title, then vintage', () => {
    const v = cellarView(worst, { ...all, showFinished: true });
    const red = v.groups.find((g) => g.type === 'red')!;
    const ids = red.wines.map((w) => w.id);
    expect(Math.abs(ids.indexOf('mouton16') - ids.indexOf('mouton18'))).toBe(1);
    expect(ids.indexOf('mouton16')).toBeLessThan(ids.indexOf('mouton18'));
    const [a, b] = [byId(worst, 'mouton16'), byId(worst, 'mouton18')];
    expect(title(a)).toBe(title(b));
    expect(vintageLabel(a)).not.toBe(vintageLabel(b));
    const spark = v.groups.find((g) => g.type === 'spark')!;
    expect(spark.wines[spark.wines.length - 1].id).toBe('finished');
    expect(spark.total).toBe('1 pullo');
  });
  it('reports why the list is empty', () => {
    expect(cellarView([], all).empty).toBe('cellar');
    expect(cellarView(empty, all).empty).toBe('cellar');
    expect(cellarView(demo, { ...all, query: 'barolo' }).empty).toBe('search');
    expect(cellarView(demo, { ...all, filter: 'white' }).empty).toBe('filter');
    const drunk = demo.map((w) => ({ ...w, inStock: 0 }));
    expect(cellarView(drunk, all).empty).toBe('finished');
    expect(cellarView(drunk, { ...all, showFinished: true }).empty).toBeNull();
    expect(cellarView(demo, { ...all, query: 'cremant' }).groups[0].wines[0].id).toBe('schneider');
  });
  it('handles the huge set quickly', () => {
    const t = performance.now();
    const v = cellarView(huge, all);
    expect(performance.now() - t).toBeLessThan(50);
    expect(v.groups.length).toBeGreaterThan(0);
  });
});
