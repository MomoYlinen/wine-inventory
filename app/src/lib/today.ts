import type { WineListItem } from './types';

/** The newest stocked wines, newest first (the "Viimeksi lisätyt" shelf shows eight). */
export function recentlyAdded(wines: WineListItem[], limit = 8): WineListItem[] {
  return wines
    .filter((w) => w.inStock > 0 && w.lastPurchaseAt)
    .sort((a, b) => b.lastPurchaseAt!.localeCompare(a.lastPurchaseAt!))
    .slice(0, limit);
}

/** Tänään for an empty cellar: one card that leads to adding the first wine; null once anything is in stock. */
export function emptyCard(wines: WineListItem[]): { title: string; body: string } | null {
  if (wines.some((w) => w.inStock > 0)) return null;
  return { title: 'Kellari on tyhjä', body: 'Lisää ensimmäinen viini kuvaamalla etiketti.' };
}
