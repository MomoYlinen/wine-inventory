import { writable, type Readable } from 'svelte/store';
import { AppError, errorText } from './errors';
import { bottles } from './format';
import { crop as realCrop, downscale as realDownscale } from './image';
import type { Box, Candidate, RefPriceFields, ReadLabelResponse, WineDraft, WineType } from './types';
import { typeToDb } from './wineTypes';

export type Step = 'capture' | 'reading' | 'confirm' | 'duplicate' | 'failed' | 'saving';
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
  savingFrom: 'confirm' | 'duplicate';
}

export interface AddFlowDeps {
  api: {
    readLabel(blob: Blob): Promise<ReadLabelResponse>;
    addBottles(a: {
      quantity: number; wineId?: string; wine?: WineDraft & Partial<RefPriceFields>; confirmNew?: boolean;
    }): Promise<
      { status: 'created' | 'added'; wineId: string; inStock: number } | { status: 'possible_duplicates'; candidates: Candidate[] }
    >;
    uploadLabel(wineId: string, blob: Blob, opts?: { onlyIfEmpty?: boolean }): Promise<void>;
    photoFromUrl(wineId: string, url: string): Promise<void>;
    undoLast(): Promise<unknown>;
    getWine(id: string): Promise<{ photoPath: string | null }>;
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
        step: r.candidates.length > 0 ? 'duplicate' : 'confirm',
      });
    } catch (e) {
      if (my === run) patch({ step: 'failed', error: messageOf(e) });
    }
  }

  function retake(): void {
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

  function undoer(): () => void {
    return () => {
      void (async () => {
        try {
          await api.undoLast();
          cb.onUndone?.();
        } catch (e) {
          toast.show(errorText(e instanceof AppError ? e.code : ''));
          if (isNetwork(e)) cb.onUncertain?.();
        }
      })();
    };
  }

  /**
   * Gives the saved wine a picture, in the background: the web photo when the server can fetch it,
   * otherwise the member's photo cropped to the label. The uncropped photo is never uploaded, and
   * neither replaces a photo the wine has got in the meantime (the server checks).
   * Every failure is swallowed: the wine is saved, and a photo can be added from its page.
   */
  async function attachPhoto(wineId: string, from: { photo: Blob | null; photoPageUrl: string | null; box: Box | null }): Promise<void> {
    if (from.photoPageUrl) {
      try {
        await api.photoFromUrl(wineId, from.photoPageUrl);
        cb.onPhoto?.();
        return;
      } catch { /* fall back to the member's own photo */ }
    }
    if (!from.photo || !from.box) return;
    try {
      // only if the wine still has none: the member may have chosen a photo on its page meanwhile
      await api.uploadLabel(wineId, await crop(from.photo, from.box), { onlyIfEmpty: true });
      cb.onPhoto?.();
    } catch { /* no photo this time */ }
  }
  const photoSource = () => ({ photo: s.photo, photoPageUrl: s.photoPageUrl, box: s.labelBox ?? s.frameBox });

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
      // Adding a bottle never replaces a photo: only a wine without one gets it.
      attaching = (async () => {
        try {
          const w = await api.getWine(c.wine_id);
          if (w.photoPath) return;
        } catch { return; }
        await attachPhoto(c.wine_id, source);
      })();
    } catch (e) {
      patch({ step: 'duplicate', error: messageOf(e) });
      if (isNetwork(e)) cb.onUncertain?.();
    }
  }

  return {
    subscribe: store.subscribe as Readable<AddFlowState>['subscribe'],
    capture, retake, fillManually, setField, setVintage, setType, setQuantity, notSame, addToExisting, save, cancel,
    /** Resolves when the background photo work started by the last save has finished. */
    settled: () => attaching,
  };
}
