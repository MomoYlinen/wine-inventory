import { describe, expect, it } from 'vitest';
import { TYPES, TYPE_ORDER, typeFromDb, typeToDb } from './wineTypes';

describe('wineTypes', () => {
  it('maps database colours', () => {
    expect(typeFromDb('rosé')).toBe('rose');
    expect(typeFromDb('sparkling')).toBe('spark');
    expect(typeFromDb('red')).toBe('red');
    expect(typeFromDb('sweet')).toBe('sweet');
  });
  it('maps app types back to database colours', () => {
    expect(typeToDb('spark')).toBe('sparkling');
    expect(typeToDb('rose')).toBe('rosé');
    expect(typeToDb('red')).toBe('red');
    for (const t of TYPE_ORDER) expect(typeFromDb(typeToDb(t))).toBe(t);
  });
  it('has metadata for every type in order', () => {
    expect(TYPE_ORDER).toEqual(['red', 'white', 'spark', 'rose', 'orange', 'sweet']);
    expect(TYPES.spark).toMatchObject({ short: 'Kuohuva', plural: 'Kuohuvat', chip: 'Kuohuvat', color: '#D9B25F', onColor: '#3a2608' });
    expect(TYPES.sweet).toMatchObject({ short: 'Jälkiruoka', plural: 'Jälkiruokaviinit', chip: 'Jälkiruoka', color: '#C98A1E' });
    expect(TYPES.rose.plural).toBe('Roseet');
    expect(TYPES.red).toMatchObject({ color: '#8E1D3A', onColor: '#ffd9e2' });
    expect(TYPES.white).toMatchObject({ color: '#D2DB8E', onColor: '#2c3210' });
    expect(TYPES.rose).toMatchObject({ color: '#F09A8A', onColor: '#4a1b14' });
    expect(TYPES.orange).toMatchObject({ color: '#D9773A', onColor: '#3a1806' });
  });
});
