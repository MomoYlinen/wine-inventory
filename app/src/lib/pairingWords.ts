import type { PairingCard } from './types';

/** Viiniapuri's ready-made questions: on the chat's start screen, and the first three as chips on Tänään. */
export const QUESTIONS = ['Mitä grilliruoalle?', 'Mikä pitäisi juoda pian?', 'Kevyt viini alkuillaksi', 'Jotain juhlavaa lauantaille'];

const fi = new Intl.NumberFormat('fi-FI');

export const scanText = (total: number): string =>
  total === 1 ? 'Käyn läpi kellarin 1 viinin' : `Käyn läpi kellarin ${fi.format(total)} viiniä`;

export function detailsText(names: string[], more: number): { text: string; more: string } {
  return { text: `Katson tarkemmin: ${names.join(', ')}`, more: more > 0 ? `+${more}` : '' };
}

export const WEB_TEXT = 'Etsin tietoa ruokalajista';
export const SENDING_PHOTO_TEXT = 'Lähetän kuvaa';
export const PHOTO_TEXT = 'Katson kuvaa';

export function doneText(total: number, looked: number): string {
  if (total === 1) return 'Kävin läpi kellarin ainoan viinin';
  const base = `Kävin läpi ${fi.format(total)} viiniä`;
  return looked === 0 ? base : `${base}, joista ${fi.format(looked)} tarkemmin`;
}

export const countText = (inStock: number): string =>
  inStock === 1 ? 'viimeinen pullo' : `${fi.format(inStock)} pulloa`;

export function cardName(c: PairingCard): string {
  const parts = [c.title];
  if (c.vintage != null) parts.push(String(c.vintage));
  parts.push(countText(c.inStock));
  return `${c.label}: ${parts.join(', ')}`;
}
