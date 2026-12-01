const FALLBACK = 'Jokin meni vikaan. Yritä uudelleen.';

// One Finnish text per error code the database (or the app itself) can raise.
const TEXTS: Record<string, string> = {
  out_of_stock: 'Pulloja ei ole enää jäljellä.',
  not_a_member: 'Tällä tunnuksella ei ole pääsyä viinikellariin.',
  exact_duplicate: 'Tämä viini on jo kellarissa.',
  invalid_color: 'Viinin tyyppi ei kelpaa.',
  invalid_merge: 'Viinejä ei voi yhdistää.',
  invalid_quantity: 'Pullojen määrä ei kelpaa.',
  invalid_rating: 'Arvosana ei kelpaa.',
  invalid_token: 'Kuvan lähetyslinkki on vanhentunut. Yritä uudelleen.',
  invalid_value: 'Arvo ei kelpaa.',
  invalid_vintage: 'Vuosikerta ei kelpaa.',
  missing_field: 'Pakollinen tieto puuttuu.',
  note_required: 'Kirjoita muistiinpano tai anna arvosana.',
  nothing_to_undo: 'Ei mitään kumottavaa.',
  stock_would_go_negative: 'Pullojen määrä ei voi mennä alle nollan.',
  undo_would_go_negative: 'Toimintoa ei voi kumota, koska pulloja ei olisi tarpeeksi.',
  unknown_field: 'Tietoa ei voi muuttaa.',
  wine_merged: 'Tämä viini on yhdistetty toiseen viiniin.',
  wine_not_found: 'Viiniä ei löytynyt.',
  wish_not_found: 'Toivetta ei löytynyt.',
  tasting_not_found: 'Merkintää ei löytynyt.',
  note_too_long: 'Muistiinpano on liian pitkä (enintään 500 merkkiä).',
  invalid_kind: 'Jokin meni vikaan. Yritä uudelleen.',
  read_limit: 'Päivän lukuraja on täynnä. Täytä tiedot itse tai kokeile huomenna.',
  fetch_limit: 'Kuvaa ei voitu hakea.',
  network: 'Yhteys katkesi. Yritä uudelleen.',
  chat_cut: 'Yhteys katkesi kesken vastauksen.',
  chat_limit: 'Tämän päivän kysymykset on käytetty. Uusia voi kysyä taas huomenna.',
  chat_too_long: 'Keskustelu on jo pitkä. Aloita uusi, niin jatketaan.',
  chat_failed: 'Vastausta ei saatu. Yritä uudelleen.',
  chat_photo: 'Kuvaa ei voitu lukea. Kokeile toista kuvaa.',
  chat_photos_full: 'Yhteen keskusteluun mahtuu neljä kuvaa. Aloita uusi keskustelu, niin voit lähettää lisää.',
  chat_offline: 'Viiniapuri vaatii yhteyden.',
  session_expired: 'Kirjautuminen on vanhentunut. Kirjaudu uudelleen.',
};

export function errorText(code: string): string {
  return Object.prototype.hasOwnProperty.call(TEXTS, code) ? TEXTS[code] : FALLBACK;
}

export class AppError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message ?? errorText(code));
    this.name = 'AppError';
    this.code = code;
  }
}
