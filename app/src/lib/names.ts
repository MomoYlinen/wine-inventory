import type { WineListItem } from './types';
import { TYPES } from './wineTypes';

export const title = (w: WineListItem): string => `${w.producer} ${w.name}`.trim();
export const vintageLabel = (w: WineListItem): string => (w.vintage == null ? 'NV' : String(w.vintage));
export const tileRegion = (w: WineListItem): string => w.appellation ?? w.region ?? w.country ?? TYPES[w.type].short;

export function origin(w: WineListItem): string | null {
  const place = [w.region, w.country].filter(Boolean).join(', ');
  const out = [w.appellation, place].filter(Boolean).join(' · ');
  return out || null;
}
