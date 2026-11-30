import { describe, expect, it } from 'vitest';
import { cardName, countText, detailsText, doneText, PHOTO_TEXT, scanText, SENDING_PHOTO_TEXT, WEB_TEXT } from './pairingWords';
import type { PairingCard } from './types';

const NB = ' '; // Finnish number formatting groups thousands with a no-break space
const card = (o: Partial<PairingCard> = {}): PairingCard => ({
  wineId: 'w', label: 'Varma valinta', reason: 'r', title: 'Château de Beaucastel Rouge', vintage: 2019, type: 'red',
  region: null, inStock: 3, photoUrl: null, photoKind: null, ...o,
});

describe('pairing words', () => {
  it('scanText', () => {
    expect(scanText(62)).toBe('Käyn läpi kellarin 62 viiniä');
    expect(scanText(1)).toBe('Käyn läpi kellarin 1 viinin');
    expect(scanText(1284)).toBe(`Käyn läpi kellarin 1${NB}284 viiniä`);
  });
  it('detailsText', () => {
    expect(detailsText(['Beaucastel', 'Riscal'], 2)).toEqual({ text: 'Katson tarkemmin: Beaucastel, Riscal', more: '+2' });
    expect(detailsText(['Beaucastel'], 0)).toEqual({ text: 'Katson tarkemmin: Beaucastel', more: '' });
  });
  it('WEB_TEXT', () => expect(WEB_TEXT).toBe('Etsin tietoa ruokalajista'));
  it('SENDING_PHOTO_TEXT and PHOTO_TEXT', () => {
    expect(SENDING_PHOTO_TEXT).toBe('Lähetän kuvaa');
    expect(PHOTO_TEXT).toBe('Katson kuvaa');
  });
  it('doneText', () => {
    expect(doneText(62, 4)).toBe('Kävin läpi 62 viiniä, joista 4 tarkemmin');
    expect(doneText(1, 1)).toBe('Kävin läpi kellarin ainoan viinin');
    expect(doneText(1, 0)).toBe('Kävin läpi kellarin ainoan viinin');
    expect(doneText(62, 0)).toBe('Kävin läpi 62 viiniä');
    expect(doneText(1284, 8)).toBe(`Kävin läpi 1${NB}284 viiniä, joista 8 tarkemmin`);
  });
  it('countText', () => {
    expect(countText(3)).toBe('3 pulloa');
    expect(countText(1)).toBe('viimeinen pullo');
  });
  it('cardName', () => {
    expect(cardName(card())).toBe('Varma valinta: Château de Beaucastel Rouge, 2019, 3 pulloa');
    expect(cardName(card({ vintage: null, inStock: 1 }))).toBe('Varma valinta: Château de Beaucastel Rouge, viimeinen pullo');
  });
});
