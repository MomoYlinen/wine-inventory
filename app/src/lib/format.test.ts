import { describe, expect, it } from 'vitest';
import { bottles, fiDate, fiShortDate, fiPercent, fiPrice, greeting, plural, wineCount } from './format';

describe('format', () => {
  it('plural picks by count', () => {
    expect(plural(1, 'a', 'b')).toBe('a');
    expect(plural(0, 'a', 'b')).toBe('b');
  });
  it('bottles and wineCount', () => {
    expect(bottles(1)).toBe('1 pullo');
    expect(bottles(24)).toBe('24 pulloa');
    expect(bottles(0)).toBe('0 pulloa');
    expect(wineCount(1)).toBe('1 viini');
    expect(wineCount(6)).toBe('6 viiniä');
  });
  it('fiPercent uses comma and NBSP, max one decimal', () => {
    expect(fiPercent(87.5)).toBe('87,5 %');
    expect(fiPercent(13)).toBe('13 %');
    expect(fiPercent(12.54)).toBe('12,5 %');
  });
  it('fiPrice uses two decimals and NBSP', () => {
    expect(fiPrice(32.9)).toBe('32,90 €');
    expect(fiPrice(895)).toBe('895,00 €');
  });
  it('fiShortDate formats d.m. and is empty for nothing', () => {
    expect(fiShortDate('2026-12-01T10:00:00Z')).toBe('1.12.');
    expect(fiShortDate(null)).toBe('');
  });

  it('fiDate formats d.m.yyyy', () => {
    expect(fiDate('2026-11-30T10:00:00Z')).toBe('30.11.2026');
    expect(fiDate('2026-12-01T12:00:00Z')).toBe('1.12.2026');
  });
  it('fiDate is empty for null, undefined, empty or unparseable input', () => {
    expect(fiDate(null)).toBe('');
    expect(fiDate(undefined)).toBe('');
    expect(fiDate('')).toBe('');
    expect(fiDate('eilen')).toBe('');
    expect(() => fiDate('2026-13-45')).not.toThrow();
    expect(fiDate('2026-13-45')).toBe('');
  });
  it('greeting by hour', () => {
    expect(greeting(5)).toBe('Hyvää huomenta');
    expect(greeting(9)).toBe('Hyvää huomenta');
    expect(greeting(10)).toBe('Hyvää päivää');
    expect(greeting(16)).toBe('Hyvää päivää');
    expect(greeting(17)).toBe('Hyvää iltaa');
    expect(greeting(18)).toBe('Hyvää iltaa');
    expect(greeting(22)).toBe('Hyvää iltaa');
    expect(greeting(23)).toBe('Hyvää yötä');
    expect(greeting(3)).toBe('Hyvää yötä');
  });
});
