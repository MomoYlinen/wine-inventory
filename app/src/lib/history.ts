import { fiDate } from './format';
import type { WineDetail, WineEvent } from './types';

const MAX_ROWS = 5;
const MINUS = '−';

function eventText(e: WineEvent): string {
  switch (e.type) {
    case 'purchase': return `Ostettu ${e.qty} · ${e.by}`;
    case 'consume': return `Juotu ${e.qty} · ${e.by}`;
    case 'adjust': return `Korjattu ${e.qty < 0 ? MINUS : '+'}${Math.abs(e.qty)} · ${e.by}`;
  }
}

export function historyView(
  w: WineDetail, showAll: boolean,
): { rows: { text: string; date: string; undone: boolean }[]; moreCount: number } {
  const all = w.events.filter((e) => !e.undone).map((e) => ({ text: eventText(e), date: fiDate(e.at), undone: false }));
  const cut = !showAll && all.length > MAX_ROWS;
  return { rows: cut ? all.slice(0, MAX_ROWS) : all, moreCount: cut ? all.length : 0 };
}

const graphemes = new Intl.Segmenter('fi', { granularity: 'grapheme' });

export function reviewsView(w: WineDetail): { initial: string; name: string; stars: string; note: string | null }[] {
  return w.reviews.map((r) => ({
    initial: (graphemes.segment(r.by.trim())[Symbol.iterator]().next().value?.segment ?? '').toLocaleUpperCase('fi'),
    name: r.by,
    stars: r.rating ? '★'.repeat(r.rating) : '',
    note: r.note,
  }));
}
