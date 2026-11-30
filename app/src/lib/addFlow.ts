import { writable, type Readable } from 'svelte/store';
import { AppError, errorText } from './errors';
import { bottles } from './format';
import { downscale as realDownscale } from './image';
import type { Candidate, RefPriceFields, ReadLabelResponse, WineDraft, WineType } from './types';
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
    uploadLabel(wineId: string, blob: Blob): Promise<void>;
    undoLast(): Promise<unknown>;
    getWine(id: string): Promise<{ photoPath: string | null }>;
  };
  toast: { show(text: string, opts?: { undo?: () => void }): void };
  /** Shrinks the photo before it is read and uploaded. */
  downscale?: (file: Blob) => Promise<Blob>;
}
export interface AddFlowCallbacks {
  onSaved?: () => void;
  onUndone?: () => void;
  /** A write failed with `network`: it may still have committed, so the list should be refreshed. */
  onUncertain?: () => void;
}

const emptyDraft = (): Draft => ({ producer: '', color: '' });
const initial = (): AddFlowState => ({
  step: 'capture', draft: emptyDraft(), price: null, candidates: [], quantity: 1, manual: false, photo: null,
  error: null, vintageText: '', vintageError: false, savingFrom: 'confirm',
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
  const store = writable<AddFlowState>(initial());
  let s = initial();
  let confirmNew = false;
  let run = 0; // bumped by cancel/retake so a late answer is dropped
  store.subscribe((v) => (s = v));
  const patch = (p: Partial<AddFlowState>) => store.set({ ...s, ...p });

  async function capture(file: Blob): Promise<void> {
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
    patch({ photo: blob });
    try {
      const r = await api.readLabel(blob);
      if (my !== run) return;
      if (r.status === 'unreadable') return patch({ step: 'failed', error: null });
      // A vintage that breaks the rule is left empty for the user to fill in, with no error shown.
      const draft: Draft = { ...r.wine };
      if (!validVintage(draft.vintage)) delete draft.vintage;
      patch({
        draft, price: r.price, candidates: r.candidates, manual: false,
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
    patch({ step: 'confirm', manual: true, draft: emptyDraft(), price: null, candidates: [], error: null, vintageText: '', vintageError: false });
  }

  // The read price belongs to the wine as first identified: changing producer, name or vintage drops it.
  function setField(k: 'producer' | 'name' | 'region', v: string): void {
    const identity = k !== 'region' && (s.draft[k] ?? '') !== v;
    patch({ draft: { ...s.draft, [k]: v }, ...(identity ? { price: null } : {}) });
  }

  function setVintage(text: string): void {
    const p = parseVintage(text);
    const draft = { ...s.draft };
    if (p.value === undefined) delete draft.vintage;
    else draft.vintage = p.value;
    const changed = draft.vintage !== s.draft.vintage;
    patch({ draft, vintageText: text, vintageError: p.error, ...(changed ? { price: null } : {}) });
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

  async function save(): Promise<void> {
    if (s.step === 'saving' || !canSave(s)) return;
    const from = s.step === 'duplicate' ? 'duplicate' : 'confirm';
    const wine = wineToSend();
    const quantity = s.quantity;
    const photo = s.photo;
    patch({ step: 'saving', savingFrom: from, error: null });
    try {
      const r = await api.addBottles({ quantity, wine, ...(confirmNew ? { confirmNew: true } : {}) });
      if (r.status === 'possible_duplicates') return patch({ step: 'duplicate', candidates: r.candidates });
      if (r.status === 'created' && photo) {
        try { await api.uploadLabel(r.wineId, photo); } catch { /* the wine is saved; the photo can be added later */ }
      }
      toast.show(`Lisätty: ${title(wine)} · ${bottles(quantity)}`, { undo: undoer() });
      cb.onSaved?.();
    } catch (e) {
      patch({ step: 'confirm', error: messageOf(e) });
      if (isNetwork(e)) cb.onUncertain?.();
    }
  }

  async function addToExisting(): Promise<void> {
    const c = s.candidates[0];
    if (s.step === 'saving' || !c) return;
    const photo = s.photo;
    patch({ step: 'saving', savingFrom: 'duplicate', error: null });
    try {
      await api.addBottles({ quantity: 1, wineId: c.wine_id });
      if (photo) {
        try {
          const w = await api.getWine(c.wine_id);
          if (!w.photoPath) await api.uploadLabel(c.wine_id, photo);
        } catch { /* the bottle is added; the photo is a bonus */ }
      }
      toast.show(`Lisätty ${bottles(1)}: ${title(c)}`, { undo: undoer() });
      cb.onSaved?.();
    } catch (e) {
      patch({ step: 'duplicate', error: messageOf(e) });
      if (isNetwork(e)) cb.onUncertain?.();
    }
  }

  return {
    subscribe: store.subscribe as Readable<AddFlowState>['subscribe'],
    capture, retake, fillManually, setField, setVintage, setType, setQuantity, notSame, addToExisting, save, cancel,
  };
}
