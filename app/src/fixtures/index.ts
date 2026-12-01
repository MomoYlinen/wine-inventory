import type { RefPrice, WineDetail, WineEvent, WineReview, WineType } from '../lib/types';

// Ported from the prototype's demo() and worst() (docs/design/viinikellari-canvas/Main.dc.html)
// and the eight wines of docs/design/tiedot-card-test.html. The prototype stores display strings;
// the helpers below turn them into the typed shapes.

type Ev = [kind: 'Ostettu' | 'Juotu' | 'Korjattu', qty: number, by: string, date: string, price?: number];
type Rv = [by: string, stars: string, note: string];

interface Src {
  id: string; producer: string; name?: string; vintage?: number | null; type: WineType;
  appellation?: string; region?: string; country?: string; inStock: number;
  from?: number | null; until?: number | null; abv?: number | null;
  grapes?: string | null; style?: string | null; pairs?: string | string[] | null; description?: string | null;
  price?: number; src?: RefPrice['source']; events: Ev[]; reviews?: Rv[]; verified?: boolean;
}

const KIND = { Ostettu: 'purchase', Juotu: 'consume', Korjattu: 'adjust' } as const;

// "1.12.2026" plus a clock hour (UTC) -> ISO. Events are listed newest first, like the prototype.
function iso(date: string, hour: number): string {
  const [d, m, y] = date.split('.').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hour)).toISOString();
}

function parseGrapes(s: string | null | undefined): WineDetail['grapes'] {
  if (!s) return [];
  return s.split(', ').map((g) => {
    const m = g.match(/^(.*\S)\s+(\d+(?:[.,]\d+)?)\s*%$/);
    return m ? { grape: m[1], percent: parseFloat(m[2].replace(',', '.')) } : { grape: g };
  });
}

function wine(s: Src): WineDetail {
  // Hours descend with list position so "newest first" survives events on the same day.
  const events: WineEvent[] = s.events.map(([kind, qty, by, date, price], i) => ({
    id: `${s.id}-e${i}`, type: KIND[kind], qty, price: price ?? null, by,
    at: iso(date, 20 - Math.min(i, 19)), undone: false,
  }));
  const reviews: WineReview[] = (s.reviews ?? []).map(([by, stars, note]) => ({
    by, rating: stars ? [...stars].filter((c) => c === '★').length : null, note: note || null, eventId: null,
  }));
  const bought = events.filter((e) => e.type === 'purchase');
  return {
    id: s.id, producer: s.producer, name: s.name ?? '', vintage: s.vintage ?? null, type: s.type,
    country: s.country ?? null, region: s.region ?? null, appellation: s.appellation ?? null,
    inStock: s.inStock, specsVerified: s.verified ?? false, photoPath: null, photoKind: null, photoUrl: null,
    lastPurchaseAt: bought.length ? bought.map((e) => e.at).sort().at(-1)! : null,
    abv: s.abv ?? null, grapes: parseGrapes(s.grapes), style: s.style ?? null,
    drinkFrom: s.from ?? null, drinkUntil: s.until ?? null,
    pairings: Array.isArray(s.pairs) ? s.pairs : s.pairs ? s.pairs.split(', ') : [], description: s.description ?? null,
    refPrice: s.price != null && s.src ? { amount: s.price, source: s.src, checkedAt: '2026-11-30' } : null,
    events, reviews, openWish: null, tastings: [],
  };
}

export const byId = (set: WineDetail[], id: string): WineDetail => {
  const w = set.find((x) => x.id === id);
  if (!w) throw new Error(`No fixture wine "${id}"`);
  return w;
};

export const demo: WineDetail[] = [
  wine({ id: 'laroque', producer: 'Château Laroque', vintage: 2019, type: 'red', appellation: 'Saint-Émilion Grand Cru', region: 'Bordeaux', country: 'Ranska', inStock: 2, from: 2025, until: 2035, abv: 14, price: 32.9, src: 'alko',
    grapes: 'Merlot 87 %, Cabernet Franc 13 %', style: 'Täyteläinen, kuiva, napakat tanniinit',
    description: 'Tumma ja tiivis Saint-Émilion, jossa on kypsää luumua, kirsikkaa ja hienovaraista tammea. Tanniinit ovat napakat mutta pyöreät, ja jälkimaku on pitkä.',
    pairs: 'Lammas, ankka, sienet, kovat juustot',
    reviews: [['Momo', '★★★★☆', 'Erinomainen lampaan kanssa'], ['Alex', '★★★☆☆', 'Hieman tanniininen vielä']],
    events: [['Juotu', 1, 'Momo', '1.12.2026'], ['Ostettu', 3, 'Momo', '30.11.2026']] }),
  wine({ id: 'schneider', producer: 'Michel Schneider', name: 'Crémant Blanc de Blancs Brut', type: 'spark', region: 'Pfalz', country: 'Saksa', inStock: 3, from: 2026, until: 2028, abv: 12, price: 16.98, src: 'alko',
    grapes: 'Chardonnay, Pinot blanc', style: 'Kuiva, raikas, hienot kuplat',
    description: 'Raikas ja eloisa crémant, jossa on vihreää omenaa, sitrusta ja paahteista leipää. Hienot kuplat ja kuiva loppu.',
    pairs: 'Alkupalat, äyriäiset, sushi',
    events: [['Ostettu', 2, 'Momo', '30.11.2026'], ['Ostettu', 1, 'Momo', '30.11.2026']] }),
  wine({ id: 'piaff', producer: 'Champagne Piaff', name: 'Brut', type: 'spark', region: 'Champagne', country: 'Ranska', inStock: 1, abv: 12, price: 24.9, src: 'tallink_silja',
    grapes: 'Pinot noir, Chardonnay, Pinot meunier', style: 'Kuiva, paahteinen',
    description: 'Paahteinen ja kuiva samppanja, jossa on briossia, keltaista omenaa ja mantelia.',
    pairs: 'Juhlat, kala, äyriäiset',
    events: [['Ostettu', 1, 'Momo', '30.11.2026']] }),
  wine({ id: 'rose', producer: 'Provence Rosé', vintage: 2023, type: 'rose', appellation: 'Côtes de Provence', country: 'Ranska', inStock: 2, from: 2024, until: 2026, abv: 13,
    grapes: 'Grenache, Cinsault', style: 'Kuiva, kevyt, punaisia marjoja',
    description: 'Vaalea ja kuiva Provencen rosé, jossa on mansikkaa, persikkaa ja suolaista mineraalisuutta.',
    pairs: 'Salaatit, grilliruoka, tapakset',
    events: [['Ostettu', 2, 'Alex', '28.11.2026', 14.5]] }),
  wine({ id: 'chablis', producer: 'Chablis', vintage: 2022, type: 'white', appellation: 'Chablis', region: 'Burgundi', country: 'Ranska', inStock: 0, from: 2024, until: 2030, abv: 12.5, price: 21.99, src: 'alko',
    grapes: 'Chardonnay', style: 'Kuiva, mineraalinen',
    description: 'Kirkas ja mineraalinen Chablis, jossa on sitrusta, vihreää omenaa ja simpukankuorta muistuttavaa suolaisuutta.',
    pairs: 'Äyriäiset, kala, vuohenjuusto',
    reviews: [['Alex', '★★★★☆', 'Raikas, ostetaan uudestaan']],
    events: [['Juotu', 1, 'Alex', '20.11.2026'], ['Ostettu', 1, 'Alex', '2.11.2026']] }),
  wine({ id: 'suduiraut', producer: 'Château Suduiraut', vintage: 2017, type: 'sweet', appellation: 'Sauternes', region: 'Bordeaux', country: 'Ranska', inStock: 1, from: 2025, until: 2045, abv: 13.5, price: 39.9, src: 'alko',
    grapes: 'Sémillon 90 %, Sauvignon blanc 10 %', style: 'Makea, täyteläinen, hunajainen',
    description: 'Täyteläinen ja makea Sauternes, jossa on hunajaa, aprikoosia, appelsiininkuorta ja vaniljaa. Raikas happo pitää makeuden tasapainossa.',
    pairs: 'Sinihomejuusto, hanhenmaksa, tarte tatin',
    reviews: [['Momo', '★★★★★', 'Täydellinen sinihomejuuston kanssa']],
    events: [['Ostettu', 1, 'Momo', '15.11.2026']] }),
  wine({ id: 'qvevri', producer: 'Rkatsiteli Qvevri', vintage: 2021, type: 'orange', region: 'Kakheti', country: 'Georgia', inStock: 1, from: 2027, until: 2032, abv: 12,
    grapes: 'Rkatsiteli', style: 'Tanniininen, kuivattu aprikoosi',
    description: 'Kvevri-ruukuissa kuorineen käytetty oranssiviini, jossa on kuivattua aprikoosia, teetä ja pähkinää. Tanniinit ovat selkeät.',
    pairs: 'Mausteinen ruoka, kovat juustot',
    events: [['Ostettu', 1, 'Alex', '10.11.2026']] }),
];

// The prototype's 22 generated events for Beaucastel.
const beaucastelEvents: Ev[] = Array.from({ length: 22 }, (_, i): Ev => [
  i % 3 === 0 ? 'Juotu' : 'Ostettu', i % 3 === 0 ? 1 : 6,
  i % 3 === 0 ? 'Aleksandra Wiśniewska-Kowalczyk' : 'Momo',
  `${1 + (i % 28)}.${1 + (i % 12)}.${2026 - Math.floor(i / 6)}`,
]);

const CARD = 'Tiedot-kortin testi';

export const worst: WineDetail[] = [
  wine({ id: 'mouton16', producer: 'Château Mouton Rothschild', name: 'Pauillac Premier Grand Cru Classé', vintage: 2016, type: 'red', appellation: 'Pauillac', region: 'Bordeaux', country: 'Ranska', inStock: 1, from: 2028, until: 2060, abv: 13.5, price: 895, src: 'alko',
    grapes: 'Cabernet Sauvignon 83 %, Merlot 17 %', style: 'Täyteläinen, tiivis',
    description: 'Klassinen Pauillac: mustaherukkaa, setripuuta ja grafiittia. Vielä nuori ja tiivis.', pairs: 'Lammas, riista',
    events: [['Ostettu', 1, 'Momo', '3.3.2024']] }),
  wine({ id: 'mouton18', producer: 'Château Mouton Rothschild', name: 'Pauillac Premier Grand Cru Classé', vintage: 2018, type: 'red', appellation: 'Pauillac', region: 'Bordeaux', country: 'Ranska', inStock: 2, from: 2030, until: 2065, abv: 14, price: 749, src: 'alko',
    grapes: 'Cabernet Sauvignon 86 %, Merlot 14 %', style: 'Täyteläinen, tiivis',
    description: 'Voimakas ja tiivis vuosikerta, jossa on mustia marjoja, kaakaota ja seetriä.', pairs: 'Lammas, riista',
    events: [['Ostettu', 2, 'Momo', '12.12.2025']] }),
  wine({ id: 'egon', producer: 'Egon Müller', name: 'Scharzhofberger Riesling Trockenbeerenauslese', vintage: 2015, type: 'sweet', appellation: 'Scharzhofberg', region: 'Mosel', country: 'Saksa', inStock: 1, from: 2025, until: 2080, abv: 6,
    grapes: 'Riesling', style: 'Erittäin makea, hapokas',
    description: 'Erittäin makea ja samalla terävän hapokas: kuivattua aprikoosia, hunajaa ja kandeerattua sitrusta. Alkoholia vain 6 %.',
    pairs: 'Sinihomejuusto, hedelmäpiirakka',
    events: [['Ostettu', 1, 'Alex', '24.12.2025']] }),
  wine({ id: 'beaucastel', producer: 'Château de Beaucastel', name: 'Châteauneuf-du-Pape Rouge', vintage: 2019, type: 'red', appellation: 'Châteauneuf-du-Pape', region: 'Vallée du Rhône méridionale', country: 'Ranska', inStock: 24, from: 2024, until: 2040, abv: 14.5, price: 89.9, src: 'alko',
    grapes: 'Mourvèdre 30 %, Grenache 30 %, Syrah 10 %, Counoise 10 %, Cinsault 5 %, Vaccarèse 3 %, Terret noir 3 %, Muscardin 3 %, Clairette 2 %, Picpoul 1 %, Picardan 1 %, Roussanne 1 %, Bourboulenc 1 %',
    style: 'Täyteläinen, mausteinen, maanläheinen, kypsiä tummia marjoja, nahkaa ja garriguea, pitkä jälkimaku',
    description: 'Beaucastel on Châteauneuf-du-Papen harvinaisuus, koska siinä käytetään kaikkia kolmeatoista sallittua rypälettä ja mourvèdren osuus on poikkeuksellisen suuri. Nuorena viini on tiivis ja maanläheinen: tummia kirsikoita, luumua, nahkaa, garriguea ja hieman tallimaisuutta. Kymmenen vuoden kypsytyksen jälkeen esiin nousevat tryffeli, kuivatut yrtit ja metsänpohja. Dekantoi vähintään tunti ennen tarjoilua ja tarjoile noin 17 asteisena.',
    pairs: 'Lammas, villisika, hirvi, haudutetut ruoat, cassoulet, ratatouille, kypsytetyt juustot, tryffelipasta, grillattu munakoiso',
    reviews: [
      ['Aleksandra Wiśniewska-Kowalczyk', '', 'Avasimme tämän Alexin syntymäpäivillä ja dekantoimme kaksi tuntia etukäteen. Alussa hieman suljettu, mutta tunnin päästä avautui upeasti: kirsikkaa, nahkaa, timjamia ja vähän tallia. Seuraava pullo vasta 2030-luvulla, ehdottomasti ei kiirettä.'],
      ['Momo', '★★★★★', ''],
    ],
    events: beaucastelEvents }),
  wine({ id: 'pax', producer: 'Pax', vintage: 2021, type: 'orange', inStock: 1,
    events: [['Ostettu', 1, 'Momo', '1.12.2026']] }),
  wine({ id: 'muscadet', producer: 'Muscadet Sèvre et Maine', name: 'Sur Lie', vintage: 2014, type: 'white', appellation: 'Sèvre et Maine', region: 'Loire', country: 'Ranska', inStock: 1, from: 2015, until: 2019, abv: 12,
    grapes: 'Melon de Bourgogne', style: 'Kuiva, kevyt',
    description: 'Kevyt ja suolainen Loiren valkoviini, jossa on sitrusta ja hiivaisuutta. Parhaimmillaan nuorena.', pairs: 'Osterit, simpukat',
    events: [['Ostettu', 1, 'Momo', '5.6.2016']] }),
  wine({ id: 'finished', producer: 'Krug', name: 'Grande Cuvée 171ème Édition Brut', type: 'spark', region: 'Champagne', country: 'Ranska', inStock: 0, abv: 12,
    grapes: 'Pinot noir, Chardonnay, Pinot meunier', style: 'Kuiva, paahteinen',
    description: 'Paahteinen ja monikerroksinen samppanja, jossa on briossia, hasselpähkinää ja sitrusta.', pairs: 'Juhlat',
    events: [['Juotu', 1, 'Momo', '31.12.2025'], ['Ostettu', 1, 'Momo', '1.12.2025']] }),
  // Wines 2-6 and 8 of tiedot-card-test.html (1 = beaucastel, 7 = pax above). Their ids are new.
  wine({ id: 'card-lone-grape', producer: CARD, name: '2 · vain päärypäle 60 %, tyyli puuttuu, ruoat englanniksi', type: 'red', country: 'Italia', inStock: 1, price: 19.9, src: 'alko',
    grapes: 'Sangiovese 60 %', pairs: 'lamb, mushrooms, hard cheese', events: [['Ostettu', 1, 'Momo', '30.11.2026']] }),
  wine({ id: 'card-no-percent', producer: CARD, name: '3 · rypäleet ilman prosentteja (oma Crémant)', type: 'spark', country: 'Ranska', inStock: 1,
    grapes: 'Chardonnay, Pinot blanc', style: 'Kuiva, raikas', pairs: 'Sushi', events: [['Ostettu', 1, 'Momo', '30.11.2026']] }),
  wine({ id: 'card-partial', producer: CARD, name: '4 · osa prosenteista puuttuu, tyhjä ja toistuva ruoka', type: 'red', country: 'Ranska', inStock: 1, price: 18.5, src: 'alko',
    grapes: 'Grenache 60 %, Syrah, Mourvèdre', style: 'Mausteinen', pairs: ['', 'Grilliruoka', 'Grilliruoka'], events: [['Ostettu', 1, 'Momo', '30.11.2026']] }),
  wine({ id: 'card-long', producer: CARD, name: '5 · desimaalit, pitkät nimet, pitkä ruoka, valkoviini', type: 'white', country: 'Saksa', inStock: 1, price: 27.5, src: 'alko',
    grapes: 'Riesling 87,5 %, Muscat Blanc à Petits Grains (myöhäinen sadonkorjuu, osin jalohomeinen) 12,5 %', style: 'Puolikuiva',
    pairs: ['Kypsytetyt kovat juustot, kuten Comté ja Gruyère, sekä paahdetut pähkinät', 'Thairuoka'], events: [['Ostettu', 1, 'Momo', '30.11.2026']] }),
  wine({ id: 'card-sum-104', producer: CARD, name: '6 · summa 104 %, yksi 0 %', type: 'red', country: 'Ranska', inStock: 1, price: 22, src: 'alko',
    grapes: 'Merlot 70 %, Cabernet Franc 34 %, Petit Verdot 0 %', style: 'Keskitäyteläinen', pairs: 'Pasta', events: [['Ostettu', 1, 'Momo', '30.11.2026']] }),
  wine({ id: 'card-verified', producer: CARD, name: '8 · jo tarkistettu, hinta on ostohinta', type: 'rose', country: 'Ranska', inStock: 1, verified: true,
    grapes: 'Grenache 70 %, Cinsault 30 %', style: 'Kuiva, kevyt', pairs: 'Salaatit, Tapakset', events: [['Ostettu', 1, 'Momo', '30.11.2026', 13.9]] }),
];

export const empty: WineDetail[] = [];

export const one: WineDetail[] = [
  { ...demo[0], inStock: 1, reviews: [], events: [{ id: 'laroque-one-e0', type: 'purchase', qty: 1, price: null, by: 'Momo', at: iso('30.11.2026', 12), undone: false }],
    lastPurchaseAt: iso('30.11.2026', 12) },
];

// 300 wines generated from demo + worst, like the prototype.
export const huge: WineDetail[] = Array.from({ length: 300 }, (_, i) => {
  const base = [...demo, ...worst][i % (demo.length + worst.length)];
  return {
    ...base, id: `${base.id}-${i}`, vintage: 1995 + (i % 30), inStock: (i * 7) % 6,
    events: base.events.map((e) => ({ ...e, id: `${e.id}-${i}` })),
  };
});
