import { fiPercent, fiPrice } from './format';
import type { WineDetail } from './types';
import { TYPES } from './wineTypes';

export interface Fact { label: string; value: string; sub: string; /** The sub text is a link. */ href?: string }
export interface WindowView { range: string; status: 'ready' | 'young' | 'past'; text: string }

export const SOURCE = { alko: 'Alko', tallink_silja: 'Tallink Silja' } as const;

function priceFact(w: WineDetail): Fact | null {
  if (w.refPrice) {
    const src = w.refPrice.source;
    return { label: 'Hinta', value: fiPrice(w.refPrice.amount), sub: src && SOURCE[src] ? SOURCE[src] : '' };
  }
  const bought = w.events
    .filter((e) => e.type === 'purchase' && !e.undone && e.price != null)
    .sort((a, b) => b.at.localeCompare(a.at))[0];
  return bought ? { label: 'Hinta', value: fiPrice(bought.price!), sub: 'Ostohinta' } : null;
}

function windowView(w: WineDetail, year: number): WindowView | null {
  return drinkWindow(w.drinkFrom, w.drinkUntil, year);
}

/** The drinking window row: its range and whether it is open, young or past. */
export function drinkWindow(from: number | null | undefined, until: number | null | undefined, year: number): WindowView | null {
  if (from == null && until == null) return null;
  const range = `${from ?? ''}–${until ?? ''}`;
  if (until != null && until < year) return { range, status: 'past', text: 'Ohi parhaan' };
  if (from != null && from > year) return { range, status: 'young', text: 'Kypsyy vielä' };
  return { range, status: 'ready', text: 'Juomavalmis' };
}

export function factsView(w: WineDetail, year: number): { facts: Fact[]; window: WindowView | null } {
  const facts: Fact[] = [{ label: 'Tyyppi', value: TYPES[w.type].short, sub: '' }];
  if (w.abv != null) facts.push({ label: 'Alkoholi', value: fiPercent(w.abv), sub: '' });
  const price = priceFact(w);
  if (price) facts.push(price);
  return { facts, window: windowView(w, year) };
}
