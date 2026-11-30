import { bottles, wineCount } from './format';
import { title } from './names';
import { matches } from './search';
import type { WineListItem, WineType } from './types';
import { TYPES, TYPE_ORDER } from './wineTypes';

export interface CellarGroup { type: WineType; title: string; total: string; wines: WineListItem[] }
export interface CellarView {
  summary: { bottles: number; wines: number; text: string };
  meter: { type: WineType; bottles: number }[];
  groups: CellarGroup[];
  /** cellar: no wines at all; finished: every wine is drunk (finished ones hidden). */
  empty: null | 'cellar' | 'finished' | 'search' | 'filter';
}
export interface CellarOpts { filter: WineType | 'all'; query: string; showFinished: boolean }

const fi = new Intl.Collator('fi');
const byVintage = (a: WineListItem, b: WineListItem) =>
  (a.vintage ?? Infinity) - (b.vintage ?? Infinity) || 0;

export function cellarView(wines: WineListItem[], opts: CellarOpts): CellarView {
  const perType = new Map<WineType, number>();
  let total = 0;
  let inStockWines = 0;
  for (const w of wines) {
    if (w.inStock <= 0) continue;
    total += w.inStock;
    inStockWines++;
    perType.set(w.type, (perType.get(w.type) ?? 0) + w.inStock);
  }
  const meter = TYPE_ORDER.filter((t) => perType.has(t))
    .map((type) => ({ type, bottles: perType.get(type)! }))
    .sort((a, b) => b.bottles - a.bottles);

  const byType = new Map<WineType, WineListItem[]>();
  for (const w of wines) {
    if (opts.filter !== 'all' && w.type !== opts.filter) continue;
    if (!opts.showFinished && w.inStock <= 0) continue;
    if (!matches(w, opts.query)) continue;
    (byType.get(w.type) ?? byType.set(w.type, []).get(w.type)!).push(w);
  }

  const groups: CellarGroup[] = [...byType].map(([type, list]) => {
    const count = list.reduce((n, w) => n + Math.max(w.inStock, 0), 0);
    const sorted = list
      .map((w) => ({ w, t: title(w) }))
      .sort((a, b) => Number(b.w.inStock > 0) - Number(a.w.inStock > 0) || fi.compare(a.t, b.t) || byVintage(a.w, b.w))
      .map((x) => x.w);
    return { type, title: TYPES[type].plural, total: count > 0 ? bottles(count) : 'loppunut', wines: sorted };
  });
  const stock = (g: CellarGroup) => g.wines.reduce((n, w) => n + Math.max(w.inStock, 0), 0);
  groups.sort((a, b) => Number(stock(b) > 0) - Number(stock(a) > 0) || stock(b) - stock(a) || fi.compare(a.title, b.title));

  let empty: CellarView['empty'] = null;
  if (groups.length === 0) {
    empty = opts.query.trim() ? 'search' : opts.filter !== 'all' ? 'filter' : wines.length > 0 ? 'finished' : 'cellar';
  }

  return {
    summary: { bottles: total, wines: inStockWines, text: `${bottles(total)} · ${wineCount(inStockWines)}` },
    meter, groups, empty,
  };
}
