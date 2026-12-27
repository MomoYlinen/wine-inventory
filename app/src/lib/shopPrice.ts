import type { ShopId, ShopPrice } from './types';

/** What to say about a price's vintage beside the wine's own; null when there is nothing to say. */
export function vintageMark(wine: number | null, price: number | null): { text: string; spoken: string } | null {
  if (wine === price) return null;
  if (price === null) return { text: 'vsk. ei tiedossa', spoken: 'Vuosikerta ei tiedossa' };
  return { text: `vsk. ${price}`, spoken: `Hinta on vuosikerralle ${price}` };
}

/** The chosen shop's price, else the other shop's. */
export const pickPrice = (prices: ShopPrice[] | undefined, shop: ShopId): ShopPrice | null =>
  prices?.find((p) => p.source === shop) ?? prices?.[0] ?? null;
