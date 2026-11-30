const NBSP = ' ';
const fiNumber = new Intl.NumberFormat('fi-FI', { maximumFractionDigits: 1 });
const fiMoney = new Intl.NumberFormat('fi-FI', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const helsinkiDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Helsinki', day: 'numeric', month: 'numeric', year: 'numeric',
});

export const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
export const bottles = (n: number): string => `${n} ${plural(n, 'pullo', 'pulloa')}`;
export const wineCount = (n: number): string => `${n} ${plural(n, 'viini', 'viiniä')}`;
export const fiPercent = (n: number): string => `${fiNumber.format(n)}${NBSP}%`;
export const fiPrice = (n: number): string => `${fiMoney.format(n)}${NBSP}€`;

export function fiDate(iso: string): string {
  const p = Object.fromEntries(helsinkiDate.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${Number(p.day)}.${Number(p.month)}.${p.year}`;
}

export function greeting(hour: number): string {
  if (hour >= 5 && hour <= 9) return 'Hyvää huomenta';
  if (hour >= 10 && hour <= 16) return 'Hyvää päivää';
  if (hour >= 17 && hour <= 22) return 'Hyvää iltaa';
  return 'Hyvää yötä';
}
