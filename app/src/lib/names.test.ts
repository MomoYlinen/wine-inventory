import { describe, expect, it } from 'vitest';
import { byId, demo, worst } from '../fixtures';
import { origin, tilePlace, tileRegion, title, vintageLabel } from './names';

describe('names', () => {
  it('title joins producer and name', () => {
    expect(title(byId(demo, 'laroque'))).toBe('Château Laroque');
    expect(title(byId(demo, 'schneider'))).toBe('Michel Schneider Crémant Blanc de Blancs Brut');
  });
  it('vintageLabel', () => {
    expect(vintageLabel(byId(demo, 'laroque'))).toBe('2019');
    expect(vintageLabel(byId(demo, 'schneider'))).toBe('NV');
  });
  it('tileRegion falls back through place fields to the type name', () => {
    expect(tileRegion(byId(demo, 'laroque'))).toBe('Saint-Émilion Grand Cru');
    expect(tileRegion(byId(demo, 'schneider'))).toBe('Pfalz');
    expect(tileRegion({ ...byId(demo, 'laroque'), appellation: null, region: null })).toBe('Ranska');
    expect(tileRegion(byId(worst, 'pax'))).toBe('Oranssi');
  });
  it('tilePlace puts the vintage before the place when the tile shows a photo', () => {
    expect(tilePlace(byId(demo, 'laroque'), true)).toBe('2019 · Saint-Émilion Grand Cru');
    expect(tilePlace(byId(demo, 'schneider'), true)).toBe('Pfalz'); // no vintage: nothing to add
    expect(tilePlace(byId(demo, 'laroque'), false)).toBe('Saint-Émilion Grand Cru'); // the numerals show it
    expect(tilePlace(byId(worst, 'pax'), true)).toBe('2021 · Oranssi');
  });
  it('origin builds from existing parts only', () => {
    expect(origin(byId(demo, 'laroque'))).toBe('Saint-Émilion Grand Cru · Bordeaux, Ranska');
    expect(origin(byId(demo, 'schneider'))).toBe('Pfalz, Saksa');
    expect(origin(byId(demo, 'qvevri'))).toBe('Kakheti, Georgia');
    expect(origin(byId(worst, 'pax'))).toBeNull();
  });
});
