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

export interface HistoryRow { text: string; date: string; undone: boolean; /** The caller's own tasting: what "Poista" undoes. */ tastingId?: string }

/** Stock events and tastings, newest first; entries of the same moment keep their order (events first). */
export function historyView(w: WineDetail, showAll: boolean): { rows: HistoryRow[]; moreCount: number } {
  const dated: { at: number; row: HistoryRow }[] = [
    ...w.events.filter((e) => !e.undone).map((e) => ({ at: Date.parse(e.at) || 0, row: { text: eventText(e), date: fiDate(e.at), undone: false } })),
    ...(w.tastings ?? []).map((t) => ({
      at: Date.parse(t.at) || 0,
      row: { text: `Juotu muualla · ${t.by}`, date: fiDate(t.at), undone: false, ...(t.mine ? { tastingId: t.id } : {}) },
    })),
  ];
  const all = dated.map((d, i) => ({ ...d, i })).sort((a, b) => b.at - a.at || a.i - b.i).map((d) => d.row);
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
