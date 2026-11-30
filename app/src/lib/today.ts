import { bottles, wineCount } from './format';
import type { WineListItem } from './types';

/** The newest stocked wines, newest first (the "Viimeksi lisätyt" shelf shows eight). */
export function recentlyAdded(wines: WineListItem[], limit = 8): WineListItem[] {
  return wines
    .filter((w) => w.inStock > 0 && w.lastPurchaseAt)
    .sort((a, b) => b.lastPurchaseAt!.localeCompare(a.lastPurchaseAt!))
    .slice(0, limit);
}

export function mainCard(wines: WineListItem[]): { title: string; body: string; target: 'chat' | 'add' } {
  const stocked = wines.filter((w) => w.inStock > 0);
  if (stocked.length === 0) {
    return { title: 'Kellari on tyhjä', body: 'Lisää ensimmäinen viini kuvaamalla etiketti.', target: 'add' };
  }
  const n = stocked.reduce((s, w) => s + w.inStock, 0);
  return { title: 'Mitä avataan tänään?', body: `${bottles(n)} · ${wineCount(stocked.length)} kellarissa`, target: 'chat' };
}
