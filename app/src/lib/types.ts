/** 'web' = a product shot fetched from a web page; 'own' = the member's own picture. */
export type PhotoKind = 'web' | 'own';
/** A rectangle as fractions (0–1) of an image's width and height. */
export interface Box { x: number; y: number; w: number; h: number }
export type WineType = 'red' | 'white' | 'spark' | 'rose' | 'orange' | 'sweet';
export interface WineListItem {
  id: string; producer: string; name: string; vintage: number | null; type: WineType;
  country: string | null; region: string | null; appellation: string | null;
  inStock: number; specsVerified: boolean; photoPath: string | null; photoUrl: string | null;
  photoKind: PhotoKind | null;                 // null with a photo = draw it as 'own'
  lastPurchaseAt: string | null;               // ISO
}
export interface WineEvent { id: string; type: 'purchase' | 'consume' | 'adjust'; qty: number; price: number | null; by: string; at: string; undone: boolean }
export interface WineReview { by: string; rating: number | null; note: string | null; eventId: string | null }
export type ShopId = 'alko' | 'tallink_silja';
/** One shop's price. `vintage` is null when the shop does not tell it, or the wine has none. */
export interface ShopPrice { source: ShopId; amount: number; checkedAt: string | null; vintage: number | null }
/** The price saved last, from either shop. */
export interface RefPrice { amount: number; source: ShopId | null; checkedAt: string | null }  // checkedAt YYYY-MM-DD
export interface WineDetail extends WineListItem {
  abv: number | null; grapes: { grape: string; percent?: number }[]; style: string | null;
  drinkFrom: number | null; drinkUntil: number | null; pairings: string[]; description: string | null;
  refPrice: RefPrice | null;
  prices?: ShopPrice[];                        // Alko first; absent in a page cached before there were any
  events: WineEvent[]; reviews: WineReview[];
  openWish: { id: string; by: string; note: string | null; createdAt: string } | null;
  tastings: { id: string; by: string; at: string; mine: boolean }[];
}
export interface WineDraft {                    // what the reader returns and add_bottles accepts
  producer: string; name?: string; vintage?: number; color: 'red' | 'white' | 'rosé' | 'sparkling' | 'sweet' | 'orange';
  country?: string; region?: string; appellation?: string; grapes?: { grape: string; percent?: number }[];
  abv?: number; style?: string; drink_from?: number; drink_until?: number; pairings?: string[]; description?: string;
}
export interface RefPriceFields { ref_price: number; ref_price_currency: 'EUR'; ref_price_source: ShopId; ref_price_url: string; ref_price_checked_at: string; ref_price_vintage?: number }
export interface Candidate { wine_id: string; producer: string; name: string; vintage: number | null; color: string; in_stock: number }
/** The cellar wine a scan matched exactly: stock, whether it is on the wishlist, when it was last drunk. */
export type ScanMatch = { wineId: string; inStock: number; openWish: boolean; lastDrunkAt: string | null };
export type ReadLabelResponse =
  | { status: 'read'; wine: WineDraft; price: RefPriceFields | null; candidates: Candidate[]; photo_page_url: string | null; label_box: Box | null; match: ScanMatch | null }
  | { status: 'unreadable' };
export type WishItem = {
  wishId: string; wineId: string; producer: string; name: string; vintage: number | null; type: WineType; region: string | null;
  photoUrl: string | null; photoKind: PhotoKind | null;
  price: { amount: number; source: string | null; url: string | null } | null;
  prices?: ShopPrice[];
  note: string | null; addedBy: string; createdAt: string; inStock: number;
};
export type DrunkItem = {
  kind: 'cellar' | 'elsewhere'; id: string; wineId: string; producer: string; name: string; vintage: number | null; type: WineType;
  photoUrl: string | null; photoKind: PhotoKind | null; drunkAt: string; by: string; rating: number | null; mine: boolean;
};
export interface Member { id: string; name: string }

/** A wine the pairing chat proposes; built by the server from the database, only `label` and `reason` come from the model. */
export interface PairingCard {
  wineId: string; label: string; reason: string; title: string; vintage: number | null; type: WineType;
  region: string | null; inStock: number; photoUrl: string | null; photoKind: PhotoKind | null;
}
export type PairingEvent =
  | { type: 'status'; phase: 'scan'; total: number }
  | { type: 'status'; phase: 'details'; names: string[]; more: number }
  | { type: 'status'; phase: 'web' }
  | { type: 'status'; phase: 'done'; total: number; looked: number }
  | { type: 'text'; delta: string }
  | { type: 'proposals'; cards: PairingCard[]; followUps: string[] }
  | { type: 'done'; conversationId: string }
  | { type: 'error'; code: 'limit' | 'too_long' | 'failed' };
