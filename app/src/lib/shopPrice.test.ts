import { describe, expect, it } from 'vitest';
import { pickPrice, vintageMark } from './shopPrice';
import type { ShopPrice } from './types';

const p = (source: ShopPrice['source'], over: Partial<ShopPrice> = {}): ShopPrice => ({ source, amount: 10, checkedAt: null, vintage: null, ...over });

describe('vintageMark', () => {
  it('is silent for the same vintage, and for a wine and a price without one', () => {
    expect(vintageMark(2023, 2023)).toBeNull();
    expect(vintageMark(null, null)).toBeNull();
  });
  it('names another vintage, also when the wine has none', () => {
    const mark = { text: 'vsk. 2022', spoken: 'Hinta on vuosikerralle 2022' };
    expect(vintageMark(2021, 2022)).toEqual(mark);
    expect(vintageMark(null, 2022)).toEqual(mark);
  });
  it('says when the shop does not tell the vintage', () => {
    expect(vintageMark(2023, null)).toEqual({ text: 'vsk. ei tiedossa', spoken: 'Vuosikerta ei tiedossa' });
  });
});

describe('pickPrice', () => {
  const both = [p('alko'), p('tallink_silja')];
  it('takes the chosen shop', () => {
    expect(pickPrice(both, 'alko')!.source).toBe('alko');
    expect(pickPrice(both, 'tallink_silja')!.source).toBe('tallink_silja');
  });
  it('takes the other shop when the chosen one has no price', () => {
    expect(pickPrice([p('alko')], 'tallink_silja')!.source).toBe('alko');
    expect(pickPrice([p('tallink_silja')], 'alko')!.source).toBe('tallink_silja');
  });
  it('gives null without prices, also for a wine cached before there were any', () => {
    expect(pickPrice([], 'alko')).toBeNull();
    expect(pickPrice(undefined, 'alko')).toBeNull();
  });
});
