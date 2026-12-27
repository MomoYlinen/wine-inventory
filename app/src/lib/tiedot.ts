import { fiDate, fiPercent } from './format';
import { pickPrice } from './shopPrice';
import type { ShopId, WineDetail } from './types';

type Tone = 0 | 1 | 2 | 3;
const MAX_BAR = 4;
const MAX_ROWS = 6;

const blank = (v: string | null | undefined): boolean => v == null || v.trim() === '';
const hasShare = (p: number | undefined): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0;

export interface TiedotView {
  hasAny: boolean;
  bar: { share: number; tone: Tone | 'rest' }[];
  barLabel: string;
  rows: { name: string; pct: string; tone: Tone | null }[];
  moreCount: number;
  style: string | null;
  pairings: string[];
  foot: null | { kind: 'unverified' | 'verified'; text: string };
}

export function tiedotView(w: WineDetail, opts: { showAllGrapes: boolean; shop?: ShopId }): TiedotView {
  const grapes = w.grapes
    .filter((g) => g && !blank(g.grape))
    .map((g) => ({ name: g.grape.trim(), percent: hasShare(g.percent) ? g.percent : null }))
    .sort((a, b) => (b.percent ?? 0) - (a.percent ?? 0));
  const known = grapes.filter((g) => g.percent != null);
  const sum = known.reduce((t, g) => t + g.percent!, 0);
  const top = known.slice(0, MAX_BAR);
  const rest = known.slice(MAX_BAR).reduce((t, g) => t + g.percent!, 0) + (sum < 97 ? 100 - sum : 0);
  const bar: TiedotView['bar'] = known.length === 0 ? [] : top.map((g, i) => ({ share: g.percent!, tone: i as Tone }));
  if (known.length > 0 && rest > 0) bar.push({ share: rest, tone: 'rest' });

  const rows = grapes.map((g) => {
    const i = top.indexOf(g);
    return { name: g.name, pct: g.percent == null ? '' : fiPercent(g.percent), tone: bar.length && i >= 0 ? (i as Tone) : null };
  });

  const seen = new Set<string>();
  const pairings = w.pairings
    .map((p) => (p ?? '').trim())
    .filter((p) => {
      const k = p.toLocaleLowerCase('fi');
      if (!p || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((p) => p.charAt(0).toLocaleUpperCase('fi') + p.slice(1));
  const style = blank(w.style) ? null : w.style!.trim();
  const hasAny = grapes.length > 0 || style != null || pairings.length > 0;

  let foot: TiedotView['foot'] = null;
  if (hasAny || !blank(w.description)) {
    const checked = fiDate((pickPrice(w.prices, opts.shop ?? 'alko') ?? w.refPrice)?.checkedAt);
    const date = checked ? ` · hinta tarkistettu ${checked}` : '';
    foot = w.specsVerified
      ? { kind: 'verified', text: `✓ Tarkistettu${date}` }
      : { kind: 'unverified', text: `Clauden täydentämä${date}` };
  }

  const cut = !opts.showAllGrapes && rows.length > MAX_ROWS;
  return {
    hasAny, bar, barLabel: known.map((g) => `${g.name} ${fiPercent(g.percent!)}`).join(', '),
    rows: cut ? rows.slice(0, MAX_ROWS) : rows, moreCount: cut ? rows.length : 0,
    style, pairings, foot,
  };
}
