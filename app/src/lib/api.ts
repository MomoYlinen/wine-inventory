import { AppError } from './errors';
import { typeFromDb } from './wineTypes';
import { title } from './names';
import { createSseParser } from './pairingStream';
import { toBase64 } from './image';
import type {
  Candidate, DrunkItem, Member, PairingCard, PairingEvent, PhotoKind, ReadLabelResponse, RefPriceFields, ShopPrice, WineDetail, WineDraft, WineEvent, WineListItem, WineReview, WishItem,
} from './types';
import type { AppConfig } from './config';

type DbResult = { data: any; error: { message: string } | null }; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface ApiClient {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<DbResult>;
  from(table: string): any; // eslint-disable-line @typescript-eslint/no-explicit-any
  auth: {
    getSession(): PromiseLike<{ data: { session: { access_token: string; user: { id: string } } | null } }>;
    signOut(opts?: { scope: 'local' }): PromiseLike<unknown>;
  };
  storage: {
    from(bucket: string): {
      createSignedUrls(paths: string[], expiresIn: number): PromiseLike<{ data: { path: string | null; signedUrl: string }[] | null; error: unknown }>;
      createSignedUrl(path: string, expiresIn: number): PromiseLike<{ data: { signedUrl: string } | null; error: unknown }>;
    };
  };
}

/** An older server sends no shop prices: then the page shows the single price. */
const shopPrices = (rows: any[] | undefined): ShopPrice[] | undefined => // eslint-disable-line @typescript-eslint/no-explicit-any
  rows?.map((p) => ({ source: p.source, amount: Number(p.price), checkedAt: p.checked_at ?? null, vintage: p.vintage ?? null }));

const PHOTO_SECONDS = 3600;

/** Request budgets: a hung request ends as `network` instead of leaving a screen disabled. */
export const RPC_TIMEOUT_MS = 20_000;
export const READ_LABEL_TIMEOUT_MS = 60_000; // the server's own budget for the reader is 45 s
export const UPLOAD_TIMEOUT_MS = 30_000;
/** The pairing answer streams: this is the longest silence between two pieces of it (the server's own budget is 60 s). */
export const PAIRING_TIMEOUT_MS = 75_000;
/** The server looks for a studio photo for up to 110 s; it goes on by itself if the app stops waiting. */
export const STUDIO_PHOTO_TIMEOUT_MS = 130_000;
/** A signed photo link is reused for the first half of its life, so a reload shows the same (cached) picture. */
const PHOTO_REUSE_MS = PHOTO_SECONDS * 500;

/** The statuses the Edge Function routes answer with a Finnish `error` text. */
const ROUTE_STATUSES = [400, 401, 413, 429, 502, 503];

/** A fetch that aborts after `ms` (a caller's own signal still works). */
export function withTimeout(fetchFn: typeof fetch, ms: number): typeof fetch {
  return (input, init = {}) => {
    const own = init.signal;
    if (typeof AbortSignal.timeout === 'function' && (!own || typeof AbortSignal.any === 'function')) {
      const timeout = AbortSignal.timeout(ms);
      return fetchFn(input, { ...init, signal: own ? AbortSignal.any([own, timeout]) : timeout });
    }
    // Older browsers (iOS before 17.4) lack AbortSignal.timeout / AbortSignal.any: do the same by hand.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(new DOMException('signal timed out', 'TimeoutError')), ms);
    const follow = () => ctrl.abort(own!.reason);
    if (own?.aborted) follow();
    else own?.addEventListener('abort', follow, { once: true });
    return fetchFn(input, { ...init, signal: ctrl.signal }).finally(() => {
      clearTimeout(timer);
      own?.removeEventListener('abort', follow);
    });
  };
}

export function createApi(client: ApiClient, cfg: AppConfig, fetchFn: typeof fetch = (...a) => fetch(...a)) {
  /** The server rejected our token: drop the local session (SIGNED_OUT then returns the user to login). */
  function sessionExpired(): AppError {
    try {
      Promise.resolve(client.auth.signOut({ scope: 'local' })).catch(() => {});
    } catch {
      // ignored: the error below is what matters
    }
    return new AppError('session_expired');
  }

  /**
   * Database errors carry the code as the message. Auth rejections sign out. Browser fetch
   * failures are `network`; anything else is the generic fallback.
   */
  function toAppError(e: unknown): AppError {
    if (e instanceof AppError) return e;
    const o = (typeof e === 'object' && e !== null ? e : {}) as { message?: unknown; code?: unknown; status?: unknown };
    const message = typeof o.message === 'string' ? o.message : '';
    if (o.code === 'PGRST301' || o.code === 'PGRST303' || o.status === 401 || /jwt/i.test(message)) return sessionExpired();
    if (/^[a-z][a-z_]*$/.test(message)) return new AppError(message);
    // Browser fetch failures, and our own timeouts (supabase-js reports them as "AbortError: …"/"TimeoutError: …").
    return /fetch|network|load failed|abort|timeout|timed out/i.test(message) ? new AppError('network') : new AppError('generic');
  }

  async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    let res: DbResult;
    try {
      res = await client.rpc(fn, args);
    } catch (e) {
      throw toAppError(e);
    }
    if (res.error) throw toAppError(res.error);
    return res.data as T;
  }

  // Every stored photo has its own path, so a link can be kept: the phone then shows its cached
  // copy instead of downloading every picture again on each reload of the list.
  const links = new Map<string, { url: string; at: number }>();
  const kept = (path: string): string | null => {
    const l = links.get(path);
    return l && Date.now() - l.at < PHOTO_REUSE_MS ? l.url : null;
  };
  const keep = (path: string, url: string): string => {
    links.set(path, { url, at: Date.now() });
    return url;
  };

  async function signOne(path: string | null): Promise<string | null> {
    if (!path) return null;
    const have = kept(path);
    if (have) return have;
    try {
      const { data, error } = await client.storage.from('labels').createSignedUrl(path, PHOTO_SECONDS);
      return error || !data ? null : keep(path, data.signedUrl);
    } catch {
      return null;
    }
  }

  async function signMany(paths: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const missing: string[] = [];
    for (const p of paths) {
      const have = kept(p);
      if (have) out.set(p, have);
      else missing.push(p);
    }
    if (missing.length === 0) return out;
    try {
      const { data, error } = await client.storage.from('labels').createSignedUrls(missing, PHOTO_SECONDS);
      if (!error && data) for (const d of data) if (d.path && d.signedUrl) out.set(d.path, keep(d.path, d.signedUrl));
    } catch {
      // photos are optional; the list still renders
    }
    return out;
  }

  async function bearer(): Promise<string> {
    const { data } = await client.auth.getSession();
    if (!data.session) throw new AppError('session_expired');
    return data.session.access_token;
  }

  /** A failure or a timeout (abort) is `network`. */
  async function send(url: string, init: RequestInit, ms: number): Promise<Response> {
    try {
      return await withTimeout(fetchFn, ms)(url, init);
    } catch {
      throw new AppError('network');
    }
  }

  /** The route's own Finnish text for the statuses it uses; anything else (a proxy, a gateway) is generic. */
  async function serverError(res: Response): Promise<AppError> {
    if (res.status === 401) return sessionExpired();
    if (!ROUTE_STATUSES.includes(res.status)) {
      await res.body?.cancel().catch(() => {});
      return new AppError('generic');
    }
    const body = (await res.json().catch(() => ({}))) as { error?: unknown };
    return typeof body.error === 'string' && body.error ? new AppError('server', body.error) : new AppError('generic');
  }

  /** One server-sent event as the app's `PairingEvent`; null for an event we do not know or cannot read. */
  async function toPairingEvent(name: string, data: string): Promise<PairingEvent | null> {
    let d: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      d = JSON.parse(data);
    } catch {
      return null;
    }
    if (typeof d !== 'object' || d === null) return null;
    switch (name) {
      case 'status':
        if (d.phase === 'scan') return { type: 'status', phase: 'scan', total: d.total };
        if (d.phase === 'details') return { type: 'status', phase: 'details', names: d.names ?? [], more: d.more ?? 0 };
        if (d.phase === 'web') return { type: 'status', phase: 'web' };
        if (d.phase === 'done') return { type: 'status', phase: 'done', total: d.total, looked: d.looked };
        return null;
      case 'text':
        return typeof d.delta === 'string' ? { type: 'text', delta: d.delta } : null;
      case 'proposals': {
        const rows: any[] = Array.isArray(d.cards) ? d.cards : []; // eslint-disable-line @typescript-eslint/no-explicit-any
        const urls = await signMany([...new Set(rows.map((r) => r.photo_path).filter(Boolean))]);
        const cards: PairingCard[] = rows.map((r) => ({
          wineId: r.wine_id, label: r.label, reason: r.reason,
          title: title({ producer: r.producer ?? '', name: r.name ?? '' } as WineListItem),
          vintage: r.vintage ?? null, type: typeFromDb(r.color), region: r.region ?? null, inStock: r.in_stock,
          photoUrl: r.photo_path ? urls.get(r.photo_path) ?? null : null,
          photoKind: r.photo_path ? r.photo_kind ?? null : null,
        }));
        return { type: 'proposals', cards, followUps: Array.isArray(d.follow_ups) ? d.follow_ups : [] };
      }
      case 'done':
        return { type: 'done', conversationId: d.conversation_id };
      case 'error':
        return { type: 'error', code: d.code === 'limit' || d.code === 'too_long' ? d.code : 'failed' };
      default:
        return null;
    }
  }

  return {
    async currentMember(): Promise<Member | null> {
      const { data } = await client.auth.getSession();
      if (!data.session) return null;
      let res: DbResult;
      try {
        res = await client.from('members').select('id, name').eq('user_id', data.session.user.id).maybeSingle();
      } catch (e) {
        throw toAppError(e);
      }
      if (res.error) throw toAppError(res.error);
      return res.data ? { id: res.data.id, name: res.data.name } : null;
    },

    async listWines(includeFinished: boolean): Promise<WineListItem[]> {
      const rows = await rpc<any[]>('list_wines', { p_include_finished: includeFinished }); // eslint-disable-line @typescript-eslint/no-explicit-any
      const urls = await signMany([...new Set(rows.map((r) => r.label_photo_path).filter(Boolean))]);
      return rows.map((r) => ({
        id: r.wine_id, producer: r.producer, name: r.name, vintage: r.vintage, type: typeFromDb(r.color),
        country: r.country, region: r.region, appellation: r.appellation,
        inStock: r.in_stock, specsVerified: r.specs_verified,
        photoPath: r.label_photo_path, photoUrl: r.label_photo_path ? urls.get(r.label_photo_path) ?? null : null,
        photoKind: r.label_photo_path ? r.label_photo_kind ?? null : null,
        lastPurchaseAt: r.last_purchase_at,
      }));
    },

    async getWine(id: string): Promise<WineDetail> {
      const d = await rpc<any>('get_wine', { p_wine_id: id }); // eslint-disable-line @typescript-eslint/no-explicit-any
      const w = d.wine;
      // Contract: `events` is newest first, exactly as the database orders it. Do not re-sort.
      const events: WineEvent[] = d.events.map((e: any) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
        id: e.id, type: e.type,
        qty: e.type === 'adjust' ? e.qty_delta : Math.abs(e.qty_delta),
        price: e.price === null ? null : Number(e.price), by: e.by, at: e.occurred_at, undone: e.undone,
      }));
      const reviews: WineReview[] = d.reviews.map((r: any) => ({ by: r.by, rating: r.rating, note: r.note, eventId: r.event_id })); // eslint-disable-line @typescript-eslint/no-explicit-any
      const lastPurchase = events.find((e) => e.type === 'purchase' && !e.undone);
      return {
        id: w.id, producer: w.producer, name: w.name, vintage: w.vintage, type: typeFromDb(w.color),
        country: w.country, region: w.region, appellation: w.appellation,
        inStock: d.in_stock, specsVerified: w.specs_verified,
        photoPath: w.label_photo_path, photoUrl: await signOne(w.label_photo_path),
        photoKind: w.label_photo_path ? w.label_photo_kind ?? null : null,
        lastPurchaseAt: lastPurchase ? lastPurchase.at : null,
        abv: w.abv === null ? null : Number(w.abv),
        grapes: (w.grapes ?? []).map((g: unknown) => (typeof g === 'string' ? { grape: g } : g)),
        style: w.style, drinkFrom: w.drink_from, drinkUntil: w.drink_until,
        pairings: w.pairings ?? [], description: w.description,
        refPrice: w.ref_price === null || w.ref_price === undefined ? null
          : { amount: Number(w.ref_price), source: w.ref_price_source ?? null, checkedAt: w.ref_price_checked_at ?? null },
        prices: shopPrices(d.prices),
        events, reviews,
        openWish: d.open_wish ? { id: d.open_wish.id, by: d.open_wish.by, note: d.open_wish.note ?? null, createdAt: d.open_wish.created_at } : null,
        tastings: (d.tastings ?? []).map((t: any) => ({ id: t.id, by: t.by, at: t.drunk_at, mine: t.mine })), // eslint-disable-line @typescript-eslint/no-explicit-any
      };
    },

    async drinkBottle(id: string): Promise<{ eventId: string; inStock: number }> {
      const d = await rpc<{ event_id: string; in_stock: number }>('drink_bottle', { p_wine_id: id });
      return { eventId: d.event_id, inStock: d.in_stock };
    },

    async reviewWine(id: string, eventId: string, rating: number | null, note: string): Promise<void> {
      await rpc('review_wine', { p_wine_id: id, p_event_id: eventId, p_rating: rating, p_note: note.trim() === '' ? null : note });
    },

    async undoLast(): Promise<{ wineId: string; inStock: number }> {
      const d = await rpc<{ undone: { wine_id: string }; in_stock: number }>('undo_last');
      return { wineId: d.undone.wine_id, inStock: d.in_stock };
    },

    async markVerified(id: string): Promise<void> {
      await rpc('update_wine', { p_wine_id: id, p_changes: { specs_verified: true } });
    },

    async addBottles(a: {
      quantity: number; wineId?: string; wine?: WineDraft & Partial<RefPriceFields>; confirmNew?: boolean;
    }): Promise<
      { status: 'created' | 'added'; wineId: string; inStock: number } | { status: 'possible_duplicates'; candidates: Candidate[] }
    > {
      const args: Record<string, unknown> = { p_quantity: a.quantity };
      if (a.wineId !== undefined) args.p_wine_id = a.wineId;
      if (a.wine !== undefined) args.p_wine = a.wine;
      if (a.confirmNew !== undefined) args.p_confirm_new = a.confirmNew;
      const d = await rpc<any>('add_bottles', args); // eslint-disable-line @typescript-eslint/no-explicit-any
      if (d.status === 'possible_duplicates') return { status: 'possible_duplicates', candidates: d.candidates };
      return { status: d.status, wineId: d.wine_id, inStock: d.in_stock };
    },

    /** Puts a scanned wine on the wishlist or logs a tasting. A new wine is created from the draft; `id` is the wish or tasting. */
    async saveScan(
      kind: 'wish' | 'tasting', target: { wineId: string } | { wine: WineDraft & Partial<RefPriceFields> }, note?: string,
    ): Promise<{ wineId: string; id: string; createdWine: boolean; createdWish: boolean }> {
      const args: Record<string, unknown> = { p_kind: kind };
      if ('wineId' in target) args.p_wine_id = target.wineId;
      else args.p_wine = target.wine;
      if (note !== undefined) args.p_note = note;
      const d = await rpc<{ wine_id: string; wish_id?: string; tasting_id?: string; created_wine: boolean; created_wish?: boolean }>('save_scan', args);
      return {
        wineId: d.wine_id, id: (d.wish_id ?? d.tasting_id) as string, createdWine: d.created_wine,
        createdWish: d.created_wish ?? false,
      };
    },

    async removeWish(id: string): Promise<void> {
      await rpc('remove_wish', { p_wish_id: id });
    },

    async reopenWish(id: string): Promise<void> {
      await rpc('reopen_wish', { p_wish_id: id });
    },

    async setWishNote(id: string, note: string | null): Promise<void> {
      await rpc('set_wish_note', { p_wish_id: id, p_note: note });
    },

    async undoTasting(id: string): Promise<void> {
      await rpc('undo_tasting', { p_tasting_id: id });
    },

    async restoreTasting(id: string): Promise<void> {
      await rpc('restore_tasting', { p_tasting_id: id });
    },

    async listWishes(): Promise<WishItem[]> {
      const rows = await rpc<any[]>('list_wishes'); // eslint-disable-line @typescript-eslint/no-explicit-any
      const urls = await signMany([...new Set(rows.map((r) => r.label_photo_path).filter(Boolean))]);
      return rows.map((r) => ({
        wishId: r.wish_id, wineId: r.wine_id, producer: r.producer, name: r.name, vintage: r.vintage ?? null,
        type: typeFromDb(r.color), region: r.region ?? null,
        photoUrl: r.label_photo_path ? urls.get(r.label_photo_path) ?? null : null,
        photoKind: r.label_photo_path ? r.label_photo_kind ?? null : null,
        price: r.ref_price === null || r.ref_price === undefined ? null
          : { amount: Number(r.ref_price), source: r.ref_price_source ?? null, url: r.ref_price_url ?? null },
        prices: shopPrices(r.prices),
        note: r.note ?? null, addedBy: r.added_by, createdAt: r.created_at, inStock: Number(r.in_stock),
      }));
    },

    /** The drunk list, newest first, 50 at a time; pass the last item's `drunkAt` as `before` for the next page. */
    async listDrunk(before?: string): Promise<DrunkItem[]> {
      const rows = await rpc<any[]>('list_drunk', { p_before: before ?? null, p_limit: 50 }); // eslint-disable-line @typescript-eslint/no-explicit-any
      const urls = await signMany([...new Set(rows.map((r) => r.label_photo_path).filter(Boolean))]);
      return rows.map((r) => ({
        kind: r.kind, id: r.id, wineId: r.wine_id, producer: r.producer, name: r.name, vintage: r.vintage ?? null,
        type: typeFromDb(r.color),
        photoUrl: r.label_photo_path ? urls.get(r.label_photo_path) ?? null : null,
        photoKind: r.label_photo_path ? r.label_photo_kind ?? null : null,
        drunkAt: r.drunk_at, by: r.member_name, rating: r.rating ?? null, mine: r.mine,
      }));
    },

    /** Stores a photo for the wine. With `onlyIfEmpty` a wine that already has a photo keeps it. */
    /** Answers the stored photo's path; null when the wine kept the photo it has (`onlyIfEmpty`). */
    async uploadLabel(wineId: string, blob: Blob, opts: { onlyIfEmpty?: boolean } = {}): Promise<string | null> {
      const token = await rpc<string>('create_photo_upload_token', { p_wine_id: wineId });
      const res = await send(`${cfg.functionUrl}/upload?t=${encodeURIComponent(token)}${opts.onlyIfEmpty ? '&only_if_empty=1' : ''}`, {
        method: 'POST', headers: { 'content-type': blob.type || 'image/jpeg' }, body: blob,
      }, UPLOAD_TIMEOUT_MS);
      if (!res.ok) throw await serverError(res);
      return ((await res.json()) as { path?: string | null }).path ?? null;
    },

    async readLabel(blob: Blob): Promise<ReadLabelResponse> {
      const token = await bearer();
      const res = await send(`${cfg.functionUrl}/read-label`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': blob.type || 'image/jpeg' }, body: blob,
      }, READ_LABEL_TIMEOUT_MS);
      if (!res.ok) throw await serverError(res);
      const body = (await res.json()) as ReadLabelResponse;
      // An older server version does not send these three; treat them as "none found".
      if (body.status !== 'read') return body;
      const m = (body as { match?: { wine_id: string; in_stock: number; open_wish: boolean; last_drunk_at: string | null } | null }).match;
      return {
        ...body, photo_page_url: body.photo_page_url ?? null, label_box: body.label_box ?? null,
        match: m ? { wineId: m.wine_id, inStock: m.in_stock, openWish: m.open_wish, lastDrunkAt: m.last_drunk_at ?? null } : null,
      };
    },

    /**
     * Asks the server to find a studio photo for the wine, starting from `pageUrl` when the label reader found
     * one. Takes up to two minutes. `replaces` is the label the app has just stored, or null for a wine without
     * a photo: the server leaves any other photo alone. Answers whether a studio photo was stored.
     */
    async studioPhoto(wineId: string, pageUrl: string | null, replaces: string | null): Promise<boolean> {
      const token = await bearer();
      const res = await send(`${cfg.functionUrl}/studio-photo`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ wine_id: wineId, ...(pageUrl ? { page_url: pageUrl } : {}), replaces }),
      }, STUDIO_PHOTO_TIMEOUT_MS);
      if (!res.ok) throw await serverError(res);
      return ((await res.json()) as { stored?: boolean }).stored === true;
    },

    /**
     * Asks the pairing chat. `on` gets each event in order, with photo paths already signed. Resolves
     * after `done` or `error`; rejects with `network` when the stream ends without either, or goes
     * silent for PAIRING_TIMEOUT_MS. A caller's abort rejects with that abort, also while the optional `photo` is being encoded (nothing is sent then).
     */
    async pairing(message: string, conversationId: string | null, on: (e: PairingEvent) => void, signal?: AbortSignal, photo?: Blob | null): Promise<void> {
      const token = await bearer();
      const ctrl = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => ctrl.abort(new DOMException('signal timed out', 'TimeoutError')), PAIRING_TIMEOUT_MS);
      };
      const follow = () => ctrl.abort(signal!.reason);
      if (signal?.aborted) follow();
      else signal?.addEventListener('abort', follow, { once: true });
      const failed = (): AppError => new AppError('network');
      try {
        let encoded: string | undefined;
        if (photo) {
          try {
            encoded = await toBase64(photo);
          } catch {
            throw signal?.aborted ? signal.reason : new AppError('chat_photo');
          }
          if (signal?.aborted) throw signal.reason;
        }
        arm();
        let res: Response;
        try {
          res = await fetchFn(`${cfg.functionUrl}/pairing`, {
            method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify(encoded === undefined ? { message, conversation_id: conversationId } : { message, conversation_id: conversationId, photo: encoded }), signal: ctrl.signal,
          });
        } catch {
          throw signal?.aborted ? signal.reason : failed();
        }
        if (res.status !== 200) throw await serverError(res);
        if (!res.body) throw failed();
        const reader = res.body.getReader();
        const parser = createSseParser();
        try {
          for (;;) {
            let chunk: ReadableStreamReadResult<Uint8Array>;
            try {
              chunk = await reader.read();
            } catch {
              throw signal?.aborted ? signal.reason : failed();
            }
            if (chunk.done) throw failed();
            arm();
            for (const raw of parser.push(chunk.value)) {
              const event = await toPairingEvent(raw.event, raw.data);
              if (!event) continue;
              on(event);
              if (event.type === 'done' || event.type === 'error') return;
            }
          }
        } finally {
          reader.cancel().catch(() => {});
        }
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', follow);
      }
    },

    /** Removes the wine's photo (the file stays). Returns what was removed, for "Kumoa". */
    async clearPhoto(wineId: string): Promise<{ path: string | null; kind: PhotoKind | null }> {
      const d = await rpc<{ path: string | null; kind: PhotoKind | null }>('clear_label_photo', { p_wine_id: wineId });
      return { path: d?.path ?? null, kind: d?.kind ?? null };
    },

    async restorePhoto(wineId: string, path: string, kind: PhotoKind | null): Promise<void> {
      await rpc('restore_label_photo', { p_wine_id: wineId, p_path: path, p_kind: kind });
    },
  };
}

export type Api = ReturnType<typeof createApi>;
