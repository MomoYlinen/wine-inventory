import { describe, expect, it } from 'vitest';
import { AppError, errorText } from './errors';

const CODES = [
  'exact_duplicate', 'invalid_color', 'invalid_merge', 'invalid_quantity', 'invalid_rating', 'invalid_token',
  'invalid_value', 'invalid_vintage', 'missing_field', 'not_a_member', 'note_required', 'nothing_to_undo',
  'out_of_stock', 'read_limit', 'stock_would_go_negative', 'undo_would_go_negative', 'unknown_field',
  'wine_merged', 'wine_not_found', 'wish_not_found', 'tasting_not_found', 'note_too_long', 'network', 'session_expired',
];

describe('errorText', () => {
  it('has the fixed texts', () => {
    expect(errorText('out_of_stock')).toBe('Pulloja ei ole enää jäljellä.');
    expect(errorText('not_a_member')).toBe('Tällä tunnuksella ei ole pääsyä viinikellariin.');
    expect(errorText('network')).toBe('Yhteys katkesi. Yritä uudelleen.');
  });
  it('has the wishlist and tasting texts', () => {
    expect(errorText('wish_not_found')).toBe('Toivetta ei löytynyt.');
    expect(errorText('tasting_not_found')).toBe('Merkintää ei löytynyt.');
    expect(errorText('note_too_long')).toBe('Muistiinpano on liian pitkä (enintään 500 merkkiä).');
  });
  it('has the same generic text for invalid_kind', () => {
    expect(errorText('invalid_kind')).toBe('Jokin meni vikaan. Yritä uudelleen.');
  });
  it('has the chat photo texts', () => {
    expect(errorText('chat_photo')).toBe('Kuvaa ei voitu lukea. Kokeile toista kuvaa.');
    expect(errorText('chat_photos_full')).toBe('Yhteen keskusteluun mahtuu neljä kuvaa. Aloita uusi keskustelu, niin voit lähettää lisää.');
  });
  it('falls back for unknown codes, including prototype names, without English words', () => {
    for (const c of ['nonsense', 'constructor', 'toString']) {
      const t = errorText(c);
      expect(t).toBe('Jokin meni vikaan. Yritä uudelleen.');
      for (const w of ['error', 'failed', 'invalid']) expect(t.toLowerCase()).not.toContain(w);
    }
  });
  it('has a Finnish text, never the fallback, for every code', () => {
    for (const c of CODES) {
      const t = errorText(c);
      expect(t, c).not.toBe('Jokin meni vikaan. Yritä uudelleen.');
      expect(t, c).toMatch(/[.]$/);
      for (const w of ['error', 'failed', 'invalid']) expect(t.toLowerCase(), c).not.toContain(w);
    }
  });
});

describe('AppError', () => {
  it('carries the code and uses its text as message', () => {
    const e = new AppError('out_of_stock');
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('out_of_stock');
    expect(e.message).toBe('Pulloja ei ole enää jäljellä.');
  });
});
