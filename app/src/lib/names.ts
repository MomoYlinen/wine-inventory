import type { WineListItem } from './types';
import { TYPES } from './wineTypes';

export const title = (w: WineListItem): string => `${w.producer} ${w.name}`.trim();
export const vintageLabel = (w: WineListItem): string => (w.vintage == null ? 'NV' : String(w.vintage));
export const tileRegion = (w: WineListItem): string => w.appellation ?? w.region ?? w.country ?? TYPES[w.type].short;

/** The line under a tile's name. A photo tile has no big vintage numerals, so the vintage leads here. */
export const tilePlace = (w: WineListItem, showsPhoto: boolean): string =>
  showsPhoto && w.vintage != null ? `${w.vintage} · ${tileRegion(w)}` : tileRegion(w);

export function origin(w: WineListItem): string | null {
  const place = [w.region, w.country].filter(Boolean).join(', ');
  const out = [w.appellation, place].filter(Boolean).join(' · ');
  return out || null;
}

/** A list row's name: producer and name, then the vintage when there is one. */
export const rowTitle = (w: { producer: string; name: string; vintage: number | null }): string =>
  `${w.producer} ${w.name}`.trim() + (w.vintage == null ? '' : ` ${w.vintage}`);
