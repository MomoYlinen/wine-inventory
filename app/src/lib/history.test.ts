import { describe, expect, it } from 'vitest';
import { byId, demo, huge, one, worst } from '../fixtures';
import { historyView, reviewsView } from './history';
import type { WineDetail, WineEvent } from './types';

const ev = (id: string, type: WineEvent['type'], qty: number, by: string, undone = false): WineEvent =>
  ({ id, type, qty, price: null, by, at: '2026-11-30T12:00:00Z', undone });
const withEvents = (events: WineEvent[]): WineDetail => ({ ...byId(worst, 'pax'), events });

describe('historyView', () => {
  it('cuts beaucastel to 5 rows and reports the total', () => {
    const v = historyView(byId(worst, 'beaucastel'), false);
    expect(v.rows).toHaveLength(5);
    expect(v.moreCount).toBe(22);
    const full = historyView(byId(worst, 'beaucastel'), true);
    expect(full.rows).toHaveLength(22);
    expect(full.moreCount).toBe(0);
  });
  it('prints the three event kinds with a date', () => {
    const v = historyView(withEvents([ev('1', 'purchase', 2, 'Momo'), ev('2', 'consume', 1, 'Alex'), ev('3', 'adjust', 1, 'Momo'), ev('4', 'adjust', -1, 'Momo')]), false);
    expect(v.rows.map((r) => r.text)).toEqual(['Ostettu 2 · Momo', 'Juotu 1 · Alex', 'Korjattu +1 · Momo', 'Korjattu −1 · Momo']);
    expect(v.rows[0]).toMatchObject({ date: '30.11.2026', undone: false });
    expect(v.moreCount).toBe(0);
  });
  it('leaves out undone events', () => {
    const v = historyView(withEvents([ev('1', 'purchase', 2, 'Momo', true), ev('2', 'consume', 1, 'Alex')]), false);
    expect(v.rows.map((r) => r.text)).toEqual(['Juotu 1 · Alex']);
  });
  it('counts only visible events: 6 events with one undone shows 5 and no "more"', () => {
    const events = [...Array.from({ length: 5 }, (_, i) => ev(`e${i}`, 'consume', 1, 'M')), ev('u', 'consume', 1, 'M', true)];
    expect(historyView(withEvents(events), false)).toMatchObject({ moreCount: 0 });
  });
  it('prints no undefined/null/NaN for any fixture wine', () => {
    for (const w of [...demo, ...worst, ...one, ...huge]) {
      expect(JSON.stringify(historyView(w, true))).not.toMatch(/undefined|null|NaN/);
    }
  });
});

describe('historyView tastings', () => {
  const tasting = (id: string, by: string, at: string, mine = false) => ({ id, by, at, mine });
  it('merges tastings by date as "Juotu muualla" and gives only the caller\'s own an id to undo', () => {
    const w: WineDetail = {
      ...withEvents([ev('1', 'purchase', 2, 'Momo')]),
      tastings: [tasting('t1', 'Alice', '2026-12-01T10:00:00Z'), tasting('t2', 'Momo', '2026-11-20T10:00:00Z', true)],
    };
    const v = historyView(w, false);
    expect(v.rows.map((r) => r.text)).toEqual(['Juotu muualla · Alice', 'Ostettu 2 · Momo', 'Juotu muualla · Momo']);
    expect(v.rows[0]).toMatchObject({ date: '1.12.2026' });
    expect(v.rows.map((r) => r.tastingId)).toEqual([undefined, undefined, 't2']);
  });
  it('counts tastings toward the cut', () => {
    const tastings = Array.from({ length: 7 }, (_, i) => tasting(`t${i}`, 'A', `2026-11-${10 + i}T10:00:00Z`));
    expect(historyView({ ...withEvents([]), tastings }, false)).toMatchObject({ moreCount: 7 });
  });
});

describe('reviewsView', () => {
  it('long reviewer without stars', () => {
    const r = reviewsView(byId(worst, 'beaucastel'));
    expect(r[0]).toMatchObject({ name: 'Aleksandra Wiśniewska-Kowalczyk', stars: '', initial: 'A' });
    expect(r[0].note).toContain('Alexin');
    expect(r[1]).toMatchObject({ name: 'Momo', stars: '★★★★★', initial: 'M', note: null });
  });
  it('upper-cases and keeps the first grapheme whole', () => {
    const w = { ...byId(worst, 'pax'), reviews: [{ by: 'élodie', rating: null, note: null, eventId: null }, { by: '👩‍👩‍👧 Perhe', rating: 3, note: 'x', eventId: null }] };
    const r = reviewsView(w);
    expect(r[0].initial).toBe('É');
    expect(r[1].initial).toBe('👩‍👩‍👧');
    expect(r[1].stars).toBe('★★★');
  });
});
