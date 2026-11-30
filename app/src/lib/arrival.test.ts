import { describe, expect, it } from 'vitest';
import { takeArrival } from './arrival';

describe('arrival', () => {
  it('is granted once per app launch', () => {
    expect(takeArrival()).toBe(true);
    expect(takeArrival()).toBe(false);
    expect(takeArrival()).toBe(false);
  });
});
