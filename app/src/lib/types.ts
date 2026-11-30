export type WineType = 'red' | 'white' | 'spark' | 'rose' | 'orange' | 'sweet';
export interface WineListItem {
  id: string; producer: string; name: string; vintage: number | null; type: WineType;
  country: string | null; region: string | null; appellation: string | null;
  inStock: number; specsVerified: boolean; photoPath: string | null; photoUrl: string | null;
  lastPurchaseAt: string | null;               // ISO
}
export interface WineEvent { id: string; type: 'purchase' | 'consume' | 'adjust'; qty: number; price: number | null; by: string; at: string; undone: boolean }
export interface WineReview { by: string; rating: number | null; note: string | null; eventId: string | null }
export interface RefPrice { amount: number; source: 'alko' | 'tallink_silja' | null; checkedAt: string | null }  // checkedAt YYYY-MM-DD
export interface WineDetail extends WineListItem {
  abv: number | null; grapes: { grape: string; percent?: number }[]; style: string | null;
  drinkFrom: number | null; drinkUntil: number | null; pairings: string[]; description: string | null;
  refPrice: RefPrice | null; events: WineEvent[]; reviews: WineReview[];
}
export interface WineDraft {                    // what the reader returns and add_bottles accepts
  producer: string; name?: string; vintage?: number; color: 'red' | 'white' | 'rosé' | 'sparkling' | 'sweet' | 'orange';
  country?: string; region?: string; appellation?: string; grapes?: { grape: string; percent?: number }[];
  abv?: number; style?: string; drink_from?: number; drink_until?: number; pairings?: string[]; description?: string;
}
export interface RefPriceFields { ref_price: number; ref_price_currency: 'EUR'; ref_price_source: 'alko' | 'tallink_silja'; ref_price_url: string; ref_price_checked_at: string }
export interface Candidate { wine_id: string; producer: string; name: string; vintage: number | null; color: string; in_stock: number }
export type ReadLabelResponse = { status: 'read'; wine: WineDraft; price: RefPriceFields | null; candidates: Candidate[] } | { status: 'unreadable' };
export interface Member { id: string; name: string }
