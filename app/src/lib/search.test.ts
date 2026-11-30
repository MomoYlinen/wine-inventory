import { describe, expect, it } from 'vitest';
import { byId, demo, worst } from '../fixtures';
import { matches, norm } from './search';

describe('search', () => {
  it('norm strips accents, case and extra spaces', () => {
    expect(norm('  Crémant   BLANC ')).toBe('cremant blanc');
  });
  it('matches ignoring accents', () => {
    expect(matches(byId(demo, 'schneider'), 'cremant')).toBe(true);
    expect(matches(byId(worst, 'egon'), 'muller')).toBe(true);
  });
  it('matches vintage, place fields and multiple words', () => {
    expect(matches(byId(demo, 'laroque'), '2019')).toBe(true);
    expect(matches(byId(demo, 'laroque'), 'bordeaux')).toBe(true);
    expect(matches(byId(demo, 'laroque'), 'ranska')).toBe(true);
    expect(matches(byId(demo, 'laroque'), 'emilion laroque')).toBe(true);
    expect(matches(byId(demo, 'laroque'), 'barolo')).toBe(false);
  });
  it('empty query matches everything', () => {
    expect(matches(byId(demo, 'laroque'), '  ')).toBe(true);
  });
});
