const NBSP = ' ';
const fiNumber = new Intl.NumberFormat('fi-FI', { maximumFractionDigits: 1 });
const fiMoney = new Intl.NumberFormat('fi-FI', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const helsinkiDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Helsinki', day: 'numeric', month: 'numeric', year: 'numeric',
});

const helsinkiMonth = new Intl.DateTimeFormat('fi-FI', { timeZone: 'Europe/Helsinki', month: 'long', year: 'numeric' });

export const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
export const bottles = (n: number): string => `${n} ${plural(n, 'pullo', 'pulloa')}`;
export const starCount = (n: number): string => `${n} ${plural(n, 'tähti', 'tähteä')}`;
export const wineCount = (n: number): string => `${n} ${plural(n, 'viini', 'viiniä')}`;
export const fiPercent = (n: number): string => `${fiNumber.format(n)}${NBSP}%`;
export const fiPrice = (n: number): string => `${fiMoney.format(n)}${NBSP}€`;

/** d.m.yyyy in Helsinki time; '' for a missing or unparseable date. */
export function fiDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = Object.fromEntries(helsinkiDate.formatToParts(d).map((x) => [x.type, x.value]));
  return `${Number(p.day)}.${Number(p.month)}.${p.year}`;
}

/** d.m. in Helsinki time ("1.12."); '' for a missing or unparseable date. */
export function fiShortDate(iso: string | null | undefined): string {
  const d = fiDate(iso);
  return d ? `${d.split('.').slice(0, 2).join('.')}.` : '';
}

export function greeting(hour: number): string {
  if (hour >= 5 && hour <= 9) return 'Hyvää huomenta';
  if (hour >= 10 && hour <= 16) return 'Hyvää päivää';
  if (hour >= 17 && hour <= 22) return 'Hyvää iltaa';
  return 'Hyvää yötä';
}

/** "Joulukuu 2026" (Helsinki time) for a month header; '' for a missing or unparseable date. */
export function fiMonthYear(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const text = helsinkiMonth.format(d);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
