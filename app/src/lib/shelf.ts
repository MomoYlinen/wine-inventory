import type { WineListItem } from './types';

/**
 * The Tänään shelf (home shelf design). Every studio (`web`) photo is an 800×1100 cut-out whose bottle meets its
 * mirrored reflection at y 998, so a photo stands on the floor when its top is `floor − height × FOOT`.
 */
export const FOOT = 998 / 1100;
/** Distance between bottle centres on the shelf, px. */
export const SLOT = 52;

/** FNV-1a, 32 bit: a stable order per day without randomness. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Up to `max` bottles for the shelf, a different pick each `day` (YYYY-MM-DD). Stocked wines with a studio photo;
 * if there are none, stocked wines of any kind (drawn as placeholders). One of each wine type first, then the
 * most bottles in stock; the day's hash orders the types and breaks ties.
 */
export function pickShelf(wines: WineListItem[], day: string, max = 7): WineListItem[] {
  const stocked = wines.filter((w) => w.inStock > 0);
  const studio = stocked.filter((w) => w.photoKind === 'web' && w.photoUrl);
  const pool = (studio.length > 0 ? studio : stocked)
    .map((w) => ({ w, h: hash(day + w.id) }))
    .sort((a, b) => b.w.inStock - a.w.inStock || a.h - b.h);
  const firsts: typeof pool = [];
  const seen = new Set<string>();
  for (const p of pool) {
    if (!seen.has(p.w.type)) {
      seen.add(p.w.type);
      firsts.push(p);
    }
  }
  firsts.sort((a, b) => hash(day + a.w.type) - hash(day + b.w.type));
  const rest = pool.filter((p) => !firsts.includes(p));
  return [...firsts, ...rest].slice(0, max).map((p) => p.w);
}

/** Items in slot order, left to right: the first in the middle, then one right, one left, outwards. */
export function centreOut<T>(items: T[]): T[] {
  const n = items.length;
  const out = new Array<T>(n);
  const mid = Math.floor((n - 1) / 2);
  items.forEach((item, i) => {
    const step = Math.ceil(i / 2);
    out[i % 2 === 1 ? mid + step : mid - step] = item;
  });
  return out;
}

/** Left edge of each slot, the row centred in `width`. */
export function slotLefts(n: number, width: number): number[] {
  const start = width / 2 - (n * SLOT) / 2;
  return Array.from({ length: n }, (_, i) => start + i * SLOT);
}

/** Top of a studio photo `imageHeight` tall whose bottle stands on `floorY`. */
export function footTop(floorY: number, imageHeight: number): number {
  return floorY - imageHeight * FOOT;
}

export function localDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
