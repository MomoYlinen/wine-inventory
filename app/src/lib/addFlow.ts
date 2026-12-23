import { writable, type Readable } from 'svelte/store';
import { AppError, errorText } from './errors';
import { bottles } from './format';
import { crop as realCrop, downscale as realDownscale } from './image';
import type { Box, Candidate, RefPriceFields, ReadLabelResponse, ScanMatch, WineDraft, WineType } from './types';
import { typeToDb } from './wineTypes';

export type Step = 'capture' | 'reading' | 'confirm' | 'duplicate' | 'failed' | 'saving' | 'result' | 'quantity';
export type Draft = Omit<WineDraft, 'color'> & { color: WineDraft['color'] | '' };

export interface AddFlowState {
  step: Step;
  draft: Draft;
  price: RefPriceFields | null;
  candidates: Candidate[];
  quantity: number;
  manual: boolean;
  photo: Blob | null;
  /** A page with a bottle photo of the wine as first identified, when the reader found one. */
  photoPageUrl: string | null;
  /** Where the label is in `photo`: from the reader, and from the camera's frame guide. */
  labelBox: Box | null;
  frameBox: Box | null;
  error: string | null;
  /** The text in the Vuosikerta field and whether it is not a year. */
  vintageText: string;
  vintageError: boolean;
  /** The screen a save in flight came from, so a failure can return to it. */
  savingFrom: 'confirm' | 'duplicate' | 'result' | 'quantity';
  /** The cellar wine the scan matched exactly, or null. */
  match: ScanMatch | null;
  /** The Kellarista / Muualla question is open. */
  drinkChoice: boolean;
  /** A wine bought from its own page ("Ostettu"): the quantity step adds to it. */
  buyWine: { wineId: string; title: string } | null;
}

export interface AddFlowDeps {
  api: {
    readLabel(blob: Blob): Promise<ReadLabelResponse>;
    addBottles(a: {
      quantity: number; wineId?: string; wine?: WineDraft & Partial<RefPriceFields>; confirmNew?: boolean;
    }): Promise<
      { status: 'created' | 'added'; wineId: string; inStock: number } | { status: 'possible_duplicates'; candidates: Candidate[] }
    >;
    uploadLabel(wineId: string, blob: Blob, opts?: { onlyIfEmpty?: boolean }): Promise<string | null>;
    studioPhoto(wineId: string, pageUrl: string | null, replaces: string | null): Promise<boolean>;
    undoLast(): Promise<unknown>;
    getWine(id: string): Promise<{ photoPath: string | null }>;
    saveScan(
      kind: 'wish' | 'tasting', target: { wineId: string } | { wine: WineDraft & Partial<RefPriceFields> },
    ): Promise<{ wineId: string; id: string; createdWine: boolean; createdWish: boolean }>;
    removeWish(id: string): Promise<void>;
    undoTasting(id: string): Promise<void>;
    drinkBottle(id: string): Promise<{ eventId: string; inStock: number }>;
  };
  toast: { show(text: string, opts?: { undo?: () => void }): void };
  /** Shrinks the photo before it is read and uploaded. */
  downscale?: (file: Blob) => Promise<Blob>;
  /** Cuts the label out of the photo. */
  crop?: (photo: Blob, box: Box) => Promise<Blob>;
}
export interface AddFlowCallbacks {
  onSaved?: () => void;
  onUndone?: () => void;
  /** A write failed with `network`: it may still have committed, so the list should be refreshed. */
  onUncertain?: () => void;
  /** A photo was stored for the wine after saving (in the background): the list should be refreshed. */
  onPhoto?: () => void;
}

const emptyDraft = (): Draft => ({ producer: '', color: '' });
const initial = (): AddFlowState => ({
  step: 'capture', draft: emptyDraft(), price: null, candidates: [], quantity: 1, manual: false, photo: null,
  photoPageUrl: null, labelBox: null, frameBox: null, error: null, vintageText: '', vintageError: false, savingFrom: 'confirm',
  match: null, drinkChoice: false, buyWine: null,
});

const title = (w: { producer: string; name?: string }) => [w.producer, w.name].filter(Boolean).join(' ');
const messageOf = (e: unknown) => (e instanceof AppError ? e.message : errorText(''));
const isNetwork = (e: unknown) => e instanceof AppError && e.code === 'network';

/** The database's vintage rule: a whole year from 1900 to next year. */
export const validVintage = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 1900 && n <= new Date().getFullYear() + 1;

/** A year as typed: empty is "no vintage", anything else must be a valid vintage. */
function parseVintage(text: string): { value?: number; error: boolean } {
  const t = text.trim();
  if (t === '') return { error: false };
  if (!/^\d{4}$/.test(t)) return { error: true };
  const n = Number(t);
  return validVintage(n) ? { value: n, error: false } : { error: true };
}

/** What save() needs: a producer, a type and a valid vintage. */
export const canSave = (s: AddFlowState): boolean => s.draft.producer.trim() !== '' && s.draft.color !== '' && !s.vintageError;

export function createAddFlow(deps: AddFlowDeps, cb: AddFlowCallbacks = {}) {
  const { api, toast } = deps;
  const downscale = deps.downscale ?? realDownscale;
  const crop = deps.crop ?? realCrop;
  let attaching: Promise<void> = Promise.resolve();
  const store = writable<AddFlowState>(initial());
  let s = initial();
  let confirmNew = false;
  let run = 0; // bumped by cancel/retake so a late answer is dropped
  store.subscribe((v) => (s = v));
  const patch = (p: Partial<AddFlowState>) => store.set({ ...s, ...p });

  /** `frame` is where the camera's frame guide sat in the photo; null for a picked file. */
  async function capture(file: Blob, frame: Box | null = null): Promise<void> {
    const my = ++run;
    patch({ step: 'reading', error: null });
    let blob: Blob;
    try {
      blob = await downscale(file);
    } catch {
      if (my === run) patch({ step: 'failed', error: 'Kuvaa ei voitu avata. Kokeile uudelleen.', photo: null });
      return;
    }
    if (my !== run) return;
    patch({ photo: blob, frameBox: frame });
    try {
      const r = await api.readLabel(blob);
      if (my !== run) return;
      if (r.status === 'unreadable') return patch({ step: 'failed', error: null });
      // A vintage that breaks the rule is left empty for the user to fill in, with no error shown.
      const draft: Draft = { ...r.wine };
      if (!validVintage(draft.vintage)) delete draft.vintage;
      patch({
        draft, price: r.price, candidates: r.candidates, manual: false,
        photoPageUrl: r.photo_page_url ?? null, labelBox: r.label_box ?? null,
        vintageText: draft.vintage === undefined ? '' : String(draft.vintage), vintageError: false,
        match: r.match ?? null, drinkChoice: false, buyWine: null, step: 'result',
      });
    } catch (e) {
      if (my === run) patch({ step: 'failed', error: messageOf(e) });
    }
  }

  function retake(): void {
    if (s.step === 'saving') return; // the write is in flight and will finish on its own
    run++;
    confirmNew = false;
    store.set(initial());
  }

  function fillManually(): void {
    confirmNew = false;
    patch({
      step: 'confirm', manual: true, draft: emptyDraft(), price: null, candidates: [], error: null, vintageText: '', vintageError: false,
      photoPageUrl: null, labelBox: null, // the frame guide's box stays: it is about the photo, not the reading
    });
  }

  // The read price and the found web photo belong to the wine as first identified:
  // changing producer, name or vintage drops both. The member's own photo stays theirs.
  function setField(k: 'producer' | 'name' | 'region', v: string): void {
    const identity = k !== 'region' && (s.draft[k] ?? '') !== v;
    patch({ draft: { ...s.draft, [k]: v }, ...(identity ? { price: null, photoPageUrl: null } : {}) });
  }

  function setVintage(text: string): void {
    const p = parseVintage(text);
    const draft = { ...s.draft };
    if (p.value === undefined) delete draft.vintage;
    else draft.vintage = p.value;
    const changed = draft.vintage !== s.draft.vintage;
    patch({ draft, vintageText: text, vintageError: p.error, ...(changed ? { price: null, photoPageUrl: null } : {}) });
  }

  function setType(t: WineType): void {
    patch({ draft: { ...s.draft, color: typeToDb(t) } });
  }

  function setQuantity(n: number): void {
    patch({ quantity: Math.min(48, Math.max(1, Math.round(n) || 1)) });
  }

  function notSame(): void {
    confirmNew = true;
    patch({ step: 'confirm', error: null });
  }

  function cancel(): void {
    if (s.step === 'saving') return; // the save is in flight and will finish on its own
    run++;
    confirmNew = false;
    store.set(initial());
  }

  function wineToSend(): WineDraft & Partial<RefPriceFields> {
    const w: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s.draft)) {
      const x = typeof v === 'string' ? v.trim() : v;
      if (x !== '' && x !== undefined) w[k] = x;
    }
    return { ...(w as unknown as WineDraft), ...(s.price ?? {}) };
  }

  function undoer(undo: () => Promise<unknown> = () => api.undoLast()): () => void {
    return () => {
      void (async () => {
        try {
          await undo();
          cb.onUndone?.();
        } catch (e) {
          toast.show(errorText(e instanceof AppError ? e.code : ''));
          if (isNetwork(e)) cb.onUncertain?.();
        }
      })();
    };
  }

  /**
   * Gives the saved wine a picture, in the background: at once the member's photo cropped to the label, then
   * the studio photo when the server finds one, which takes up to two minutes. The uncropped photo is never
   * uploaded. Neither replaces a photo the member chose: the label goes only on a wine without one, and the
   * studio photo only on a wine that still has none or that label (the server checks both).
   * Every failure is swallowed: the wine is saved, and a photo can be added from its page.
   */
  async function attachPhoto(wineId: string, from: { photo: Blob | null; photoPageUrl: string | null; box: Box | null }): Promise<void> {
    let label: string | null = null;
    if (from.photo && from.box) {
      try {
        label = await api.uploadLabel(wineId, await crop(from.photo, from.box), { onlyIfEmpty: true });
        if (label === null) return; // the member was faster: their photo stays
        cb.onPhoto?.();
      } catch { /* the studio photo may still come */ }
    }
    try {
      if (await api.studioPhoto(wineId, from.photoPageUrl, label)) cb.onPhoto?.();
    } catch { /* the label stays */ }
  }
  const photoSource = () => ({ photo: s.photo, photoPageUrl: s.photoPageUrl, box: s.labelBox ?? s.frameBox });

  /** Adding a bottle or a scan never replaces a photo: only a wine without one gets it. */
  function attachIfEmpty(wineId: string, source: ReturnType<typeof photoSource>): Promise<void> {
    return (async () => {
      try {
        const w = await api.getWine(wineId);
        if (w.photoPath) return;
      } catch { return; }
      await attachPhoto(wineId, source);
    })();
  }

  async function save(): Promise<void> {
    if (s.step === 'saving' || !canSave(s)) return;
    const from = s.step === 'duplicate' ? 'duplicate' : 'confirm';
    const wine = wineToSend();
    const quantity = s.quantity;
    const source = photoSource();
    patch({ step: 'saving', savingFrom: from, error: null });
    try {
      const r = await api.addBottles({ quantity, wine, ...(confirmNew ? { confirmNew: true } : {}) });
      if (r.status === 'possible_duplicates') return patch({ step: 'duplicate', candidates: r.candidates });
      toast.show(`Lisätty: ${title(wine)} · ${bottles(quantity)}`, { undo: undoer() });
      cb.onSaved?.();
      if (r.status === 'created') attaching = attachPhoto(r.wineId, source);
    } catch (e) {
      patch({ step: 'confirm', error: messageOf(e) });
      if (isNetwork(e)) cb.onUncertain?.();
    }
  }

  async function addToExisting(): Promise<void> {
    const c = s.candidates[0];
    if (s.step === 'saving' || !c) return;
    const source = photoSource();
    patch({ step: 'saving', savingFrom: 'duplicate', error: null });
    try {
      await api.addBottles({ quantity: 1, wineId: c.wine_id });
      toast.show(`Lisätty ${bottles(1)}: ${title(c)}`, { undo: undoer() });
      cb.onSaved?.();
      attaching = attachIfEmpty(c.wine_id, source);
    } catch (e) {
      patch({ step: 'duplicate', error: messageOf(e) });
      if (isNetwork(e)) cb.onUncertain?.();
    }
  }

  /** A wish or a tasting from the result screen: one write, one toast with undo, then the flow closes. */
  async function scanSave(kind: 'wish' | 'tasting'): Promise<void> {
    if (s.step !== 'result') return;
    const match = s.match;
    const target = match ? { wineId: match.wineId } : { wine: wineToSend() };
    const source = photoSource();
    patch({ step: 'saving', savingFrom: 'result', drinkChoice: false, error: null });
    try {
      const r = await api.saveScan(kind, target);
      const text = kind === 'wish' ? 'Lisätty toiveisiin' : 'Lisätty juotuihin';
      // A wine that was already wished keeps its wish: undoing would remove someone's earlier one.
      if (kind === 'wish' && !r.createdWish) toast.show(text);
      else toast.show(text, { undo: undoer(() => (kind === 'wish' ? api.removeWish(r.id) : api.undoTasting(r.id))) });
      cb.onSaved?.();
      attaching = r.createdWine ? attachPhoto(r.wineId, source) : attachIfEmpty(r.wineId, source);
    } catch (e) {
      patch({ step: 'result', error: messageOf(e) });
      if (isNetwork(e)) cb.onUncertain?.();
    }
  }

  const toWish = () => scanSave('wish');

  function drank(): Promise<void> | void {
    if (s.step !== 'result') return;
    if (s.match && s.match.inStock > 0) return patch({ drinkChoice: true });
    return scanSave('tasting');
  }

  async function drankFrom(where: 'cellar' | 'elsewhere'): Promise<void> {
    if (s.step !== 'result' || !s.drinkChoice) return;
    if (where === 'elsewhere') return scanSave('tasting');
    const match = s.match;
    if (!match) return;
    patch({ step: 'saving', savingFrom: 'result', drinkChoice: false, error: null });
    try {
      await api.drinkBottle(match.wineId);
      toast.show('Otettu kellarista', { undo: undoer() });
      cb.onSaved?.();
    } catch (e) {
      patch({ step: 'result', error: messageOf(e) });
      if (isNetwork(e)) cb.onUncertain?.();
    }
  }

  const closeDrinkChoice = () => patch({ drinkChoice: false });

  async function toCellar(): Promise<void> {
    if (s.step !== 'result') return;
    const match = s.match;
    if (!match) return patch({ step: s.candidates.length > 0 ? 'duplicate' : 'confirm', error: null });
    if (match.inStock === 0) return patch({ step: 'quantity', quantity: 1, error: null });
    const source = photoSource();
    const name = title(s.draft);
    patch({ step: 'saving', savingFrom: 'result', error: null });
    try {
      await api.addBottles({ quantity: 1, wineId: match.wineId });
      toast.show(`Lisätty ${bottles(1)}: ${name}`, { undo: undoer() });
      cb.onSaved?.();
      attaching = attachIfEmpty(match.wineId, source);
    } catch (e) {
      patch({ step: 'result', error: messageOf(e) });
      if (isNetwork(e)) cb.onUncertain?.();
    }
  }

  /** Straight to the quantity step for a wine from its own page ("Ostettu"). */
  function buy(wine: { wineId: string; title: string }): void {
    if (s.step === 'saving') return; // the write is in flight and will finish on its own
    run++;
    confirmNew = false;
    store.set({ ...initial(), buyWine: wine, quantity: 1, step: 'quantity' });
  }

  async function saveQuantity(): Promise<void> {
    if (s.step !== 'quantity') return;
    const wineId = s.buyWine?.wineId ?? s.match?.wineId;
    if (!wineId) return;
    const name = s.buyWine?.title ?? title(s.draft);
    const quantity = s.quantity;
    const source = s.buyWine ? null : photoSource();
    patch({ step: 'saving', savingFrom: 'quantity', error: null });
    try {
      await api.addBottles({ quantity, wineId });
      toast.show(`Lisätty: ${name} · ${bottles(quantity)}`, { undo: undoer() });
      cb.onSaved?.();
      if (source) attaching = attachIfEmpty(wineId, source);
    } catch (e) {
      patch({ step: 'quantity', error: messageOf(e) });
      if (isNetwork(e)) cb.onUncertain?.();
    }
  }

  return {
    subscribe: store.subscribe as Readable<AddFlowState>['subscribe'],
    capture, retake, fillManually, setField, setVintage, setType, setQuantity, notSame, addToExisting, save, cancel,
    toWish, drank, drankFrom, closeDrinkChoice, toCellar, buy, saveQuantity,
    /** Resolves when the background photo work started by the last save has finished. */
    settled: () => attaching,
  };
}
