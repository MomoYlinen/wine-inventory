import type { WineDraft, WineType } from './types';

export function typeFromDb(color: string): WineType {
  if (color === 'sparkling') return 'spark';
  if (color === 'rosé') return 'rose';
  return color as WineType;
}

export function typeToDb(t: WineType): WineDraft['color'] {
  if (t === 'spark') return 'sparkling';
  if (t === 'rose') return 'rosé';
  return t;
}

export const TYPES: Record<WineType, { short: string; plural: string; chip: string; color: string; onColor: string }> = {
  red: { short: 'Punainen', plural: 'Punaiset', chip: 'Punaiset', color: '#8E1D3A', onColor: '#ffd9e2' },
  white: { short: 'Valkoinen', plural: 'Valkoiset', chip: 'Valkoiset', color: '#D2DB8E', onColor: '#2c3210' },
  spark: { short: 'Kuohuva', plural: 'Kuohuvat', chip: 'Kuohuvat', color: '#D9B25F', onColor: '#3a2608' },
  rose: { short: 'Rosé', plural: 'Roseet', chip: 'Roseet', color: '#F09A8A', onColor: '#4a1b14' },
  orange: { short: 'Oranssi', plural: 'Oranssit', chip: 'Oranssit', color: '#D9773A', onColor: '#3a1806' },
  sweet: { short: 'Jälkiruoka', plural: 'Jälkiruokaviinit', chip: 'Jälkiruoka', color: '#C98A1E', onColor: '#2e1d03' },
};

export const TYPE_ORDER: WineType[] = ['red', 'white', 'spark', 'rose', 'orange', 'sweet'];
