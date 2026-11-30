import type { PairingCard, WineType } from '../lib/types';

// The data sets `demo`, `worst`, `one` and `none` of docs/design/viinikellari-canvas/Chat.dc.html, as the
// app receives them. The mockup's "photo: true" cards get a photo URL; the others are drawn in their type colour.

export interface PairingSet {
  question: string;
  answer: string;
  cards: PairingCard[];
  followUps: string[];
}

const PHOTO = 'https://example.test/bottle.png';

function card(
  wineId: string, label: string, title: string, vintage: number | null, region: string | null, inStock: number,
  reason: string, look: WineType | 'photo',
): PairingCard {
  const photo = look === 'photo';
  return {
    wineId, label, reason, title, vintage, region, inStock,
    type: photo ? 'red' : look,
    photoUrl: photo ? PHOTO : null,
    photoKind: photo ? 'web' : null,
  };
}

export const demo: PairingSet = {
  question: 'Teen tänään picanhaa, mitä avataan?',
  answer: 'Picanhan rasvainen, grillattu pinta kaipaa tanniinia ja kypsää hedelmää. Kellarista löytyy kolme hyvää suuntaa:',
  cards: [
    card('beaucastel', 'Varma valinta', 'Château de Beaucastel Rouge', 2019, 'Châteauneuf-du-Pape', 3,
      'Tanniinit leikkaavat rasvaa. Enna antoi tälle viimeksi viisi tähteä.', 'photo'),
    card('riscal', 'Juo pian', 'Marqués de Riscal Reserva', 2016, 'Rioja', 2,
      'Kypsä ja pehmeä, sopii grilliin. Juomaikkuna päättyy 2027.', 'red'),
    card('mouton', 'Juhlavampi', 'Château Mouton Rothschild', 2016, 'Pauillac', 1,
      'Upea pari, jos illassa on aihetta juhlaan.', 'photo'),
  ],
  followUps: ['Jotain kevyempää', 'Entä valkoinen?', 'Sopiiko kuohuva?'],
};

export const worst: PairingSet = {
  question: 'Meille tulee lauantaina kahdeksan hengen illallinen: alkuun savulohta ja mätiä, pääruoaksi karitsanpaistia rosmariinilla ja valkosipulilla, lisäksi uunijuureksia ja jälkiruoaksi suklaakakkua. Mitä näistä kannattaisi avata ja missä järjestyksessä?',
  answer: 'Illallisessa on neljä hyvin erilaista ruokaa, joten yksi viini ei riitä kaikkeen. Savulohi ja mäti kaipaavat hapokasta ja kuivaa, karitsa tanniinista ja yrttistä, ja suklaakakku makeaa viiniä, joka on kakkua makeampi. Kahdeksalle hengelle kannattaa varata vähintään kaksi pulloa pääruoan viiniä. Tässä järjestys alusta loppuun:',
  cards: [
    card('donnhoff', 'Juo tämän vuoden aikana', 'Weingut Dönnhoff Niederhäuser Hermannshöhle Riesling Großes Gewächs', 2019,
      'Niederhäuser Hermannshöhle, Nahe, Saksa', 1284,
      'Savulohen ja mädin kanssa: korkea hapokkuus ja mineraalisuus leikkaavat rasvaa ja suolaa. Juomaikkuna päättyy tänä vuonna. Momo antoi tälle neljä tähteä ja kirjoitti, että viini oli parhaimmillaan tunnin dekantoinnin jälkeen.',
      'white'),
    card('mouton-gcc', 'Pääruoalle', 'Château Mouton Rothschild Pauillac Premier Grand Cru Classé', null, null, 1,
      'Karitsalle klassinen pari.', 'red'),
    card('jo', 'J', 'Jo', 2023, 'Željko & Šime Müller-Thurgau »Östliche Lage« №7', 24, 'Kevyt.', 'photo'),
  ],
  followUps: ['Mikä sopii savulohen kanssa?', 'Entä jälkiruoka?', 'Riittääkö kaksi pulloa?'],
};

export const one: PairingSet = {
  question: 'Sushia',
  answer: 'Kellarissa on yksi viini, ja se sopii sushille kohtalaisesti:',
  cards: [card('jo', 'Ainoa vaihtoehto', 'Jo', null, null, 1, 'Kevyt ja kuiva.', 'white')],
  followUps: ['Miksi?'],
};

export const none: PairingSet = {
  question: 'Mitä avataan jälkiruoalle, kun tarjolla on crème brûlée?',
  answer: 'Kellarissa ei ole juuri nyt makeaa viiniä, joka kestäisi crème brûléen. Molemmat jälkiruokaviininne on juotu. Kuiva kuohuva toimisi raikastajana, mutta en ehdota sitä pariksi.',
  cards: [],
  followUps: ['Näytä kuohuvat', 'Mitä kannattaisi ostaa?'],
};

// Photo turns: the member's photo with a long question under it, and a photo sent alone (an empty question).
// The photo's address stands in for the object URL the store makes for a sent photo.

export const SENT_PHOTO = 'https://example.test/cheese-board.jpg';

export const photoAsked: PairingSet = {
  question: 'Tässä on tämäniltainen juustotarjotin: vasemmalla kypsä gouda ja 24 kuukautta kypsytetty comté, keskellä sinihomejuusto ja tryffelibrie, oikealla vuohenjuusto hunajan ja timjamin kanssa. Lisäksi viikunahilloa, paahdettuja saksanpähkinöitä ja ruisnäkkileipää. Mikä kellarin viineistä sopisi koko tarjottimelle, ja kannattaako sinihomejuustolle avata oma pullonsa?',
  answer: 'Kuvassa on viisi juustoa, ja sinihome on niistä vaativin: se kaipaa makeutta. Muille sopii hapokas valkoviini, joka ei jää kypsän comtén alle:',
  cards: [
    card('donnhoff', 'Koko tarjottimelle', 'Weingut Dönnhoff Niederhäuser Hermannshöhle Riesling Großes Gewächs', 2019,
      'Niederhäuser Hermannshöhle, Nahe, Saksa', 1284,
      'Hapokkuus kantaa vuohenjuuston ja brien, ja hedelmä riittää goudalle ja comtélle.', 'white'),
    card('jo', 'Sinihomeelle', 'Jo', 2023, null, 1, 'Makea.', 'photo'),
  ],
  followUps: ['Missä järjestyksessä juustot?', 'Entä punaviini?'],
};

export const photoOnly: PairingSet = {
  question: '',
  answer: 'Kuvassa on uunilohta ja tilliperunoita. Rasvainen lohi kestää kevyen, kypsän punaviinin:',
  cards: [
    card('riscal', 'Varma valinta', 'Marqués de Riscal Reserva', 2016, 'Rioja', 2, 'Kevyt tanniini ei riitele lohen kanssa.', 'red'),
  ],
  followUps: ['Entä kuohuva?'],
};
