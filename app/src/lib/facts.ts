import { fiPercent, fiPrice } from './format';
import { pickPrice, vintageMark } from './shopPrice';
import type { ShopId, WineDetail } from './types';
import { TYPES } from './wineTypes';

export interface Fact {
  label: string; value: string; sub: string;
  /** The sub text is a link. */
  href?: string;
  /** A warning under the sub text: the price is for another vintage. */
  note?: string;
  /** Tapping the fact shows this shop's price; `label` is the whole button read aloud. */
  swap?: { to: ShopId; label: string };
  /** Keeps the height of a price with a note, so that switching shops does not move the page. */
  tall?: boolean;
}
export interface WindowView { range: string; status: 'ready' | 'young' | 'past'; text: string }

export const SOURCE = { alko: 'Alko', tallink_silja: 'Tallink Silja' } as const;

function priceFact(w: WineDetail, shop: ShopId): Fact | null {
  const p = pickPrice(w.prices, shop);
  if (p) {
    const mark = vintageMark(w.vintage, p.vintage);
    const fact: Fact = { label: 'Hinta', value: fiPrice(p.amount), sub: SOURCE[p.source], note: mark?.text };
    const other = w.prices!.find((q) => q.source !== p.source);
    if (!other) return fact;
    const label = `Hinta ${fact.value}, ${fact.sub}.${mark ? ` ${mark.spoken}.` : ''} Näytä ${SOURCE[other.source]}`;
    return { ...fact, swap: { to: other.source, label }, tall: w.prices!.some((q) => vintageMark(w.vintage, q.vintage)) };
  }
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

export function factsView(w: WineDetail, year: number, shop: ShopId = 'alko'): { facts: Fact[]; window: WindowView | null } {
  const facts: Fact[] = [{ label: 'Tyyppi', value: TYPES[w.type].short, sub: '' }];
  if (w.abv != null) facts.push({ label: 'Alkoholi', value: fiPercent(w.abv), sub: '' });
  const price = priceFact(w, shop);
  if (price) facts.push(price);
  return { facts, window: windowView(w, year) };
}
