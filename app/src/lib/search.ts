import { title } from './names';
import type { WineListItem } from './types';

export const norm = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export function matches(w: WineListItem, q: string): boolean {
  const words = norm(q).split(' ').filter(Boolean);
  if (words.length === 0) return true;
  const hay = norm([title(w), w.vintage ?? '', w.appellation ?? '', w.region ?? '', w.country ?? ''].join(' '));
  return words.every((x) => hay.includes(x));
}
